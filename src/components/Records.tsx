// v2.4 records: every tab (Transfers, Resignations, Leave, Probations) shows everything that happened, with a status filter.
// Done = went through; Waiting = still being validated; Rejected / Cancelled (HO only); Undone = HO HRM reversed it.
import { useState } from 'react';
import * as store from '../data/store';
import { useAction } from '../state';
import { Field, Modal, Notice } from './ui';
import { canDeleteRecords, type DeletedKind, type DeletedRec, type Leave, type Staff, type Transfer } from '../data/types';
import { useApp } from '../state';
import { Icon } from './ui';
import { RequestDecision, type DecisionMode } from './StaffDialogs';
import { EditRequestDialog } from './EditRequest';
import { IdLink, OfficeLink, PersonLink } from './Links';
import { isHeadOffice } from '../data/scope';
import type { RequestKind, StaffRequest } from '../data/types';
import { canCancel, canEditRequest, KIND_LABEL, myWaitingStep, progress, requestWhat, STATUS_CHIP, STATUS_LABEL } from '../lib/requests';
import { cls, fmtDate, fmtDateTime } from '../lib/util';

export type RecStatus = 'Done' | 'Scheduled' | 'Waiting' | 'Rejected' | 'Cancelled' | 'Undone' | 'Deleted';
const ORDER: RecStatus[] = ['Done', 'Scheduled', 'Waiting', 'Rejected', 'Cancelled', 'Undone', 'Deleted'];
export const REQ_STATUS: Record<Exclude<RecStatus, 'Done' | 'Deleted'>, StaffRequest['status']> = { Scheduled: 'Scheduled', Waiting: 'Pending', Rejected: 'Rejected', Cancelled: 'Cancelled', Undone: 'Undone' };

