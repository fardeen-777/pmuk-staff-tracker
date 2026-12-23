// v2.4.7: monthly roster download in HR's "Employee roster" template (34 columns + Lists, Summary, Guide).
// The blank template ships with the site; the people are written straight into its sheet XML so every dropdown,
// colour rule, Check formula and Summary formula keeps working. HO only (Admin and HO Users).
import JSZip from 'jszip';
import tplUrl from '../assets/roster-template.xlsx?url';
import type { Model } from '../data/store.local';
import type { Leave, Office, StaffRequest } from '../data/types';
import { isTrainee } from '../data/designations';
import { saveFile } from './excel';
import { baseBranchName } from './util';

const LAST_TEMPLATE_ROW = 6149; // the template's dropdowns, colours and Summary ranges stop here
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UNIT_ORDER: Record<Office['type'], number> = { 'Region Office': 0, 'Area Office': 1, Branch: 2 };
const INACTIVE_TYPE: Record<string, string> = {
  Resigned: 'Resigned', 'Temporarily resigned': 'On Hold', Terminated: 'Terminated', Dismissed: 'Dismissed', Suspended: 'Suspended', Retired: 'Retired',
  'Contract Ended': 'Contract Ended', Death: 'Death', Deceased: 'Death', Absconded: 'Absconded', Other: 'Other',
};

type V = string | null | undefined;
export interface RosterRow {
  staffId: V; traineeId: V; prevStaffId: V; name: V; designation: V; program: V; gender: V; unitType: V; division: V; region: V; area: V;
  branch: V; branchCode: V; district: V; joinedOn: V; employment: V; trainingStart: V; trainingEnd: V; provisionalStart: V;
  permanentOn: V; contractEnd: V; status: V; samity: V; leaveType: V; leaveReason: V; leaveFrom: V; leaveTo: V; inactiveType: V; inactiveOn: V; inactiveNote: V; remarks: V;
}

