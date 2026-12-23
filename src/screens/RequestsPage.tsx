import { useMemo, useState } from 'react';
import { useAction, useApp, useKeep } from '../state';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { Icon, PageHead, ProgramChip, Stat, Tabs } from '../components/ui';
import { RequestDecision, type DecisionMode } from '../components/StaffDialogs';
import { stepIsMine } from '../data/scope';
import type { RequestKind, RequestStep, StaffRequest } from '../data/types';
import { cls, fmtDate, fmtDateTime } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';
import { canCancel, isOverdue, KIND_CHIP, KIND_LABEL, myWaitingStep, OVERDUE_DAYS, progress, requestWhat, STATUS_CHIP, STATUS_LABEL, waitingForMe } from '../lib/requests';

type View = 'mine' | 'open' | 'done';
const STEP_CHIP: Record<RequestStep['status'], string> = {
  Waiting: 'border-line text-muted', Approved: 'border-ok/40 bg-ok/10 text-ok', Rejected: 'border-danger/40 bg-danger-soft text-danger', Superseded: 'border-line text-muted line-through',
};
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

      <div className="space-y-2">
        {rows.map((r) => {
          const myStep = myWaitingStep(me, r);
          return (
            <article key={r.id} className={cls('panel p-3', myStep || (admin && r.status === 'Pending') ? 'border-warn/50' : '')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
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
                </div>
                <div className="flex flex-wrap gap-1">
                  {r.status === 'Pending' && (admin || myStep) && (
                    <>
                      <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>
                      <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>Reject</button>
                    </>
                  )}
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
      {deciding && <RequestDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
    </>
  );
}
