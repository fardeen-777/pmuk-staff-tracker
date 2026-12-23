import { CommentDot } from '../components/OfficeExtras';
import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Modal, NumLink, PageHead, Stat, Icon } from '../components/ui';
import { ActivityItem } from '../components/ActivityItem';
import { activeOffices, countsByOffice, GRP_NAME, sortOffices, sum, updatedSince, type Counts } from '../lib/stats';
import { isOverdue, KIND_LABEL, OVERDUE_DAYS, waitingForMe } from '../lib/requests';
import { cls, daysSince, firstOfMonthYmd, fmtDate, lastTouch } from '../lib/util';
import type { Activity, Office } from '../data/types';
import { OfficePage } from './OfficePage';
import { PeopleListModal } from '../components/PeopleList';
import type { Staff } from '../data/types';
import { S } from '../strings';
import { hoRolesLabel, ROLE_LABEL } from '../data/types';

export function Home() {
  const { model } = useApp();
  if (model.me.role === 'BM') {
    if (!model.me.officeId || !model.officeById.has(model.me.officeId))
      return <p className="text-muted">Your account is not linked to an active branch. Ask HO HRM to check your user settings.</p>;
    return <><WaitingBanner /><OfficePage officeId={model.me.officeId} /></>;
  }
  if (model.me.role === 'Admin' || model.me.role === 'HO') return <AdminHome />;
  return <ManagerHome />;
}

/** "3 requests wait for your approval" for BM, AM, RM, HR&Admin and the HO admins. */
function WaitingBanner() {
  const { model, nav } = useApp();
  const n = waitingForMe(model.me, model.requests).length;
  if (!n) return null;
  return (
    <button className="panel mb-4 flex w-full items-center justify-between gap-2 border-warn/50 px-3 py-2 text-left text-sm hover:border-warn" onClick={() => nav({ page: 'requests' })}>
      <span><strong className="text-warn">{n} request{n === 1 ? '' : 's'}</strong> waiting for your approval.</span>
      <Icon name="chevron" className="h-3.5 w-3.5 text-muted" />
    </button>
  );
}

