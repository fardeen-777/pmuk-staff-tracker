// §7.2 Excel import. Pure parsing — turns workbooks into an ImportPlan the Admin previews before committing.
// Reads two layouts:
//   1. MF Field Staff Status workbook, sheet "All". Columns are found by their header (PIN / Staff ID, Name, Designation,
//      Branch, Area, Region, Date of Birth, Joining Date at PMUK, and optionally PME / PMF and Remarks);
//      without a header row, columns 1–6 are used.
//   2. The 19 region tracker files (*_Region_Staff_Tracker_*.xlsx): Summary + Region Office + Area Office + one sheet per branch

import * as XLSX from 'xlsx';
import type { Area, Designation, DesignationLevel, Office, OfficeType, Program, Region } from './types';
import { OFFICE_LEVEL } from './types';
import { canonicalDesignation, inferProgram, splitProgramTag } from './designations';
import { areaKey, normText, officeKey, regionKey } from '../lib/util';

export interface PlanStaff {
  staffId: string;
  name: string;
  designation: string;
  program: Program | '';
  remarks: string;
  officeId: string;
  dob: string | null;
  joinedOn: string | null;
}

export interface ImportPlan {
  sourceKind: string;
  files: string[];
  regions: Region[];
  areas: Area[];
  offices: Office[];
  staff: PlanStaff[];
  perRegion: { region: string; offices: number; staff: number; pme: number; pmf: number; common: number; noProgram: number }[];
  officeTypeCounts: Record<OfficeType, number>;
  unknownDesignations: { designation: string; level: DesignationLevel; count: number }[];
  duplicateIds: { staffId: string; places: string[] }[];
  paddedIds: { from: string; to: string; office: string }[];
  legacyIds: { staffId: string; office: string }[];
  missingProgram: number;
  missingDesignation: number;
  skippedRows: number;
  missingDob: number;
  hierarchyNotes: string[];
  warnings: string[];
}

export interface WorkbookInput { fileName: string; wb: XLSX.WorkBook }

export function readWorkbook(fileName: string, data: ArrayBuffer): WorkbookInput {
  // cellDates off: dates stay Excel serial numbers, which avoids SheetJS time-zone drift on dates
  return { fileName, wb: XLSX.read(data, { type: 'array', cellDates: false }) };
}

type Row = unknown[];
const rowsOf = (ws: XLSX.WorkSheet): Row[] => XLSX.utils.sheet_to_json<Row>(ws, { header: 1, raw: true, defval: null, blankrows: true });

