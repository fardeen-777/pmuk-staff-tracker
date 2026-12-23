import { useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, useKeep } from '../state';
import { Icon, PageHead, ProgramChip, Stat } from '../components/ui';
import { TransferDialog } from '../components/StaffDialogs';
import { canStartTransfer } from '../data/scope';
import { countRequests, DeletedList, DeleteRecordButton, deletedCount, RequestRecords, requestsWith, StatusFilter, type RecStatus } from '../components/Records';
import { canDeleteRecords } from '../data/types';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { GLOBAL_ORDER } from '../data/designations';
import { PROGRAMS, type Transfer } from '../data/types';
import { cls, firstOfMonthYmd, fmtDate, fmtDateTime } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';

/** Full transfer history in scope, with filters by date, place, designation and program. */
export function TransfersPage() {
  const { model } = useApp();
  const act = useAction();
  const blank = { from: '', to: '', regionId: '', areaId: '', officeId: '', direction: 'both', designation: '', program: '', q: '', crossRegion: false };
  const [f, setF] = useKeep('transfers.f', blank);
  const [creating, setCreating] = useState(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [status, setStatus] = useKeep<RecStatus>('transfers.status', 'Done');
  const admin = model.me.role === 'Admin';
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const match = (t: Transfer, side: 'from' | 'to') => {
    const reg = side === 'from' ? t.fromRegionId : t.toRegionId;
    const area = side === 'from' ? t.fromAreaId : t.toAreaId;
    const off = side === 'from' ? t.fromOfficeId : t.toOfficeId;
    return (!f.regionId || reg === f.regionId) && (!f.areaId || area === f.areaId) && (!f.officeId || off === f.officeId);
  };
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return model.transfers.filter((t) => {
      if (status === 'Done' ? !!t.undoneAt : !t.undoneAt) return false;
      if (f.from && t.effectiveDate < f.from) return false;
      if (f.to && t.effectiveDate > f.to) return false;
      if (f.regionId || f.areaId || f.officeId) {
        const ok = f.direction === 'out' ? match(t, 'from') : f.direction === 'in' ? match(t, 'to') : match(t, 'from') || match(t, 'to');
        if (!ok) return false;
      }
      if (f.designation && t.fromDesignation !== f.designation && t.toDesignation !== f.designation) return false;
      if (f.program && t.program !== f.program) return false;
      if (f.crossRegion && t.fromRegionId === t.toRegionId) return false;
      if (q && !t.staffId.includes(q) && !t.name.toLowerCase().includes(q) && !(t.orderRef ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.transfers, f, status]);
  const counts = { ...countRequests(model.requests, ['TRANSFER']), Done: model.transfers.filter((t) => !t.undoneAt).length, Undone: model.transfers.filter((t) => t.undoneAt).length,
    Deleted: deletedCount(model, (d) => d.kind === 'TRANSFER' || (d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === 'TRANSFER'))) };
  const canDel = canDeleteRecords(model.me);
  const reqRows = status === 'Done' || status === 'Undone' ? [] : requestsWith(model.requests, ['TRANSFER'], status).filter((r) => {
    const q = f.q.trim().toLowerCase();
    return !q || r.staffId.includes(q) || r.name.toLowerCase().includes(q);
  });
  const done = model.transfers.filter((t) => !t.undoneAt);

  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);
  const offices = [...model.allOfficeById.values()]
    .filter((o) => (model.me.role === 'Admin' || model.me.role === 'HO' || model.officeById.has(o.id)) && (!f.regionId || o.regionId === f.regionId) && (!f.areaId || o.areaId === f.areaId))
    .sort((a, z) => model.label(a).localeCompare(model.label(z)));
  const designations = [...new Set(model.transfers.flatMap((t) => [t.fromDesignation, t.toDesignation]))].sort((a, z) => {
    const i = GLOBAL_ORDER.indexOf(a), j = GLOBAL_ORDER.indexOf(z);
    return (i < 0 ? 999 : i) - (j < 0 ? 999 : j) || a.localeCompare(z);
  });
  const monthStart = firstOfMonthYmd();
  const regionName = (id: string) => model.regionById.get(id)?.name.replace(/ Region$/, '') ?? '';
  const areaName = (id: string | null) => (id ? model.areaById.get(id)?.name ?? '' : '');

  const exportRows = () =>
    act(() => downloadXlsx(`Transfer_History_${fileStamp()}.xlsx`, [{
      name: 'Transfers',
      headers: ['Effective date', 'Staff ID', 'Name', 'PME / PMF', 'From office', 'From area', 'From region', 'Designation before', 'To office', 'To area', 'To region', 'Designation after', 'Order no.', 'Note', 'Entered by', 'Entered on'],
      rows: rows.map((t) => [fmtDate(t.effectiveDate), t.staffId, t.name, t.program, t.fromOfficeName, areaName(t.fromAreaId), regionName(t.fromRegionId), t.fromDesignation, t.toOfficeName, areaName(t.toAreaId), regionName(t.toRegionId), t.toDesignation, t.orderRef, t.note, t.createdBy, fmtDateTime(t.createdAt)]),
      textCols: [1],
    }]));

  return (
    <>
      <PageHead
        title="Transfers"
        sub={model.me.role === 'Admin' ? 'Every transfer: done, scheduled, waiting, rejected, cancelled and undone. Anything dated after today waits as Scheduled and takes effect on its date. Undo puts the person back.'
          : 'Every transfer in the offices you look after, with its status. Requests waiting for you are also under Requests.'}
        actions={<>
          {model.offices.some((o) => canStartTransfer(model.me, o)) && <button className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="move" /> New transfer</button>}
          <button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>
        </>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="All transfers" value={done.length} onClick={() => { setF(blank); setStatus('Done'); }} />
        <Stat label="This month" value={done.filter((t) => t.effectiveDate >= monthStart).length} onClick={() => { setF({ ...blank, from: monthStart }); setStatus('Done'); }} />
        <Stat label="Between Regions" value={done.filter((t) => t.fromRegionId !== t.toRegionId).length} onClick={() => { setF({ ...blank, crossRegion: true }); setStatus('Done'); }} />
        <Stat label="Waiting" value={counts.Waiting ?? 0} tone={counts.Waiting ? 'pmf' : undefined} onClick={() => setStatus('Waiting')} />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-6">
        <div className="col-span-2">
          <label className="label" htmlFor="tf-q">Staff ID, name or order no.</label>
          <input id="tf-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="tf-from">Effective from</label>
          <input id="tf-from" type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="tf-to">to</label>
          <input id="tf-to" type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="tf-desig">Designation</label>
          <select id="tf-desig" className="input" value={f.designation} onChange={(e) => set({ designation: e.target.value })}>
            <option value="">All</option>
            {designations.map((d) => <option key={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="tf-prog">PME / PMF</label>
          <select id="tf-prog" className="input" value={f.program} onChange={(e) => set({ program: e.target.value })}>
            <option value="">All</option>
            {PROGRAMS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        {model.regions.length > 1 && (
          <div>
            <label className="label" htmlFor="tf-region">Region</label>
            <select id="tf-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '', officeId: '' })}>
              <option value="">All</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {areas.length > 1 && (
          <div>
            <label className="label" htmlFor="tf-area">Area</label>
            <select id="tf-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value, officeId: '' })}>
              <option value="">All</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}{!f.regionId && model.regions.length > 1 ? ` (${regionName(a.regionId)})` : ''}</option>)}
            </select>
          </div>
        )}
        {offices.length > 1 && (
          <div className="col-span-2">
            <label className="label" htmlFor="tf-office">Office</label>
            <select id="tf-office" className="input" value={f.officeId} onChange={(e) => set({ officeId: e.target.value })}>
              <option value="">All</option>
              {offices.map((o) => <option key={o.id} value={o.id}>{model.label(o)}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="tf-dir">Location means</label>
          <select id="tf-dir" className="input" value={f.direction} onChange={(e) => set({ direction: e.target.value })}>
            <option value="both">From or to</option>
            <option value="out">Transferred out of</option>
            <option value="in">Transferred into</option>
          </select>
        </div>
        <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1">
          <input id="tf-cross" type="checkbox" className="h-4 w-4" checked={f.crossRegion} onChange={(e) => set({ crossRegion: e.target.checked })} /> Between Regions only
        </label>
        <div className="flex items-end">
          <button className="btn btn-ghost btn-sm mb-1" onClick={() => setF(blank)}>Clear filters</button>
        </div>
      </div>

      <StatusFilter value={status} onChange={setStatus} counts={counts} />
      {status === 'Deleted' ? <DeletedList match={(d) => d.kind === 'TRANSFER' || (d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === 'TRANSFER'))} />
      : status !== 'Done' && status !== 'Undone' ? (
        <RequestRecords list={reqRows} empty={`No ${status.toLowerCase()} transfers.`} />
      ) : <>
      <div className="mb-2 text-sm text-muted">{rows.length} transfer{rows.length === 1 ? '' : 's'}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead>
            <tr>{(admin && status === 'Done' || canDel) && <th className="w-px" />}<th>Effective</th><th>Staff ID</th><th>Name</th><th>From</th><th>To</th><th>Designation</th><th>Order no.</th><th>Entered by</th></tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className={cls(t.undoneAt && 'opacity-60')}>
                {(admin && status === 'Done' || canDel) && (
                  <td className="whitespace-nowrap">
                    {canDel && <span className="mr-1"><DeleteRecordButton kind="TRANSFER" refId={t.id} what={`transfer record of ${t.name} (${t.fromOfficeName} → ${t.toOfficeName})`} /></span>}
                    {undoing === t.id
                      ? <><button className="btn btn-sm btn-danger" onClick={async () => { if (await act(() => store.undoTransfer(t.id), `Undone. ${t.name} is back at ${t.fromOfficeName}.`)) setUndoing(null); }}>Put back</button> <button className="btn btn-ghost btn-sm" onClick={() => setUndoing(null)}>No</button></>
                      : admin && status === 'Done' && <button className="btn btn-sm" onClick={() => setUndoing(t.id)} aria-label={`Undo transfer of ${t.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
                  </td>
                )}
                <td className="whitespace-nowrap">{fmtDate(t.effectiveDate)}{t.undoneAt && <div><span className="chip bg-sunken text-muted">Undone</span></div>}</td>
                <td className="whitespace-nowrap"><IdLink staffRef={t.staffRef} staffId={t.staffId} /></td>
                <td className="min-w-[9rem]">
                  <PersonLink staffRef={t.staffRef} name={t.name} />
                  <div><ProgramChip p={t.program} /></div>
                </td>
                <td className="min-w-[10rem]"><OfficeLink id={t.fromOfficeId} name={t.fromOfficeName} /><div className="text-xs text-muted">{[areaName(t.fromAreaId), regionName(t.fromRegionId)].filter(Boolean).join(' · ')}</div></td>
                <td className="min-w-[10rem]"><OfficeLink id={t.toOfficeId} name={t.toOfficeName} highlight={t.staffRef} /><div className="text-xs text-muted">{[areaName(t.toAreaId), regionName(t.toRegionId)].filter(Boolean).join(' · ')}</div></td>
                <td className="min-w-[11rem]">{t.fromDesignation}{t.toDesignation !== t.fromDesignation && <div className="text-xs">→ <span className="font-medium">{t.toDesignation}</span></div>}</td>
                <td className="whitespace-nowrap text-muted">{t.orderRef}{t.note && <div className="max-w-[12rem] whitespace-normal text-xs">{t.note}</div>}</td>
                <td className="whitespace-nowrap text-muted">{t.createdBy}<div className="text-xs">{fmtDateTime(t.createdAt)}</div>{t.undoneBy && <div className="text-xs">Undone by {t.undoneBy}</div>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={9} className="py-8 text-center text-muted">No transfers match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      </>}
      {creating && <TransferDialog onClose={() => setCreating(false)} />}
    </>
  );
}
