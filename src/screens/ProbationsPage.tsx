// Probations (v2.3): everyone on probation, when their confirmation is due, and where the paperwork stands.
// Seen by HO HRM, the Hiring admin and the Confirmation admin.
import { useMemo, useRef, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, useKeep } from '../state';
import { Icon, Modal, Notice, PageHead, ProgramChip, Stat } from '../components/ui';
import { RequestDecision, type DecisionMode } from '../components/StaffDialogs';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { countRequests, DeletedList, deletedCount, RequestRecords, requestsWith, StatusFilter, type RecStatus } from '../components/Records';
import { FormFiles, formStatus, latest } from '../components/ConfirmForms';
import { isConfirmAdmin, stepIsMine } from '../data/scope';
import type { Staff, StaffRequest } from '../data/types';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { downloadXlsx, fileStamp } from '../lib/excel';
import { progress } from '../lib/requests';

type Status = '' | 'soon' | 'overdue' | 'open' | 'notconfirmed';
const DAY = 86_400_000;
const daysLeft = (ymd: string) => Math.round((Date.parse(ymd + 'T00:00:00Z') - Date.parse(todayYmd() + 'T00:00:00Z')) / DAY);
const monthOf = (ymd: string) => ymd.slice(0, 7);
const monthLabel = (ym: string) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shiftMonth = (ym: string, n: number) => { const d = new Date(ym + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };

export function ProbationsPage() {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const confirmer = isConfirmAdmin(me);
  const blank = { q: '', regionId: '', from: '', to: '', status: '' as Status, day: '' };
  const [f, setF] = useKeep('probations.f', blank);
  const [view, setView] = useKeep<'list' | 'month' | 'records'>('probations.view', 'list');
  const [recStatus, setRecStatus] = useKeep<RecStatus>('probations.status', 'Done');
  const [month, setMonth] = useKeep('probations.month', monthOf(todayYmd()));
  const [deciding, setDeciding] = useState<{ r: StaffRequest; mode: DecisionMode } | null>(null);
  const [bulk, setBulk] = useState<File[] | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const people = useMemo(() => model.staff.filter((s) => s.status === 'Active' && s.employment === 'Probation'), [model.staff]);
  /** Latest confirmation per person (open, or the last "no"). */
  const confOf = useMemo(() => {
    const m = new Map<string, StaffRequest>();
    for (const r of model.requests) {
      if (r.kind !== 'CONFIRM' || !r.staffRef || (r.status !== 'Pending' && r.status !== 'Rejected')) continue;
      const had = m.get(r.staffRef);
      if (!had || had.status !== 'Pending' && (r.status === 'Pending' || had.createdAt < r.createdAt)) m.set(r.staffRef, r);
    }
    return m;
  }, [model.requests]);
  const officeOf = (s: Staff) => model.allOfficeById.get(s.officeId);
  const regionName = (id?: string | null) => (id ? model.regionById.get(id)?.name.replace(/ Region$/, '') ?? '' : '');

  const statusOf = (s: Staff): Status => {
    const r = confOf.get(s.id);
    if (r?.status === 'Pending') return 'open';
    if (r?.status === 'Rejected') return 'notconfirmed';
    if (s.probationEnd && s.probationEnd < todayYmd()) return 'overdue';
    return 'soon';
  };

  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return people.filter((s) => {
      const o = officeOf(s), end = s.probationEnd ?? '';
      if (f.regionId && o?.regionId !== f.regionId) return false;
      if (f.from && end < f.from) return false;
      if (f.to && end > f.to) return false;
      if (f.day && end !== f.day) return false;
      if (view === 'month' && !f.day && monthOf(end) !== month) return false;
      if (f.status === 'soon' && !(end && daysLeft(end) >= 0 && daysLeft(end) <= 30)) return false;
      if (f.status === 'overdue' && !(end && end < todayYmd())) return false;
      if (f.status === 'open' && statusOf(s) !== 'open') return false;
      if (f.status === 'notconfirmed' && statusOf(s) !== 'notconfirmed') return false;
      if (q && !s.staffId.includes(q) && !s.name.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, z) => (a.probationEnd ?? '9').localeCompare(z.probationEnd ?? '9') || a.name.localeCompare(z.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, f, view, month, confOf, model.allOfficeById]);

  const thisMonth = monthOf(todayYmd());
  const open = model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Pending');
  const stats = {
    total: people.length,
    month: people.filter((s) => s.probationEnd && monthOf(s.probationEnd) === thisMonth).length,
    overdue: people.filter((s) => s.probationEnd && s.probationEnd < todayYmd()).length,
    open: open.length,
    formsBack: open.filter((r) => latest(model.files, r.id, 'FILLED')).length,
  };

  // month view: how many probations end on each day
  const byDay = useMemo(() => {
    const m = new Map<string, number>();
    people.forEach((s) => { if (s.probationEnd && monthOf(s.probationEnd) === month) m.set(s.probationEnd, (m.get(s.probationEnd) ?? 0) + 1); });
    return m;
  }, [people, month]);
  const monthTotal = [...byDay.values()].reduce((a, b) => a + b, 0);
  const first = new Date(month + '-01T00:00:00Z');
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const daysIn = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();

  const exportRows = () => act(() => downloadXlsx(`Probations_${fileStamp()}.xlsx`, [{
    name: 'Probations',
    headers: ['Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Region', 'Joined', 'Months', 'Probation ends', 'Days left', 'Confirmation', 'Form'],
    rows: rows.map((s) => {
      const o = officeOf(s), r = confOf.get(s.id);
      return [s.staffId, s.name, s.designation, s.program, o?.name ?? '', regionName(o?.regionId), s.joinedOn ? fmtDate(s.joinedOn) : '', s.probationMonths ?? '',
        s.probationEnd ? fmtDate(s.probationEnd) : '', s.probationEnd ? daysLeft(s.probationEnd) : '',
        r ? (r.status === 'Pending' ? `Open · ${progress(r)} validations` : `Not confirmed (${r.decidedBy ?? ''})`) : 'Not open yet',
        r ? formStatus(model.files, r).text : ''];
    }),
    textCols: [0],
  }]));

  const startConf = (s: Staff) => act(() => store.startConfirmation(s.id), `Confirmation opened for ${s.name}. The office head and the Hiring admin are told.`);

  return (
    <>
      <PageHead
        title="Probations"
        sub="Everyone on probation and when their confirmation is due. Confirmations open by themselves 30 days before probation ends."
        actions={<>
          {confirmer && <button className="btn btn-primary" onClick={() => pick.current?.click()}><Icon name="upload" /> Upload forms</button>}
          <input ref={pick} type="file" multiple accept=".xlsx,.xls,.xlsm" className="sr-only" aria-label="Choose forms"
            onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) setBulk(fs); }} />
          <button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" /> Excel</button>
        </>}
      />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Stat label="On probation" value={stats.total} onClick={() => { setView('list'); setF(blank); }} />
        <Stat label="Due this month" value={stats.month} onClick={() => { setMonth(thisMonth); setView('month'); setF(blank); }} />
        <Stat label="Deadline exceeded" value={stats.overdue} tone={stats.overdue ? 'danger' : undefined} onClick={() => { setView('list'); setF({ ...blank, status: 'overdue' }); }} />
        <Stat label="Confirmations open" value={stats.open} onClick={() => { setView('list'); setF({ ...blank, status: 'open' }); }} />
        <Stat label="Filled forms back" value={`${stats.formsBack} of ${stats.open}`} tone="ok" />
      </div>

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-6">
        <div className="col-span-2">
          <label className="label" htmlFor="pb-q">Staff ID or name</label>
          <input id="pb-q" className="input" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="pb-status">Show</label>
          <select id="pb-status" className="input" value={f.status} onChange={(e) => set({ status: e.target.value as Status })}>
            <option value="">Everyone</option>
            <option value="soon">Due in 30 days</option>
            <option value="overdue">Deadline exceeded</option>
            <option value="open">Confirmation open</option>
            <option value="notconfirmed">Not confirmed</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pb-from">Ends from</label>
          <input id="pb-from" type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="pb-to">to</label>
          <input id="pb-to" type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="pb-region">Region</label>
          <select id="pb-region" className="input" value={f.regionId} onChange={(e) => set({ regionId: e.target.value })}>
            <option value="">All</option>
            {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-line p-0.5" role="tablist">
          {(['list', 'month', 'records'] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} className={cls('rounded px-3 py-1 text-sm font-medium', view === v ? 'bg-brand-soft text-brand' : 'text-muted')} onClick={() => { setView(v); set({ day: '' }); }}>
              {v === 'list' ? 'On probation' : v === 'month' ? 'Month view' : 'Confirmation records'}
            </button>
          ))}
        </div>
        {(f.q || f.status || f.from || f.to || f.regionId || f.day) && <button className="btn btn-ghost btn-sm" onClick={() => setF(blank)}>Clear filters</button>}
      </div>

      {view === 'month' && (
        <div className="panel mb-3 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <button className="btn btn-sm" onClick={() => { setMonth(shiftMonth(month, -1)); set({ day: '' }); }} aria-label="Previous month">‹</button>
            <div className="text-center">
              <div className="font-display font-semibold">{monthLabel(month)}</div>
              <div className="text-xs text-muted">{monthTotal} probation{monthTotal === 1 ? '' : 's'} end this month</div>
            </div>
            <button className="btn btn-sm" onClick={() => { setMonth(shiftMonth(month, 1)); set({ day: '' }); }} aria-label="Next month">›</button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1 font-medium text-muted">{d}</div>)}
            {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
            {Array.from({ length: daysIn }, (_, i) => {
              const ymd = `${month}-${String(i + 1).padStart(2, '0')}`;
              const n = byDay.get(ymd) ?? 0;
              return (
                <button key={ymd} disabled={!n} onClick={() => set({ day: f.day === ymd ? '' : ymd })}
                  className={cls('min-h-[3rem] rounded-md border p-1 text-left', f.day === ymd ? 'border-brand bg-brand-soft' : 'border-line', ymd === todayYmd() && 'ring-1 ring-brand', !n && 'opacity-60')}
                  aria-label={`${fmtDate(ymd)}: ${n} due`}>
                  <div className="text-[11px] text-muted">{i + 1}</div>
                  {n > 0 && <div className="num text-base font-semibold text-brand">{n}</div>}
                </button>
              );
            })}
          </div>
          {f.day && <p className="mt-2 text-sm">Showing {fmtDate(f.day)} only. <button className="link" onClick={() => set({ day: '' })}>Whole month</button></p>}
        </div>
      )}

      {view === 'records' ? (() => {
        const confDel = (d: { kind: string; ref: string }) => d.kind === 'REQUEST' && !!model.hidden?.requests.some((r) => r.id === d.ref && r.kind === 'CONFIRM');
        const list = (recStatus === 'Done' ? model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Approved').sort((a, z) => (z.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
          : requestsWith(model.requests, ['CONFIRM'], recStatus)).filter((r) => { const q = f.q.trim().toLowerCase(); return !q || r.staffId.includes(q) || r.name.toLowerCase().includes(q); });
        return <>
          <StatusFilter value={recStatus} onChange={setRecStatus} counts={{ ...countRequests(model.requests, ['CONFIRM']), Done: model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Approved').length, Deleted: deletedCount(model, confDel) }} />
          {recStatus === 'Deleted' ? <DeletedList match={confDel} /> : <RequestRecords list={list} empty={recStatus === 'Done' ? 'Nobody confirmed through the tracker yet.' : `No ${recStatus.toLowerCase()} confirmations.`} />}
        </>;
      })() : <>
      <div className="mb-2 text-sm text-muted">{rows.length} {rows.length === 1 ? 'person' : 'people'}</div>
      <div className="panel tbl-wrap max-h-[75vh]">
        <table className="tbl">
          <thead>
            <tr><th>Probation ends</th><th>Staff ID</th><th>Name</th><th>Office</th><th>Confirmation</th><th>Form</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const o = officeOf(s), r = confOf.get(s.id), end = s.probationEnd;
              const dl = end ? daysLeft(end) : null;
              const mine = r?.status === 'Pending' && (me.role === 'Admin' || r.steps.some((st) => st.status === 'Waiting' && st.role !== 'Admin' && stepIsMine(me, st)));
              return (
                <tr key={s.id}>
                  <td className="whitespace-nowrap">
                    {end ? fmtDate(end) : '—'}
                    {dl !== null && <div className={cls('text-xs', dl < 0 ? 'font-medium text-danger' : dl <= 30 ? 'text-warn' : 'text-muted')}>{dl < 0 ? `${-dl} days ago — deadline exceeded` : dl === 0 ? 'today' : `in ${dl} days`}</div>}
                  </td>
                  <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                  <td className="min-w-[9rem]">
                    <PersonLink staffRef={s.id} name={s.name} /> <ProgramChip p={s.program} />
                    <div className="text-xs text-muted">{s.designation} · joined {fmtDate(s.joinedOn)} · {s.probationMonths} months</div>
                  </td>
                  <td className="min-w-[9rem]">
                    <OfficeLink id={o?.id} name={o?.name} highlight={s.id} />
                    <div className="text-xs text-muted">{regionName(o?.regionId)}</div>
                  </td>
                  <td className="min-w-[9rem]">
                    {!r && <span className="text-muted">Not open yet</span>}
                    {r?.status === 'Pending' && <><span className="chip bg-warn-soft text-warn">Open</span> <span className="text-xs text-muted">{progress(r)} validations</span>
                      <div className="text-xs text-muted">{r.steps.map((st) => `${st.label}: ${st.status === 'Waiting' ? 'waiting' : st.status.toLowerCase()}`).join(' · ')}</div></>}
                    {r?.status === 'Rejected' && <><span className="chip bg-danger-soft text-danger">Not confirmed</span><div className="text-xs text-muted">{r.decidedBy}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</div></>}
                  </td>
                  <td className="min-w-[14rem]">
                    {r?.status === 'Pending' ? <><div className={cls('mb-1 text-xs font-medium', formStatus(model.files, r).tone)}>{formStatus(model.files, r).text}</div><FormFiles r={r} compact /></> : <span className="text-muted">—</span>}
                  </td>
                  <td className="whitespace-nowrap text-right">
                    {mine && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r: r!, mode: 'approve' })}>{me.role === 'Admin' ? 'Validate' : 'Confirm'}</button>}{' '}
                    {mine && <button className="btn btn-sm" onClick={() => setDeciding({ r: r!, mode: 'reject' })}>Do not confirm</button>}
                    {confirmer && r?.status !== 'Pending' && <button className="btn btn-sm" onClick={() => startConf(s)}>{r ? 'Open again' : 'Open now'}</button>}
                  </td>
                </tr>
              );
            })}
            {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-muted">{people.length ? 'Nobody matches these filters.' : 'Nobody is on probation. New hires added as "Probation" show up here.'}</td></tr>}
          </tbody>
        </table>
      </div>
      </>}

      {deciding && <RequestDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
      {bulk && <BulkUpload files={bulk} onClose={() => setBulk(null)} />}
    </>
  );
}

