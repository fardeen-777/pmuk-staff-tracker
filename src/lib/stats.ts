import type { Model } from '../data/store';
import type { Office, Staff } from '../data/types';
import { lastTouch, ymdOf } from './util';

/** v2.4: total = staff without trainees (trainees never count as staff); common = staff with no PME / PMF tag (not shown). */
export interface Counts { total: number; pme: number; pmf: number; common: number; missing: number; trainee: number }
export const zero = (): Counts => ({ total: 0, pme: 0, pmf: 0, common: 0, missing: 0, trainee: 0 });

export function addTo(c: Counts, s: Staff) {
  if (s.designation === 'Trainee') { c.trainee++; return; }
  c.total++;
  if (s.program === 'PME') c.pme++;
  else if (s.program === 'PMF') c.pmf++;
  else c.common++;
  if (!s.designation) c.missing++;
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
    t.total += c.total; t.pme += c.pme; t.pmf += c.pmf; t.common += c.common; t.missing += c.missing; t.trainee += c.trainee;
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
