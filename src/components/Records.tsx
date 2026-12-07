// v2.4 records: every tab (Transfers, Resignations, Leave, Probations) shows everything that happened, with a status filter.
// Done = went through; Waiting = still being validated; Rejected / Cancelled (HO only); Undone = HO HRM reversed it.
import { useState } from 'react';
import { useApp } from '../state';
import { Icon } from './ui';
import { RequestDecision, type DecisionMode } from './StaffDialogs';
import { IdLink, OfficeLink, PersonLink } from './Links';
import { isHeadOffice } from '../data/scope';
import type { RequestKind, StaffRequest } from '../data/types';
import { canCancel, myWaitingStep, progress, requestWhat, STATUS_CHIP, STATUS_LABEL } from '../lib/requests';
import { cls, fmtDate, fmtDateTime } from '../lib/util';

export type RecStatus = 'Done' | 'Scheduled' | 'Waiting' | 'Rejected' | 'Cancelled' | 'Undone';
const ORDER: RecStatus[] = ['Done', 'Scheduled', 'Waiting', 'Rejected', 'Cancelled', 'Undone'];
export const REQ_STATUS: Record<Exclude<RecStatus, 'Done'>, StaffRequest['status']> = { Scheduled: 'Scheduled', Waiting: 'Pending', Rejected: 'Rejected', Cancelled: 'Cancelled', Undone: 'Undone' };

/** Segmented status filter. Rejected and Cancelled show for HO HRM and HO Users only. */
export function StatusFilter({ value, onChange, counts }: { value: RecStatus; onChange: (v: RecStatus) => void; counts: Partial<Record<RecStatus, number>> }) {
  const { model } = useApp();
  const wide = isHeadOffice(model.me);
  const shown = ORDER.filter((s) => (wide || (s !== 'Rejected' && s !== 'Cancelled')) && (s !== 'Scheduled' || counts.Scheduled !== undefined));
  return (
    <div className="mb-3 flex flex-wrap items-center gap-1" role="group" aria-label="Status">
      <span className="mr-1 text-xs font-medium uppercase tracking-wide text-muted">Status</span>
      {shown.map((s) => (
        <button key={s} className={cls('btn btn-sm', value === s && 'btn-primary')} aria-pressed={value === s} onClick={() => onChange(s)}>
          {s} <span className={cls('num', value === s ? 'opacity-80' : 'text-muted')}>{counts[s] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}

/** Requests of some kinds with one status, newest first. */
export function requestsWith(list: StaffRequest[], kinds: RequestKind[], st: Exclude<RecStatus, 'Done'>): StaffRequest[] {
  return list.filter((r) => kinds.includes(r.kind) && r.status === REQ_STATUS[st]).sort((a, z) => (z.decidedAt ?? z.createdAt).localeCompare(a.decidedAt ?? a.createdAt));
}
export const countRequests = (list: StaffRequest[], kinds: RequestKind[]) => {
  const c: Partial<Record<RecStatus, number>> = {};
  for (const st of ['Scheduled', 'Waiting', 'Rejected', 'Cancelled', 'Undone'] as const) c[st] = requestsWith(list, kinds, st).length;
  if (!kinds.some((k) => k === 'TRANSFER' || k === 'RESIGN')) delete c.Scheduled; // only transfers and resignations can be scheduled
  return c;
};

/** Table of requests (Waiting / Rejected / Cancelled / Undone, or Done for kinds without a record table). Actions sit in the first column. */
export function RequestRecords({ list, empty, showKind }: { list: StaffRequest[]; empty: string; showKind?: boolean }) {
  const { model, nav } = useApp();
  const me = model.me;
  const admin = me.role === 'Admin';
  const [deciding, setDeciding] = useState<{ r: StaffRequest; mode: DecisionMode } | null>(null);
  const acts = (r: StaffRequest) => (
    <div className="flex flex-nowrap gap-1">
      {r.status === 'Pending' && (admin || myWaitingStep(me, r)) && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>}
      {r.status === 'Pending' && (admin || myWaitingStep(me, r)) && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>{r.kind === 'CONFIRM' ? 'No' : 'Reject'}</button>}
      {r.status === 'Pending' && !admin && canCancel(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'cancel' })}>Cancel</button>}
      {(r.status === 'Approved' || r.status === 'Scheduled') && admin && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'undo' })} aria-label={`Undo for ${r.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
    </div>
  );
  const anyActs = list.some((r) => (r.status === 'Pending') || ((r.status === 'Approved' || r.status === 'Scheduled') && admin));
  return (
    <>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr>{anyActs && <th className="w-px" />}<th>Status</th>{showKind && <th>What</th>}<th>Staff ID</th><th>Name</th><th>Details</th><th>Started by</th><th>Decided</th></tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id}>
                {anyActs && <td className="whitespace-nowrap">{acts(r)}</td>}
                <td className="whitespace-nowrap"><span className={cls('chip', STATUS_CHIP[r.status])}>{STATUS_LABEL[r.status]}</span>{r.status === 'Pending' && <div className="text-xs text-muted">{progress(r)} validations</div>}</td>
                {showKind && <td className="whitespace-nowrap">{r.kind === 'REMOVE' ? 'Removal' : r.kind === 'RESIGN' ? 'Resignation' : r.kind}</td>}
                <td className="whitespace-nowrap"><IdLink staffRef={r.staffRef} staffId={r.staffId} /></td>
                <td className="min-w-[9rem]"><PersonLink staffRef={r.staffRef} name={r.name} /><div className="text-xs font-normal text-muted">{r.designation}</div></td>
                <td className="min-w-[14rem] text-[13px]">{requestWhat(r)}
                  <div className="text-xs"><OfficeLink id={r.officeId} highlight={r.staffRef} />{r.toOfficeId && <> <span className="text-muted">→</span> <OfficeLink id={r.toOfficeId} /></>}</div></td>
                <td className="whitespace-nowrap text-muted">{r.createdBy}<div className="text-xs">{fmtDateTime(r.createdAt)}</div></td>
                <td className="min-w-[9rem] text-muted">
                  {r.status === 'Undone' ? <>{r.undoneBy}<div className="text-xs">{fmtDate(r.undoneAt)}</div></>
                    : r.decidedBy ? <>{r.decidedBy}<div className="text-xs">{fmtDate(r.decidedAt)}</div></> : r.status === 'Pending' ? <button className="link text-xs" onClick={() => nav({ page: 'requests' })}>In Requests</button> : '—'}
                  {r.decisionNote && <div className="max-w-[14rem] text-xs italic">“{r.decisionNote}”</div>}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="py-8 text-center text-muted">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {deciding && <RequestDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
    </>
  );
}
