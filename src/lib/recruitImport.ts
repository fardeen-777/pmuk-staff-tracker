// v2.4.32 Recruitment — read candidate profiles from any Excel / CSV layout.
// Finds the header row (one or two rows, English or Bangla — Unicode or Bijoy/SutonnyMJ), maps columns to profile fields,
// converts Bijoy text to Unicode, and reads exam venue / date / post from the title rows above the header.
import * as XLSX from 'xlsx';
import { bijoyToUnicode, bnDigitsToAscii, convertCell, looksBijoy, NUMERICISH } from './bijoy';

export type FieldKey = 'examSerial' | 'name' | 'fatherName' | 'education' | 'age' | 'dob' | 'homeDistrict' | 'homeUpazila'
  | 'expCurrent' | 'expPrevious' | 'cmTenure' | 'mobile' | 'examFee' | 'marksWritten' | 'marksViva' | 'marksPhysical'
  | 'remarks' | 'note' | 'post' | 'region' | 'examDate' | 'examVenue';
export const FIELD_LABEL: Record<FieldKey | 'skip', string> = {
  skip: '— not used —', examSerial: 'Exam serial no.', name: "Candidate's name", fatherName: "Father's name", education: 'Education',
  age: 'Age (as written)', dob: 'Date of birth', homeDistrict: 'Home district', homeUpazila: 'Home upazila', expCurrent: 'Experience — current',
  expPrevious: 'Experience — previous', cmTenure: 'Time as CM', mobile: 'Mobile', examFee: 'Exam fee', marksWritten: 'Written marks /50',
  marksViva: 'Viva marks /40', marksPhysical: 'Physical appearance /10', remarks: 'Remarks', note: 'Note', post: 'Post', region: 'Region',
  examDate: 'Exam date', examVenue: 'Exam venue',
};
// first match wins; checked in this order (more specific first)
const RULES: [FieldKey | 'skip', RegExp][] = ([
  ['skip', /স্বাক্ষর|signature|সর্বমোট|মোট নম্বর|^\s*total|grand total|ক্রম|^\s*(sl|s\.?\s?l\.?|serial)\s*(no\.?)?\s*$|^\s*#\s*$/i],
  ['examSerial', /পরীক্ষার সিরিয়াল|সিরিয়াল|roll|রোল|exam\s*(serial|no)|admit/i],
  ['fatherName', /পিতা|father/i],
  ['marksWritten', /লিখিত|written/i],
  ['marksViva', /মৌখিক|viva|oral|interview/i],
  ['marksPhysical', /ফিজিক্যাল|physical|appearance/i],
  ['education', /শিক্ষা|education|qualification|degree/i],
  ['dob', /জন্ম|birth|\bdob\b/i],
  ['age', /বয়স|\bage\b/i],
  ['homeUpazila', /উপজেলা|থানা|upazila|upazilla|thana|police station/i],
  ['homeDistrict', /জেলা|district/i],
  ['cmTenure', /সিএম পদে|কর্মকাল|tenure|cm experience|experience as cm/i],
  ['expCurrent', /চলমান|বর্তমান|current|present/i],
  ['expPrevious', /পূর্ব|previous|past/i],
  ['mobile', /মোবাইল|ফোন|mobile|phone|contact|cell/i],
  ['examFee', /ফি\b|ফি$|fee/i],
  ['remarks', /মন্তব্য|remark|comment/i],
  ['examDate', /পরীক্ষার তারিখ|exam\s*date/i],
  ['examVenue', /পরীক্ষার স্থান|venue|centre|center/i],
  ['region', /রিজিয়ন|জোন|region|zone/i],
  ['post', /^\s*(পদ|পদবী|post|position|designation)\b/i],
  ['name', /প্রার্থীর নাম|^\s*নাম|name|candidate/i],
  ['expCurrent', /অভিজ্ঞতা|experience/i], // a single experience column
] as [FieldKey | 'skip', RegExp][]).map(([f, re]) => [f, new RegExp(re.source.normalize('NFC'), re.flags)]);
export function guessField(label: string): FieldKey | 'skip' | null {
  const l = label.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!l) return null;
  for (const [f, re] of RULES) if (re.test(l)) return f;
  return null;
}

export interface ColumnMap { col: number; label: string; field: FieldKey | 'skip'; sample: string; bijoy: boolean }
export interface ParsedSheet {
  sheet: string; headerRow: number; columns: ColumnMap[]; rows: string[][]; // rows: raw text by column, data only
  meta: { examDate: string; examVenue: string; post: string; titleText: string };
}
export interface ProfileRow { [k: string]: string }