function cleanId(v: unknown): { id: string; padded: string | null } {
  let s = typeof v === 'number' ? String(Math.round(v)) : normText(v);
  s = s.replace(/^'/, '');
  if (/^\d{7,9}$/.test(s)) return { id: s.padStart(10, '0'), padded: s };
  return { id: s, padded: null };
}

function asProgram(v: unknown): Program | '' {
  const s = normText(v).toUpperCase();
  if (s === 'PME') return 'PME';
  if (s === 'PMF') return 'PMF';
  if (s === 'UNITED') return 'UNITED';
  if (s === 'COMMON') return ''; // v2.4: no "Common" tag
  return '';
}

/** yyyy-mm-dd from an Excel date cell. `anyYear` accepts old dates (dates of birth); otherwise only 1998 onwards. */
function asDateYmd(v: unknown, anyYear = false): string | null {
  if (v instanceof Date && !isNaN(+v)) {
    const y = v.getFullYear(), m = v.getMonth() + 1, d = v.getDate();
    if (!anyYear && y < 2000) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > (anyYear ? 7000 : 36000) && v < 80000) {
    // Excel serial date (1900 system): whole days since 1899-12-30, read in UTC so no time zone shifts it
    const d = new Date(Math.round((Math.floor(v) - 25569) * 86400000));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = normText(v);
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

class Builder {
  regions = new Map<string, Region>();
  areas = new Map<string, Area>();
  offices = new Map<string, Office>();
  staff: PlanStaff[] = [];
  padded: ImportPlan['paddedIds'] = [];
  skipped = 0;
  warnings: string[] = [];

  region(name: string): Region {
    const n = normText(name);
    const full = /region$/i.test(n) ? n : `${n} Region`;
    const id = regionKey(full);
    if (!this.regions.has(id)) this.regions.set(id, { id, name: full });
    return this.regions.get(id)!;
  }
  area(r: Region, name: string): Area {
    const n = normText(name);
    const full = /area$/i.test(n) ? n : `${n} Area`;
    const id = areaKey(r.id, full);
    if (!this.areas.has(id)) this.areas.set(id, { id, name: full, regionId: r.id });
    const a = this.areas.get(id)!;
    this.office('Area Office', r, a, `${a.name} Office`);
    return a;
  }
  office(type: OfficeType, r: Region, a: Area | null, name: string): Office {
    const id = officeKey(type, r.id, a?.id ?? null, name);
    if (!this.offices.has(id))
      this.offices.set(id, {
        id, name: normText(name), type, regionId: r.id, areaId: a?.id ?? null,
        lastUpdatedOn: null, lastUpdatedBy: null, lastReviewedOn: null, lastReviewedBy: null, isActive: true,
      });
    return this.offices.get(id)!;
  }
  regionOffice(r: Region) {
    return this.office('Region Office', r, null, `${r.name} Office`);
  }
  addStaff(o: Office, rawId: unknown, rawName: unknown, rawDesig: unknown, rawProgram: unknown, rawRemarks: unknown, inferWhenUntagged: boolean, rawDob: unknown = null, rawJoin: unknown = null) {
    const { id, padded } = cleanId(rawId);
    if (!id) { this.skipped++; return; }
    if (padded) this.padded.push({ from: padded, to: id, office: o.name });
    const { designation, program: tag } = splitProgramTag(normText(rawDesig));
    let program: Program | '' = asProgram(rawProgram) || tag || '';
    if (!program && inferWhenUntagged && designation) program = inferProgram(designation);
    this.staff.push({
      staffId: id, name: normText(rawName), designation, program, remarks: normText(rawRemarks), officeId: o.id,
      dob: asDateYmd(rawDob, true), joinedOn: asDateYmd(rawJoin, true),
    });
  }
}

// ---------- Layout 1: "All" sheet ----------
function allColumns(rows: Row[]) {
  const c = { id: 1, name: 2, desig: 3, branch: 4, area: 5, region: 6, dob: -1, join: -1, prog: -1, rem: -1 };
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = (rows[i] ?? []).map((x) => normText(x).toLowerCase());
    const id = h.findIndex((x) => x === 'pin' || x === 'staff id' || x === 'staff id no');
    const desig = h.indexOf('designation');
    if (id < 0 || desig < 0) continue;
    const find = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.startsWith(n)));
    return {
      id, desig, name: find('name'), branch: find('branch'), area: find('area'), region: find('region', 'zone'),
      dob: find('date of birth', 'dob', 'birth date'), join: find('joining date'),
      // optional: a "PME / PMF" (or "Program") column wins over the program worked out from the designation
      prog: find('pme / pmf', 'pme/pmf', 'program'), rem: find('remarks', 'remark'),
    };
  }
  return c;
}

