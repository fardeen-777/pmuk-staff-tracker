import { useMemo } from 'react';
import { useAction, useApp, type SummaryTab } from '../state';
import { Icon, NumLink, PageHead, Tabs } from '../components/ui';
import { activeOffices, countsByOffice, GRP_LABEL, GRPS, latest, sortOffices, sum, updatedSince, type Counts } from '../lib/stats';

// v2.4.2: PME and PMF are each split into BM / AM / RM / CM & Loan, then Others (Accounts & OA), then Trainees.
const PROGS = [['PME', 'pmeBy', 'pme', 'text-pme'], ['PMF', 'pmfBy', 'pmf', 'text-pmf']] as const;
const ROW2 = '!top-[33px]'; // second header row sticks under the first
const progHead1 = () => PROGS.map(([p, , , tone]) => <th key={p} colSpan={GRPS.length + 1} className={cls('border-l border-line text-center', tone)}>{p}</th>);
const progHead2 = () => PROGS.flatMap(([p]) => [
  ...GRPS.map((g, i) => <th key={p + g} className={cls(ROW2, 'px-1.5 text-right', i === 0 && 'border-l border-line')}>{GRP_LABEL[g]}</th>),
  <th key={p + 't'} className={cls(ROW2, 'px-1.5 text-right')}>Total</th>,
]);
const progCells = (c: Counts, link?: (n: number) => React.ReactNode) => PROGS.flatMap(([p, by, tot]) => [
  ...GRPS.map((g, i) => <td key={p + g} className={cls('num px-1.5 text-right', i === 0 && 'border-l border-line')}>{link ? link(c[by][g]) : c[by][g].toLocaleString('en-US')}</td>),
  <td key={p + 't'} className="num px-1.5 text-right font-medium">{link ? link(c[tot]) : c[tot].toLocaleString('en-US')}</td>,
]);
const progXlsHead = PROGS.flatMap(([p]) => [...GRPS.map((g) => `${p} ${GRP_LABEL[g]}`), `${p} total`]);
const progXls = (c: Counts) => PROGS.flatMap(([, by, tot]) => [...GRPS.map((g) => c[by][g]), c[tot]]);
const OTHERS = 'Others (Accounts & OA)';
import { cls, fmtDate, pct } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';
import { DesignationBreakdown, designationRows } from './DesignationBreakdown';
import { GLOBAL_ORDER } from '../data/designations';
import type { Office } from '../data/types';
import { S } from '../strings';

interface GroupRow { id: string; name: string; region?: string; offices: Office[]; c: Counts; updated: number; latest: string | null }

