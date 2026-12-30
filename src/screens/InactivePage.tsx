// v2.4.6 Inactive staff: people who are not counted in total staff.
//   Trainees          — working, on probation, not counted until confirmed with a designation (v2.4)
//   Temporary resigns — off the roster for now, can rejoin (v2.4.6)
// HO HRM and HO Users see everyone; field managers (BM / AM / RM / HR&Admin) see their own people in full and the country as totals.
import { useMemo, useState } from 'react';
import { useAction, useApp, useKeep } from '../state';
import * as store from '../data/store';
import { Field, Icon, Modal, Notice, PageHead, Stat, Tabs } from '../components/ui';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { RejoinDialog, RequestDecision } from '../components/StaffDialogs';
import { canStartRoster, isHeadOffice } from '../data/scope';
import { RemoveDialog } from './OfficePage';
import { isTrainee } from '../data/designations';
import { isGeneralHo, isOnHold, type Staff, type StaffRequest } from '../data/types';
import { AddTraineeDialog, ExtendDialog, PostingDialog } from '../components/TraineeDialogs';
import { canStartHire } from '../data/scope';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { extensionCounts, probationRemark } from '../lib/requests';
import { downloadXlsx, fileStamp } from '../lib/excel';

type Kind = 'trainees' | 'temp';
type Tab = Kind | 'posted';