function parseAllSheet(b: Builder, rows: Row[]) {
  const c = allColumns(rows);
  for (const r of rows) {
    const region = normText(r[c.region]);
    const rawId = normText(r[c.id]);
    if (!rawId || !/\S\s+(region|zone)$/i.test(region) || /^(pin|staff id)$/i.test(rawId)) { if (rawId || normText(r[c.name])) b.skipped++; continue; }
    const reg = b.region(region.replace(/zone$/i, 'Region'));
    const branch = normText(r[c.branch]);
    const areaName = normText(r[c.area]);
    let office: Office;
    if (branch) {
      const a = areaName ? b.area(reg, areaName) : null;
      if (!a) b.warnings.push(`Branch "${branch}" has no Area in the source; it was placed directly under ${reg.name}.`);
      office = b.office('Branch', reg, a, branch);
    } else if (areaName) {
      const a = b.area(reg, areaName);
      office = b.office('Area Office', reg, a, `${a.name} Office`);
    } else office = b.regionOffice(reg);
    b.addStaff(office, r[c.id], r[c.name], r[c.desig], c.prog >= 0 ? r[c.prog] : null, c.rem >= 0 ? r[c.rem] : null, true,
      c.dob >= 0 ? r[c.dob] : null, c.join >= 0 ? r[c.join] : null);
  }
}

// ---------- Layout 2: region tracker ----------
function headerIndex(rows: Row[]): number {
  for (let i = 0; i < Math.min(rows.length, 12); i++) if (normText(rows[i]?.[0]) === 'SL' && normText(rows[i]?.[1]) === 'Staff ID') return i;
  return -1;
}
function lastUpdated(rows: Row[]): string | null {
  for (let i = 0; i < Math.min(rows.length, 6); i++) {
    const row = rows[i] ?? [];
    for (let c = 0; c < row.length; c++) if (/last updated on/i.test(normText(row[c]))) {
      for (let k = c + 1; k < row.length; k++) { const d = asDateYmd(row[k]); if (d) return d; }
    }
  }
  return null;
}

function parseTracker(b: Builder, fileName: string, wb: XLSX.WorkBook) {
  const summary = rowsOf(wb.Sheets['Summary']);
  const title = normText(summary[0]?.[0]);
  let regionName = title.split(/\s+[—–-]\s+/)[0];
  if (!/region$/i.test(regionName)) {
    const m = fileName.match(/^(?:[0-9a-f]{8}-)?(.+?)_Region_Staff_Tracker/i);
    regionName = m ? m[1].replace(/_/g, ' ') + ' Region' : regionName;
  }
  const reg = b.region(regionName);

  // Summary: map sheet → (area, branch)
  const hi = summary.findIndex((r) => normText(r?.[0]) === 'SL' && normText(r?.[1]) === 'Area');
  const head = (summary[hi] ?? []).map(normText);
  const cArea = head.indexOf('Area'), cBranch = head.indexOf('Branch'), cSheet = head.findIndex((h) => /go to sheet/i.test(h));
  const sheetMap = new Map<string, { area: string; branch: string }>();
  for (const r of summary.slice(hi + 1)) {
    const area = normText(r?.[cArea]), branch = normText(r?.[cBranch]), sheet = normText(r?.[cSheet]);
    if (!sheet || !branch || area === '—' || area === '') continue;
    sheetMap.set(sheet, { area, branch });
  }
  // create every area + branch from the Summary so offices with no staff still exist
  for (const [, v] of sheetMap) b.office('Branch', reg, b.area(reg, v.area), v.branch);
  const ro = b.regionOffice(reg);

  for (const sn of wb.SheetNames) {
    if (['Summary', 'Lists', 'Export'].includes(sn)) continue;
    const rows = rowsOf(wb.Sheets[sn]);
    const hdr = headerIndex(rows);
    if (hdr < 0) continue;
    const cols = (rows[hdr] ?? []).map(normText);
    const ix = (n: string) => cols.indexOf(n);
    const [iId, iName, iDes, iProg, iRem, iArea] = [ix('Staff ID'), ix('Name'), ix('Designation'), ix('PME / PMF'), ix('Remarks'), ix('Area')];
    const lu = lastUpdated(rows);
    const body = rows.slice(hdr + 1);

    if (sn === 'Region Office') {
      if (lu) { ro.lastUpdatedOn = lu; ro.lastUpdatedBy = 'Excel tracker'; }
      body.forEach((r) => normText(r?.[iId]) && b.addStaff(ro, r[iId], r[iName], r[iDes], r[iProg], r[iRem], false));
    } else if (sn === 'Area Office') {
      body.forEach((r) => {
        if (!normText(r?.[iId])) return;
        const areaName = normText(r[iArea]);
        if (!areaName) { b.skipped++; return; }
        const a = b.area(reg, areaName);
        const ao = b.office('Area Office', reg, a, `${a.name} Office`);
        b.addStaff(ao, r[iId], r[iName], r[iDes], r[iProg], r[iRem], false);
      });
      if (lu) for (const o of b.offices.values()) if (o.type === 'Area Office' && o.regionId === reg.id) { o.lastUpdatedOn = lu; o.lastUpdatedBy = 'Excel tracker'; }
    } else {
      const info = sheetMap.get(sn);
      let branchName = normText(rows[0]?.[0]) || info?.branch || sn;
      let areaName = info?.area ?? '';
      if (!areaName) {
        const m = normText(rows[1]?.[0]).match(/Area:\s*(.+?)\s*\|/);
        areaName = m ? m[1] : '';
      }
      if (info) branchName = info.branch;
      if (!areaName) { b.warnings.push(`${fileName}: sheet "${sn}" has no Area; skipped.`); continue; }
      const br = b.office('Branch', reg, b.area(reg, areaName), branchName);
      if (lu) { br.lastUpdatedOn = lu; br.lastUpdatedBy = 'Excel tracker'; }
      body.forEach((r) => normText(r?.[iId]) && b.addStaff(br, r[iId], r[iName], r[iDes], r[iProg], r[iRem], false));
    }
  }
}