function ManagerHome() {
  const { model, nav } = useApp();
  const [staleOnly, setStale] = useState(false);
  const counts = useMemo(() => countsByOffice(model), [model]);
  const offices = sortOffices(model, activeOffices(model));
  const stale = model.settings.staleDays;
  const isStale = (o: Office) => {
    const d = daysSince(lastTouch(o));
    return d === null || d > stale;
  };
  const total = sum(offices.map((o) => counts.get(o.id)!));
  const staleCount = offices.filter(isStale).length;
  const shown = staleOnly ? offices.filter(isStale) : offices;
  const me = model.me;
  const scope = me.areaId ? model.areaById.get(me.areaId)?.name : me.regionId ? model.regionById.get(me.regionId)?.name : 'All Regions';
  const showArea = me.role === 'RM' || me.role === 'HRA';

  return (
    <>
      <PageHead
        eyebrow={ROLE_LABEL[me.role]}
        title={scope}
        sub={me.role === 'HRA' ? `${offices.length} offices. Open an office to start a transfer, resignation, new hire or leave; approve your Region's requests under Requests.` : `${offices.length} offices in your scope`}
        actions={me.role === 'HRA' ? <button className="btn btn-primary" onClick={() => nav({ page: 'requests' })}>Requests</button> : undefined}
      />
      <WaitingBanner />
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Staff" value={total.total.toLocaleString('en-US')} />
        <Stat label="PME" value={total.pme} tone="pme" />
        <Stat label="PMF" value={total.pmf} tone="pmf" />
        <Stat label="Trainees" value={total.trainee} sub="Not in staff count" onClick={() => nav({ page: 'inactive', tab: 'trainees' })} />
        <Stat label="Offices" value={offices.length} />
        <Stat label={`Not updated in ${stale} days`} value={staleCount} tone={staleCount ? 'danger' : 'ok'} onClick={() => setStale((s) => !s)} sub={staleOnly ? 'Showing these only' : 'Tap to filter'} />
      </div>

      <div className="panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <h2 className="font-display font-semibold">Offices</h2>
          <label className="flex items-center gap-2 text-sm">
            <input id="stale-only" type="checkbox" checked={staleOnly} onChange={(e) => setStale(e.target.checked)} className="h-4 w-4" />
            Only offices not updated in {stale} days
          </label>
        </div>
        <div className="tbl-wrap max-h-[70vh]">
          <table className="tbl">
            <thead>
              <tr>
                <th>Office</th>
                {showArea && <th>Area</th>}
                <th className="text-right">Staff</th>
                <th className="text-right">PME</th>
                <th className="text-right">PMF</th>
                <th className="text-right">Trainees</th>
                <th>Last updated</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((o) => {
                const c = counts.get(o.id)!;
                const d = daysSince(lastTouch(o));
                return (
                  <tr key={o.id}>
                    <td className="min-w-[12rem]">
                      <button className="link text-left font-medium" onClick={() => nav({ page: 'office', id: o.id })}>{model.label(o)}</button><CommentDot officeId={o.id} />
                      {o.type !== 'Branch' && <div className="text-xs text-muted">{o.type}</div>}
                    </td>
                    {showArea && <td className="whitespace-nowrap text-muted">{o.type === 'Region Office' ? '—' : model.areaById.get(o.areaId!)?.name}</td>}
                    <td className="num text-right font-medium">{c.total}</td>
                    <td className="num text-right">{c.pme}</td>
                    <td className="num text-right">{c.pmf}</td>
                    <td className="num text-right text-muted">{c.trainee || ''}</td>
                    <td className="whitespace-nowrap">{o.lastUpdatedOn ? fmtDate(o.lastUpdatedOn) : <span className="text-muted">{S.never}</span>}</td>
                    <td className="whitespace-nowrap">
                      {d === null ? (
                        <span className="chip bg-danger-soft text-danger">Never updated</span>
                      ) : d > stale ? (
                        <span className="chip bg-danger-soft text-danger">Not updated in {d} days</span>
                      ) : (
                        <span className="chip bg-ok/10 text-ok">{d === 0 ? 'Today' : `${d} day${d === 1 ? '' : 's'} ago`}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr><td colSpan={8} className="py-6 text-center text-muted">Every office has been updated or reviewed in the last {stale} days.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** "By designation" row (v2.4.2, Recovery split out in v2.4.6): each box shows PMF and PME; the last box shows
 *  ABM (Accounts) and Office Assistants follow in their own boxes (v2.4.24). */
function DesignationBoxes({ t, onOpen }: { t: Counts; onOpen: () => void }) {
  const n = (x: number) => x.toLocaleString('en-US');
  const box = 'panel flex min-w-0 flex-col items-start px-2.5 py-2 text-left hover:border-brand sm:px-3 sm:py-2.5';
  const label = 'truncate text-[11px] font-medium uppercase tracking-wide text-muted sm:text-xs';
  return (
    <section className="mb-5" aria-labelledby="bydes-h">
      <h2 id="bydes-h" className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">By designation</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {(['CM', 'BM', 'AM', 'RM', 'REC'] as const).map((g) => (
          <button key={g} className={box} onClick={onOpen}
            title={g === 'CM' ? 'Community Managers and ABM (Loan)' : g === 'REC' ? 'Every designation with "Recovery" in its name' : GRP_NAME[g]}>
            <div className={label}>{GRP_NAME[g]}</div>
            <div className="num mt-1 font-display text-2xl font-semibold">{n(t.pmfBy[g] + t.pmeBy[g])}</div>
            <div className="mt-0.5 flex gap-3 text-sm"><span className="num"><span className="font-semibold text-pmf">PMF</span> {n(t.pmfBy[g])}</span><span className="num"><span className="font-semibold text-pme">PME</span> {n(t.pmeBy[g])}</span></div>
          </button>
        ))}
        {/* v2.4.24: Accounts and OA in their own boxes */}
        <button className={box} onClick={onOpen} title="Assistant Branch Manager (Accounts), incl. ABM (Acc) Inc. CM-1">
          <div className={label}>Accounts</div>
          <div className="num mt-1 font-display text-2xl font-semibold">{n(t.acc)}</div>
          <div className="mt-0.5 text-sm text-muted">ABM (Accounts)</div>
        </button>
        <button className={box} onClick={onOpen} title="Office Assistants at every level">
          <div className={label}>OA</div>
          <div className="num mt-1 font-display text-2xl font-semibold">{n(t.oa)}</div>
          <div className="mt-0.5 text-sm text-muted">Office Assistant</div>
        </button>
      </div>
    </section>
  );
}

function AdminHome() {
  const { model, nav, setSummaryFilter, version } = useApp();
  const act = useAction();
  const admin = model.me.role === 'Admin';
  const [feed, setFeed] = useState<Activity[]>([]);
  const [roster, setRoster] = useState(false);
  useEffect(() => {
    if (admin) store.listActivity({ limit: 15 }).then(setFeed);
  }, [version, admin]);
  const openReq = model.requests.filter((r) => r.status === 'Pending');
  const overdue = openReq.filter(isOverdue).length;
  const counts = useMemo(() => countsByOffice(model), [model]);
  const offices = activeOffices(model);
  const t = sum(offices.map((o) => counts.get(o.id)!));
  const since = firstOfMonthYmd();
  const updated = offices.filter((o) => updatedSince(o, since)).length;
  const never = offices.filter((o) => !lastTouch(o)).length;

  const regionRows = model.regions.map((r) => {
    const os = offices.filter((o) => o.regionId === r.id);
    return { r, c: sum(os.map((o) => counts.get(o.id)!)), upd: os.filter((o) => updatedSince(o, since)).length, n: os.length };
  });
  const maxStaff = Math.max(1, ...regionRows.map((x) => x.c.total));

  const openOfficeSummary = (notUpdatedOnly: boolean) => {
    setSummaryFilter({ regionId: '', areaId: '', type: '', since, notUpdatedOnly });
    nav({ page: 'summary', tab: 'office' });
  };

  return (
    <>
      {!admin && <WaitingBanner />}
      <PageHead eyebrow={admin ? 'HO HRM · Admin' : model.me.hoRoles?.length ? hoRolesLabel(model.me.hoRoles) : 'HO User'} title="Field staff at a glance" sub={`${model.regions.length} Regions · ${offices.length} offices · counted from the live rosters`}
        actions={<button className="btn" onClick={() => setRoster(true)}><Icon name="download" className="h-4 w-4" />Download roster</button>} />
      {roster && <RosterDialog onClose={() => setRoster(false)} />}
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Total staff" value={t.total.toLocaleString('en-US')} onClick={() => nav({ page: 'summary', tab: 'region' })} />
        <Stat label="PME" value={t.pme.toLocaleString('en-US')} tone="pme" />
        <Stat label="PMF" value={t.pmf.toLocaleString('en-US')} tone="pmf" />
        <Stat label="Trainees" value={t.trainee.toLocaleString('en-US')} sub="Not in total staff" onClick={() => nav({ page: 'inactive', tab: 'trainees' })} />
        <Stat label="Updated this month" value={`${updated} / ${offices.length}`} tone={updated === offices.length ? 'ok' : undefined} onClick={() => openOfficeSummary(false)} sub="Changed or reviewed" />
        <Stat label="Never updated" value={never} tone={never ? 'danger' : 'ok'} onClick={() => openOfficeSummary(true)} sub="Open the list" />
      </div>
      <DesignationBoxes t={t} onOpen={() => nav({ page: 'summary', tab: 'designation' })} />
      <SamityBox />

      {openReq.length > 0 && (
        <button className="panel mb-4 flex w-full items-center justify-between gap-2 border-warn/50 px-3 py-2 text-left text-sm hover:border-warn" onClick={() => nav({ page: 'requests' })}>
          <span>
            <strong className="text-warn">{openReq.length} request{openReq.length === 1 ? '' : 's'}</strong> waiting{admin ? ' for your validation' : ''}
            {' '}({(['TRANSFER', 'RESIGN', 'HIRE', 'REMOVE', 'LEAVE', 'CONFIRM', 'STAFFID', 'REJOIN', 'POSTING', 'EXTEND', 'UNDO'] as const).map((k) => [k, openReq.filter((r) => r.kind === k).length] as const).filter(([, n]) => n).map(([k, n]) => `${n} ${KIND_LABEL[k].toLowerCase()}${n === 1 ? '' : 's'}`).join(', ')})
            {admin && overdue > 0 && <> · <strong className="text-danger">{overdue} older than {OVERDUE_DAYS} days</strong></>}
          </span>
          <Icon name="chevron" className="h-3.5 w-3.5 text-muted" />
        </button>
      )}
      <div className={cls('grid gap-4', admin && 'lg:grid-cols-[1.35fr_1fr]')}>
        {admin && <section className="panel min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
            <h2 className="font-display font-semibold">Latest changes {model.unread > 0 && <span className="chip ml-1 bg-danger text-white">{model.unread} unread</span>}</h2>
            <div className="flex gap-2">
              <button className="btn btn-sm" disabled={!model.unread} onClick={() => act(() => store.markRead('all'))}>{S.markAllRead}</button>
              <button className="btn btn-sm" onClick={() => nav({ page: 'activity' })}>Activity log</button>
            </div>
          </div>
          <div className="divide-y divide-line px-3">
            {feed.length === 0 && <p className="py-6 text-center text-sm text-muted">No changes yet. When a Branch Manager saves, it appears here straight away.</p>}
            {feed.map((a) => (
              <div key={a.id} className={cls(!a.readByAdmin && '-mx-3 border-l-2 border-l-brand bg-brand-soft/40 px-3')}>
                <ActivityItem a={a} onMarkRead={() => act(() => store.markRead([a.id]))} />
              </div>
            ))}
          </div>
        </section>}

        <div className={cls('min-w-0 gap-4', admin ? 'flex flex-col' : 'grid lg:grid-cols-[1.35fr_1fr]')}>
          <section className="panel">
            <div className="border-b border-line px-3 py-2"><h2 className="font-display font-semibold">Regions</h2></div>
            <div className="tbl-wrap max-h-[440px]">
              <table className="tbl">
                <thead>
                  <tr><th rowSpan={2}>Region</th><th rowSpan={2} className="text-right">Staff</th><th colSpan={3} className="text-center">Samity</th><th rowSpan={2}>Updated</th></tr>
                  <tr><th className="!top-[33px] text-right font-normal">Assigned</th><th className="!top-[33px] text-right font-normal">Not assigned</th><th className="!top-[33px] text-right font-normal">Not set</th></tr>
                </thead>
                <tbody>
                  {regionRows.map(({ r, c, upd, n }) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">
                        <button className="link" onClick={() => { setSummaryFilter({ regionId: r.id, areaId: '' }); nav({ page: 'summary', tab: 'area' }); }}>{r.name.replace(/ Region$/, '')}</button>
                        <div className="mt-1 h-1 rounded bg-sunken" aria-hidden="true">
                          <div className="h-1 rounded bg-brand/60" style={{ width: `${(c.total / maxStaff) * 100}%` }} />
                        </div>
                      </td>
                      <td className="text-right"><NumLink n={c.total} /></td>
                      <td className="num text-right">{c.samYes.toLocaleString('en-US')}</td>
                      <td className="num text-right">{c.samNo.toLocaleString('en-US')}</td>
                      <td className={cls('num text-right', c.samUnset ? 'text-warn' : 'text-muted')}>{c.samUnset.toLocaleString('en-US')}</td>
                      <td className="num whitespace-nowrap text-muted"><span className={cls(upd === n ? 'text-ok' : upd === 0 ? 'text-danger' : 'text-ink')}>{upd}</span> / {n}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td>Total</td>
                    <td className="num text-right">{t.total.toLocaleString('en-US')}</td>
                    <td className="num text-right">{t.samYes.toLocaleString('en-US')}</td>
                    <td className="num text-right">{t.samNo.toLocaleString('en-US')}</td>
                    <td className="num text-right">{t.samUnset.toLocaleString('en-US')}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel p-3">
            <h2 className="mb-2 font-display font-semibold">Quick links</h2>
            <div className="grid grid-cols-2 gap-2">
              {(admin ? [
                ['Region Summary', () => nav({ page: 'summary', tab: 'region' })],
                ['Designation Summary', () => nav({ page: 'summary', tab: 'designation' })],
                ['Offices not updated', () => openOfficeSummary(true)],
                ['Requests', () => nav({ page: 'requests' })],
                ['Import Excel', () => nav({ page: 'admin', tab: 'data' })],
                ['Users', () => nav({ page: 'admin', tab: 'users' })],
                ['Offices', () => nav({ page: 'admin', tab: 'offices' })],
              ] : [
                ['Region Summary', () => nav({ page: 'summary', tab: 'region' })],
                ['Office Summary', () => nav({ page: 'summary', tab: 'office' })],
                ['Designation Summary', () => nav({ page: 'summary', tab: 'designation' })],
                ['Offices not updated', () => openOfficeSummary(true)],
                ['Leave', () => nav({ page: 'leave' })],
                ['Transfers', () => nav({ page: 'transfers' })],
                ['Requests', () => nav({ page: 'requests' })],
                ['Open an office', () => nav({ page: 'admin', tab: 'offices' })],
              ]).map(([l, f]) => (
                <button key={l as string} className="btn justify-between" onClick={f as () => void}>
                  {l as string} <Icon name="chevron" className="h-3.5 w-3.5 text-muted" />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

/** v2.4.7: the monthly roster in HR's Employee roster template (HO only). */
function RosterDialog({ onClose }: { onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [ym, setYm] = useState(() => new Date().toISOString().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    setBusy(true);
    const ok = await act(async () => (await import('../lib/roster')).downloadRoster(model, ym), (n) => `Roster downloaded: ${n.toLocaleString('en-US')} people.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal title="Download roster" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !ym} onClick={go}>{busy ? 'Preparing…' : 'Download'}</button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">The Employee roster template, filled from the site: everyone on the rosters, plus people who left in that month and people temporarily resigned.</p>
        <Field label="Month" htmlFor="ro-month" hint={ym ? `Statuses as on ${fmtDate(new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10))}` : undefined}>
          <input id="ro-month" type="month" className="input" value={ym} onChange={(e) => setYm(e.target.value)} />
        </Field>
        <p className="text-xs text-muted">Permanent Date and Samity Assigned Staff come out empty for anyone they have not been filled in for yet.</p>
      </div>
    </Modal>
  );
}

/** v2.4.16: who is collecting from samities — samity-assigned staff by designation, PMF / PME. */
function SamityBox() {
  const { model } = useApp();
  const n = (x: number) => x.toLocaleString('en-US');
  const data = useMemo(() => {
    const live = new Set(activeOffices(model).map((o) => o.id));
    const rows = new Map<string, { pmf: number; pme: number; none: number }>();
    const noProg: Staff[] = []; // v2.4.25: samity-assigned staff with no PME / PMF — listed when the number is clicked
    let notAssigned = 0, notSet = 0;
    for (const s of model.staff) {
      if (s.status !== 'Active' || !live.has(s.officeId) || s.designation === 'Trainee' || s.employment === 'Trainee') continue;
      if (s.samity !== 'Yes') { if (s.samity === 'No') notAssigned++; else notSet++; continue; }
      const r = rows.get(s.designation || 'No designation') ?? { pmf: 0, pme: 0, none: 0 };
      if (s.program === 'PME') r.pme++; else if (s.program === 'PMF' || s.program === 'UNITED') r.pmf++; else { r.none++; noProg.push(s); }
      rows.set(s.designation || 'No designation', r);
    }
    const list = [...rows.entries()].map(([d, r]) => ({ d, ...r, total: r.pmf + r.pme + r.none, rec: /recovery/i.test(d) }))
      .sort((a, z) => Number(a.rec) - Number(z.rec) || z.total - a.total);
    const tot = list.reduce((a, r) => ({ pmf: a.pmf + r.pmf, pme: a.pme + r.pme, none: a.none + r.none }), { pmf: 0, pme: 0, none: 0 });
    const part = (rec: boolean) => list.filter((r) => r.rec === rec).reduce((a, r) => ({ pmf: a.pmf + r.pmf, pme: a.pme + r.pme, total: a.total + r.total }), { pmf: 0, pme: 0, total: 0 });
    const cmLoan = (d: string) => !/recovery/i.test(d) && /^(Community Manager|Assistant Branch Manager \(Loan\))/.test(d);
    const cm = list.filter((r) => cmLoan(r.d)).reduce((a, r) => ({ pmf: a.pmf + r.pmf, pme: a.pme + r.pme, total: a.total + r.total }), { pmf: 0, pme: 0, total: 0 });
    return { list, tot, all: tot.pmf + tot.pme + tot.none, cm, rec: part(true), notAssigned, notSet, noProg };
  }, [model]);
  const split = (x: { pmf: number; pme: number }) => (
    <span className="mt-0.5 flex gap-3 text-sm"><span className="num"><span className="font-semibold text-pmf">PMF</span> {n(x.pmf)}</span><span className="num"><span className="font-semibold text-pme">PME</span> {n(x.pme)}</span></span>
  );
  const none = data.tot.none > 0;
  const [showNoProg, setShowNoProg] = useState<string | null>(null); // designation, or '' for all
  const noProgList = showNoProg === null ? [] : data.noProg.filter((s) => !showNoProg || (s.designation || 'No designation') === showNoProg);
  return (
    <section className="mb-5" aria-labelledby="samity-h">
      <h2 id="samity-h" className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">Samity assigned</h2>
      <div className="panel grid gap-4 p-3 sm:p-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div className="grid grid-cols-3 gap-3 lg:grid-cols-1">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted sm:text-xs">Total</div>
            <div className="num mt-1 font-display text-3xl font-semibold">{n(data.all)}</div>
            {split(data.tot)}
          </div>
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted sm:text-xs">CM &amp; Loan</div>
            <div className="num mt-1 font-display text-xl font-semibold">{n(data.cm.total)}</div>
            {split(data.cm)}
          </div>
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted sm:text-xs">Recovery</div>
            <div className="num mt-1 font-display text-xl font-semibold">{n(data.rec.total)}</div>
            {split(data.rec)}
          </div>
        </div>
        <div className="min-w-0">
          <div className="tbl-wrap">
            <table className="tbl text-sm">
              <thead><tr><th>Designation</th><th className="text-right">PMF</th><th className="text-right">PME</th>{none && <th className="text-right">No program</th>}<th className="text-right">Total</th></tr></thead>
              <tbody>
                {data.list.map((r) => (
                  <tr key={r.d}><td>{r.d}</td><td className="num text-right">{n(r.pmf)}</td><td className="num text-right">{n(r.pme)}</td>{none && <td className="text-right"><NumLink n={r.none} tone="text-warn" onClick={() => setShowNoProg(r.d)} /></td>}<td className="num text-right font-semibold">{n(r.total)}</td></tr>
                ))}
                {!data.list.length && <tr><td colSpan={5} className="py-6 text-center text-muted">Nobody is tagged as samity assigned yet.</td></tr>}
              </tbody>
              {data.list.length > 0 && (
                <tfoot><tr className="font-semibold"><td>Total</td><td className="num text-right">{n(data.tot.pmf)}</td><td className="num text-right">{n(data.tot.pme)}</td>{none && <td className="text-right"><NumLink n={data.tot.none} tone="text-warn" onClick={() => setShowNoProg('')} /></td>}<td className="num text-right">{n(data.all)}</td></tr></tfoot>
              )}
            </table>
          </div>
          <p className="mt-2 text-xs text-muted">Not assigned: {n(data.notAssigned)} · Not set: {n(data.notSet)} · Trainees are not counted.{none && ' Click a “No program” number to see who; set their program with Edit on their office page.'}</p>
        </div>
      </div>
      {showNoProg !== null && (
        <PeopleListModal title={`Samity assigned, no program${showNoProg ? ` — ${showNoProg}` : ''}`} sub="PME / PMF not set" people={noProgList}
          file="Samity_No_Program" onClose={() => setShowNoProg(null)} />
      )}
    </section>
  );
}