export function Summaries({ tab }: { tab: SummaryTab }) {
  const { model, nav, summaryFilter: f, setSummaryFilter } = useApp();
  const act = useAction();
  const counts = useMemo(() => countsByOffice(model), [model]);
  const offices = useMemo(() => sortOffices(model, activeOffices(model)), [model]);

  const inFilter = (o: Office) =>
    (!f.regionId || o.regionId === f.regionId) && (!f.areaId || o.areaId === f.areaId) && (tab !== 'office' || !f.type || o.type === f.type);
  const filtered = offices.filter(inFilter);
  const filteredIds = new Set(filtered.map((o) => o.id));
  const filteredStaff = model.staff.filter((s) => s.status === 'Active' && filteredIds.has(s.officeId));

  const group = (keyOf: (o: Office) => string | null, name: (k: string) => string, region?: (k: string) => string): GroupRow[] => {
    const m = new Map<string, Office[]>();
    filtered.forEach((o) => {
      const k = keyOf(o);
      if (!k) return;
      m.set(k, [...(m.get(k) ?? []), o]);
    });
    return [...m.entries()]
      .map(([id, os]) => ({
        id, name: name(id), region: region?.(id), offices: os, c: sum(os.map((o) => counts.get(o.id)!)),
        updated: os.filter((o) => updatedSince(o, f.since)).length, latest: latest(os),
      }))
      .sort((a, z) => (a.region ?? '').localeCompare(z.region ?? '') || a.name.localeCompare(z.name));
  };

  const regionRows = group((o) => o.regionId, (k) => model.regionById.get(k)?.name ?? k);
  // Region Offices sit under no Area; they appear in the Area Summary as "Region Office" rows
  const areaRows = group(
    (o) => o.areaId ?? `ro:${o.regionId}`,
    (k) => (k.startsWith('ro:') ? 'Region Office' : model.areaById.get(k)?.name ?? k),
    (k) => model.regionById.get(k.startsWith('ro:') ? k.slice(3) : model.areaById.get(k)?.regionId ?? '')?.name ?? '',
  );
  const officeRows = filtered.filter((o) => !f.notUpdatedOnly || !updatedSince(o, f.since));

  const goArea = (regionId: string) => { setSummaryFilter({ regionId, areaId: '' }); nav({ page: 'summary', tab: 'area' }); };
  const goOffices = (regionId: string, areaId: string, notUpdatedOnly = false) => {
    setSummaryFilter({ regionId, areaId, type: '', notUpdatedOnly });
    nav({ page: 'summary', tab: 'office' });
  };

  const areasForFilter = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);

  const totalsRow = (rows: GroupRow[]) => {
    const c = sum(rows.map((r) => r.c));
    const n = rows.reduce((a, r) => a + r.offices.length, 0);
    const u = rows.reduce((a, r) => a + r.updated, 0);
    return { c, n, u, latest: latest(rows.flatMap((r) => r.offices)) };
  };

  const groupTable = (rows: GroupRow[], kind: 'region' | 'area') => {
    const t = totalsRow(rows);
    return (
      <div className="panel tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              {kind === 'area' && <th rowSpan={2}>Region</th>}
              <th rowSpan={2}>{kind === 'region' ? 'Region' : 'Area'}</th>
              <th rowSpan={2} className="text-right">Offices</th>
              <th rowSpan={2} className="text-right">Staff</th>
              {progHead1()}
              <th rowSpan={2} className="border-l border-line text-right" title="Accounts, Office Assistants and other staff without a PME / PMF tag">Others<div className="font-normal normal-case">(Accounts &amp; OA)</div></th>
              <th rowSpan={2} className="text-right">Trainees</th>
              <th rowSpan={2} className="text-right">Updated</th>
              <th rowSpan={2} className="text-right">Not updated</th>
              <th rowSpan={2} className="text-right">% updated</th>
              <th rowSpan={2}>Latest update</th>
            </tr>
            <tr>{progHead2()}</tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const regionId = kind === 'region' ? r.id : r.offices[0].regionId;
              const areaId = kind === 'area' && !r.id.startsWith('ro:') ? r.id : '';
              const drillOffices = () => (kind === 'region' ? goOffices(regionId, '') : goOffices(regionId, areaId));
              const isRo = r.id.startsWith('ro:');
              return (
                <tr key={r.id}>
                  {kind === 'area' && <td className="whitespace-nowrap text-muted">{r.region?.replace(/ Region$/, '')}</td>}
                  <td className="whitespace-nowrap font-medium">
                    {kind === 'region' ? (
                      <button className="link" onClick={() => goArea(r.id)}>{r.name}</button>
                    ) : isRo ? (
                      <button className="link" onClick={() => nav({ page: 'office', id: r.offices[0].id })}>{r.name}</button>
                    ) : (
                      <button className="link" onClick={() => goOffices(regionId, areaId)}>{r.name}</button>
                    )}
                  </td>
                  <td className="text-right"><NumLink n={r.offices.length} onClick={kind === 'region' ? () => goArea(r.id) : drillOffices} /></td>
                  <td className="text-right font-medium"><NumLink n={r.c.total} onClick={drillOffices} /></td>
                  {progCells(r.c, (n) => <NumLink n={n} onClick={drillOffices} />)}
                  <td className="border-l border-line text-right"><NumLink n={r.c.common} onClick={drillOffices} /></td>
                  <td className="text-right"><NumLink n={r.c.trainee} onClick={drillOffices} /></td>
                  <td className="text-right"><NumLink n={r.updated} onClick={drillOffices} tone="text-ok" /></td>
                  <td className="text-right"><NumLink n={r.offices.length - r.updated} onClick={() => goOffices(regionId, areaId, true)} tone="text-danger" /></td>
                  <td className="num text-right">{pct(r.updated, r.offices.length)}</td>
                  <td className="whitespace-nowrap">{r.latest ? fmtDate(r.latest) : <span className="text-muted">{S.never}</span>}</td>
                </tr>
              );
            })}
            <tr className="font-semibold [&>td]:bg-sunken">
              {kind === 'area' && <td />}
              <td>Total</td>
              <td className="num text-right">{t.n}</td>
              <td className="num text-right">{t.c.total.toLocaleString('en-US')}</td>
              {progCells(t.c)}
              <td className="num border-l border-line text-right">{t.c.common.toLocaleString('en-US')}</td>
              <td className="num text-right">{t.c.trainee.toLocaleString('en-US')}</td>
              <td className="num text-right">{t.u}</td>
              <td className="num text-right">{t.n - t.u}</td>
              <td className="num text-right">{pct(t.u, t.n)}</td>
              <td className="whitespace-nowrap">{t.latest ? fmtDate(t.latest) : ''}</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
  };

  const exportCurrent = () => {
    const sinceNote = `Updated = changed or reviewed on or after ${fmtDate(f.since)}`;
    const groupSheet = (rows: GroupRow[], kind: 'region' | 'area') => {
      const t = totalsRow(rows);
      const headers = [...(kind === 'area' ? ['Region'] : []), kind === 'region' ? 'Region' : 'Area', 'Offices', 'Staff', ...progXlsHead, OTHERS, 'Trainees (not in staff)', 'Updated', 'Not updated', '% updated', 'Latest update'];
      const body = rows.map((r) => [...(kind === 'area' ? [r.region ?? ''] : []), r.name, r.offices.length, r.c.total, ...progXls(r.c), r.c.common, r.c.trainee, r.updated, r.offices.length - r.updated, r.offices.length ? Math.round((r.updated / r.offices.length) * 100) / 100 : 0, r.latest ? fmtDate(r.latest) : 'Never']);
      body.push([...(kind === 'area' ? [''] : []), 'Total', t.n, t.c.total, ...progXls(t.c), t.c.common, t.c.trainee, t.u, t.n - t.u, t.n ? Math.round((t.u / t.n) * 100) / 100 : 0, t.latest ? fmtDate(t.latest) : '']);
      return { headers, rows: body };
    };
    let sheet;
    if (tab === 'region') sheet = { name: 'Region Summary', title: `Region Summary — ${sinceNote}`, ...groupSheet(regionRows, 'region') };
    else if (tab === 'area') sheet = { name: 'Area Summary', title: `Area Summary — ${sinceNote}`, ...groupSheet(areaRows, 'area') };
    else if (tab === 'office')
      sheet = {
        name: 'Office Summary', title: `Office Summary — ${sinceNote}`,
        headers: ['Region', 'Area', 'Type', 'Office', 'Total', ...progXlsHead, OTHERS, 'Trainees (not in total)', 'Last updated', 'Last reviewed', 'Updated by', 'Status'],
        rows: officeRows.map((o) => {
          const c = counts.get(o.id)!;
          return [model.regionById.get(o.regionId)?.name, o.areaId ? model.areaById.get(o.areaId)?.name : 'Region Office', o.type, model.label(o), c.total, ...progXls(c), c.common, c.trainee, o.lastUpdatedOn ? fmtDate(o.lastUpdatedOn) : 'Never', o.lastReviewedOn ? fmtDate(o.lastReviewedOn) : '', o.lastUpdatedBy ?? '', updatedSince(o, f.since) ? 'Updated' : 'Not updated'];
        }),
      };
    else {
      const rows = designationRows(filteredStaff, GLOBAL_ORDER).map(([d, r]) => [d, r.pme, r.pmf, r.common, r.pme + r.pmf + r.common + r.missing]);
      sheet = { name: 'Designation Summary', headers: ['Designation', 'PME', 'PMF', 'Others (no tag)', 'Total'], rows };
    }
    return act(() => downloadXlsx(`${sheet.name.replace(/ /g, '_')}_${fileStamp()}.xlsx`, [sheet]));
  };

  return (
    <>
      <PageHead
        title="Summaries"
        sub={model.me.role === 'Admin' || model.me.role === 'HO' ? 'All Regions. Every number opens the next level down.' : 'Offices in your scope. Every number opens the next level down.'}
        actions={<button className="btn" onClick={exportCurrent}><Icon name="download" /> {S.exportExcel}</button>}
      />
      <Tabs
        value={tab}
        onChange={(t) => nav({ page: 'summary', tab: t })}
        items={[
          { value: 'region', label: 'Region' },
          { value: 'area', label: 'Area' },
          { value: 'office', label: 'Office' },
          { value: 'designation', label: 'Designation' },
        ]}
      />

      <div className="mb-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        {tab !== 'region' && model.regions.length > 1 && (
          <div className="sm:w-48">
            <label className="label" htmlFor="sf-region">Region</label>
            <select id="sf-region" className="input" value={f.regionId} onChange={(e) => setSummaryFilter({ regionId: e.target.value, areaId: '' })}>
              <option value="">All Regions</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {(tab === 'office' || tab === 'designation') && areasForFilter.length > 1 && (
          <div className="sm:w-48">
            <label className="label" htmlFor="sf-area">Area</label>
            <select id="sf-area" className="input" value={f.areaId} onChange={(e) => setSummaryFilter({ areaId: e.target.value })}>
              <option value="">All Areas</option>
              {areasForFilter.map((a) => <option key={a.id} value={a.id}>{a.name}{!f.regionId ? ` (${model.regionById.get(a.regionId)?.name.replace(/ Region$/, '')})` : ''}</option>)}
            </select>
          </div>
        )}
        {tab === 'office' && (
          <div className="sm:w-40">
            <label className="label" htmlFor="sf-type">Type</label>
            <select id="sf-type" className="input" value={f.type} onChange={(e) => setSummaryFilter({ type: e.target.value })}>
              <option value="">All types</option>
              <option>Region Office</option>
              <option>Area Office</option>
              <option>Branch</option>
            </select>
          </div>
        )}
        {tab !== 'designation' && (
          <div className="sm:w-44">
            <label className="label" htmlFor="sf-since" title={S.updatedSince}>Updated since</label>
            <input id="sf-since" type="date" className="input" value={f.since} onChange={(e) => e.target.value && setSummaryFilter({ since: e.target.value })} />
          </div>
        )}
        {tab === 'office' && (
          <label className="col-span-2 flex items-center gap-2 pb-2 text-sm">
            <input id="sf-notupdated" type="checkbox" className="h-4 w-4" checked={f.notUpdatedOnly} onChange={(e) => setSummaryFilter({ notUpdatedOnly: e.target.checked })} />
            Not updated since {fmtDate(f.since)} only
          </label>
        )}
        {(f.regionId || f.areaId || f.type || f.notUpdatedOnly) && tab !== 'region' && (
          <button className="btn btn-ghost btn-sm mb-1" onClick={() => setSummaryFilter({ regionId: '', areaId: '', type: '', notUpdatedOnly: false })}>Clear filters</button>
        )}
      </div>

      {tab === 'region' && groupTable(regionRows, 'region')}
      {tab === 'area' && groupTable(areaRows, 'area')}
      {tab === 'office' && (
        <div className="panel tbl-wrap max-h-[75vh]">
          <table className="tbl">
            <thead>
              <tr>
                <th rowSpan={2}>Region</th><th rowSpan={2}>Area</th><th rowSpan={2}>Type</th><th rowSpan={2}>Office</th>
                <th rowSpan={2} className="text-right">Total</th>
                {progHead1()}
                <th rowSpan={2} className="border-l border-line text-right" title="Accounts, Office Assistants and other staff without a PME / PMF tag">Others<div className="font-normal normal-case">(Accounts &amp; OA)</div></th>
                <th rowSpan={2} className="text-right">Trainees</th>
                <th rowSpan={2}>Last updated</th><th rowSpan={2}>Last reviewed</th><th rowSpan={2}>Updated by</th>
              </tr>
              <tr>{progHead2()}</tr>
            </thead>
            <tbody>
              {officeRows.map((o) => {
                const c = counts.get(o.id)!;
                const upd = updatedSince(o, f.since);
                return (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap text-muted">{model.regionById.get(o.regionId)?.name.replace(/ Region$/, '')}</td>
                    <td className="whitespace-nowrap text-muted">{o.areaId ? model.areaById.get(o.areaId)?.name : '—'}</td>
                    <td className="whitespace-nowrap text-muted">{o.type}</td>
                    <td className="min-w-[12rem]"><button className="link text-left font-medium" onClick={() => nav({ page: 'office', id: o.id }, { breakdown: true })}>{model.label(o)}</button></td>
                    <td className="text-right font-medium"><NumLink n={c.total} onClick={() => nav({ page: 'office', id: o.id })} /></td>
                    {progCells(c)}
                    <td className="num border-l border-line text-right">{c.common}</td>
                    <td className="num text-right text-muted">{c.trainee || ''}</td>
                    <td className={cls('whitespace-nowrap', !upd && 'font-medium text-danger')}>{o.lastUpdatedOn ? fmtDate(o.lastUpdatedOn) : S.notUpdated}</td>
                    <td className={cls('whitespace-nowrap', !upd && !o.lastUpdatedOn && 'text-danger')}>{o.lastReviewedOn ? fmtDate(o.lastReviewedOn) : <span className="text-muted">—</span>}</td>
                    <td className="whitespace-nowrap text-muted">{o.lastUpdatedBy ?? ''}</td>
                  </tr>
                );
              })}
              {!officeRows.length && <tr><td colSpan={20} className="py-6 text-center text-muted">No offices match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'designation' && (
        <DesignationBreakdown staff={filteredStaff} />
      )}
      {tab !== 'designation' && <p className="mt-2 text-xs text-muted">“Updated” = roster changed or marked as reviewed on or after {fmtDate(f.since)}.</p>}
    </>
  );
}
