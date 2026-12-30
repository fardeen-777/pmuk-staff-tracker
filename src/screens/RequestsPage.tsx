import { useEffect, useMemo, useState } from 'react';
import { useAction, useApp, useKeep } from '../state';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { Icon, PageHead, ProgramChip, Stat, Tabs } from '../components/ui';
import { BulkDecision, RequestDecision, type DecisionMode } from '../components/StaffDialogs';
import { EditHistory, EditRequestDialog } from '../components/EditRequest';
import { stepIsMine } from '../data/scope';
import type { Actor, RequestKind, RequestStep, StaffRequest } from '../data/types';
import { cls, fmtDate, fmtDateTime } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';
import { canCancel, canEditRequest, isOverdue, requestEdits, KIND_CHIP, KIND_LABEL, myWaitingStep, OVERDUE_DAYS, progress, requestWhat, STATUS_CHIP, STATUS_LABEL, waitingForMe } from '../lib/requests';

type View = 'mine' | 'open' | 'done';
const STEP_CHIP: Record<RequestStep['status'], string> = {
  Waiting: 'border-line text-muted', Approved: 'border-ok/40 bg-ok/10 text-ok', Rejected: 'border-danger/40 bg-danger-soft text-danger', Superseded: 'border-line text-muted line-through',
};
/** v2.4.33: what this user may do to a request from the tick-box bar. */
const MODES: DecisionMode[] = ['approve', 'reject', 'cancel', 'undo'];
function allowed(me: Actor, r: StaffRequest, m: DecisionMode): boolean {
  const admin = me.role === 'Admin';
  if (m === 'approve' || m === 'reject') return r.status === 'Pending' && (admin || myWaitingStep(me, r));
  if (m === 'cancel') return canCancel(me, r);
  return admin && (r.status === 'Approved' || r.status === 'Scheduled');
}
const STEP_ICON: Record<RequestStep['status'], string> = { Waiting: '…', Approved: '✓', Rejected: '✕', Superseded: '–' };

