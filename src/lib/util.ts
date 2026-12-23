// Small pure helpers: ids, dates (Asia/Dhaka, UK long format), Staff ID rules, sorting.

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Deterministic ids (ASCII letters, digits, hyphens) so the demo seed, imports and user scopes line up. */
export const regionKey = (regionName: string) => 'r-' + slug(regionName.replace(/\s*Region$/i, ''));
export const areaKey = (regionId: string, areaName: string) => `a-${regionId.slice(2)}-${slug(areaName.replace(/\s*Area$/i, ''))}`;
export function officeKey(type: 'Region Office' | 'Area Office' | 'Branch', regionId: string, areaId: string | null, name: string): string {
  if (type === 'Region Office') return `ro-${regionId.slice(2)}`;
  if (type === 'Area Office') return `ao-${(areaId ?? '').slice(2)}`;
  return `b-${regionId.slice(2)}-${slug(name)}`;
}

export function uuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && 'randomUUID' in c) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const nowIso = () => new Date().toISOString();

const TZ = 'Asia/Dhaka';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON = MONTHS.map((m) => m.slice(0, 3));

function dhakaParts(d: Date) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { y: +g('year'), m: +g('month'), d: +g('day'), hh: g('hour'), mm: g('minute') };
}

/** "5 November 2026". Accepts an ISO timestamp or a yyyy-mm-dd date. */
export function fmtDate(v: string | null | undefined): string {
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-').map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
  }
  const t = new Date(v);
  if (isNaN(+t)) return v;
  const p = dhakaParts(t);
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

/** "23 November 2026, 11:42" in Dhaka time. */
export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '';
  const t = new Date(v);
  if (isNaN(+t)) return v;
  const p = dhakaParts(t);
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}, ${p.hh}:${p.mm}`;
}

/** Today's date (device clock) as yyyy-mm-dd in Dhaka time. */
export function todayYmd(): string {
  const p = dhakaParts(new Date());
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

export function firstOfMonthYmd(): string {
  return todayYmd().slice(0, 8) + '01';
}

/** Last day of this month (Dhaka), yyyy-mm-dd. */
export function lastOfMonthYmd(): string {
  const [y, m] = todayYmd().split('-').map(Number);
  return `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** Dhaka-local yyyy-mm-dd of a timestamp. */
export function ymdOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const t = new Date(iso);
  if (isNaN(+t)) return null;
  const p = dhakaParts(t);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

export function daysSince(iso: string | null | undefined): number | null {
  const y = ymdOf(iso);
  if (!y) return null;
  const a = Date.parse(y + 'T00:00:00Z');
  const b = Date.parse(todayYmd() + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

/** Most recent of last updated / last reviewed. */
export function lastTouch(o: { lastUpdatedOn: string | null; lastReviewedOn: string | null }): string | null {
  const a = o.lastUpdatedOn, b = o.lastReviewedOn;
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

// ---- Staff ID rules (§4.1) ----

export const STAFF_ID_RE = /^\d{10}$/;

/** "Joined: Nov 2024" from the last 4 digits (MMYY). Null when the ID doesn't carry a valid month. */
export function joinedFromId(staffId: string): string | null {
  const s = staffId.trim();
  if (!STAFF_ID_RE.test(s)) return null;
  const mm = +s.slice(6, 8);
  const yy = +s.slice(8, 10);
  if (mm < 1 || mm > 12) return null;
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  return `${MON[mm - 1]} ${year}`;
}

/** Sort key yyyymm for Joined, for sorting. */
export function joinedKey(staffId: string): number {
  const s = staffId.trim();
  if (!STAFF_ID_RE.test(s)) return 0;
  const mm = +s.slice(6, 8), yy = +s.slice(8, 10);
  return (yy >= 70 ? 1900 + yy : 2000 + yy) * 100 + mm;
}

export function staffIdWarning(staffId: string): string | null {
  const s = staffId.trim();
  if (!s) return null;
  if (STAFF_ID_RE.test(s)) {
    return joinedFromId(s) ? null : 'The last 4 digits should be the joining month and year (MMYY).';
  }
  if (/^\d{9}$/.test(s)) return `This ID has 9 digits. Did you mean 0${s}? Most IDs have 10 digits with a leading zero.`;
  return 'Not the usual 10-digit format. You can still save it if this is a legacy ID (e.g. 1138/10305).';
}

export function normText(s: unknown): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

export function cls(...a: (string | false | null | undefined)[]) {
  return a.filter(Boolean).join(' ');
}

export function pct(n: number, d: number): string {
  if (!d) return '0%';
  return `${Math.round((n / d) * 100)}%`;
}

/** v2.4.23: a branch whose PME part sits in another Area is a second office named "<Branch> (PME)" with the same branch code. */
export const isPmePart = (name: string) => /\(PME\)/i.test(name);
export const baseBranchName = (name: string) => name.replace(/\s*\(PME\)/i, '');