const cellText = (v: unknown): string => {
  if (v == null) return '';
  if (v instanceof Date) return ymd(v);
  return String(v).replace(/\r/g, '').trim();
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const conv = (s: string) => (looksBijoy(s) ? bijoyToUnicode(s) : s);

/** dd/mm/yy(yy), dd.mm.yyyy, yyyy-mm-dd, Excel serial → yyyy-mm-dd */
export function parseDate(s: string): string {
  const t = bnDigitsToAscii(s).trim();
  if (!t) return '';
  if (/^\d{5}(\.\d+)?$/.test(t)) { const d = XLSX.SSF.parse_date_code(Number(t)); return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : ''; }
  let m = t.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; const mo = Number(m[2]), d = Number(m[1]); if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
  return '';
}

function sheetRows(ws: XLSX.WorkSheet): string[][] {
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true, blankrows: true });
  return aoa.map((r) => (r as unknown[]).map(cellText));
}

/** Pick the sheet and header row that match the most profile fields. */
export function parseWorkbook(data: ArrayBuffer): ParsedSheet | null {
  const wb = XLSX.read(data, { type: 'array', cellDates: false });
  let best: (ParsedSheet & { score: number }) | null = null;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws || (wb.Workbook?.Sheets?.find((s) => s.name === name)?.Hidden ?? 0) > 0) continue;
    const rows = sheetRows(ws);
    for (let r = 0; r < Math.min(rows.length, 25); r++) {
      const width = Math.max(rows[r].length, rows[r + 1]?.length ?? 0);
      const main = Array.from({ length: width }, (_, c) => conv(rows[r][c] ?? ''));
      const subRaw = Array.from({ length: width }, (_, c) => conv(rows[r + 1]?.[c] ?? ''));
      // the next row is a sub-header if it has field words and no long data
      const subHits = subRaw.filter((s) => s && guessField(s)).length;
      const useSub = subHits >= 2 && subRaw.filter((s) => s && NUMERICISH.test(s)).length <= 1;
      let lastMain = '';
      const cols: ColumnMap[] = [];
      const seen = new Set<string>();
      let score = 0;
      for (let c = 0; c < width; c++) {
        if (main[c]) lastMain = main[c];
        const sub = useSub ? subRaw[c] : '';
        const label = sub ? `${main[c] || lastMain} — ${sub}` : main[c];
        let f = (sub && guessField(sub)) || guessField(main[c]) || null;
        if (!f && sub && !main[c]) f = guessField(lastMain);
        if (f && f !== 'skip' && seen.has(f) && f !== 'expCurrent') f = null;
        if (f && f !== 'skip') { seen.add(f); score += f === 'name' ? 3 : 1; }
        cols.push({ col: c, label: label || '', field: f ?? 'skip', sample: '', bijoy: false });
      }
      if (!seen.has('name') || score < 3 || main.filter(Boolean).length < 2 || !main.some((m) => m && guessField(m))) continue;
      if (!best || score > best.score) {
        const start = r + (useSub ? 2 : 1);
        const title = rows.slice(0, r).map((x) => x.map(conv).filter(Boolean).join(' ')).filter(Boolean).join(' | ');
        best = { sheet: name, headerRow: r, columns: cols, rows: rows.slice(start), meta: readMeta(title), score };
      }
    }
  }
  if (!best) return null;
  // drop empty / repeated-header / footer rows: a row needs a name
  const nameCol = best.columns.find((c) => c.field === 'name')!.col;
  const rows = best.rows.filter((r) => {
    const n = (r[nameCol] ?? '').trim();
    return n && !NUMERICISH.test(n) && guessField(conv(n)) !== 'name';
  });
  // Bijoy columns and samples
  for (const c of best.columns) {
    const vals = rows.map((r) => r[c.col] ?? '').filter((v) => v && !NUMERICISH.test(v) && !/[\u0980-\u09FF]/.test(v));
    c.bijoy = vals.length > 0 && vals.filter(looksBijoy).length / vals.length >= 0.3;
    const s = rows.find((r) => r[c.col])?.[c.col] ?? '';
    c.sample = (c.field === 'dob' || c.field === 'examDate') && parseDate(s) ? parseDate(s) : convertCell(s, c.bijoy).slice(0, 80);
  }
  // unmapped columns that hold data right after Remarks (an untitled second remarks column) → Note
  const rem = best.columns.find((c) => c.field === 'remarks');
  for (const c of best.columns) if (rem && c.col > rem.col && !c.label && c.field === 'skip' && rows.some((r) => r[c.col])) { c.field = 'note'; c.label = '(no heading)'; }
  const { score: _s, ...out } = best; void _s;
  return { ...out, rows };
}

function readMeta(title: string) {
  const t = title.replace(/\s+/g, ' ');
  const dm = t.match(/(তারিখ|date)\s*[:ঃt]?\s*([০-৯\d]{1,2}[./-][০-৯\d]{1,2}[./-][০-৯\d]{2,4})/i);
  const vm = t.match(/(স্থান|venue)\s*[:ঃt]?\s*([^,|।]+)/i);
  const abm = /এবিএম|abm|assistant branch manager/i.test(t), cm = /কমিউনিটি ম্যানেজার|community manager|সিএম|cm-?\s?1/i.test(t);
  return { examDate: dm ? parseDate(dm[2]) : '', examVenue: vm ? vm[2].trim() : '', post: abm && !cm ? 'Assistant Branch Manager (Loan)' : 'Community Manager-1', titleText: t };
}