/** Segmented status filter. Rejected and Cancelled show for HO HRM and HO Users only. */
export function StatusFilter({ value, onChange, counts }: { value: RecStatus; onChange: (v: RecStatus) => void; counts: Partial<Record<RecStatus, number>> }) {
  const { model } = useApp();
  const wide = isHeadOffice(model.me);
  const shown = ORDER.filter((s) => (wide || (s !== 'Rejected' && s !== 'Cancelled')) && (s !== 'Scheduled' || counts.Scheduled !== undefined) && (s !== 'Deleted' || counts.Deleted !== undefined));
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
  if (st === 'Deleted') return [];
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
  const [editing, setEditing] = useState<StaffRequest | null>(null);
  const acts = (r: StaffRequest) => (
    <div className="flex flex-nowrap gap-1">
      {r.status === 'Pending' && (admin || myWaitingStep(me, r)) && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>}
      {r.status === 'Pending' && (admin || myWaitingStep(me, r)) && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>{r.kind === 'CONFIRM' ? 'No' : 'Reject'}</button>}
      {canEditRequest(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label={`Edit request for ${r.name}`}><Icon name="edit" className="h-3.5 w-3.5" /> Edit</button>}
      {r.status === 'Pending' && !admin && canCancel(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'cancel' })}>Cancel</button>}
      {(r.status === 'Approved' || r.status === 'Scheduled') && admin && r.kind !== 'UNDO' && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'undo' })} aria-label={`Undo for ${r.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
      {canDel && r.status !== 'Pending' && r.status !== 'Scheduled' && <DeleteRecordButton kind="REQUEST" refId={r.id} what={`${KIND_LABEL[r.kind].toLowerCase()} record of ${r.name}`} />}
    </div>
  );
  const canDel = canDeleteRecords(me);
  const anyActs = list.some((r) => (r.status === 'Pending') || ((r.status === 'Approved' || r.status === 'Scheduled') && admin) || (canDel && r.status !== 'Scheduled'));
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
      {editing && <EditRequestDialog r={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

// ------------------------------------------------------------------ v2.4.24 delete (hide) / restore records
/** Count for the "Deleted" filter button, or undefined (button hidden) for people who may not delete. */
export function deletedCount(model: { me: { role: string }; deleted?: DeletedRec[] }, match: (d: DeletedRec) => boolean): number | undefined {
  return canDeleteRecords(model.me as never) ? (model.deleted ?? []).filter(match).length : undefined;
}

/** Trash button + confirm box. Only removes the record from the lists; staff stay as they are. Recoverable under "Deleted". */
export function DeleteRecordButton({ kind, refId, what }: { kind: DeletedKind; refId: string; what: string }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className="btn btn-sm text-danger" onClick={(e) => { e.stopPropagation(); setOpen(true); }} aria-label={`Delete ${what}`} title="Delete this record"><Icon name="trash" className="h-3.5 w-3.5" /></button>
      {open && (
        <Modal title="Delete record" onClose={() => setOpen(false)}
          footer={<><button className="btn" onClick={() => setOpen(false)}>Back</button>
            <button className="btn btn-danger" disabled={busy} onClick={async () => { setBusy(true); const ok = await act(() => store.deleteRecord(kind, refId, note.trim()), 'Record deleted. You can restore it under “Deleted”.'); setBusy(false); if (ok) setOpen(false); }}>Delete</button></>}>
          <div className="space-y-3 text-sm" onClick={(e) => e.stopPropagation()}>
            <p>Delete the {what}?</p>
            <Notice kind="info">Only the record goes. The person stays as they are now (use Undo first if you want it reversed). Nobody else sees it any more; you can restore it from the “Deleted” filter.</Notice>
            <Field label="Why? (optional)" htmlFor="del-note"><input id="del-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Duplicate entry" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}

/** The deleted records of one page, with Restore. */
export function DeletedList({ match }: { match: (d: DeletedRec) => boolean }) {
  const { model } = useApp();
  const act = useAction();
  const list = (model.deleted ?? []).filter(match);
  const h = model.hidden ?? { requests: [], transfers: [], leaves: [] };
  const describe = (d: DeletedRec): { id?: string; ref?: string | null; name: string; what: string } => {
    if (d.kind === 'REQUEST') { const r = h.requests.find((x) => x.id === d.ref); return r ? { id: r.staffId, ref: r.staffRef, name: r.name, what: `${KIND_LABEL[r.kind]} · ${STATUS_LABEL[r.status]} · ${requestWhat(r)}` } : { name: '—', what: 'Request' }; }
    if (d.kind === 'TRANSFER') { const t: Transfer | undefined = h.transfers.find((x) => x.id === d.ref); return t ? { id: t.staffId, ref: t.staffRef, name: t.name, what: `Transfer ${t.fromOfficeName} → ${t.toOfficeName} · ${fmtDate(t.effectiveDate)}` } : { name: '—', what: 'Transfer' }; }
    if (d.kind === 'LEAVE') { const l: Leave | undefined = h.leaves.find((x) => x.id === d.ref); return l ? { id: l.staffId, ref: l.staffRef, name: l.name, what: `Leave ${fmtDate(l.from)} – ${fmtDate(l.to)} · ${l.type}` } : { name: '—', what: 'Leave' }; }
    const s: Staff | undefined = model.staff.find((x) => x.id === d.ref);
    return s ? { id: s.staffId, ref: s.id, name: s.name, what: `Left ${s.removedOn ? fmtDate(s.removedOn) : ''} · ${s.removedReason ?? ''}` } : { name: '—', what: 'Leaver' };
  };
  return (
    <div className="panel tbl-wrap max-h-[70vh]">
      <table className="tbl">
        <thead><tr><th className="w-px" /><th>Staff ID</th><th>Name</th><th>Record</th><th>Deleted by</th><th>Why</th></tr></thead>
        <tbody>
          {list.map((d) => {
            const x = describe(d);
            return (
              <tr key={d.kind + d.ref}>
                <td><button className="btn btn-sm" onClick={() => act(() => store.restoreRecord(d.kind, d.ref), 'Record restored.')}><Icon name="undo" className="h-3.5 w-3.5" /> Restore</button></td>
                <td className="whitespace-nowrap">{x.id ? <IdLink staffRef={x.ref ?? null} staffId={x.id} /> : '—'}</td>
                <td className="min-w-[9rem]">{x.ref ? <PersonLink staffRef={x.ref} name={x.name} /> : x.name}</td>
                <td className="min-w-[16rem] text-[13px]">{x.what}</td>
                <td className="whitespace-nowrap text-muted">{d.by}<div className="text-xs">{fmtDateTime(d.at)}</div></td>
                <td className="min-w-[8rem] text-muted">{d.note || '—'}</td>
              </tr>
            );
          })}
          {!list.length && <tr><td colSpan={6} className="py-8 text-center text-muted">No deleted records here.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
