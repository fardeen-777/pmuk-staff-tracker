// Helpers for requests (v2.2): who is waiting, what to show on the roster, who may cancel.
import { stepIsMine } from '../data/scope';
import type { Actor, RequestKind, RequestStatus, StaffRequest } from '../data/types';
import { fmtDate } from './util';

export const KIND_LABEL: Record<RequestKind, string> = { HIRE: 'New hire', TRANSFER: 'Transfer', RESIGN: 'Resignation', REMOVE: 'Removal' };
export const KIND_CHIP: Record<RequestKind, string> = {
  HIRE: 'bg-ok/10 text-ok', TRANSFER: 'bg-pme/10 text-pme', RESIGN: 'bg-danger-soft text-danger', REMOVE: 'bg-warn-soft text-warn',
};
export const STATUS_LABEL: Record<RequestStatus, string> = {
  Pending: 'Waiting', Approved: 'Done', Rejected: 'Rejected', Cancelled: 'Cancelled', Undone: 'Undone',
};
export const STATUS_CHIP: Record<RequestStatus, string> = {
  Pending: 'bg-warn-soft text-warn', Approved: 'bg-brand-soft text-brand', Rejected: 'bg-danger-soft text-danger',
  Cancelled: 'bg-sunken text-muted', Undone: 'bg-sunken text-muted',
};

/** Requests that need something from me: HO HRM → every waiting request; others → a waiting step that is theirs. */
export function waitingForMe(me: Actor, list: StaffRequest[]): StaffRequest[] {
  return list.filter((r) => r.status === 'Pending' && (me.role === 'Admin' || r.steps.some((st) => st.status === 'Waiting' && st.role !== 'Admin' && stepIsMine(me, st))));
}
export const myWaitingStep = (me: Actor, r: StaffRequest) =>
  r.status === 'Pending' && me.role !== 'Admin' && r.steps.some((st) => st.status === 'Waiting' && st.role !== 'Admin' && stepIsMine(me, st));

/** The starter can cancel until someone else has acted; HO HRM always. */
export const canCancel = (me: Actor, r: StaffRequest) =>
  r.status === 'Pending' && (me.role === 'Admin' ||
    (r.createdByUser === me.userId && !r.steps.some((st) => (st.status === 'Approved' || st.status === 'Rejected') && st.byUser !== me.userId)));

export const OVERDUE_DAYS = 7;
export const isOverdue = (r: StaffRequest) => r.status === 'Pending' && Date.now() - new Date(r.createdAt).getTime() > OVERDUE_DAYS * 86_400_000;

/** Validations given so far, e.g. "1 of 3". */
export function progress(r: StaffRequest): string {
  const done = r.steps.filter((st) => st.status === 'Approved').length;
  return `${done} of ${r.steps.length}`;
}

/** Open transfer / resignation / removal per person (one at a time). */
export function openRequestMap(list: StaffRequest[]): Map<string, StaffRequest> {
  return new Map(list.filter((r) => r.status === 'Pending' && r.kind !== 'HIRE' && r.staffRef).map((r) => [r.staffRef!, r]));
}

/** What a waiting request looks like in the roster's remarks. */
export function requestRemark(r: StaffRequest): string {
  switch (r.kind) {
    case 'TRANSFER': return `Transfer to ${r.toOfficeName} requested ${fmtDate(r.createdAt)} · ${progress(r)} validations`;
    case 'RESIGN': return `Resignation applied on ${fmtDate(r.payload.appliedOn)} · ${progress(r)} validations`;
    case 'REMOVE': return `Removal requested (${r.payload.reason}) · waiting for HO HRM`;
    default: return `New hire waiting for HO HRM`;
  }
}

/** One line: what the request does. */
export function requestWhat(r: StaffRequest): string {
  switch (r.kind) {
    case 'TRANSFER': return `${r.officeName} → ${r.toOfficeName}${r.payload.toDesignation && r.payload.toDesignation !== r.payload.fromDesignation ? ` as ${r.payload.toDesignation}` : ''} · effective ${fmtDate(r.payload.effectiveDate)}`;
    case 'RESIGN': return `${r.officeName} · applied ${fmtDate(r.payload.appliedOn)}${r.payload.effectiveOn ? ` · leaves ${fmtDate(r.payload.effectiveOn)}` : ''} · ${r.payload.reason ?? ''}`;
    case 'REMOVE': return `${r.officeName} · ${r.payload.reason}${r.payload.note ? ` — ${r.payload.note}` : ''} · effective ${fmtDate(r.payload.date)}`;
    default: return `${r.officeName} · ${r.designation}${r.payload.duplicateAt ? ` · Staff ID already at ${r.payload.duplicateAt}` : ''}`;
  }
}