/** Last day of a yyyy-mm month. */
export function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Who goes in the roster as on `day` (yyyy-mm-dd, the reporting date), and what each column says. */
export function rosterRows(model: Model, day: string): RosterRow[] {
  const monthStart = day.slice(0, 8) + '01';
  const order = new Map(model.designations.map((d) => [d.level + '|' + d.name, d.order]));
  const leaveOn = new Map<string, Leave>();
  for (const l of model.leaves) if (!l.cancelled && l.from <= day && l.to >= day) leaveOn.set(l.staffRef, l);
  const lastResign = new Map<string, StaffRequest>();
  for (const r of model.requests)
    if (r.kind === 'RESIGN' && r.staffRef && (r.status === 'Approved' || r.status === 'Scheduled')) {
      const had = lastResign.get(r.staffRef);
      if (!had || had.createdAt < r.createdAt) lastResign.set(r.staffRef, r);
    }
  // v2.4.11: a resignation's reason is one of HR's Inactive Types; older ones (Personal / Financial irregularities / Others) keep the old mapping
  const INACTIVE_LIST = ['Resigned', 'Terminated', 'Dismissed', 'On Hold', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other'];
  const resignTypeOf = (r: StaffRequest | undefined, fallback: string) => r && INACTIVE_LIST.includes(r.payload.reasonType ?? '') ? r.payload.reasonType! : fallback;
  const resignNote = (r: StaffRequest | undefined) => !r ? '' : INACTIVE_LIST.includes(r.payload.reasonType ?? '') ? r.payload.reason ?? ''
    : [r.payload.reasonType || 'Other', r.payload.reason].filter(Boolean).join(' — ');

  const out: { row: RosterRow; key: (string | number)[] }[] = [];
  for (const s of model.staff) {
    const o = model.allOfficeById.get(s.officeId);
    if (!o) continue;
    const temp = s.status === 'Removed' && (s.removedReason === 'Temporarily resigned' || s.removedReason === 'Suspended'); // can come back: listed every month
    let status: 'Active' | 'On Leave' | 'Inactive' = 'Active';
    let inactiveType = '', inactiveOn = '', inactiveNote = '';
    if (s.status === 'Removed') {
      if (s.removedReason === 'Added by mistake') continue;
      const on = s.removedOn ?? '';
      if (on && on > day) { // left after the reporting date: still working then, leaving date known
        inactiveType = INACTIVE_TYPE[s.removedReason ?? ''] ?? 'Other'; inactiveOn = on;
      } else if (temp || (on >= monthStart && on <= day)) {
        status = 'Inactive'; inactiveType = INACTIVE_TYPE[s.removedReason ?? ''] ?? 'Other'; inactiveOn = on;
      } else continue; // left before this month: dropped
      const viaResign = s.removedReason === 'Resigned' || s.removedReason === 'Temporarily resigned';
      if (viaResign) inactiveType = resignTypeOf(lastResign.get(s.id), inactiveType);
      inactiveNote = viaResign ? resignNote(lastResign.get(s.id)) || (s.removedNote ?? '') : s.removedNote ?? '';
    } else {
      if (s.joinedOn && s.joinedOn > day) continue; // not joined yet on the reporting date
      const sched = lastResign.get(s.id);
      if (sched?.status === 'Scheduled' && sched.payload.effectiveOn) { // validated resignation that takes effect later
        inactiveType = resignTypeOf(sched, sched.payload.resignType === 'Temporary' ? 'On Hold' : 'Resigned');
        inactiveOn = sched.payload.effectiveOn; inactiveNote = resignNote(sched);
      }
    }
    const trainee = isTrainee(s) || s.employment === 'Trainee';
    // v2.4.10: trainees are never counted — Inactive / Trainee from the training start (unless they have left)
    if (trainee && s.status !== 'Removed') { status = 'Inactive'; inactiveType = 'On the job trainee'; inactiveOn = s.trainingStart || s.joinedOn || ''; inactiveNote = ''; }
    const lv = status === 'Active' ? leaveOn.get(s.id) : undefined;
    if (lv) status = 'On Leave';
    const employment = trainee ? 'Trainee' : s.employment === 'Probation' ? 'Provisional' : s.employment === 'Contractual' ? 'Contractual' : 'Permanent';
    const region = model.regionById.get(o.regionId);
    const area = o.areaId ? model.areaById.get(o.areaId) : undefined;
    const level = o.type === 'Region Office' ? 'Region' : o.type === 'Area Office' ? 'Area' : 'Branch';
    out.push({
      key: [region?.name ?? '', area?.name ?? '', UNIT_ORDER[o.type], o.name, order.get(level + '|' + s.designation) ?? 999, s.name.toLowerCase()],
      row: {
        staffId: s.staffId, traineeId: s.traineeId, prevStaffId: s.prevStaffId, name: s.name, designation: s.designation, program: s.program,
        gender: s.gender, unitType: o.type, division: region?.division, region: region?.name, area: area?.name,
        branch: o.type === 'Branch' ? baseBranchName(o.name) : '', branchCode: o.type === 'Branch' ? o.code : '', district: s.district, joinedOn: s.joinedOn,
        employment,
        trainingStart: trainee ? s.trainingStart || s.joinedOn : '', trainingEnd: trainee ? s.trainingEnd || s.probationEnd : '',
        provisionalStart: employment === 'Provisional' ? s.joinedOn : '', permanentOn: employment === 'Permanent' ? s.confirmedOn : '',
        contractEnd: employment === 'Contractual' ? s.contractEnd : '', samity: s.samity,
        status,
        leaveType: lv?.type, leaveReason: lv?.category, // v2.4.9: the site uses HR's lists
        leaveFrom: lv?.from, leaveTo: lv?.to,
        inactiveType, inactiveOn, inactiveNote,
        remarks: [s.remarks, lv?.note].filter(Boolean).join(' · '),
      },
    });
  }
  out.sort((a, z) => {
    for (let i = 0; i < a.key.length; i++) {
      const x = a.key[i], y = z.key[i];
      if (x !== y) return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    }
    return 0;
  });
  return out.map((x) => x.row);
}

// ------------------------------------------------------------------ sheet XML
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const serial = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000 + 25569; };