const firstMobile = (s: string): string => {
  const d = bnDigitsToAscii(s);
  for (const m of d.match(/(\+?88)?0?1\d[\d\s-]{8,11}/g) ?? []) {
    let x = m.replace(/\D/g, '');
    if (x.startsWith('88')) x = x.slice(2);
    if (x.length === 10) x = '0' + x;
    if (x.length === 11 && x.startsWith('01')) return x;
  }
  return '';
};
const num = (s: string) => { const m = bnDigitsToAscii(s).match(/\d+(\.\d+)?/); return m ? m[0] : ''; };

/** Turn the mapped rows into profile inputs (text converted from Bijoy; numbers cleaned). */
export function toProfiles(p: ParsedSheet, columns: ColumnMap[], defaults: { regionId: string; post: string; examVenue: string; examDate: string }, regionByName: (s: string) => string): ProfileRow[] {
  return p.rows.map((r, idx) => {
    const v: ProfileRow = { regionId: defaults.regionId, post: defaults.post, examVenue: defaults.examVenue, examDate: defaults.examDate };
    const notes: string[] = [];
    for (const c of columns) {
      if (c.field === 'skip') continue;
      const raw = r[c.col] ?? '';
      if (!raw) continue;
      const text = convertCell(raw, c.bijoy);
      switch (c.field) {
        case 'mobile': { const m = firstMobile(raw); if (m) v.mobile = m; else notes.push(`Mobile as written: ${raw}`); break; }
        case 'examFee': v.examFee = num(raw); break;
        case 'marksWritten': case 'marksViva': case 'marksPhysical': {
          const n = num(raw); const max = c.field === 'marksWritten' ? 50 : c.field === 'marksViva' ? 40 : 10;
          if (n && Number(n) <= max) v[c.field] = n; else if (raw.trim()) notes.push(`${FIELD_LABEL[c.field]} as written: ${raw}`);
          break;
        }
        case 'dob': { const d = parseDate(raw); if (d) v.dob = d; else notes.push(`Date of birth as written: ${text}`); break; }
        case 'examDate': { const d = parseDate(raw); if (d) v.examDate = d; break; }
        case 'age': v.ageText = bnDigitsToAscii(text); break;
        case 'examSerial': v.examSerial = bnDigitsToAscii(text); break;
        case 'cmTenure': v.cmTenure = bnDigitsToAscii(text); break;
        case 'region': { const id = regionByName(text); if (id) v.regionId = id; break; }
        case 'post': v.post = /এবিএম|abm|assistant/i.test(text) ? 'Assistant Branch Manager (Loan)' : 'Community Manager-1'; break;
        case 'note': notes.push(text); break;
        case 'expCurrent': v.expCurrent = v.expCurrent ? `${v.expCurrent}\n${text}` : text; break;
        default: v[c.field] = text;
      }
    }
    if (!v.examSerial) v.examSerial = String(idx + 1);
    if (notes.length) v.note = notes.join(' · ');
    return v;
  });
}

/** Region names in English and Bangla → id. */
export function regionMatcher(regions: { id: string; name: string }[]) {
  const BN: Record<string, string> = {
    'বরিশাল': 'Barishal', 'ভোলা': 'Bhola', 'বগুড়া': 'Bogura', 'ব্রাহ্মণবাড়িয়া': 'Brahmanbaria', 'বি-বাড়িয়া': 'Brahmanbaria', 'চট্টগ্রাম উত্তর': 'Chattogram North',
    'চট্টগ্রাম দক্ষিণ': 'Chattogram South', 'চট্টগ্রাম পার্বত্য': 'Chattogram Parbatyo', 'পার্বত্য': 'Chattogram Parbatyo', 'কুমিল্লা': 'Cumilla',
    'ঢাকা উত্তর': 'Dhaka North', 'ঢাকা দক্ষিণ': 'Dhaka South', 'দিনাজপুর': 'Dinajpur', 'ফরিদপুর': 'Faridpur', 'যশোর': 'Jashore',
    'কিশোরগঞ্জ': 'Kishoreganj', 'কুষ্টিয়া': 'Kushtia', 'ময়মনসিংহ': 'Mymensingh', 'পটুয়াখালী': 'Patuakhali', 'রাজশাহী': 'Rajshahi', 'রংপুর': 'Rangpur',
  };
  return (text0: string): string => {
    const text = text0.normalize('NFC');
    const t = text.toLowerCase();
    const byLen = [...regions].sort((a, z) => z.name.length - a.name.length);
    for (const r of byLen) if (t.includes(r.name.toLowerCase().replace(/\s*region$/, ''))) return r.id;
    for (const [bn0, en] of Object.entries(BN).sort((a, z) => z[0].length - a[0].length)) { const bn = bn0.normalize('NFC'); if (!text.includes(bn)) continue;
      const r = regions.find((x) => x.name.toLowerCase().startsWith(en.toLowerCase()));
      if (r) return r.id;
    }
    return '';
  };
}
