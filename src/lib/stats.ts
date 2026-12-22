import type { Model } from '../data/store';
import type { Office, Staff } from '../data/types';
import { lastTouch, ymdOf } from './util';

/** Designation groups inside PME / PMF (v2.4.2; Recovery split out in v2.4.6). Every designation with "Recovery" in its name
 *  is Recovery; everything else tagged that is not BM / AM / RM counts as "CM & Loan" (Community Managers, ABM (Loan)). */
export type Grp = 'BM' | 'AM' | 'RM' | 'CM' | 'REC';
export const GRPS: Grp[] = ['BM', 'AM', 'RM', 'CM', 'REC'];
export const GRP_LABEL: Record<Grp, string> = { BM: 'BM', AM: 'AM', RM: 'RM', CM: 'CM & Loan', REC: 'Recovery' };
export const GRP_NAME: Record<Grp, string> = { BM: 'Branch Managers', AM: 'Area Managers', RM: 'Regional Managers', CM: 'CM & Loan', REC: 'Recovery' };
export function grpOf(designation: string): Grp {
  if (/Recovery/i.test(designation)) return 'REC';
  if (/Regional Manager/i.test(designation)) return 'RM';
  if (/Area Manager/i.test(designation)) return 'AM';
  if (designation === 'Branch Manager') return 'BM';
  return 'CM';
}
const g0 = (): Record<Grp, number> => ({ BM: 0, AM: 0, RM: 0, CM: 0, REC: 0 });
/** v2.4.6: ABM (Accounts) (incl. "ABM (Acc) Inc. CM-1") and Office Assistants, for the Home box. */
export const isAccounts = (d: string) => /\(Accounts\)|\(Acc\)/i.test(d);
export const isOA = (d: string) => d === 'Office Assistant';

/** v2.4: total = staff without trainees (trainees never count as staff); common = staff with no PME / PMF tag,
 *  shown as "Others (Accounts & OA)". pmeBy / pmfBy split PME and PMF by designation group. */
export interface Counts { total: number; pme: number; pmf: number; common: number; missing: number; trainee: number; pmeBy: Record<Grp, number>; pmfBy: Record<Grp, number>; acc: number; oa: number; samYes: number; samNo: number; samUnset: number }
export const zero = (): Counts => ({ total: 0, pme: 0, pmf: 0, common: 0, missing: 0, trainee: 0, pmeBy: g0(), pmfBy: g0(), acc: 0, oa: 0, samYes: 0, samNo: 0, samUnset: 0 });

export function addTo(c: Counts, s: Staff) {
  if (s.designation === 'Trainee' || s.employment === 'Trainee') { c.trainee++; return; } // never in staff counts
  c.total++;
  if (s.program === 'PME') { c.pme++; c.pmeBy[grpOf(s.designation)]++; }
  else if (s.program === 'PMF' || s.program === 'UNITED') { c.pmf++; c.pmfBy[grpOf(s.designation)]++; }
  else c.common++;
  if (isAccounts(s.designation)) c.acc++;
  else if (isOA(s.designation)) c.oa++;
  if (!s.designation) c.missing++;
  if (s.samity === 'Yes') c.samYes++; else if (s.samity === 'No') c.samNo++; else c.samUnset++; // v2.4.13
}

export function countsByOffice(m: Model): Map<string, Counts> {
  const map = new Map<string, Counts>();
  m.offices.forEach((o) => map.set(o.id, zero()));
  m.staff.forEach((s) => {
    if (s.status !== 'Active') return;
    const c = map.get(s.officeId);
    if (c) addTo(c, s);
  });
  return map;
}

export function sum(list: Counts[]): Counts {
  const t = zero();
  list.forEach((c) => {
    t.total += c.total; t.pme += c.pme; t.pmf += c.pmf; t.common += c.common; t.missing += c.missing; t.trainee += c.trainee; t.acc += c.acc; t.oa += c.oa; t.samYes += c.samYes; t.samNo += c.samNo; t.samUnset += c.samUnset;
    for (const g of GRPS) { t.pmeBy[g] += c.pmeBy[g]; t.pmfBy[g] += c.pmfBy[g]; }
  });
  return t;
}

/** "Updated" for a period = roster changed or marked reviewed on/after the given date. */
export function updatedSince(o: Office, sinceYmd: string): boolean {
  const t = ymdOf(lastTouch(o));
  return !!t && t >= sinceYmd;
}

export function latest(offices: Office[]): string | null {
  let best: string | null = null;
  offices.forEach((o) => {
    const t = lastTouch(o);
    if (t && (!best || t > best)) best = t;
  });
  return best;
}

export function activeOffices(m: Model) {
  return m.offices.filter((o) => o.isActive);
}

const TYPE_ORDER: Record<Office['type'], number> = { 'Region Office': 0, 'Area Office': 1, Branch: 2 };
export function sortOffices(m: Model, list: Office[]): Office[] {
  return [...list].sort((a, z) => {
    const ra = m.regionById.get(a.regionId)?.name ?? '', rz = m.regionById.get(z.regionId)?.name ?? '';
    if (ra !== rz) return ra.localeCompare(rz);
    if (a.type === 'Region Office' || z.type === 'Region Office') return TYPE_ORDER[a.type] - TYPE_ORDER[z.type];
    const aa = m.areaById.get(a.areaId ?? '')?.name ?? '', az = m.areaById.get(z.areaId ?? '')?.name ?? '';
    if (aa !== az) return aa.localeCompare(az);
    return TYPE_ORDER[a.type] - TYPE_ORDER[z.type] || a.name.localeCompare(z.name);
  });
}
