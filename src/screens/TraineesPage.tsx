// v2.4 Trainees: never counted in total staff. HO HRM and HO Users see everyone; field managers (BM / AM / RM / HR&Admin)
// see their own trainees in full and the country only as totals.
import { useMemo, useState } from 'react';
import { useAction, useApp } from '../state';
import { Icon, PageHead, Stat } from '../components/ui';
import { PersonTimeline } from '../components/OfficeExtras';
import { isHeadOffice } from '../data/scope';
import { isTrainee } from '../data/designations';
import type { Staff } from '../data/types';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { probationRemark } from '../lib/requests';
import { downloadXlsx, fileStamp } from '../lib/excel';

export function TraineesPage() {
  const { model, nav } = useApp();
  const act = useAction();
  const wide = isHeadOffice(model.me);
  const [f, setF] = useState({ q: '', regionId: '', areaId: '' });
  const [timeline, setTimeline] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const mine = useMemo(() => model.staff.filter((s) => s.status === 'Active' && isTrainee(s)), [model.staff]);
  const officeOf = (s: Staff) => model.allOfficeById.get(s.officeId);
  const regionName = (id?: string | null) => (id ? model.regionById.get(id)?.name.replace(/ Region$/, '') ?? '' : '');
  const areaName = (id?: string | null) => (id ? model.areaById.get(id)?.name ?? '' : '');

  // country totals per Region name (from the database; in the demo, from what this login can see)
  const totals = useMemo(() => {
    const t: Record<string, number> = { ...model.traineeTotals };
    if (!Object.keys(t).length) for (const s of mine) { const r = model.regionById.get(officeOf(s)?.regionId ?? '')?.name; if (r) t[r] = (t[r] ?? 0) + 1; }
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model.traineeTotals, mine]);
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
    }).sort((a, z) => (a.probationEnd ?? '9').localeCompare(z.probationEnd ?? '9') || a.name.localeCompare(z.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, f, model.allOfficeById]);
  const overdue = mine.filter((s) => s.probationEnd && s.probationEnd < todayYmd()).length;
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);

  const exportRows = () =>
    act(() => downloadXlsx(`Trainees_${fileStamp()}.xlsx`, [
      {
        name: 'Trainees',
        title: 'Trainees — not counted in total staff',
        headers: ['SL', 'Staff ID', 'Name', 'Office', 'Area', 'Region', 'Joining date', 'Probation (months)', 'Probation ends', 'Remarks'],
        rows: rows.map((s, i) => { const o = officeOf(s); return [i + 1, s.staffId, s.name, o?.name ?? '', areaName(o?.areaId), regionName(o?.regionId), s.joinedOn ? fmtDate(s.joinedOn) : '', s.probationMonths ?? '', s.probationEnd ? fmtDate(s.probationEnd) : '', [probationRemark(s), s.remarks].filter(Boolean).join(' · ')]; }),
        textCols: [1],
      },
      { name: 'By Region', headers: ['Region', 'Trainees'], rows: [...allRegions.map((n) => [short(n), totals[n] ?? 0]), ['Total', country]] },
    ]));

  return (
    <>
      <PageHead
        title="Trainees"
        sub={wide ? 'Every trainee in the country. Trainees are never counted in total staff; at confirmation HO HRM gives them their designation.'
          : 'Trainees in the offices you look after, and how many there are in each Region. Trainees are never counted in total staff.'}
        actions={<button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Trainees in the country" value={country} />
        {!wide && <Stat label="In your offices" value={mine.length} />}
        <Stat label="Probation ended, not confirmed" value={overdue} tone={overdue ? 'danger' : undefined} />
        <Stat label="Regions with trainees" value={Object.values(totals).filter(Boolean).length} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0">
          <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
            <div className="col-span-2">
              <label className="label" htmlFor="tn-q">Staff ID or name</label>
              <input id="tn-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
            </div>
            {model.regions.length > 1 && (
              <div>
                <label className="label" htmlFor="tn-region">Region</label>
                <select id="tn-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value, areaId: '' })}>
                  <option value="">All</option>
                  {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
            )}
            {areas.length > 1 && (
              <div>
                <label className="label" htmlFor="tn-area">Area</label>
                <select id="tn-area" className="input" value={f.areaId} onChange={(e) => set({ areaId: e.target.value })}>
                  <option value="">All</option>
                  {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
          </div>
          <div className="mb-2 text-sm text-muted">{rows.length} trainee{rows.length === 1 ? '' : 's'}</div>
          <div className="panel tbl-wrap max-h-[70vh]">
            <table className="tbl">
              <thead><tr><th>Staff ID</th><th>Name</th><th>Office</th><th>Joined</th><th>Probation</th></tr></thead>
              <tbody>
                {rows.map((s) => {
                  const o = officeOf(s);
                  const rem = probationRemark(s);
                  return (
                    <tr key={s.id}>
                      <td className="whitespace-nowrap font-mono text-[13px]">{s.staffId}</td>
                      <td className="min-w-[9rem]"><button className="link text-left font-medium" onClick={() => setTimeline(s.id)} title="Work history">{s.name}</button></td>
                      <td className="min-w-[10rem]">
                        {o && model.officeById.has(o.id) ? <button className="link text-left" onClick={() => nav({ page: 'office', id: o.id }, { highlight: s.id })}>{model.label(o)}</button> : o?.name}
                        <div className="text-xs text-muted">{[areaName(o?.areaId), regionName(o?.regionId)].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td className="num whitespace-nowrap">{s.joinedOn ? fmtDate(s.joinedOn) : '—'}</td>
                      <td className={cls('min-w-[12rem] text-[13px]', rem.includes('exceeded') ? 'text-danger' : 'text-muted')}>{s.probationMonths ? `${s.probationMonths} months · ` : ''}{rem}</td>
                    </tr>
                  );
                })}
                {!rows.length && <tr><td colSpan={5} className="py-8 text-center text-muted">{mine.length ? 'Nobody matches these filters.' : 'No trainees here yet. Add one with New hire and the designation “Trainee”.'}</td></tr>}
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
        </aside>
      </div>
      {timeline && <PersonTimeline staffRef={timeline} onClose={() => setTimeline(null)} />}
    </>
  );
}