/** "Upload forms": many files at once, each matched to an open confirmation by the Staff ID in its file name. */
function BulkUpload({ files, onClose }: { files: File[]; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const open = model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Pending');
  const matches = files.map((file) => {
    const digits = file.name.replace(/\.[^.]+$/, '');
    const r = open.find((x) => digits.includes(x.staffId));
    return { file, r, excel: /\.(xlsx|xls|xlsm)$/i.test(file.name) };
  });
  const good = matches.filter((m) => m.r && m.excel);
  const send = async () => {
    setBusy(true);
    const ok = await act(async () => {
      for (const m of good) await store.uploadFile(m.r!.id, 'BLANK', m.file);
    }, `${good.length} form${good.length === 1 ? '' : 's'} sent. Each Branch Manager has been told.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal title="Send confirmation forms" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !good.length} onClick={send}>{busy ? 'Sending…' : `Send ${good.length} form${good.length === 1 ? '' : 's'}`}</button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted">Each file goes to the confirmation whose Staff ID is in its file name, e.g. <span className="font-mono">0230041126 Md Rahim.xlsx</span>. The head of each office is told to fill it and send it back.</p>
        {matches.some((m) => !m.r || !m.excel) && <Notice>Files marked “not matched” are skipped. Rename them with the Staff ID, or upload them one by one from the person’s row.</Notice>}
        <ul className="divide-y divide-line rounded-md border border-line">
          {matches.map((m) => (
            <li key={m.file.name} className="flex flex-wrap items-center justify-between gap-2 p-2">
              <span className="min-w-0 break-all">{m.file.name}</span>
              {!m.excel ? <span className="chip bg-danger-soft text-danger">Not an Excel file</span>
                : m.r ? <span className="text-xs"><span className="chip bg-ok/10 text-ok">Matched</span> {m.r.name} · {m.r.officeName}</span>
                : <span className="chip bg-warn-soft text-warn">Not matched</span>}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