/** New hires, transfers, resignations and removals: waiting for me, everything open, and finished ones. */
export function RequestsPage({ kind: initialKind }: { kind?: RequestKind }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const admin = me.role === 'Admin';
  const mine = useMemo(() => waitingForMe(me, model.requests), [me, model.requests]);
  const [view, setView] = useKeep<View>('requests.view', mine.length ? 'mine' : 'open');
  const [kind, setKind] = useKeep<RequestKind | ''>('requests.kind', initialKind ?? '');
  const [regionId, setRegion] = useKeep('requests.region', '');
  const [q, setQ] = useKeep('requests.q', '');
  const [deciding, setDeciding] = useState<{ r: StaffRequest; mode: DecisionMode } | null>(null);
  const [editing, setEditing] = useState<StaffRequest | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<{ rs: StaffRequest[]; mode: DecisionMode } | null>(null);

  const base = view === 'mine' ? mine : view === 'open' ? model.requests.filter((r) => r.status === 'Pending') : model.requests.filter((r) => r.status !== 'Pending');
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return base.filter((r) => {
      if (kind && r.kind !== kind) return false;
      if (regionId) {
        const regs = [model.allOfficeById.get(r.officeId)?.regionId, r.toOfficeId ? model.allOfficeById.get(r.toOfficeId)?.regionId : undefined];
        if (!regs.includes(regionId)) return false;
      }
      if (t && !r.staffId.includes(t) && !r.name.toLowerCase().includes(t)) return false;
      return true;
    }).sort((a, z) => (view === 'done' ? (z.decidedAt ?? z.createdAt).localeCompare(a.decidedAt ?? a.createdAt) : a.createdAt.localeCompare(z.createdAt)));
  }, [base, kind, regionId, q, view, model.allOfficeById]);

  // tick boxes: only on requests this user can act on; a changed filter or a finished action clears what is no longer shown
  const tickable = useMemo(() => rows.filter((r) => MODES.some((m) => allowed(me, r, m))), [rows, me]);
  useEffect(() => {
    setPicked((p) => {
      const ids = new Set(tickable.map((r) => r.id));
      const keep = [...p].filter((id) => ids.has(id));
      return keep.length === p.size ? p : new Set(keep);
    });
  }, [tickable]);
  const chosen = tickable.filter((r) => picked.has(r.id));
  const allPicked = tickable.length > 0 && chosen.length === tickable.length;
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const bulkLabel: Record<DecisionMode, string> = { approve: admin ? 'Validate' : 'Approve', reject: 'Reject', cancel: 'Cancel request', undo: 'Undo' };

  const open = model.requests.filter((r) => r.status === 'Pending');
  const overdue = open.filter(isOverdue);
  const exportRows = () =>
    act(() => downloadXlsx(`Requests_${fileStamp()}.xlsx`, [{
      name: 'Requests',
      headers: ['Type', 'Status', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'What', 'Started by', 'Started on', 'Validations', 'Steps', 'Decided by', 'Decided on', 'Note'],
      rows: rows.map((r) => [KIND_LABEL[r.kind], STATUS_LABEL[r.status], r.staffId, r.name, r.designation, r.program, requestWhat(r), r.createdBy, fmtDate(r.createdAt), progress(r),
        r.steps.map((st) => `${st.label}: ${st.status}${st.by ? ` (${st.by})` : ''}`).join(' | '), r.decidedBy ?? '', r.decidedAt ? fmtDate(r.decidedAt) : '', r.decisionNote]),
      textCols: [2],
    }]));

  return (
    <>
      <PageHead
        title="Requests"
        sub={admin
          ? 'Everything waiting for validation. Your validation finishes a request at any time; your own actions go straight through and show here as done, with Undo.'
          : 'New hires, transfers, resignations, leave, confirmations and removals. Approve or reject what waits for you; HO HRM gives the final validation.'}
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Waiting for you" value={mine.length} tone={mine.length ? 'danger' : 'ok'} onClick={() => setView('mine')} />
        <Stat label="Open" value={open.length} onClick={() => setView('open')} />
        <Stat label={`Over ${OVERDUE_DAYS} days old`} value={overdue.length} tone={overdue.length ? 'danger' : undefined} onClick={() => setView('open')} />
        <Stat label="Finished" value={model.requests.length - open.length} onClick={() => setView('done')} />
      </div>

      <Tabs value={view} onChange={setView} items={[
        { value: 'mine', label: <>Waiting for you <span className="num text-muted">({mine.length})</span></> },
        { value: 'open', label: <>All open <span className="num text-muted">({open.length})</span></> },
        { value: 'done', label: 'Finished' },
      ]} />

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Type">
          {(['', 'TRANSFER', 'RESIGN', 'HIRE', 'LEAVE', 'CONFIRM', 'REMOVE', 'STAFFID', 'REJOIN', 'POSTING', 'EXTEND', 'UNDO'] as const).map((k) => (
            <button key={k || 'all'} className={cls('btn btn-sm', kind === k && 'btn-primary')} onClick={() => setKind(k)}>{k ? KIND_LABEL[k] + 's' : 'All'}</button>
          ))}
        </div>
        {model.regions.length > 1 && (
          <select className="input w-auto py-1 text-sm" value={regionId} onChange={(e) => setRegion(e.target.value)} aria-label="Region">
            <option value="">All Regions</option>
            {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        )}
        <input className="input w-48 py-1 text-sm" placeholder="Staff ID or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search requests" />
      </div>

      {tickable.length > 0 && (
        <label className="mb-2 flex w-fit items-center gap-2 px-3 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={allPicked} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allPicked; }}
            onChange={() => setPicked(allPicked ? new Set() : new Set(tickable.map((r) => r.id)))} />
          {allPicked ? 'Clear all' : `Select all (${tickable.length})`}
        </label>
      )}

      <div className="space-y-2">
        {rows.map((r) => {
          const myStep = myWaitingStep(me, r);
          const canTick = tickable.includes(r);
          return (
            <article key={r.id} className={cls('panel p-3', myStep || (admin && r.status === 'Pending') ? 'border-warn/50' : '', picked.has(r.id) && 'ring-2 ring-brand/40')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                {canTick && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={picked.has(r.id)} onChange={() => toggle(r.id)} aria-label={`Select ${r.name}`} />}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cls('chip', KIND_CHIP[r.kind])}>{KIND_LABEL[r.kind]}</span>
                    <span className={cls('chip', STATUS_CHIP[r.status])}>{STATUS_LABEL[r.status]}</span>
                    {isOverdue(r) && <span className="chip bg-danger text-white">Overdue</span>}
                    <IdLink staffRef={r.staffRef} staffId={r.staffId} />
                    <PersonLink staffRef={r.staffRef} name={r.name} className="font-semibold" />
                    <span className="text-sm text-muted">{r.designation}</span> <ProgramChip p={r.program} />
                  </div>
                  <p className="mt-1 text-sm">{requestWhat(r)}</p>
                  <p className="text-xs"><OfficeLink id={r.officeId} highlight={r.staffRef} />{r.toOfficeId && <> <span className="text-muted">→</span> <OfficeLink id={r.toOfficeId} /></>}</p>
                  <p className="text-xs text-muted">Started by {r.createdBy} · {fmtDateTime(r.createdAt)}
                    {r.decidedBy && r.status !== 'Pending' && <> · {STATUS_LABEL[r.status].toLowerCase()} by {r.decidedBy}, {fmtDateTime(r.decidedAt!)}</>}
                    {r.undoneBy && <> · undone by {r.undoneBy}, {fmtDateTime(r.undoneAt!)}</>}
                    {r.decisionNote && <> · “{r.decisionNote}”</>}
                  </p>
                  {requestEdits(r).length > 0 && (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer text-warn">Edited {requestEdits(r).length === 1 ? '' : `${requestEdits(r).length} times, last `}by {requestEdits(r).at(-1)!.by}</summary>
                      <EditHistory r={r} />
                    </details>
                  )}
                </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {r.status === 'Pending' && (admin || myStep) && (
                    <>
                      <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>
                      <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>Reject</button>
                    </>
                  )}
                  {canEditRequest(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label={`Edit request for ${r.name}`}><Icon name="edit" className="h-3.5 w-3.5" /> Edit</button>}
                  {canCancel(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'cancel' })}>Cancel request</button>}
                  {admin && (r.status === 'Approved' || r.status === 'Scheduled') && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'undo' })}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
                </div>
              </div>
              <ol className="mt-2 flex flex-wrap gap-1" aria-label="Validations">
                {r.steps.map((st, i) => (
                  <li key={i} title={[st.by && `by ${st.by}`, st.at && fmtDateTime(st.at), st.note].filter(Boolean).join(' · ') || undefined}
                    className={cls('rounded-md border px-2 py-0.5 text-xs', STEP_CHIP[st.status], stepIsMine(me, st) && st.status === 'Waiting' && st.role !== 'Admin' && 'border-warn text-warn')}>
                    <span aria-hidden="true">{STEP_ICON[st.status]} </span>{st.label}
                    {st.missing && st.status === 'Waiting' && <span className="text-danger"> · nobody in this post</span>}
                    {st.status === 'Rejected' && st.note && <span>: {st.note}</span>}
                  </li>
                ))}
              </ol>
            </article>
          );
        })}
        {!rows.length && (
          <div className="panel p-8 text-center text-muted">
            {view === 'mine' ? 'Nothing waiting for you. Inbox zero: enjoy it while it lasts.' : 'No requests match these filters.'}
          </div>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="sticky bottom-3 z-30 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand/40 bg-surface px-3 py-2 shadow-xl" style={{ marginBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          <span className="text-sm"><span className="num font-semibold">{chosen.length}</span> selected</span>
          <div className="ml-auto flex flex-wrap gap-1">
            {MODES.map((m) => {
              const rs = chosen.filter((r) => allowed(me, r, m));
              if (!rs.length) return null;
              return (
                <button key={m} className={cls('btn btn-sm', m === 'approve' && 'btn-primary', m === 'cancel' && 'btn-ghost')} onClick={() => setBulk({ rs, mode: m })}
                  title={rs.length < chosen.length ? `${chosen.length - rs.length} of the selected can't be ${{ approve: 'approved', reject: 'rejected', cancel: 'cancelled', undo: 'undone' }[m]} by you and are left out` : undefined}>
                  {m === 'approve' && <Icon name="check" className="h-3.5 w-3.5" />}{m === 'undo' && <Icon name="undo" className="h-3.5 w-3.5" />} {bulkLabel[m]} ({rs.length})
                </button>
              );
            })}
            <button className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set())}>Clear</button>
          </div>
        </div>
      )}
      {deciding && <RequestDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
      {editing && <EditRequestDialog r={editing} onClose={() => setEditing(null)} />}
      {bulk && <BulkDecision rs={bulk.rs} mode={bulk.mode} onClose={() => { setBulk(null); setPicked(new Set()); }} />}
    </>
  );
}