export function buildImportPlan(inputs: WorkbookInput[], designations: Designation[]): ImportPlan {
  const b = new Builder();
  const kinds = new Set<string>();
  for (const { fileName, wb } of inputs) {
    const allName = wb.SheetNames.find((n) => n.trim().toLowerCase() === 'all');
    const before = b.staff.length;
    if (allName) {
      kinds.add('MF Field Staff Status ("All" sheet)');
      parseAllSheet(b, rowsOf(wb.Sheets[allName]));
    } else if (wb.SheetNames.includes('Summary') && wb.SheetNames.includes('Region Office')) {
      kinds.add('Region tracker files');
      parseTracker(b, fileName, wb);
    } else {
      // last resort: any sheet in the "All" layout
      for (const sn of wb.SheetNames) parseAllSheet(b, rowsOf(wb.Sheets[sn]));
      if (b.staff.length > before) kinds.add('Sheet in the "All" layout');
    }
    if (b.staff.length === before)
      b.warnings.push(`${fileName}: no staff rows found. Use the MF Field Staff Status file (sheet "All") or the region tracker files.`);
  }

  // canonicalise designations against the lists, then collect issues
  const byLevel: Record<DesignationLevel, string[]> = { Region: [], Area: [], Branch: [] };
  designations.filter((d) => !d.retired).forEach((d) => byLevel[d.level].push(d.name));
  const allNames = designations.map((d) => d.name);
  const offices = [...b.offices.values()];
  const officeById = new Map(offices.map((o) => [o.id, o]));
  const regionById = new Map([...b.regions.values()].map((r) => [r.id, r]));
  const unknown = new Map<string, { designation: string; level: DesignationLevel; count: number }>();
  const idPlaces = new Map<string, string[]>();
  const legacy: ImportPlan['legacyIds'] = [];
  let missingProgram = 0, missingDesignation = 0;
  for (const s of b.staff) {
    const o = officeById.get(s.officeId)!;
    const level = OFFICE_LEVEL[o.type];
    if (s.designation) s.designation = canonicalDesignation(s.designation, allNames);
    if (!s.designation) missingDesignation++;
    else if (!byLevel[level].includes(s.designation)) {
      const k = level + '|' + s.designation;
      const u = unknown.get(k) ?? { designation: s.designation, level, count: 0 };
      u.count++;
      unknown.set(k, u);
    }
    if (!s.program) missingProgram++;
    if (!/^\d{10}$/.test(s.staffId)) legacy.push({ staffId: s.staffId, office: o.name });
    const label = `${o.name} (${regionById.get(o.regionId)?.name.replace(/ Region$/, '')})`;
    idPlaces.set(s.staffId, [...(idPlaces.get(s.staffId) ?? []), label]);
  }

  const perRegion = [...b.regions.values()]
    .sort((a, z) => a.name.localeCompare(z.name))
    .map((r) => {
      const offs = offices.filter((o) => o.regionId === r.id);
      const ids = new Set(offs.map((o) => o.id));
      const st = b.staff.filter((s) => ids.has(s.officeId));
      return {
        region: r.name, offices: offs.length, staff: st.length,
        pme: st.filter((s) => s.program === 'PME').length,
        pmf: st.filter((s) => s.program === 'PMF').length,
        common: st.filter((s) => !s.program).length,
        noProgram: st.filter((s) => !s.program).length,
      };
    });

  // Region → Area → Branch map checks
  const hierarchyNotes: string[] = [];
  const areaRegions = new Map<string, string[]>();
  b.areas.forEach((a) => areaRegions.set(a.name, [...(areaRegions.get(a.name) ?? []), regionById.get(a.regionId)!.name]));
  areaRegions.forEach((rs, n) => rs.length > 1 && hierarchyNotes.push(`${n} exists in ${rs.join(' and ')}. They are kept as separate Areas.`));
  const branchRegions = new Map<string, string[]>();
  offices.filter((o) => o.type === 'Branch').forEach((o) => branchRegions.set(o.name, [...(branchRegions.get(o.name) ?? []), regionById.get(o.regionId)!.name]));
  const dupBranches = [...branchRegions.entries()].filter(([, rs]) => rs.length > 1);
  if (dupBranches.length)
    hierarchyNotes.push(`Same branch name in two Regions (shown with the Region in brackets): ${dupBranches.map(([n, rs]) => `${n} (${rs.map((r) => r.replace(/ Region$/, '')).join(', ')})`).join('; ')}.`);
  const staffed = new Set(b.staff.map((x) => x.officeId));
  const emptyAo = offices.filter((o) => o.type === 'Area Office' && !staffed.has(o.id));
  if (emptyAo.length)
    hierarchyNotes.push(`Area Offices with no staff in the file (no Area Manager listed): ${emptyAo.map((o) => `${o.name} (${regionById.get(o.regionId)!.name.replace(/ Region$/, '')})`).join(', ')}.`);
  const withBm = new Set(b.staff.filter((x) => x.designation === 'Branch Manager').map((x) => x.officeId));
  const noBm = offices.filter((o) => o.type === 'Branch' && !withBm.has(o.id));
  if (noBm.length) hierarchyNotes.push(`${noBm.length} branches have no Branch Manager in the file: ${noBm.slice(0, 15).map((o) => o.name).join(', ')}${noBm.length > 15 ? '…' : ''}.`);

  return {
    sourceKind: [...kinds].join(' + ') || 'Unknown',
    files: inputs.map((i) => i.fileName),
    regions: [...b.regions.values()],
    areas: [...b.areas.values()],
    offices,
    staff: b.staff,
    perRegion,
    officeTypeCounts: {
      'Region Office': offices.filter((o) => o.type === 'Region Office').length,
      'Area Office': offices.filter((o) => o.type === 'Area Office').length,
      Branch: offices.filter((o) => o.type === 'Branch').length,
    },
    unknownDesignations: [...unknown.values()].sort((a, z) => z.count - a.count),
    duplicateIds: [...idPlaces.entries()].filter(([, p]) => p.length > 1).map(([staffId, places]) => ({ staffId, places })),
    paddedIds: b.padded,
    legacyIds: legacy,
    missingProgram,
    missingDesignation,
    skippedRows: b.skipped,
    missingDob: b.staff.filter((x) => !x.dob).length,
    hierarchyNotes,
    warnings: b.warnings,
  };
}