// column, kind, style (styles copied from the template's first data row)
type Col = [string, 'n' | 's' | 'd', number, keyof RosterRow | null];
const COLS: Col[] = [
  ['A', 'n', 9, null], ['B', 's', 10, 'staffId'], ['C', 's', 10, 'traineeId'], ['D', 's', 10, 'prevStaffId'], ['E', 's', 9, 'name'],
  ['F', 's', 9, 'designation'], ['G', 's', 9, 'program'], ['H', 's', 9, 'gender'], ['I', 's', 9, 'unitType'], ['J', 's', 9, 'division'],
  ['K', 's', 9, 'region'], ['L', 's', 9, 'area'], ['M', 's', 9, 'branch'], ['N', 's', 10, 'branchCode'], ['O', 's', 9, 'district'],
  ['P', 'd', 11, 'joinedOn'], ['Q', 's', 9, 'employment'], ['R', 'd', 11, 'trainingStart'], ['S', 'd', 11, 'trainingEnd'],
  ['T', 'd', 11, 'provisionalStart'], ['U', 'd', 11, 'permanentOn'], ['V', 'd', 11, 'contractEnd'], ['W', 's', 9, 'status'], ['X', 's', 12, 'samity'],
  ['Y', 's', 9, 'leaveType'], ['Z', 's', 9, 'leaveReason'], ['AA', 'd', 11, 'leaveFrom'], ['AB', 'd', 11, 'leaveTo'],
];
const TAIL: Col[] = [['AD', 's', 9, 'inactiveType'], ['AE', 'd', 11, 'inactiveOn'], ['AF', 's', 9, 'inactiveNote'], ['AG', 's', 9, 'remarks']];

const fReturn = (r: number) => `<c r="AC${r}" s="13"><f>IF(AB${r}="","",AB${r}+1)</f></c>`;
const fCheck = (r: number) => `<c r="AH${r}" s="12" t="str"><f>${esc(`IF(AND(B${r}="",C${r}="",E${r}=""),"",IF(AND(B${r}="",C${r}=""),"Staff ID or Trainee ID missing",IF(W${r}="","Status missing",IF(AND(W${r}="On Leave",OR(Y${r}="",AB${r}="")),"Leave type or end date missing",IF(AND(W${r}="On Leave",AB${r}<>"",AB${r}<ReportDate),"Leave has ended - set Active?",IF(AND(W${r}="Inactive",OR(AD${r}="",AE${r}="")),"Inactive type or date missing",IF(AND(W${r}<>"Inactive",AE${r}<>"",AE${r}<=ReportDate),"Inactive date passed - set Inactive?",IF(AND(W${r}<>"Inactive",Q${r}=""),"Employment type missing",IF(AND(Q${r}="Trainee",OR(R${r}="",S${r}="")),"Training dates missing",IF(AND(Q${r}="Provisional",T${r}=""),"Provisional start date missing",IF(AND(Q${r}="Permanent",U${r}=""),"Permanent date missing","OK")))))))))))`)}</f></c>`;

function cell([col, kind, s, key]: Col, r: number, row: RosterRow, sl: number): string {
  const ref = col + r;
  if (col === 'A') return `<c r="${ref}" s="${s}"><v>${sl}</v></c>`;
  const v = key ? (row[key] ?? '').toString().trim() : '';
  if (!v) return `<c r="${ref}" s="${s}"/>`;
  if (kind === 'd' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `<c r="${ref}" s="${s}"><v>${serial(v)}</v></c>`;
  return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

export function sheetRows(rows: RosterRow[]): string {
  const last = Math.max(LAST_TEMPLATE_ROW, rows.length + 1);
  const parts: string[] = [];
  for (let r = 2; r <= last; r++) {
    const row = rows[r - 2];
    if (!row) { parts.push(`<row r="${r}">${fReturn(r)}${fCheck(r)}</row>`); continue; }
    parts.push(`<row r="${r}">${COLS.map((c) => cell(c, r, row, r - 1)).join('')}${fReturn(r)}${TAIL.map((c) => cell(c, r, row, r - 1)).join('')}${fCheck(r)}</row>`);
  }
  return parts.join('');
}

/** Builds the workbook for the month `ym` (yyyy-mm) and saves it. Returns how many people it holds. */
export async function downloadRoster(model: Model, ym: string): Promise<number> {
  const day = monthEnd(ym);
  const rows = rosterRows(model, day);
  const buf = await (await fetch(tplUrl)).arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const p1 = 'xl/worksheets/sheet1.xml', p4 = 'xl/worksheets/sheet4.xml';
  let s1 = await zip.file(p1)!.async('string');
  const last = Math.max(LAST_TEMPLATE_ROW, rows.length + 1);
  s1 = s1.replace('</sheetData>', sheetRows(rows) + '</sheetData>').replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:AH${last}"/>`);
  zip.file(p1, s1);
  let s4 = await zip.file(p4)!.async('string');
  s4 = s4.replace(/(<c r="C4"[^>]*>)<v>[^<]*<\/v>/, `$1<v>${serial(day)}</v>`);
  zip.file(p4, s4);
  const out = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  const [y, m] = ym.split('-');
  await saveFile(`PMUK_Employee_Roster_${MONTHS[Number(m) - 1]}${y}.xlsx`, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return rows.length;
}
