import { useMemo, useState } from 'react';
import { useAction, useApp, useKeep } from '../state';
import { Icon, PageHead, ProgramChip, Stat } from '../components/ui';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { LeaveDialog, LeaveStatusChip, RequestDecision } from '../components/StaffDialogs';
import { countRequests, DeletedList, DeleteRecordButton, deletedCount, RequestRecords, requestsWith, StatusFilter, type RecStatus } from '../components/Records';
import { canDeleteRecords } from '../data/types';
import { LEAVE_CATEGORIES, LEAVE_TYPES, type Leave, type StaffRequest } from '../data/types';
import { leaveDays, leaveStatus, type LeaveStatus } from '../lib/leave';
import { fmtDate } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';

type StatusFilter = '' | LeaveStatus;

/** Everyone on leave, now and in the past, for the offices in the user's scope. */
export function LeavePage() {
  const { model } = useApp();
  const act = useAction();
  const [f, setF] = useKeep('leave.f', { status: '' as StatusFilter, regionId: '', areaId: '', officeId: '', category: '', type: '', from: '', to: '', q: '' });
  const [open, setOpen] = useState<Leave | null>(null);
  const [status, setStatus] = useKeep<RecStatus>('leave.status', 'Done');
  const [undoing, setUndoing] = useState<StaffRequest | null>(null);
  const admin = model.me.role === 'Admin';
  /** The latest finished request behind each leave (recorded or changed through the tracker since v2.4): Undo reverses it. */
  const reqOf = useMemo(() => {
    const m = new Map<string, StaffRequest>();
    for (const r of model.requests) if (r.kind === 'LEAVE' && r.status === 'Approved' && r.resultRef) {
      const had = m.get(r.resultRef);
      if (!had || (had.decidedAt ?? '') < (r.decidedAt ?? '')) m.set(r.resultRef, r);
    }
    return m;
  }, [model.requests]);
  const counts = { ...countRequests(model.requests, ['LEAVE']), Done: model.leaves.filter((l) => !l.cancelled).length, Deleted: deletedCount(model, (d) => d.kind === 'LEAVE' || (d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === 'LEAVE'))) };
  const canDel = canDeleteRecords(model.me);
  const reqRows = status === 'Done' ? [] : requestsWith(model.requests, ['LEAVE'], status).filter((r) => {
    const q = f.q.trim().toLowerCase();
    return !q || r.staffId.includes(q) || r.name.toLowerCase().includes(q);
  });
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const officeOf = (l: Leave) => model.allOfficeById.get(model.staff.find((s) => s.id === l.staffRef)?.officeId ?? l.officeId);
  const rows = useMemo(() => {
    const t = f.q.trim().toLowerCase();
    return model.leaves.filter((l) => {
      const st = leaveStatus(l);
      if (f.status ? st !== f.status : st === 'Cancelled') return false;
      if (f.regionId && l.regionId !== f.regionId) return false;
      if (f.areaId && l.areaId !== f.areaId) return false;
      if (f.officeId && l.officeId !== f.officeId) return false;
      if (f.category && l.category !== f.category) return false;
      if (f.type && l.type !== f.type) return false;
      // date range: any overlap with the leave
      if (f.from && l.to < f.from) return false;
      if (f.to && l.from > f.to) return false;
      if (t && !l.staffId.includes(t) && !l.name.toLowerCase().includes(t)) return false;
      return true;
    }).sort((a, z) => {
      const order: Record<LeaveStatus, number> = { 'On leave now': 0, Upcoming: 1, Finished: 2, Cancelled: 3 };
      return order[leaveStatus(a)] - order[leaveStatus(z)] || z.from.localeCompare(a.from);
    });
  }, [model.leaves, f]);

  const live = model.leaves.filter((l) => leaveStatus(l) === 'On leave now');
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);
  const offices = model.offices.filter((o) => (!f.regionId || o.regionId === f.regionId) && (!f.areaId || o.areaId === f.areaId)).sort((a, z) => model.label(a).localeCompare(model.label(z)));
  const openStaff = open ? model.staff.find((s) => s.id === open.staffRef) : undefined;

  const exportRows = () =>
    act(() => downloadXlsx(`Leave_History_${fileStamp()}.xlsx`, [{
      name: 'Leave',
      headers: ['Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region', 'First day', 'Last day', 'Days', 'Leave type', 'Reason', 'Status', 'Note', 'Recorded by'],
      rows: rows.map((l) => [l.staffId, l.name, l.designation, l.program, l.officeName, l.areaId ? model.areaById.get(l.areaId)?.name ?? '' : '', model.regionById.get(l.regionId)?.name ?? '', fmtDate(l.from), fmtDate(l.to), leaveDays(l), l.type, l.category, leaveStatus(l), l.note, l.createdBy]),
      textCols: [0],
    }]));

  return (
    <>
      <PageHead
        title="Leave"
        sub="Everyone on leave now, coming up and in the past, plus leave requests by status. To record new leave, open the office roster and press Leave next to the person."
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="On leave now" value={live.length} tone={live.length ? 'pmf' : undefined} onClick={() => set({ status: 'On leave now', category: '', type: '' })} />
        <Stat label="Maternity now" value={live.filter((l) => l.type === 'Maternity').length} onClick={() => set({ status: 'On leave now', category: '', type: 'Maternity' })} />
        <Stat label="Sick now" value={live.filter((l) => l.type === 'Sick').length} onClick={() => set({ status: 'On leave now', category: '', type: 'Sick' })} />
        <Stat label="Without pay now" value={live.filter((l) => l.type === 'Without Pay').length} onClick={() => set({ status: 'On leave now', category: '', type: 'Without Pay' })} />
        <Stat label="Upcoming" value={model.leaves.filter((l) => leaveStatus(l) === 'Upcoming').length} onClick={() => set({ status: 'Upcoming', category: '', type: '' })} />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-5">
        <div className="col-span-2 sm:col-span-4 lg:col-span-1">
          <label className="label" htmlFor="lf-q">Staff ID or name</label>
          <input id="lf-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="lf-status">Leave state</label>
          <select id="lf-status" className="input" value={f.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
            <option value="">All (not cancelled)</option>
            <option>On leave now</option>
            <option>Upcoming</option>
            <option>Finished</option>
            <option>Cancelled</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lf-cat">Reason</label>
          <select id="lf-cat" className="input" value={f.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">All</option>
            {LEAVE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lf-type">Leave type</label>
          <select id="lf-type" className="input" value={f.type} onChange={(e) => set({ type: e.target.value })}>
            <option value="">All</option>
            {LEAVE_TYPES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        {model.regions.length > 1 && (
          <div>
            <label className="label" htmlFor="lf-region">Region</label>
            <select id="lf-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '', officeId: '' })}>
              <option value="">All</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {areas.length > 1 && (
          <div>
            <label className="label" htmlFor="lf-area">Area</label>
            <select id="lf-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value, officeId: '' })}>
              <option value="">All</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        {offices.length > 1 && (
          <div>
            <label className="label" htmlFor="lf-office">Office</label>
            <select id="lf-office" className="input" value={f.officeId} onChange={(e) => set({ officeId: e.target.value })}>
              <option value="">All</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{model.label(o)}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="lf-from">Between</label>
          <input id="lf-from" type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="lf-to">and</label>
          <input id="lf-to" type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div className="col-span-2 flex items-end sm:col-span-1">
          <button className="btn btn-ghost btn-sm mb-1" onClick={() => setF({ status: '', regionId: '', areaId: '', officeId: '', category: '', type: '', from: '', to: '', q: '' })}>Clear filters</button>
        </div>
      </div>

      <StatusFilter value={status} onChange={setStatus} counts={counts} />
      {status === 'Deleted' ? <DeletedList match={(d) => d.kind === 'LEAVE' || (d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === 'LEAVE'))} />
      : status !== 'Done' ? (
        <RequestRecords list={reqRows} empty={`No ${status.toLowerCase()} leave requests.`} />
      ) : <>
      <div className="mb-2 text-sm text-muted">{rows.length} leave record{rows.length === 1 ? '' : 's'}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr>{(admin || canDel) && <th className="w-px" />}<th>Status</th><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>First day</th><th>Last day</th><th className="text-right">Days</th><th>Leave type</th><th>Reason</th><th>Note</th><th>Recorded by</th></tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const nowAt = officeOf(l);
              return (
                <tr key={l.id} className="cursor-pointer" onClick={() => setOpen(l)}>
                  {(admin || canDel) && (
                    <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {canDel && <span className="mr-1"><DeleteRecordButton kind="LEAVE" refId={l.id} what={`leave record of ${l.name} (${fmtDate(l.from)} – ${fmtDate(l.to)})`} /></span>}
                      {admin && reqOf.has(l.id) && !(l.cancelled && !reqOf.get(l.id)!.payload.prev) && (
                        <button className="btn btn-sm" onClick={() => setUndoing(reqOf.get(l.id)!)} aria-label={`Undo leave of ${l.name}`} title={reqOf.get(l.id)!.payload.prev ? 'Put back the dates before the last change' : 'Delete this leave'}>
                          <Icon name="undo" className="h-3.5 w-3.5" /> Undo
                        </button>
                      )}
                    </td>
                  )}
                  <td><LeaveStatusChip l={l} /></td>
                  <td className="whitespace-nowrap" onClick={(e) => e.stopPropagation()}><IdLink staffRef={l.staffRef} staffId={l.staffId} /></td>
                  <td className="min-w-[9rem]" onClick={(e) => e.stopPropagation()}><PersonLink staffRef={l.staffRef} name={l.name} /></td>
                  <td className="min-w-[10rem]">{l.designation} <ProgramChip p={l.program} /></td>
                  <td className="min-w-[9rem]" onClick={(e) => e.stopPropagation()}><OfficeLink id={l.officeId} name={l.officeName} highlight={l.staffRef} />{nowAt && nowAt.id !== l.officeId && <div className="text-xs text-muted">Now at <OfficeLink id={nowAt.id} highlight={l.staffRef} /></div>}</td>
                  <td className="whitespace-nowrap">{fmtDate(l.from)}</td>
                  <td className="whitespace-nowrap">{fmtDate(l.to)}</td>
                  <td className="num text-right">{leaveDays(l)}</td>
                  <td>{l.type}</td>
                  <td className="whitespace-nowrap">{l.category}</td>
                  <td className="min-w-[8rem] text-muted">{l.note}</td>
                  <td className="whitespace-nowrap text-muted">{l.createdBy}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={13} className="py-8 text-center text-muted">No leave matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      </>}
      {undoing && <RequestDecision r={undoing} mode="undo" onClose={() => setUndoing(null)} />}
      {open && openStaff && <LeaveDialog staff={openStaff} edit={leaveStatus(open) === 'On leave now' || leaveStatus(open) === 'Upcoming' ? open : undefined} onClose={() => setOpen(null)} />}
    </>
  );
}
