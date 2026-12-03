import { useMemo, useState } from 'react';
import { useAction, useApp } from '../state';
import { Icon, PageHead, ProgramChip, Stat } from '../components/ui';
import { LeaveDialog, LeaveStatusChip } from '../components/StaffDialogs';
import { LEAVE_CATEGORIES, LEAVE_TYPES, type Leave } from '../data/types';
import { leaveDays, leaveStatus, type LeaveStatus } from '../lib/leave';
import { fmtDate } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';

type StatusFilter = '' | LeaveStatus;

/** Everyone on leave, now and in the past, for the offices in the user's scope. */
export function LeavePage() {
  const { model } = useApp();
  const act = useAction();
  const [f, setF] = useState({ status: '' as StatusFilter, regionId: '', areaId: '', officeId: '', category: '', type: '', from: '', to: '', q: '' });
  const [open, setOpen] = useState<Leave | null>(null);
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
      headers: ['Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region', 'First day', 'Last day', 'Days', 'Type', 'Category', 'Status', 'Note', 'Recorded by'],
      rows: rows.map((l) => [l.staffId, l.name, l.designation, l.program, l.officeName, l.areaId ? model.areaById.get(l.areaId)?.name ?? '' : '', model.regionById.get(l.regionId)?.name ?? '', fmtDate(l.from), fmtDate(l.to), leaveDays(l), l.type, l.category, leaveStatus(l), l.note, l.createdBy]),
      textCols: [0],
    }]));

  return (
    <>
      <PageHead
        title="Leave"
        sub="Everyone on leave now, coming up and in the past. To record new leave, open the office roster and press Leave next to the person."
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="On leave now" value={live.length} tone={live.length ? 'pmf' : undefined} onClick={() => set({ status: 'On leave now', category: '', type: '' })} />
        <Stat label="Maternity now" value={live.filter((l) => l.category === 'Maternity leave').length} onClick={() => set({ status: 'On leave now', category: 'Maternity leave', type: '' })} />
        <Stat label="Accident now" value={live.filter((l) => l.category === 'Accident').length} onClick={() => set({ status: 'On leave now', category: 'Accident', type: '' })} />
        <Stat label="Unpaid now" value={live.filter((l) => l.type === 'Unpaid').length} onClick={() => set({ status: 'On leave now', category: '', type: 'Unpaid' })} />
        <Stat label="Upcoming" value={model.leaves.filter((l) => leaveStatus(l) === 'Upcoming').length} onClick={() => set({ status: 'Upcoming', category: '', type: '' })} />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-5">
        <div className="col-span-2 sm:col-span-4 lg:col-span-1">
          <label className="label" htmlFor="lf-q">Staff ID or name</label>
          <input id="lf-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="lf-status">Status</label>
          <select id="lf-status" className="input" value={f.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
            <option value="">All (not cancelled)</option>
            <option>On leave now</option>
            <option>Upcoming</option>
            <option>Finished</option>
            <option>Cancelled</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lf-cat">Category</label>
          <select id="lf-cat" className="input" value={f.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">All</option>
            {LEAVE_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="lf-type">Type</label>
          <select id="lf-type" className="input" value={f.type} onChange={(e) => set({ type: e.target.value })}>
            <option value="">Paid and unpaid</option>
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

      <div className="mb-2 text-sm text-muted">{rows.length} leave record{rows.length === 1 ? '' : 's'}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr><th>Status</th><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>First day</th><th>Last day</th><th className="text-right">Days</th><th>Type</th><th>Category</th><th>Note</th><th>Recorded by</th></tr>
          </thead>
          <tbody>
            {rows.map((l) => {
              const nowAt = officeOf(l);
              return (
                <tr key={l.id} className="cursor-pointer" onClick={() => setOpen(l)}>
                  <td><LeaveStatusChip l={l} /></td>
                  <td className="whitespace-nowrap font-mono text-[13px]">{l.staffId}</td>
                  <td className="min-w-[9rem] font-medium"><button className="link text-left">{l.name}</button></td>
                  <td className="min-w-[10rem]">{l.designation} <ProgramChip p={l.program} /></td>
                  <td className="min-w-[9rem]">{l.officeName}{nowAt && nowAt.id !== l.officeId && <div className="text-xs text-muted">Now at {model.label(nowAt)}</div>}</td>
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
            {!rows.length && <tr><td colSpan={12} className="py-8 text-center text-muted">No leave matches these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      {open && openStaff && <LeaveDialog staff={openStaff} edit={leaveStatus(open) === 'On leave now' || leaveStatus(open) === 'Upcoming' ? open : undefined} onClose={() => setOpen(null)} />}
    </>
  );
}
