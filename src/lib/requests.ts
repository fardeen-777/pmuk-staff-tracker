// Helpers for requests (v2.2): who is waiting, what to show on the roster, who may cancel.
import { stepIsMine } from '../data/scope';
import type { Actor, RequestKind, RequestStatus, Staff, StaffRequest } from '../data/types';
import { fmtDate, todayYmd } from './util';

export const KIND_LABEL: Record<RequestKind, string> = {
  HIRE: 'New hire', TRANSFER: 'Transfer', RESIGN: 'Resignation', REMOVE: 'Removal', LEAVE: 'Leave', CONFIRM: 'Confirmation', STAFFID: 'Staff ID change', REJOIN: 'Rejoin',
  POSTING: 'Final posting', EXTEND: 'Training extension', UNDO: 'Restore',
};
export const KIND_CHIP: Record<RequestKind, string> = {
  HIRE: 'bg-ok/10 text-ok', TRANSFER: 'bg-pme/10 text-pme', RESIGN: 'bg-danger-soft text-danger', REMOVE: 'bg-warn-soft text-warn',
  LEAVE: 'bg-sunken text-ink', CONFIRM: 'bg-brand-soft text-brand', STAFFID: 'bg-warn-soft text-warn', REJOIN: 'bg-ok/10 text-ok',
  POSTING: 'bg-ok/10 text-ok', EXTEND: 'bg-warn-soft text-warn', UNDO: 'bg-danger-soft text-danger',
};
export const STATUS_LABEL: Record<RequestStatus, string> = {
  Pending: 'Waiting', Scheduled: 'Scheduled', Approved: 'Done', Rejected: 'Rejected', Cancelled: 'Cancelled', Undone: 'Undone',
};
export const STATUS_CHIP: Record<RequestStatus, string> = {
  Pending: 'bg-warn-soft text-warn', Scheduled: 'bg-pme/10 text-pme', Approved: 'bg-brand-soft text-brand', Rejected: 'bg-danger-soft text-danger',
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

/** v2.4.36: edit a waiting or scheduled request — HO HRM, the starter, or anyone with a step in its chain. */
export const canEditRequest = (me: Actor, r: StaffRequest) =>
  (r.status === 'Pending' || r.status === 'Scheduled') && r.kind !== 'CONFIRM' && r.kind !== 'UNDO' &&
  (me.role === 'Admin' || r.createdByUser === me.userId || r.steps.some((st) => st.role !== 'Admin' && stepIsMine(me, st)));

export type RequestEdit = { by: string; byUser?: string; at: string; changes: { field: string; from: string; to: string }[] };
export const requestEdits = (r: StaffRequest): RequestEdit[] => ((r.payload as unknown as { edits?: RequestEdit[] }).edits ?? []);

export const OVERDUE_DAYS = 7;
export const isOverdue = (r: StaffRequest) => r.status === 'Pending' && Date.now() - new Date(r.createdAt).getTime() > OVERDUE_DAYS * 86_400_000;

/** Validations given so far, e.g. "1 of 3". */
export function progress(r: StaffRequest): string {
  const done = r.steps.filter((st) => st.status === 'Approved').length;
  return `${done} of ${r.steps.length}`;
}

/** Open transfer / resignation / removal per person (one at a time; the buttons hide while one is open). */
export function openRequestMap(list: StaffRequest[]): Map<string, StaffRequest> {
  return new Map(list.filter((r) => (r.status === 'Pending' || r.status === 'Scheduled') && (r.kind === 'TRANSFER' || r.kind === 'RESIGN' || r.kind === 'REMOVE' || r.kind === 'POSTING' || r.kind === 'UNDO') && r.staffRef).map((r) => [r.staffRef!, r]));
}
/** Waiting requests of one kind per person (leave, confirmation). */
export function pendingByStaff(list: StaffRequest[], kind: RequestKind): Map<string, StaffRequest> {
  return new Map(list.filter((r) => r.status === 'Pending' && r.kind === kind && r.staffRef).map((r) => [r.staffRef!, r]));
}

/** "On probation until …" (or "deadline exceeded") while someone is on probation; '' otherwise. */
export function probationRemark(s: Staff): string {
  if (s.employment === 'Trainee') {
    if (!s.trainingEnd) return 'In training';
    return s.trainingEnd < todayYmd() ? `In training — ended ${fmtDate(s.trainingEnd)}, not confirmed yet` : `In training until ${fmtDate(s.trainingEnd)}`;
  }
  if (s.employment === 'Contractual') return s.contractEnd ? `Contract until ${fmtDate(s.contractEnd)}` : 'Contractual';
  if (s.employment !== 'Probation') return '';
  if (!s.probationEnd) return 'On probation';
  return s.probationEnd < todayYmd() ? `On probation — deadline exceeded (ended ${fmtDate(s.probationEnd)})` : `On probation until ${fmtDate(s.probationEnd)}`;
}

/** What a waiting request looks like in the roster's remarks. */
export function requestRemark(r: StaffRequest): string {
  if (r.status === 'Scheduled' && r.kind === 'POSTING') return `Final posting to ${r.toOfficeName ?? r.officeName} as ${r.payload.toDesignation} on ${fmtDate(r.payload.effectiveDate)} (scheduled)`;
  if (r.status === 'Scheduled') return r.kind === 'TRANSFER' ? `Transfer to ${r.toOfficeName} on ${fmtDate(r.payload.effectiveDate)} (validated, scheduled)` : `Resigned · last working day ${fmtDate(r.payload.effectiveOn)} (validated, scheduled)`;
  switch (r.kind) {
    case 'STAFFID': return `Staff ID change to ${r.payload.to} · waiting for HO HRM`;
    case 'TRANSFER': return `Transfer to ${r.toOfficeName} applied ${fmtDate(r.payload.appliedOn || r.createdAt)} · ${progress(r)} validations`;
    case 'RESIGN': return `${r.payload.appliedOn ? `Resignation applied on ${fmtDate(r.payload.appliedOn)}` : 'Resignation recorded'} · ${progress(r)} validations`;
    case 'REMOVE': return `Removal requested (${r.payload.reason}) · waiting for HO HRM`;
    case 'LEAVE': return `Leave pending: ${fmtDate(r.payload.from)} – ${fmtDate(r.payload.to)} (${r.payload.type}) · waiting for HR&Admin`;
    case 'CONFIRM': return `Confirmation open · ${progress(r)} validations`;
    case 'POSTING': return `Final posting to ${r.toOfficeName ?? r.officeName} as ${r.payload.toDesignation} · ${progress(r)} validations`;
    case 'UNDO': return `Restore to trainee requested · waiting for HO HRM`;
    case 'EXTEND': return `Training extension (${r.payload.months} month${Number(r.payload.months) === 1 ? '' : 's'}) · ${progress(r)} validations`;
    default: return `New hire · ${progress(r)} validations`;
  }
}

/** One line: what the request does. */
/** v2.4.6: "Temporary · Personal — note" for a resignation. */
export function resignReason(r: StaffRequest): string {
  const t = r.payload.resignType === 'Temporary' ? 'Temporary · ' : '';
  const k = r.payload.reasonType || 'Other';
  return t + k + (r.payload.reason ? ` — ${r.payload.reason}` : '');
}

export function requestWhat(r: StaffRequest): string {
  switch (r.kind) {
    case 'TRANSFER': return `${r.officeName} → ${r.toOfficeName}${r.payload.toDesignation && r.payload.toDesignation !== r.payload.fromDesignation ? ` as ${r.payload.toDesignation}` : ''} · ${r.status === 'Approved' ? 'effective' : r.status === 'Scheduled' ? 'takes effect' : r.payload.effectiveDate ? 'suggested' : 'applied'} ${fmtDate(r.status === 'Approved' || r.payload.effectiveDate ? r.payload.effectiveDate : r.payload.appliedOn)}`;
    case 'STAFFID': return `${r.officeName} · Staff ID ${r.payload.from} → ${r.payload.to}`;
    case 'REJOIN': return `${r.toOfficeName ? `${r.officeName} → ${r.toOfficeName}` : r.officeName}${r.payload.designation && r.payload.designation !== r.designation ? ` as ${r.payload.designation}` : ''} · rejoins ${fmtDate(r.payload.date)}`;
    case 'RESIGN': return `${r.officeName}${r.payload.appliedOn ? ` · applied ${fmtDate(r.payload.appliedOn)}` : ''}${r.payload.effectiveOn ? ` · ${r.status === 'Scheduled' ? 'takes effect' : 'leaves'} ${fmtDate(r.payload.effectiveOn)}` : r.payload.suggestedOn ? ` · suggested last day ${fmtDate(r.payload.suggestedOn)}` : ''} · ${resignReason(r)}`;
    case 'REMOVE': return `${r.officeName} · ${r.payload.reason}${r.payload.note ? ` — ${r.payload.note}` : ''} · effective ${fmtDate(r.payload.date)}`;
    case 'LEAVE': return `${r.officeName} · ${r.payload.type} (${r.payload.category}) · ${fmtDate(r.payload.from)} – ${fmtDate(r.payload.to)}${r.payload.id ? ' · change to existing leave' : ''}${r.payload.note ? ` · ${r.payload.note}` : ''}`;
    case 'POSTING': return `${postingMove(r)} as ${r.payload.toDesignation}${r.payload.toProgram ? ` (${r.payload.toProgram})` : ''} · ${r.status === 'Scheduled' ? 'takes effect' : 'effective'} ${fmtDate(r.payload.effectiveDate)}${r.payload.note ? ` · ${r.payload.note}` : ''}`;
    case 'UNDO': return `${r.officeName} · undo: ${r.payload.targetText ?? ''}${r.payload.note ? ` · ${r.payload.note}` : ''}`;
    case 'EXTEND': return `${r.officeName} · training ends ${fmtDate(r.payload.oldEnd)} → ${fmtDate(r.payload.newEnd)} (+${r.payload.months} month${Number(r.payload.months) === 1 ? '' : 's'}) · ${r.payload.reason}`;
    case 'CONFIRM': return `${r.officeName} · ${r.payload.training ? 'training' : 'probation'} ends ${fmtDate(r.payload.probationEnd)}${r.payload.newDesignation ? ` · confirmed as ${r.payload.newDesignation}${r.payload.newProgram ? ` (${r.payload.newProgram})` : ''}` : ` · form due ${fmtDate(r.payload.formDue)}`}`;
    default: return `${r.officeName} · ${r.designation}${r.payload.duplicateAt ? ` · Staff ID already at ${r.payload.duplicateAt}` : ''}`;
  }
}

/** v2.4.22: "Tekerhat → Kashiani" for a final posting, or "at Tekerhat" when the trainee stays. */
export function postingMove(r: StaffRequest): string {
  return r.toOfficeName && r.toOfficeName !== r.officeName ? `${r.officeName} → ${r.toOfficeName}` : `at ${r.officeName}`;
}
/** v2.4.22: approved training extensions per person (for the "Extended ×N" tag). */
export function extensionCounts(list: StaffRequest[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of list) if (r.kind === 'EXTEND' && r.status === 'Approved' && r.staffRef) m.set(r.staffRef, (m.get(r.staffRef) ?? 0) + 1);
  return m;
}
