import { useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, useKeep } from '../state';
import { Icon, PageHead, ProgramChip, Stat, Tabs } from '../components/ui';
import { countRequests, DeletedList, DeleteRecordButton, deletedCount, RequestRecords, requestsWith, StatusFilter, type RecStatus } from '../components/Records';
import { canDeleteRecords } from '../data/types';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { GLOBAL_ORDER } from '../data/designations';
import { REMOVE_REASONS, TEMP_RESIGNED, type Staff, type StaffRequest } from '../data/types';
import { cls, firstOfMonthYmd, fmtDate, fmtDateTime, lastOfMonthYmd } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';

const REASONS = ['Resigned', ...REMOVE_REASONS];

/** Everyone who left (resigned or removed), in scope. Starts on resignations; HO HRM can bring anyone back. */
const isResign = (s: Staff) => s.removedReason === 'Resigned' || s.removedReason === TEMP_RESIGNED;

export function LeaversPage() {
  const { model } = useApp();
  const act = useAction();
  const admin = model.me.role === 'Admin';
  const blank = { reason: '', from: '', to: '', regionId: '', areaId: '', designation: '', q: '', type: '' };
  const [f, setF] = useKeep('leavers.f', blank);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [tab, setTab] = useKeep<'resign' | 'removed'>('leavers.tab', 'resign');
  const [status, setStatus] = useKeep<RecStatus>('leavers.status', 'Done');
  const [dueMonth, setDueMonth] = useKeep('leavers.dueMonth', false); // v2.4.6: waiting / scheduled resignations due this month
  const kind = tab === 'resign' ? 'RESIGN' as const : 'REMOVE' as const;
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  // v2.4.24: leavers whose record was deleted are left out of this page
  const hiddenLeavers = useMemo(() => new Set((model.deleted ?? []).filter((d) => d.kind === 'LEAVER').map((d) => d.ref)), [model.deleted]);
  const gone = useMemo(() => model.staff.filter((s) => s.status === 'Removed' && !hiddenLeavers.has(s.id)), [model.staff, hiddenLeavers]);
  const canDel = canDeleteRecords(model.me);
  const delMatch = (d: { kind: string; ref: string }) => d.kind === 'LEAVER' ? (() => { const s = model.staff.find((x) => x.id === d.ref); return !!s && (tab === 'resign') === isResign(s); })()
    : d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === kind);
  /** The finished request behind each leaver (latest one), for "started by". */
  const reqOf = useMemo(() => {
    const m = new Map<string, StaffRequest>();
    for (const r of model.requests) {
      if ((r.kind === 'RESIGN' || r.kind === 'REMOVE') && r.status === 'Approved' && r.staffRef) {
        const had = m.get(r.staffRef);
        if (!had || had.createdAt < r.createdAt) m.set(r.staffRef, r);
      }
    }
    return m;
  }, [model.requests]);

  const officeOf = (s: Staff) => model.allOfficeById.get(s.officeId);
  const regionName = (id?: string | null) => (id ? model.regionById.get(id)?.name.replace(/ Region$/, '') ?? '' : '');
  const areaName = (id?: string | null) => (id ? model.areaById.get(id)?.name ?? '' : '');

  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return gone.filter((s) => {
      const o = officeOf(s);
      if (tab === 'resign' ? !isResign(s) : isResign(s)) return false;
      if (tab === 'resign' && f.type && (f.type === 'Temporary') !== (s.removedReason === TEMP_RESIGNED)) return false;
      if (tab === 'removed' && f.reason && s.removedReason !== f.reason) return false;
      if (f.from && (s.removedOn ?? '') < f.from) return false;
      if (f.to && (s.removedOn ?? '') > f.to) return false;
      if (f.regionId && o?.regionId !== f.regionId) return false;
      if (f.areaId && o?.areaId !== f.areaId) return false;
      if (f.designation && s.designation !== f.designation) return false;
      if (q && !s.staffId.includes(q) && !s.name.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, z) => (z.removedOn ?? '').localeCompare(a.removedOn ?? '') || a.name.localeCompare(z.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, f, tab, model.allOfficeById]);
  const monthStart = firstOfMonthYmd();
  const monthEnd = lastOfMonthYmd();
  const dueOn = (r: StaffRequest) => r.payload.effectiveOn || r.payload.suggestedOn || '';
  const canDue = tab === 'resign' && (status === 'Waiting' || status === 'Scheduled');
  const reqRows = status === 'Done' ? [] : requestsWith(model.requests, [kind], status).filter((r) => {
    const q = f.q.trim().toLowerCase();
    if (canDue && dueMonth && !(dueOn(r) >= monthStart && dueOn(r) <= monthEnd)) return false;
    if (tab === 'resign' && f.type && (r.payload.resignType === 'Temporary') !== (f.type === 'Temporary')) return false;
    return !q || r.staffId.includes(q) || r.name.toLowerCase().includes(q);
  });

  const resigned = gone.filter(isResign);
  const reasons = REASONS.filter((r) => r !== 'Resigned' && gone.some((s) => s.removedReason === r));
  const counts = { ...countRequests(model.requests, [kind]), Done: gone.filter((s) => (tab === 'resign') === isResign(s)).length, Deleted: deletedCount(model, delMatch) };
  const dueThisMonth = ['Waiting', 'Scheduled'].flatMap((st) => requestsWith(model.requests, ['RESIGN'], st as 'Waiting')).filter((r) => dueOn(r) >= monthStart && dueOn(r) <= monthEnd).length;
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);
  const designations = [...new Set(gone.map((s) => s.designation))].sort((a, z) => {
    const i = GLOBAL_ORDER.indexOf(a), j = GLOBAL_ORDER.indexOf(z);
    return (i < 0 ? 999 : i) - (j < 0 ? 999 : j) || a.localeCompare(z);
  });

  const exportRows = () =>
    act(() => downloadXlsx(`Leavers_${fileStamp()}.xlsx`, [{
      name: 'Leavers',
      headers: ['Leaving date', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region', 'Type', 'Reason', 'Started by', 'Started on', 'Validated by'],
      rows: rows.map((s) => {
        const o = officeOf(s), r = reqOf.get(s.id);
        return [s.removedOn ? fmtDate(s.removedOn) : '', s.staffId, s.name, s.designation, s.program, o ? o.name : '', areaName(o?.areaId), regionName(o?.regionId),
          s.removedReason ?? '', s.removedNote ?? '', r?.createdBy ?? s.removedBy ?? '', r ? fmtDate(r.createdAt) : '', s.removedBy ?? ''];
      }),
      textCols: [1],
    }]));

  const bringBack = async (s: Staff) => {
    const o = officeOf(s);
    if (await act(() => store.restoreStaff(s.id), `Undone. ${s.name} is back at ${o ? model.label(o) : 'their office'} and can sign in again (if they had a login).`)) setUndoing(null);
  };

  return (
    <>
      <PageHead
        title="Resignations"
        sub={admin
          ? 'Resignations (normal and temporary) and removals: done, scheduled, waiting, rejected, cancelled and undone. Undo puts the person back on the roster where they were.'
          : 'Everyone who resigned or was removed from the offices you look after, with requests still waiting.'}
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Resigned" value={resigned.length} onClick={() => { setF(blank); setTab('resign'); setStatus('Done'); }} />
        <Stat label="Resigned this month" value={resigned.filter((s) => (s.removedOn ?? '') >= monthStart).length} onClick={() => { setF({ ...blank, from: monthStart }); setTab('resign'); setStatus('Done'); }} />
        <Stat label="Removed (other reasons)" value={gone.length - resigned.length} onClick={() => { setF(blank); setTab('removed'); setStatus('Done'); }} sub="Terminated, retired, mistakes…" />
        <Stat label="Due this month" value={dueThisMonth} sub="Waiting or scheduled, by effective date" tone={dueThisMonth ? 'pmf' : undefined} onClick={() => { setTab('resign'); setStatus('Waiting'); setDueMonth(true); }} />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-6">
        <div className="col-span-2">
          <label className="label" htmlFor="lv-q">Staff ID or name</label>
          <input id="lv-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        {tab === 'resign' && (
          <div>
            <label className="label" htmlFor="lv-type">Type</label>
            <select id="lv-type" className="input" value={f.type} onChange={(e) => set({ type: e.target.value })}>
              <option value="">All</option>
              <option value="Normal">Resignation</option>
              <option value="Temporary">On Hold / Suspended (temporary)</option>
            </select>
          </div>
        )}
        {tab === 'removed' && (
          <div>
            <label className="label" htmlFor="lv-reason">Reason</label>
            <select id="lv-reason" className="input" value={f.reason} onChange={(e) => set({ reason: e.target.value })}>
              <option value="">All reasons</option>
              {reasons.map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="lv-from">Left from</label>
          <input id="lv-from" type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="lv-to">to</label>
          <input id="lv-to" type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="lv-desig">Designation</label>
          <select id="lv-desig" className="input" value={f.designation} onChange={(e) => set({ designation: e.target.value })}>
            <option value="">All</option>
            {designations.map((d) => <option key={d}>{d}</option>)}
          </select>
        </div>
        {model.regions.length > 1 && (
          <div>
            <label className="label" htmlFor="lv-region">Region</label>
            <select id="lv-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '' })}>
              <option value="">All</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {areas.length > 1 && (
          <div>
            <label className="label" htmlFor="lv-area">Area</label>
            <select id="lv-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value })}>
              <option value="">All</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}{!f.regionId && model.regions.length > 1 ? ` (${regionName(a.regionId)})` : ''}</option>)}
            </select>
          </div>
        )}
        <div className="flex items-end">
          <button className="btn btn-ghost btn-sm mb-1" onClick={() => setF(blank)}>Clear filters</button>
        </div>
      </div>

      <Tabs value={tab} onChange={(v) => { setTab(v); setF((x) => ({ ...x, reason: '' })); }} items={[
        { value: 'resign', label: <>Resignations <span className="num text-muted">({resigned.length})</span></> },
        { value: 'removed', label: <>Removed <span className="num text-muted">({gone.length - resigned.length})</span></> },
      ]} />
      <StatusFilter value={status} onChange={setStatus} counts={counts} />
      {canDue && (
        <label className="mb-3 -mt-1 inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={dueMonth} onChange={(e) => setDueMonth(e.target.checked)} />
          Due this month only <span className="text-muted">(effective date in {new Date().toLocaleString('en-GB', { month: 'long' })})</span>
        </label>
      )}
      {status === 'Deleted' ? <DeletedList match={delMatch} />
      : status !== 'Done' ? (
        <RequestRecords list={reqRows} empty={`No ${status.toLowerCase()} ${tab === 'resign' ? 'resignations' : 'removals'}.`} />
      ) : <>
      <div className="mb-2 text-sm text-muted">{rows.length} {tab === 'resign' ? 'resignation' : 'removal'}{rows.length === 1 ? '' : 's'}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr>{(admin || canDel) && <th className="w-px" />}<th>Left on</th><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>Reason</th><th>Started by</th><th>Validated by</th></tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const o = officeOf(s), r = reqOf.get(s.id);
              return (
                <tr key={s.id}>
                  {(admin || canDel) && (
                    <td className="whitespace-nowrap">
                      {canDel && <span className="mr-1"><DeleteRecordButton kind="LEAVER" refId={s.id} what={`${tab === 'resign' ? 'resignation' : 'removal'} record of ${s.name}`} /></span>}
                      {!admin ? null : undoing === s.id
                        ? <><button className="btn btn-sm btn-danger" onClick={() => bringBack(s)}>Bring back</button> <button className="btn btn-ghost btn-sm" onClick={() => setUndoing(null)}>No</button></>
                        : <button className="btn btn-sm" onClick={() => setUndoing(s.id)} aria-label={`Undo for ${s.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
                    </td>
                  )}
                  <td className="whitespace-nowrap">{s.removedOn ? fmtDate(s.removedOn) : '—'}</td>
                  <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                  <td className="min-w-[9rem]"><PersonLink staffRef={s.id} name={s.name} /><div><ProgramChip p={s.program} /></div></td>
                  <td className="min-w-[10rem]">{s.designation}</td>
                  <td className="min-w-[10rem]">
                    <OfficeLink id={o?.id} name={o?.name ?? ''} highlight={s.id} tab={s.removedReason === TEMP_RESIGNED ? undefined : 'removed'} />
                    <div className="text-xs text-muted">{[areaName(o?.areaId), regionName(o?.regionId)].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td className="min-w-[8rem]">
                    <span className={cls('chip', s.removedReason === TEMP_RESIGNED ? 'bg-pme/10 text-pme' : s.removedReason === 'Resigned' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger')}>{s.removedReason === TEMP_RESIGNED ? 'Temporary' : s.removedReason}</span>
                    {s.removedNote && <div className="max-w-[14rem] text-xs text-muted">{s.removedNote}</div>}
                  </td>
                  <td className="whitespace-nowrap text-muted">{r ? <>{r.createdBy}<div className="text-xs">{fmtDateTime(r.createdAt)}</div></> : '—'}</td>
                  <td className="whitespace-nowrap text-muted">{s.removedBy ?? '—'}</td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={9} className="py-8 text-center text-muted">{gone.length ? 'Nobody matches these filters.' : 'Nobody has left yet. Long may it last.'}</td></tr>}
          </tbody>
        </table>
      </div>
      </>}
    </>
  );
}