export function InactivePage({ initial }: { initial?: Tab }) {
  const { model, nav } = useApp();
  const tab: Tab = initial ?? 'trainees';
  const setTab = (t: Tab) => nav({ page: 'inactive', tab: t });
  // v2.4.30: Add new trainee — anyone who may start a new hire at some branch (HO HRM, Hiring admin, HR&Admin)
  const [adding, setAdding] = useState(false);
  const canAddTrainee = useMemo(() => [...model.allOfficeById.values()].some((o) => o.type === 'Branch' && canStartHire(model.me, o)), [model.allOfficeById, model.me]);
  const posted = model.requests.filter((r) => r.kind === 'POSTING' && (r.status === 'Approved' || r.status === 'Scheduled')).length;
  const trainees = model.staff.filter((s) => s.status === 'Active' && isTrainee(s)).length;
  const temps = model.staff.filter((s) => s.status === 'Removed' && isOnHold(s)).length;
  return (
    <>
      <PageHead title="Inactive staff" sub="People who are not counted in total staff: trainees until they are confirmed, and staff who resigned temporarily or are suspended, until they rejoin."
        actions={canAddTrainee && tab === 'trainees' ? <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" /> Add new trainee</button> : undefined} />
      {adding && <AddTraineeDialog onClose={() => setAdding(false)} />}
      <Tabs value={tab} onChange={setTab} items={[
        { value: 'trainees', label: <>Trainees <span className="num text-muted">({trainees})</span></> },
        { value: 'posted', label: <>Posted <span className="num text-muted">({posted})</span></> },
        { value: 'temp', label: <>Temporary resigns & suspended <span className="num text-muted">({temps})</span></> },
      ]} />
      {tab === 'posted' ? <PostedList /> : <InactiveList key={tab} kind={tab} />}
    </>
  );
}

function InactiveList({ kind }: { kind: Kind }) {
  const { model } = useApp();
  const act = useAction();
  const wide = isHeadOffice(model.me);
  const me = model.me;
  const [f, setF] = useKeep(`inactive.${kind}.f`, { q: '', regionId: '', areaId: '' });
  const [rejoining, setRejoining] = useState<Staff | null>(null);
  // v2.4.22: trainee actions — Admin and General HO users
  const [posting, setPosting] = useState<Staff | null>(null);
  const [extending, setExtending] = useState<Staff | null>(null);
  const canTrainee = kind === 'trainees' && (me.role === 'Admin' || (me.role === 'HO' && isGeneralHo(me.hoRoles)));
  // v2.4.37: Delete a trainee (same as Remove on the office page: HO HRM at once, others wait for HO HRM)
  const [deleting, setDeleting] = useState<Staff | null>(null);
  const canDel = (s: Staff) => { const o = model.allOfficeById.get(s.officeId); return kind === 'trainees' && !!o && canStartRoster(me, o) && s.id !== me.staffRef; };
  const removalWaiting = useMemo(() => new Set(model.requests.filter((r) => r.kind === 'REMOVE' && r.status === 'Pending' && r.staffRef).map((r) => r.staffRef!)), [model.requests]);
  const extCount = useMemo(() => extensionCounts(model.requests), [model.requests]);
  const openBy = useMemo(() => {
    const m = new Map<string, { posting?: typeof model.requests[number]; extend?: boolean; confirm?: boolean }>();
    for (const r of model.requests) {
      if (!r.staffRef || (r.status !== 'Pending' && r.status !== 'Scheduled')) continue;
      const e = m.get(r.staffRef) ?? {};
      if (r.kind === 'POSTING') e.posting = r; else if (r.kind === 'EXTEND' && r.status === 'Pending') e.extend = true; else if (r.kind === 'CONFIRM' && r.status === 'Pending') e.confirm = true;
      m.set(r.staffRef, e);
    }
    return m;
  }, [model.requests]);
  const complete = (s: Staff) => act(() => store.startConfirmation(s.id), `Confirmation opened for ${s.name}. The office head and the Confirmation admin are told.`);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const temp = kind === 'temp';
  const noun = temp ? 'temporarily resigned or suspended' : 'trainee';

  const actCol = canTrainee || (kind === 'trainees' && model.staff.some((s) => s.status === 'Active' && isTrainee(s) && canDel(s)));
  const mine = useMemo(() => model.staff.filter((s) => temp ? s.status === 'Removed' && isOnHold(s) : s.status === 'Active' && isTrainee(s)), [model.staff, temp]);
  const officeOf = (s: Staff) => model.allOfficeById.get(s.officeId);
  const regionName = (id?: string | null) => (id ? model.regionById.get(id)?.name.replace(/ Region$/, '') ?? '' : '');
  const areaName = (id?: string | null) => (id ? model.areaById.get(id)?.name ?? '' : '');
  const canRejoin = (s: Staff) => me.role === 'Admin' || me.role === 'HO' || (me.role === 'HRA' && (!me.regionId || me.regionId === officeOf(s)?.regionId));

  // country totals per Region name (from the database; in the demo, from what this login can see)
  const totals = useMemo(() => {
    const t: Record<string, number> = { ...(temp ? model.tempResignTotals : model.traineeTotals) };
    if (!Object.keys(t).length) for (const s of mine) { const r = model.regionById.get(officeOf(s)?.regionId ?? '')?.name; if (r) t[r] = (t[r] ?? 0) + 1; }
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.traineeTotals, model.tempResignTotals, mine, temp]);
  const country = Object.values(totals).reduce((a, n) => a + n, 0);
  const allRegions = [...new Set([...Object.keys(totals), ...model.regions.map((r) => r.name)])].sort((a, z) => a.localeCompare(z));
  const short = (n: string) => n.replace(/ Region$/, '');

  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return mine.filter((s) => {
      const o = officeOf(s);
      if (f.regionId && o?.regionId !== f.regionId) return false;
      if (f.areaId && o?.areaId !== f.areaId) return false;
      if (q && !s.staffId.includes(q) && !s.name.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, z) => temp ? (z.removedOn ?? '').localeCompare(a.removedOn ?? '') || a.name.localeCompare(z.name)
      : (a.trainingEnd ?? '9').localeCompare(z.trainingEnd ?? '9') || a.name.localeCompare(z.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, f, model.allOfficeById, temp]);
  const overdue = temp ? 0 : mine.filter((s) => s.trainingEnd && s.trainingEnd < todayYmd()).length;
  const waitingRejoin = temp ? model.requests.filter((r) => r.kind === 'REJOIN' && r.status === 'Pending').length : 0;
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);

  const exportRows = () =>
    act(() => downloadXlsx(`${temp ? 'Temporary_Resigns' : 'Trainees'}_${fileStamp()}.xlsx`, [
      temp ? {
        name: 'Temporary resigns',
        title: 'Temporarily resigned or suspended — not counted in total staff',
        headers: ['SL', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region', 'Since', 'Reason'],
        rows: rows.map((s, i) => { const o = officeOf(s); return [i + 1, s.staffId, s.name, s.designation, s.program, o?.name ?? '', areaName(o?.areaId), regionName(o?.regionId), s.removedOn ? fmtDate(s.removedOn) : '', s.removedNote ?? '']; }),
        textCols: [1],
      } : {
        name: 'Trainees',
        title: 'Trainees — not counted in total staff',
        headers: ['SL', 'Staff ID', 'Name', 'Office', 'Area', 'Region', 'Joining date', 'Training start', 'Training ends', 'Remarks'],
        rows: rows.map((s, i) => { const o = officeOf(s); return [i + 1, s.staffId, s.name, o?.name ?? '', areaName(o?.areaId), regionName(o?.regionId), s.joinedOn ? fmtDate(s.joinedOn) : '', s.trainingStart ? fmtDate(s.trainingStart) : '', s.trainingEnd ? fmtDate(s.trainingEnd) : '', [probationRemark(s), s.remarks].filter(Boolean).join(' · ')]; }),
        textCols: [1],
      },
      { name: 'By Region', headers: ['Region', temp ? 'Temporarily resigned / suspended' : 'Trainees'], rows: [...allRegions.map((n) => [short(n), totals[n] ?? 0]), ['Total', country]] },
    ]));

  return (
    <>
      <p className="mb-3 text-sm text-muted">
        {temp ? (wide ? 'Everyone who resigned temporarily. They are off the roster and not counted until they rejoin.' : 'Staff who resigned temporarily in the offices you look after, and how many there are in each Region.')
          : (wide ? 'Every trainee in the country. At confirmation HO HRM gives them their designation.' : 'Trainees in the offices you look after, and how many there are in each Region.')}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="In the country" value={country} sub={temp ? 'temporarily resigned' : 'trainees'} />
        {!wide && <Stat label="In your offices" value={mine.length} />}
        {temp ? <Stat label="Rejoin requests waiting" value={waitingRejoin} tone={waitingRejoin ? 'pmf' : undefined} />
          : <Stat label="Training ended, not confirmed" value={overdue} tone={overdue ? 'danger' : undefined} />}
        <Stat label="Regions" value={Object.values(totals).filter(Boolean).length} sub={`with ${temp ? 'temporary resigns' : 'trainees'}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0">
          <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-5">
            <div className="col-span-2">
              <label className="label" htmlFor="in-q">Staff ID or name</label>
              <input id="in-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
            </div>
            {model.regions.length > 1 && (
              <div>
                <label className="label" htmlFor="in-region">Region</label>
                <select id="in-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '' })}>
                  <option value="">All</option>
                  {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
            )}
            {areas.length > 1 && (
              <div>
                <label className="label" htmlFor="in-area">Area</label>
                <select id="in-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value })}>
                  <option value="">All</option>
                  {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
            <div className="flex items-end"><button className="btn btn-sm mb-0.5" disabled={!rows.length} onClick={exportRows}><Icon name="download" className="h-3.5 w-3.5" /> Excel</button></div>
          </div>
          <div className="mb-2 text-sm text-muted">{rows.length} {temp ? (rows.length === 1 ? 'person' : 'people') : `trainee${rows.length === 1 ? '' : 's'}`}</div>
          <div className="panel tbl-wrap max-h-[70vh]">
            <table className="tbl">
              <thead>
                {temp
                  ? <tr><th className="w-px" /><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>Since</th><th>Reason</th></tr>
                  : <tr>{actCol && <th className="w-px" />}<th>Staff ID</th><th>Name</th><th>Office</th><th>Joined</th><th>Training</th><th>Remarks</th></tr>}
              </thead>
              <tbody>
                {rows.map((s) => {
                  const o = officeOf(s);
                  const office = (
                    <td className="min-w-[10rem]">
                      <OfficeLink id={o?.id} highlight={s.id} />
                      <div className="text-xs text-muted">{[areaName(o?.areaId), regionName(o?.regionId)].filter(Boolean).join(' · ')}</div>
                    </td>
                  );
                  if (temp) {
                    const waiting = model.requests.some((r) => r.kind === 'REJOIN' && r.status === 'Pending' && r.staffRef === s.id);
                    return (
                      <tr key={s.id}>
                        <td className="whitespace-nowrap">
                          {waiting ? <span className="chip bg-warn-soft text-warn">Rejoin waiting</span>
                            : canRejoin(s) && <button className="btn btn-sm" onClick={() => setRejoining(s)} aria-label={`Rejoin ${s.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Rejoin</button>}
                        </td>
                        <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                        <td className="min-w-[9rem]"><PersonLink staffRef={s.id} name={s.name} /></td>
                        <td className="min-w-[10rem]">{s.designation}</td>
                        {office}
                        <td className="num whitespace-nowrap">{s.removedOn ? fmtDate(s.removedOn) : '—'}</td>
                        <td className="min-w-[10rem] text-muted">{s.removedReason === 'Suspended' && <span className="chip mr-1 bg-warn-soft text-warn">Suspended</span>}{s.removedNote ?? (s.removedReason === 'Suspended' ? '' : '—')}</td>
                      </tr>
                    );
                  }
                  const rem = probationRemark(s);
                  const op = openBy.get(s.id) ?? {};
                  const ext = extCount.get(s.id) ?? 0;
                  const busy = !!op.posting || !!op.extend;
                  return (
                    <tr key={s.id}>
                      {actCol && (
                        <td className="whitespace-nowrap align-top">
                          <div className="flex flex-col gap-1">
                            {canTrainee && <>
                              <button className="btn btn-sm" disabled={busy} onClick={() => setPosting(s)} aria-label={`Confirm posting of ${s.name}`}><Icon name="check" className="h-3.5 w-3.5" /> Confirm Posting</button>
                              <div className="flex gap-1">
                                <button className="btn btn-sm flex-1" disabled={busy || !s.trainingEnd} title={s.trainingEnd ? undefined : 'Set the training end date first (Edit)'} onClick={() => setExtending(s)}>Extend</button>
                                <button className="btn btn-sm flex-1" disabled={busy || !!op.confirm} title={op.confirm ? 'A confirmation is already open' : 'Open the confirmation now, before training ends'} onClick={() => complete(s)}>Complete</button>
                              </div>
                            </>}
                            {canDel(s) && (removalWaiting.has(s.id)
                              ? <span className="chip bg-warn-soft text-warn">Delete waiting for HO HRM</span>
                              : <button className="btn btn-sm text-danger" disabled={busy} onClick={() => setDeleting(s)} aria-label={`Delete ${s.name}`}><Icon name="trash" className="h-3.5 w-3.5" /> Delete</button>)}
                          </div>
                        </td>
                      )}
                      <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                      <td className="min-w-[9rem]"><PersonLink staffRef={s.id} name={s.name} /></td>
                      {office}
                      <td className="num whitespace-nowrap">{s.joinedOn ? fmtDate(s.joinedOn) : '—'}</td>
                      <td className={cls('min-w-[12rem] text-[13px]', rem.includes('not confirmed') ? 'text-danger' : 'text-muted')}>
                        {rem}
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {op.posting && <span className={cls('chip', op.posting.status === 'Scheduled' ? 'bg-pme/10 text-pme' : 'bg-warn-soft text-warn')}>
                            {op.posting.status === 'Scheduled' ? `Posted: ${(op.posting.toOfficeName ?? op.posting.officeName).replace(/ Branch$/i, '')} on ${fmtDate(op.posting.payload.effectiveDate)}` : 'Posting waiting'}</span>}
                          {op.extend && <span className="chip bg-warn-soft text-warn">Extension waiting</span>}
                          {op.confirm && <span className="chip bg-brand-soft text-brand">Confirmation open</span>}
                          {ext > 0 && <span className="chip bg-sunken text-ink">Extended ×{ext}</span>}
                        </div>
                      </td>
                      <td className="min-w-[12rem] max-w-[22rem] break-words text-[13px]">{s.remarks || <span className="text-muted">—</span>}</td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={8} className="py-8 text-center text-muted">{mine.length ? 'Nobody matches these filters.'
                  : temp ? 'Nobody is on hold or suspended. Choose the reason “On Hold” or “Suspended” in the Resign box to record one.' : 'No trainees here yet. Add one with New hire and the designation “Trainee”.'}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <aside>
          <h2 className="mb-1.5 text-sm font-semibold">By Region</h2>
          <ul className="panel divide-y divide-line text-sm">
            {allRegions.map((n) => (
              <li key={n} className="flex justify-between px-3 py-1.5"><span>{short(n)}</span><span className="num font-medium">{totals[n] ?? 0}</span></li>
            ))}
            <li className="flex justify-between px-3 py-1.5 font-semibold"><span>Total</span><span className="num">{country}</span></li>
          </ul>
          <p className="mt-1 text-xs text-muted">Country-wide {noun} count{temp ? '' : 's'}.</p>
        </aside>
      </div>
      {rejoining && <RejoinDialog staff={rejoining} onClose={() => setRejoining(null)} />}
      {posting && <PostingDialog staff={posting} onClose={() => setPosting(null)} />}
      {deleting && <RemoveDialog s={deleting} onClose={() => setDeleting(null)} />}
      {extending && <ExtendDialog staff={extending} times={extCount.get(extending.id) ?? 0} onClose={() => setExtending(null)} />}
    </>
  );
}

/** v2.4.27: trainees whose final posting went through (or is scheduled). HO HRM can Restore one posted by mistake:
 *  the person goes back to the Trainees tab as a trainee at the old office, with the old remark. */
function PostedList() {
  const { model } = useApp();
  const admin = model.me.role === 'Admin';
  const me = model.me;
  // v2.4.28: General HO users can press Restore too; theirs waits for HO HRM's approval
  const canRestore = admin || (me.role === 'HO' && isGeneralHo(me.hoRoles));
  const [q, setQ] = useKeep('inactive.posted.q', '');
  const [restoring, setRestoring] = useState<StaffRequest | null>(null);
  const [asking, setAsking] = useState<StaffRequest | null>(null);
  const waiting = useMemo(() => new Set(model.requests.filter((r) => r.kind === 'UNDO' && r.status === 'Pending').map((r) => String(r.payload.targetId))), [model.requests]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return model.requests.filter((r) => r.kind === 'POSTING' && (r.status === 'Approved' || r.status === 'Scheduled'))
      .filter((r) => !t || r.staffId.toLowerCase().includes(t) || r.name.toLowerCase().includes(t))
      .sort((a, z) => (z.payload.effectiveDate ?? '').localeCompare(a.payload.effectiveDate ?? '') || a.name.localeCompare(z.name));
  }, [model.requests, q]);
  return (
    <>
      <p className="mb-3 text-sm text-muted">Trainees confirmed with Confirm Posting. They now count in total staff at their posting.{canRestore && (admin ? ' Restore brings one posted by mistake back to the Trainees tab.' : ' Restore asks HO HRM to bring one posted by mistake back to the Trainees tab.')}</p>
      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
        <div className="col-span-2">
          <label className="label" htmlFor="po-q">Staff ID or name</label>
          <input id="po-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="mb-2 text-sm text-muted">{rows.length} posted</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead><tr>{canRestore && <th className="w-px" />}<th>Effective</th><th>Staff ID</th><th>Name</th><th>Posted</th><th>Designation</th><th>By</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {canRestore && <td className="whitespace-nowrap">{waiting.has(r.id)
                  ? <span className="chip bg-warn-soft text-warn">Restore waiting</span>
                  : <button className="btn btn-sm" onClick={() => (admin ? setRestoring(r) : setAsking(r))} aria-label={`Restore ${r.name} as trainee`}><Icon name="undo" className="h-3.5 w-3.5" /> Restore</button>}</td>}
                <td className="whitespace-nowrap">{fmtDate(r.payload.effectiveDate)}{r.status === 'Scheduled' && <div><span className="chip bg-pme/10 text-pme">Scheduled</span></div>}</td>
                <td className="whitespace-nowrap"><IdLink staffRef={r.staffRef} staffId={r.staffId} /></td>
                <td className="min-w-[9rem]"><PersonLink staffRef={r.staffRef} name={r.name} /></td>
                <td className="min-w-[12rem] text-[13px]">
                  <OfficeLink id={r.officeId} />{r.toOfficeId && r.toOfficeId !== r.officeId && <> <span className="text-muted">→</span> <OfficeLink id={r.toOfficeId} highlight={r.staffRef ?? undefined} /></>}
                  {r.payload.note && <div className="text-xs text-muted">{r.payload.note}</div>}
                </td>
                <td className="min-w-[11rem]">{r.payload.toDesignation}{r.payload.toProgram && <span className="ml-1 text-xs text-muted">({r.payload.toProgram})</span>}</td>
                <td className="whitespace-nowrap text-muted">{r.createdBy}<div className="text-xs">{r.decidedBy && r.decidedBy !== r.createdBy ? `validated by ${r.decidedBy}` : fmtDate(r.decidedAt ?? r.createdAt)}</div></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-muted">Nobody has been posted with Confirm Posting yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {restoring && <RequestDecision r={restoring} mode="undo" undoLabel="Restore" onClose={() => setRestoring(null)} />}
      {asking && <AskRestore r={asking} onClose={() => setAsking(null)} />}
    </>
  );
}

/** v2.4.28: a General HO user's Restore — sent to HO HRM, who approves it on the Requests page. */
function AskRestore({ r, onClose }: { r: StaffRequest; onClose: () => void }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Restore — ${r.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Back</button>
        <button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); const ok = await act(() => store.askUndo(r.id, note.trim()), `Sent to HO HRM. ${r.name} stays posted until it is approved.`); setBusy(false); if (ok) onClose(); }}>Send for approval</button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted"><span className="font-mono">{r.staffId}</span> · posted as {r.payload.toDesignation}{r.toOfficeName ? ` at ${r.toOfficeName}` : ''} · effective {fmtDate(r.payload.effectiveDate)}</p>
        <Notice kind="info">This needs HO HRM's approval. Once approved, {r.name} goes back to the Trainees tab as a trainee at {r.officeName}, with the old remark.</Notice>
        <Field label="Why? (optional)" htmlFor="ar-note"><input id="ar-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Posted to the wrong branch" /></Field>
      </div>
    </Modal>
  );
}
