import type { Leave, Resignation, Staff, Transfer } from '../data/types';
import { daysSince, fmtDate, todayYmd } from './util';

export type LeaveStatus = 'On leave now' | 'Upcoming' | 'Finished' | 'Cancelled';

export function leaveStatus(l: Leave, today = todayYmd()): LeaveStatus {
  if (l.cancelled) return 'Cancelled';
  if (l.to < today) return 'Finished';
  if (l.from > today) return 'Upcoming';
  return 'On leave now';
}

export function leaveDays(l: Pick<Leave, 'from' | 'to'>): number {
  return Math.round((Date.parse(l.to + 'T00:00:00Z') - Date.parse(l.from + 'T00:00:00Z')) / 86400000) + 1;
}

export const leaveText = (l: Pick<Leave, 'from' | 'to'>) => `On leave from ${fmtDate(l.from)} to ${fmtDate(l.to)}`;

/** Current leave, else the next upcoming one, per staff record. */
export function activeLeaveMap(leaves: Leave[], today = todayYmd()): Map<string, Leave> {
  const m = new Map<string, Leave>();
  for (const l of leaves) {
    if (l.cancelled || l.to < today) continue;
    const cur = m.get(l.staffRef);
    if (!cur || l.from < cur.from) m.set(l.staffRef, l);
  }
  return m;
}

/** Latest transfer into each person's current office, if within `days`. */
export function recentTransferIn(transfers: Transfer[], staff: Staff[], days = 60): Map<string, Transfer> {
  const cur = new Map(staff.map((s) => [s.id, s.officeId]));
  const m = new Map<string, Transfer>();
  for (const t of transfers) {
    if (cur.get(t.staffRef) !== t.toOfficeId) continue;
    const d = daysSince(t.effectiveDate);
    if (d === null || d > days || d < -365) continue;
    const prev = m.get(t.staffRef);
    if (!prev || t.effectiveDate > prev.effectiveDate) m.set(t.staffRef, t);
  }
  return m;
}

export const resignText = (r: Pick<Resignation, 'appliedOn'>) => `Resignation applied on ${fmtDate(r.appliedOn)}`;

/** Resignations still waiting for HO HRM, per staff record. */
export function pendingResignMap(list: Resignation[]): Map<string, Resignation> {
  return new Map(list.filter((r) => r.status === 'Pending').map((r) => [r.staffRef, r]));
}

/** Remarks as shown and exported: pending resignation, the leave line (if any) and the free-text remarks. */
export function remarksWithLeave(s: Staff, leave: Leave | undefined, resign?: Resignation): string {
  const parts: string[] = [];
  if (resign) parts.push(resignText(resign));
  if (leave) parts.push(`${leaveText(leave)} (${leave.category}, ${leave.type})`);
  if (s.remarks) parts.push(s.remarks);
  return parts.join(' · ');
}
