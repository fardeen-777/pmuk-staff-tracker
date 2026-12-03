import { useMemo, useState } from 'react';
import { useAction, useApp } from '../state';
import { Icon, PageHead, ProgramChip, Stat } from '../components/ui';
import { ResignDecision, ResignStatusChip } from '../components/StaffDialogs';
import { canEditRoster, canValidateResignation } from '../data/scope';
import type { Resignation, ResignStatus } from '../data/types';
import { firstOfMonthYmd, fmtDate, fmtDateTime } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';

/** Every resignation application in the user's scope: waiting for HO HRM, validated and withdrawn. */
export function ResignPage() {
  const { model, nav } = useApp();
  const act = useAction();
  const me = model.me;
  const validator = canValidateResignation(me);
  const blank = { status: '' as '' | ResignStatus, regionId: '', areaId: '', officeId: '', from: '', to: '', q: '' };
  const [f, setF] = useState(blank);
  const [deciding, setDeciding] = useState<{ r: Resignation; mode: 'validate' | 'withdraw' } | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const nowOffice = (r: Resignation) => model.allOfficeById.get(model.staff.find((s) => s.id === r.staffRef)?.officeId ?? r.officeId);
  const rows = useMemo(() => {
    const t = f.q.trim().toLowerCase();
    const order: Record<ResignStatus, number> = { Pending: 0, Validated: 1, Withdrawn: 2 };
    return model.resignations.filter((r) => {
      if (f.status && r.status !== f.status) return false;
      if (f.regionId && r.regionId !== f.regionId) return false;
      if (f.areaId && r.areaId !== f.areaId) return false;
      if (f.officeId && r.officeId !== f.officeId) return false;
      if (f.from && r.appliedOn < f.from) return false;
      if (f.to && r.appliedOn > f.to) return false;
      if (t && !r.staffId.includes(t) && !r.name.toLowerCase().includes(t)) return false;
      return true;
    }).sort((a, z) => order[a.status] - order[z.status] || z.appliedOn.localeCompare(a.appliedOn));
  }, [model.resignations, f]);

  const pending = model.resignations.filter((r) => r.status === 'Pending');
  const month = firstOfMonthYmd();
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);
  const offices = model.offices.filter((o) => (!f.regionId || o.regionId === f.regionId) && (!f.areaId || o.areaId === f.areaId)).sort((a, z) => model.label(a).localeCompare(model.label(z)));

  const exportRows = () =>
    act(() => downloadXlsx(`Resignations_${fileStamp()}.xlsx`, [{
      name: 'Resignations',
      headers: ['Status', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region', 'Applied on', 'Reason', 'Recorded by', 'Leaves from', 'Decided by', 'Decided on', 'Note'],
      rows: rows.map((r) => [r.status, r.staffId, r.name, r.designation, r.program, r.officeName, r.areaId ? model.areaById.get(r.areaId)?.name ?? '' : '', model.regionById.get(r.regionId)?.name ?? '',
        fmtDate(r.appliedOn), r.reason, r.createdBy, r.effectiveOn ? fmtDate(r.effectiveOn) : '', r.decidedBy ?? '', r.decidedAt ? fmtDate(r.decidedAt) : '', r.decisionNote]),
      textCols: [1],
    }]));

  return (
    <>
      <PageHead
        title="Resignations"
        sub={validator
          ? 'Applications from the field. The person stays on the roster until you validate; then they move to Removed (Resigned) and stay on this list.'
          : 'Resignation applications in your offices. To record one, open the roster and press Resign next to the person. HO HRM validates them.'}
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Waiting for HO" value={pending.length} tone={pending.length ? 'danger' : 'ok'} onClick={() => set({ ...blank, status: 'Pending' })} sub="Tap to filter" />
        <Stat label="Validated this month" value={model.resignations.filter((r) => r.status === 'Validated' && (r.decidedAt ?? '').slice(0, 10) >= month).length} onClick={() => set({ ...blank, status: 'Validated' })} />
        <Stat label="Validated, all" value={model.resignations.filter((r) => r.status === 'Validated').length} onClick={() => set({ ...blank, status: 'Validated' })} />
        <Stat label="Withdrawn" value={model.resignations.filter((r) => r.status === 'Withdrawn').length} onClick={() => set({ ...blank, status: 'Withdrawn' })} />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-6">
        <div className="col-span-2 sm:col-span-4 lg:col-span-2">
          <label className="label" htmlFor="rf-q">Staff ID or name</label>
          <input id="rf-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="rf-status">Status</label>
          <select id="rf-status" className="input" value={f.status} onChange={(e) => set({ status: e.target.value as '' | ResignStatus })}>
            <option value="">All</option>
            <option value="Pending">Waiting for HO</option>
            <option>Validated</option>
            <option>Withdrawn</option>
          </select>
        </div>
        {model.regions.length > 1 && (
          <div>
            <label className="label" htmlFor="rf-region">Region</label>
            <select id="rf-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '', officeId: '' })}>
              <option value="">All</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {areas.length > 1 && (
          <div>
            <label className="label" htmlFor="rf-area">Area</label>
            <select id="rf-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value, officeId: '' })}>
              <option value="">All</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        {offices.length > 1 && (
          <div>
            <label className="label" htmlFor="rf-office">Office</label>
            <select id="rf-office" className="input" value={f.officeId} onChange={(e) => set({ officeId: e.target.value })}>
              <option value="">All</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{model.label(o)}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="rf-from">Applied between</label>
          <input id="rf-from" type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="rf-to">and</label>
          <input id="rf-to" type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div className="col-span-2 flex items-end sm:col-span-1">
          <button className="btn btn-ghost btn-sm mb-1" onClick={() => setF(blank)}>Clear filters</button>
        </div>
      </div>

      <div className="mb-2 text-sm text-muted">{rows.length} resignation{rows.length === 1 ? '' : 's'}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr><th>Status</th><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>Applied on</th><th>Reason</th><th>Decision</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const at = nowOffice(r);
              const canWithdraw = r.status === 'Pending' && !!at && (validator || canEditRoster(me, at));
              return (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">
                    <ResignStatusChip r={r} />
                    {(validator && r.status === 'Pending') || canWithdraw ? (
                      <div className="mt-1.5 flex gap-1">
                        {validator && r.status === 'Pending' && (
                          <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'validate' })}><Icon name="check" className="h-3.5 w-3.5" /> Validate</button>
                        )}
                        {canWithdraw && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'withdraw' })}>Withdraw</button>}
                      </div>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap font-mono text-[13px]">{r.staffId}</td>
                  <td className="min-w-[9rem] font-medium">
                    {at && model.officeById.has(at.id)
                      ? <button className="link text-left" onClick={() => nav({ page: 'office', id: at.id }, { highlight: r.staffRef })}>{r.name}</button>
                      : r.name}
                  </td>
                  <td className="min-w-[10rem]">{r.designation} <ProgramChip p={r.program} /></td>
                  <td className="min-w-[9rem]">{r.officeName}{at && at.id !== r.officeId && <div className="text-xs text-muted">Now at {model.label(at)}</div>}</td>
                  <td className="whitespace-nowrap">{fmtDate(r.appliedOn)}</td>
                  <td className="min-w-[10rem] max-w-[18rem] break-words">{r.reason}<div className="text-xs text-muted">recorded by {r.createdBy}</div></td>
                  <td className="min-w-[9rem] text-xs text-muted">
                    {r.status === 'Validated' && <>Leaves from <span className="text-ink">{fmtDate(r.effectiveOn)}</span><br />by {r.decidedBy}, {fmtDateTime(r.decidedAt!)}</>}
                    {r.status === 'Withdrawn' && <>by {r.decidedBy}, {fmtDateTime(r.decidedAt!)}{r.decisionNote && <><br />{r.decisionNote}</>}</>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={8} className="py-8 text-center text-muted">No resignations match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      {deciding && <ResignDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
    </>
  );
}
