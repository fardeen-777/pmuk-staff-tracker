import { useEffect, useMemo, useRef, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Icon, Modal, Notice, PageHead, ProgramChip, Stat, Tabs } from '../components/ui';
import { LeaveDialog, RequestDecision, ResignDialog, TransferDialog, type DecisionMode } from '../components/StaffDialogs';
import { canEditRoster, canRestore, canStartHire, canStartLeave, canStartResign, canStartRoster, canStartTransfer, signsIn } from '../data/scope';
import { OFFICE_LEVEL, PROGRAMS, REMOVE_REASONS, type Employment, type Office, type Program, type Staff, type StaffRequest } from '../data/types';
import { cls, fmtDate, fmtDateTime, joinedFromId, joinedKey, staffIdWarning, todayYmd } from '../lib/util';
import { activeLeaveMap, leaveStatus, leaveText, recentTransferIn, remarksWithLeave } from '../lib/leave';
import { canCancel, isOverdue, myWaitingStep, openRequestMap, pendingByStaff, probationRemark, progress, requestRemark } from '../lib/requests';
import { OfficeConfirmations } from '../components/ConfirmForms';
import { downloadXlsx, fileStamp, safeName } from '../lib/excel';
import { S } from '../strings';
import { DesignationBreakdown } from './DesignationBreakdown';

type SortKey = 'seniority' | 'staffId' | 'name' | 'designation' | 'program' | 'joined';
type RosterTab = 'active' | 'transferred' | 'removed';

export function OfficePage({ officeId }: { officeId: string }) {
  const { model, nav, highlight, openBreakdown } = useApp();
  const office = model.officeById.get(officeId);
  if (!office || model.me.role === 'Staff')
    return (
      <div className="panel mx-auto max-w-md p-6 text-center">
        <Icon name="alert" className="mx-auto mb-2 h-6 w-6 text-danger" />
        <h1 className="font-display text-lg font-semibold">{S.accessDenied}</h1>
        <p className="mt-1 text-sm text-muted">The office may be outside your scope, or the link is wrong.</p>
        <button className="btn mt-4" onClick={() => nav({ page: 'home' })}>{S.backHome}</button>
      </div>
    );
  return <Roster office={office} highlight={highlight} openBreakdown={openBreakdown} />;
}

function Roster({ office, highlight, openBreakdown }: { office: Office; highlight: string | null; openBreakdown: boolean }) {
  const { model, nav } = useApp();
  const act = useAction();
  const me = model.me;
  const editable = canEditRoster(me, office); // edit details, leave, mark reviewed
  const starter = canStartRoster(me, office); // removals (HO HRM's apply at once, others wait for HO HRM)
  const hirer = canStartHire(me, office); // new hires: BM / AM / RM for their own office, HR&Admin, HO HRM
  const leaveStarter = canStartLeave(me, office);
  const admin = me.role === 'Admin';
  const [tab, setTab] = useState<RosterTab>('active');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'seniority', dir: 1 });
  const [form, setForm] = useState<{ mode: 'add' } | { mode: 'edit'; s: Staff } | null>(null);
  const [removing, setRemoving] = useState<Staff | null>(null);
  const [moving, setMoving] = useState<Staff | null>(null);
  const [onLeave, setOnLeave] = useState<Staff | null>(null);
  const [resigning, setResigning] = useState<Staff | null>(null);
  const [deciding, setDeciding] = useState<{ r: StaffRequest; mode: DecisionMode } | null>(null);
  const [restoring, setRestoring] = useState<Staff | null>(null);
  const [confirmReview, setConfirmReview] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(openBreakdown);

  const level = OFFICE_LEVEL[office.type];
  const desigOrder = useMemo(() => {
    const m = new Map<string, number>();
    model.designations.filter((d) => d.level === level).forEach((d) => m.set(d.name, d.order));
    return m;
  }, [model.designations, level]);

  const all = model.staff.filter((s) => s.officeId === office.id);
  const active = all.filter((s) => s.status === 'Active');
  const removed = all.filter((s) => s.status === 'Removed').sort((a, z) => (z.removedOn ?? '').localeCompare(a.removedOn ?? ''));
  const transferredOut = model.transfers.filter((t) => t.fromOfficeId === office.id);
  const leaveBy = useMemo(() => activeLeaveMap(model.leaves), [model.leaves]);
  const openBy = useMemo(() => openRequestMap(model.requests), [model.requests]);
  const leaveReqBy = useMemo(() => pendingByStaff(model.requests, 'LEAVE'), [model.requests]);
  const newHires = model.requests.filter((r) => r.kind === 'HIRE' && r.status === 'Pending' && r.officeId === office.id);
  const inBy = useMemo(() => recentTransferIn(model.transfers, active), [model.transfers, active]);
  const onLeaveNow = active.filter((s) => { const l = leaveBy.get(s.id); return l && leaveStatus(l) === 'On leave now'; }).length;

  const sorted = useMemo(() => {
    const rank = (s: Staff) => desigOrder.get(s.designation) ?? 999;
    const cmp: Record<SortKey, (a: Staff, z: Staff) => number> = {
      seniority: (a, z) => rank(a) - rank(z) || a.name.localeCompare(z.name),
      staffId: (a, z) => a.staffId.localeCompare(z.staffId),
      name: (a, z) => a.name.localeCompare(z.name),
      designation: (a, z) => a.designation.localeCompare(z.designation) || a.name.localeCompare(z.name),
      program: (a, z) => (a.program || 'zz').localeCompare(z.program || 'zz') || rank(a) - rank(z),
      joined: (a, z) => joinedKey(a.staffId) - joinedKey(z.staffId),
    };
    return [...active].sort((a, z) => cmp[sort.key](a, z) * sort.dir);
  }, [active, sort, desigOrder]);

  const counts = {
    total: active.length,
    pme: active.filter((s) => s.program === 'PME').length,
    pmf: active.filter((s) => s.program === 'PMF').length,
    common: active.filter((s) => s.program === 'Common').length,
  };

  const hiRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (highlight) setTimeout(() => hiRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  }, [highlight]);

  const region = model.regionById.get(office.regionId)?.name;
  const area = office.areaId ? model.areaById.get(office.areaId)?.name : null;

  const exportRoster = () =>
    act(() =>
      downloadXlsx(`${safeName(model.label(office))}_Roster_${fileStamp()}.xlsx`, [
        {
          name: 'Roster',
          title: `${model.label(office)} — ${office.type}${area ? `, ${area}` : ''}, ${region}. Exported ${fmtDate(todayYmd())}`,
          headers: ['SL', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Remarks', 'Joined'],
          rows: sorted.map((s, i) => [i + 1, s.staffId, s.name, s.designation, s.program,
            [probationRemark(s), leaveReqBy.has(s.id) ? requestRemark(leaveReqBy.get(s.id)!) : '', remarksWithLeave(s, leaveBy.get(s.id), openBy.has(s.id) ? requestRemark(openBy.get(s.id)!) : undefined)].filter(Boolean).join(' · '),
            joinedFromId(s.staffId) ?? '']),
          textCols: [1],
        },
        ...(transferredOut.length
          ? [{
              name: 'Transferred',
              headers: ['Effective date', 'Staff ID', 'Name', 'Designation', 'To office', 'New designation', 'Order no.', 'By'],
              rows: transferredOut.map((t) => [fmtDate(t.effectiveDate), t.staffId, t.name, t.fromDesignation, t.toOfficeName, t.toDesignation, t.orderRef, t.createdBy]),
              textCols: [1],
            }]
          : []),
        ...(removed.length
          ? [{
              name: 'Removed',
              headers: ['Staff ID', 'Name', 'Designation', 'PME / PMF', 'Reason', 'Note', 'Effective date', 'Removed by'],
              rows: removed.map((s) => [s.staffId, s.name, s.designation, s.program, s.removedReason, s.removedNote, s.removedOn ? fmtDate(s.removedOn) : '', s.removedBy]),
              textCols: [0],
            }]
          : []),
      ]),
    );

  const sortBtn = (key: SortKey, label: string) => (
    <button
      className="inline-flex items-center gap-1 uppercase"
      onClick={() => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: 1 }))}
      aria-label={`Sort by ${label}`}
    >
      {label}
      {sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? '▲' : '▼'}</span>}
    </button>
  );

  const missing = (s: Staff) => !s.designation || !s.program;

  const RemarksCell = ({ s }: { s: Staff }) => {
    const l = leaveBy.get(s.id);
    const tin = inBy.get(s.id);
    const rq = openBy.get(s.id);
    const lrq = leaveReqBy.get(s.id);
    const prob = probationRemark(s);
    return (
      <div className="space-y-0.5">
        {prob && <div className={cls('text-[13px] font-medium', prob.includes('exceeded') ? 'text-danger' : 'text-brand')}>{prob}</div>}
        {lrq && (
          <div className="text-[13px] font-medium text-warn">
            {requestRemark(lrq)}
            <button className="link ml-1 text-xs" onClick={() => nav({ page: 'requests' })}>View</button>
          </div>
        )}
        {rq && (
          <div className={cls('text-[13px] font-medium', rq.kind === 'TRANSFER' ? 'text-pme' : 'text-danger')}>
            {requestRemark(rq)}
            <button className="link ml-1 text-xs" onClick={() => nav({ page: 'requests' })}>View</button>
          </div>
        )}
        {l && (
          <button className={cls('block text-left text-[13px] font-medium', leaveStatus(l) === 'On leave now' ? 'text-warn' : 'text-pme')} onClick={() => setOnLeave(s)}>
            {leaveStatus(l) === 'Upcoming' && 'Upcoming: '}{leaveText(l)} <span className="font-normal">({l.category}, {l.type})</span>
          </button>
        )}
        {tin && <div className="text-xs text-muted">Transferred in from {tin.fromOfficeName}, {fmtDate(tin.effectiveDate)}</div>}
        {s.remarks && <div className="text-muted">{s.remarks}</div>}
      </div>
    );
  };

  // one open transfer / resignation / removal per person: while one waits, those buttons are hidden
  const RowActions = ({ s, compact }: { s: Staff; compact?: boolean }) => {
    const busy = openBy.has(s.id);
    return (
      <div className={cls('flex gap-1', compact ? 'flex-wrap' : 'flex-nowrap justify-end')}>
        {editable && <button className="btn btn-sm" onClick={() => setForm({ mode: 'edit', s })} aria-label={`${S.edit} ${s.name}`}><Icon name="edit" className="h-3.5 w-3.5" />{compact && ` ${S.edit}`}</button>}
        {(leaveStarter || leaveBy.has(s.id)) && <button className="btn btn-sm" onClick={() => setOnLeave(s)} aria-label={`Leave for ${s.name}`}><Icon name="calendar" className="h-3.5 w-3.5" /> Leave</button>}
        {!busy && canStartTransfer(me, office, s) && <button className="btn btn-sm" onClick={() => setMoving(s)} aria-label={`Transfer ${s.name}`}><Icon name="move" className="h-3.5 w-3.5" /> Transfer</button>}
        {!busy && canStartResign(me, office, s) && <button className="btn btn-sm" onClick={() => setResigning(s)} aria-label={`Resign ${s.name}`}><Icon name="logout" className="h-3.5 w-3.5" /> Resign</button>}
        {!busy && starter && s.id !== me.staffRef && <button className="btn btn-sm text-danger" onClick={() => setRemoving(s)} aria-label={`${S.remove} ${s.name}`}><Icon name="trash" className="h-3.5 w-3.5" />{compact && ` ${S.remove}`}</button>}
      </div>
    );
  };

  return (
    <>
      <PageHead
        eyebrow={[office.type, area, region].filter(Boolean).join(' · ')}
        title={<>{model.label(office)}{!office.isActive && <span className="chip ml-2 align-middle bg-danger-soft text-danger">Deactivated</span>}</>}
        sub={
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <span>{S.lastUpdated}: {office.lastUpdatedOn ? <><span className="text-ink">{fmtDateTime(office.lastUpdatedOn)}</span>{office.lastUpdatedBy && ` by ${office.lastUpdatedBy}`}</> : <span className="text-danger">{S.never}</span>}</span>
            <span>{S.lastReviewed}: {office.lastReviewedOn ? <><span className="text-ink">{fmtDateTime(office.lastReviewedOn)}</span>{office.lastReviewedBy && ` by ${office.lastReviewedBy}`}</> : S.never}</span>
          </span>
        }
        actions={
          <>
            {hirer && <button className="btn btn-primary" onClick={() => setForm({ mode: 'add' })}><Icon name="plus" /> {admin ? S.addStaff : 'New hire'}</button>}
            {editable && (
              <button className="btn" onClick={() => setConfirmReview(true)} title={S.markReviewedHint}>
                <Icon name="check" /> <span className="hidden sm:inline">{S.markReviewed}</span><span className="sm:hidden">Reviewed, no changes</span>
              </button>
            )}
            <button className="btn" onClick={exportRoster}><Icon name="download" /> <span className="hidden sm:inline">{S.exportExcel}</span><span className="sm:hidden">Excel</span></button>
          </>
        }
      />

      {!editable && (
        <div className="mb-3">
          <Notice kind="info">
            {!office.isActive ? 'This office is deactivated. Reactivate it in Admin → Offices to edit.'
              : me.role === 'HRA' ? 'HR&Admin can start transfers, resignations, new hires, removals and leave here. Edits are done by the BM, AM or RM.'
                : S.readOnlyNotice}
          </Notice>
        </div>
      )}

      {newHires.length > 0 && (
        <div className="panel mb-4 border-ok/40 p-3">
          <h2 className="mb-1.5 text-sm font-semibold">New hires waiting for validation ({newHires.length}) <span className="font-normal text-muted">· not counted until validated</span></h2>
          <ul className="divide-y divide-line">
            {newHires.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span className="min-w-0">
                  <span className="font-mono text-[13px]">{r.staffId}</span> · <strong>{r.name}</strong> · {r.designation} <ProgramChip p={r.program} />
                  <span className="text-xs text-muted"> · {r.payload.employment === 'Probation' ? `probation ${r.payload.probationMonths} months` : 'permanent'} · requested by {r.createdBy}, {fmtDate(r.createdAt)} · {progress(r)} validations{isOverdue(r) && <span className="text-danger"> · overdue</span>}</span>
                </span>
                <span className="flex gap-1">
                  {(admin || myWaitingStep(me, r)) && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>}
                  {(admin || myWaitingStep(me, r)) && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>Reject</button>}
                  {!admin && canCancel(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'cancel' })}>Cancel</button>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <OfficeConfirmations office={office} staff={active} />

      <div className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Stat label={S.total} value={counts.total} />
        <Stat label="PME" value={counts.pme} tone="pme" />
        <Stat label="PMF" value={counts.pmf} tone="pmf" />
        <Stat label="Common" value={counts.common} tone="common" />
        <Stat label="On leave now" value={onLeaveNow} tone={onLeaveNow ? 'pmf' : undefined} />
      </div>

      <div className="mb-4">
        <button className="link text-sm" onClick={() => setShowBreakdown((s) => !s)} aria-expanded={showBreakdown}>
          {showBreakdown ? 'Hide' : 'Show'} designation-wise breakdown
        </button>
        {showBreakdown && <div className="mt-2"><DesignationBreakdown staff={active} level={level} /></div>}
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'active', label: <>{S.active} <span className="num text-muted">({active.length})</span></> },
          { value: 'transferred', label: <>Transferred out <span className="num text-muted">({transferredOut.length})</span></> },
          { value: 'removed', label: <>{S.removed} <span className="num text-muted">({removed.length})</span></> },
        ]}
      />

      {tab === 'active' && (active.length === 0 ? (
        <div className="panel p-8 text-center text-muted">
          {S.rosterEmpty}
          {hirer && <div className="mt-3"><button className="btn btn-primary" onClick={() => setForm({ mode: 'add' })}><Icon name="plus" /> {admin ? S.addStaff : 'New hire'}</button></div>}
        </div>
      ) : (
        <>
          {/* phone: cards */}
          <div className="space-y-2 md:hidden">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Sorted by {sort.key === 'seniority' ? 'designation seniority' : sort.key}</span>
              <select id="mobile-sort" className="input w-auto py-1 text-xs" value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, dir: 1 })} aria-label="Sort">
                <option value="seniority">Seniority</option>
                <option value="name">Name</option>
                <option value="staffId">Staff ID</option>
                <option value="program">PME / PMF</option>
                <option value="joined">Joined</option>
              </select>
            </div>
            {sorted.map((s, i) => (
              <article
                key={s.id}
                ref={s.id === highlight ? (el) => (hiRef.current = el) : undefined}
                className={cls('panel p-3', missing(s) && 'border-danger bg-danger-soft/50', s.id === highlight && 'ring-2 ring-brand')}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-muted"><span className="num">#{i + 1}</span> · <span className="font-mono">{s.staffId}</span></div>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-sm">{s.designation || <span className="text-danger">No designation</span>}</div>
                  </div>
                  <ProgramChip p={s.program} />
                </div>
                <div className="mt-1 text-sm"><RemarksCell s={s} /></div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-muted">{joinedFromId(s.staffId) ? `Joined: ${joinedFromId(s.staffId)}` : 'Legacy ID'}</span>
                  <RowActions s={s} compact />
                </div>
              </article>
            ))}
          </div>

          {/* tablet / desktop: table */}
          <div className="panel tbl-wrap hidden md:block">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="w-10 text-right">{S.sl}</th>
                  <th>{sortBtn('staffId', S.staffId)}</th>
                  <th>{sortBtn('name', S.name)}</th>
                  <th>{sortBtn('designation', S.designation)}</th>
                  <th>{sortBtn('program', S.program)}</th>
                  <th>{S.remarks}</th>
                  <th>{sortBtn('joined', S.joined)}</th>
                  <th className="text-right">{sort.key !== 'seniority' && <button className="link uppercase" onClick={() => setSort({ key: 'seniority', dir: 1 })}>Reset sort</button>}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((s, i) => (
                  <tr
                    key={s.id}
                    ref={s.id === highlight ? (el) => (hiRef.current = el) : undefined}
                    className={cls(missing(s) && '[&>td]:bg-danger-soft', s.id === highlight && '[&>td]:bg-brand-soft')}
                    title={missing(s) ? S.missingFields : undefined}
                  >
                    <td className="num text-right text-muted">{i + 1}</td>
                    <td className="whitespace-nowrap font-mono text-[13px]">{s.staffId}{!joinedFromId(s.staffId) && <span className="ml-1 font-sans text-[10px] uppercase text-warn" title="Not the 10-digit format">legacy</span>}</td>
                    <td className="min-w-[10rem] font-medium">{s.name}</td>
                    <td className="min-w-[11rem]">{s.designation || <span className="text-danger">Missing</span>}</td>
                    <td><ProgramChip p={s.program} /></td>
                    <td className="min-w-[10rem] max-w-[18rem] break-words"><RemarksCell s={s} /></td>
                    <td className="num whitespace-nowrap text-muted">{joinedFromId(s.staffId) ?? '—'}</td>
                    <td className="whitespace-nowrap"><RowActions s={s} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ))}

      {tab === 'transferred' && (transferredOut.length === 0 ? (
        <div className="panel p-8 text-center text-muted">Nobody has been transferred out of this office.</div>
      ) : (
        <div className="panel tbl-wrap">
          <table className="tbl">
            <thead>
              <tr><th>Effective</th><th>{S.staffId}</th><th>{S.name}</th><th>Designation here</th><th>Status</th><th>To office</th><th>New designation</th><th>Order no.</th><th>By</th></tr>
            </thead>
            <tbody>
              {transferredOut.map((t) => (
                <tr key={t.id}>
                  <td className="whitespace-nowrap">{fmtDate(t.effectiveDate)}</td>
                  <td className="whitespace-nowrap font-mono text-[13px]">{t.staffId}</td>
                  <td className="min-w-[9rem] font-medium">{t.name}</td>
                  <td className="min-w-[10rem]">{t.fromDesignation}</td>
                  <td><span className="chip bg-pme/10 text-pme">Transferred</span></td>
                  <td className="min-w-[10rem]">{t.toOfficeName}</td>
                  <td className="min-w-[10rem]">{t.toDesignation === t.fromDesignation ? <span className="text-muted">Same</span> : t.toDesignation}</td>
                  <td className="whitespace-nowrap text-muted">{t.orderRef}</td>
                  <td className="whitespace-nowrap text-muted">{t.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {tab === 'removed' && (removed.length === 0 ? (
        <div className="panel p-8 text-center text-muted">{S.removedEmpty}</div>
      ) : (
        <div className="panel tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>{S.staffId}</th><th>{S.name}</th><th>{S.designation}</th><th>{S.program}</th><th>{S.removeReason}</th><th>{S.effectiveDate}</th><th>{S.removedBy}</th>
                {canRestore(me) && editable && <th />}
              </tr>
            </thead>
            <tbody>
              {removed.map((s) => (
                <tr key={s.id}>
                  <td className="whitespace-nowrap font-mono text-[13px]">{s.staffId}</td>
                  <td className="min-w-[9rem] font-medium">{s.name}</td>
                  <td className="min-w-[10rem]">{s.designation}</td>
                  <td><ProgramChip p={s.program} /></td>
                  <td className="min-w-[8rem]"><span className="chip bg-danger-soft text-danger">Removed</span> {s.removedReason}{s.removedNote && <div className="text-xs text-muted">{s.removedNote}</div>}</td>
                  <td className="whitespace-nowrap">{fmtDate(s.removedOn)}</td>
                  <td className="whitespace-nowrap text-muted">{s.removedBy}</td>
                  {canRestore(me) && editable && (
                    <td className="text-right"><button className="btn btn-sm" onClick={() => setRestoring(s)}><Icon name="undo" className="h-3.5 w-3.5" /> {S.restore}</button></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {form && <StaffForm office={office} staff={form.mode === 'edit' ? form.s : null} onClose={() => setForm(null)} />}
      {removing && <RemoveDialog s={removing} onClose={() => setRemoving(null)} />}
      {moving && <TransferDialog staff={moving} onClose={() => setMoving(null)} />}
      {onLeave && <LeaveDialog staff={onLeave} onClose={() => setOnLeave(null)} />}
      {resigning && <ResignDialog staff={resigning} onClose={() => setResigning(null)} />}
      {deciding && <RequestDecision r={deciding.r} mode={deciding.mode} onClose={() => setDeciding(null)} />}
      {restoring && (
        <Modal
          title={`${S.restore} ${restoring.name}?`}
          onClose={() => setRestoring(null)}
          footer={<>
            <button className="btn" onClick={() => setRestoring(null)}>{S.cancel}</button>
            <button className="btn btn-primary" onClick={async () => (await act(() => store.restoreStaff(restoring.id), `${restoring.name} is back on the active roster.`)) && setRestoring(null)}>{S.restore}</button>
          </>}
        >
          <p className="text-sm">{restoring.name} ({restoring.staffId}) goes back on the active roster of {model.label(office)} and can sign in again. They were removed as “{restoring.removedReason}” on {fmtDate(restoring.removedOn)}.</p>
        </Modal>
      )}
      {confirmReview && (
        <Modal
          title={S.markReviewed}
          onClose={() => setConfirmReview(false)}
          footer={<>
            <button className="btn" onClick={() => setConfirmReview(false)}>{S.cancel}</button>
            <button className="btn btn-primary" onClick={async () => (await act(() => store.markReviewed(office.id), 'Marked as reviewed. HO HRM has been notified.')) && setConfirmReview(false)}>Confirm review</button>
          </>}
        >
          <p className="text-sm">You confirm that the roster of <strong>{model.label(office)}</strong> ({active.length} active staff) is correct today and nothing has changed. Last Reviewed will be set to {fmtDate(todayYmd())}.</p>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------------ add / edit form
function StaffForm({ office, staff, onClose }: { office: Office; staff: Staff | null; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const level = OFFICE_LEVEL[office.type];
  const options = model.designations.filter((d) => d.level === level && !d.retired).sort((a, z) => a.order - z.order).map((d) => d.name);
  if (staff?.designation && !options.includes(staff.designation)) options.push(staff.designation);
  const [v, setV] = useState({
    staffId: staff?.staffId ?? '',
    name: staff?.name ?? '',
    designation: staff?.designation ?? '',
    program: (staff?.program ?? '') as Program | '',
    remarks: staff?.remarks ?? '',
    dob: staff?.dob ?? '',
    joinedOn: staff?.joinedOn ?? '',
    employment: (staff?.employment ?? (staff ? 'Permanent' : '')) as Employment | '',
    probationMonths: (staff?.probationMonths ?? null) as number | null,
  });
  const [touched, setTouched] = useState(false);
  const [dups, setDups] = useState<{ office: string; name: string; designation: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const idWarn = staffIdWarning(v.staffId);
  // only people who sign in (BM, AM, RM, HR&Admin) need a date of birth: asked when they are added or become one
  // date of birth: asked for everyone, required for people who sign in (BM, AM, RM, HR&Admin) when added or promoted into it
  const loginDesignation = !!v.designation && signsIn(v.designation, office.type);
  const needsDob = loginDesignation && (!staff || staff.designation !== v.designation);
  const direct = model.me.role === 'Admin';
  const canSetProbation = !staff || direct; // new hires: whoever adds them; afterwards only HO HRM changes it

  useEffect(() => {
    const t = setTimeout(() => store.findActiveByStaffId(v.staffId, staff?.id).then(setDups), 250);
    return () => clearTimeout(t);
  }, [v.staffId, staff?.id]);

  const errs = {
    staffId: !v.staffId.trim() ? 'Staff ID is required.' : '',
    name: !v.name.trim() ? 'Name is required.' : '',
    designation: !v.designation ? 'Choose a designation.' : '',
    program: !v.program ? 'Choose PME, PMF or Common.' : '',
    dob: needsDob && !v.dob ? 'Date of birth is required for this designation.' : '',
    joinedOn: !staff && !v.joinedOn ? 'Joining date is required for a new hire.' : v.employment === 'Probation' && !v.joinedOn ? 'Needed to count the probation.' : '',
    employment: !v.employment ? 'Choose Permanent or Probation.' : '',
    probationMonths: v.employment === 'Probation' && v.probationMonths !== 3 && v.probationMonths !== 6 ? 'Choose 3 or 6 months.' : '',
    dup: !staff && dups.length > 0 ? 'This Staff ID is already used. Enter the correct Staff ID.' : '',
  };
  const valid = !Object.values(errs).some(Boolean);

  const payload = { ...v, employment: (v.employment || 'Permanent') as Employment, probationMonths: v.employment === 'Probation' ? v.probationMonths : null };
  const addNew = () =>
    act(() => store.addStaff(office.id, payload),
      (res) => res.applied ? `${v.name.trim()} added to ${model.label(office)}.` : `${v.name.trim()} sent for validation as a new hire (HR&Admin, the Hiring admin and HO HRM). They appear on the roster once validated.`);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    const ok = staff
      ? await act(() => store.updateStaff(staff.id, payload), 'Saved. HO HRM has been notified.')
      : await addNew();
    setBusy(false);
    if (ok) onClose();
  };
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const probEnd = v.employment === 'Probation' && v.joinedOn && v.probationMonths
    ? (() => { const d = new Date(v.joinedOn + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + v.probationMonths!); return d.toISOString().slice(0, 10); })() : '';

  return (
    <Modal
      title={staff ? `${S.edit}: ${staff.name}` : `${S.addStaff} — ${model.label(office)}`}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{S.cancel}</button>
        <button type="submit" form="staff-form" className="btn btn-primary" disabled={busy || (!staff && dups.length > 0)}>{busy ? S.saving : staff || direct ? S.save : 'Send for validation'}</button>
      </>}
    >
      <form id="staff-form" onSubmit={submit} className="space-y-3" noValidate>
        <Field
          label={S.staffId}
          htmlFor="f-staffid"
          error={(touched && errs.staffId) || errs.dup}
          hint={idWarn ? <span className="text-warn">{idWarn}</span> : joinedFromId(v.staffId) ? `Joined: ${joinedFromId(v.staffId)}` : '10 digits, e.g. 0201590324. Last 4 digits = joining month and year.'}
        >
          <input id="f-staffid" className="input font-mono" inputMode="numeric" autoComplete="off" value={v.staffId} onChange={set('staffId')} />
        </Field>
        {!staff && !direct && <Notice kind="info">Add staff is for new hires. HR&Admin, the Hiring admin and HO HRM validate every new hire before it shows on the roster.</Notice>}
        {dups.length > 0 && (
          <Notice kind={staff ? 'warn' : 'danger'}>
            This Staff ID is already used by {dups.map((d) => `${d.name} (${d.designation}, ${d.office})`).join('; ')}. {staff ? 'Check it.' : 'Enter the correct Staff ID. If that person is moving here, use Transfer instead.'}
          </Notice>
        )}
        <Field label={S.name} htmlFor="f-name" error={touched && errs.name}>
          <input id="f-name" className="input" autoComplete="off" value={v.name} onChange={set('name')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <Field label={S.designation} htmlFor="f-desig" error={touched && errs.designation}>
            <select id="f-desig" className="input" value={v.designation} onChange={set('designation')}>
              <option value="">Choose…</option>
              {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </Field>
          <Field label={S.program} htmlFor="f-prog" error={touched && errs.program}>
            <select id="f-prog" className="input" value={v.program} onChange={set('program')}>
              <option value="">Choose…</option>
              {PROGRAMS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
        </div>
        <p className="-mt-1 text-xs text-muted">Pick the program here; never write (PME) or (PMF) inside the designation. Common = support staff in neither program.</p>
        <Field label={needsDob ? 'Date of birth' : 'Date of birth (optional)'} htmlFor="f-dob" error={touched && errs.dob} hint={v.dob ? fmtDate(v.dob) : needsDob ? 'Needed for this designation.' : undefined}>
          <input id="f-dob" type="date" className="input" max={todayYmd()} value={v.dob} onChange={set('dob')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Joining date" htmlFor="f-joined" error={touched && errs.joinedOn} hint={v.joinedOn ? fmtDate(v.joinedOn) : undefined}>
            <input id="f-joined" type="date" className="input" value={v.joinedOn} onChange={set('joinedOn')} />
          </Field>
          {canSetProbation ? (
            <Field label="Employment" htmlFor="f-emp" error={touched && (errs.employment || errs.probationMonths)}>
              <select id="f-emp" className="input" value={v.employment === 'Probation' ? `P${v.probationMonths ?? ''}` : v.employment}
                onChange={(e) => {
                  const x = e.target.value;
                  setV((o) => ({ ...o, employment: x === '' ? '' : x === 'Permanent' ? 'Permanent' : 'Probation', probationMonths: x === 'P3' ? 3 : x === 'P6' ? 6 : null }));
                }}>
                <option value="">Choose…</option>
                <option value="Permanent">Permanent</option>
                <option value="P3">Probation — 3 months</option>
                <option value="P6">Probation — 6 months</option>
              </select>
            </Field>
          ) : (
            <Field label="Employment" htmlFor="f-emp-ro" hint={staff?.employment === 'Probation' ? 'Only HO HRM changes probation.' : undefined}>
              <input id="f-emp-ro" className="input" readOnly value={staff?.employment === 'Probation' ? `Probation — ${staff.probationMonths} months` : 'Permanent'} />
            </Field>
          )}
        </div>
        {probEnd && <p className="-mt-1 text-xs text-muted">Probation ends {fmtDate(probEnd)}. The confirmation opens by itself 30 days before, and the remark shows “On probation” until it is confirmed.</p>}
        <Field label={`${S.remarks} (optional)`} htmlFor="f-remarks" hint="Leave and resignations have their own buttons on the roster.">
          <textarea id="f-remarks" className="input min-h-[64px]" value={v.remarks} onChange={set('remarks')} />
        </Field>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ remove
function RemoveDialog({ s, onClose }: { s: Staff; onClose: () => void }) {
  const act = useAction();
  const { model } = useApp();
  const direct = model.me.role === 'Admin';
  const [reason, setReason] = useState('Added by mistake');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [touched, setTouched] = useState(false);
  const err = !reason ? 'Choose a reason.' : reason === 'Other' && !note.trim() ? 'Write a short note for “Other”.' : !date ? 'Choose the effective date.' : '';
  const go = async () => {
    setTouched(true);
    if (err) return;
    if (await act(() => store.removeStaff(s.id, { reason, note, effectiveDate: date }),
      (res) => res.applied ? `${s.name} removed. You can find them under Removed.` : `Removal sent to HO HRM. ${s.name} stays on the roster until validated.`)) onClose();
  };
  return (
    <Modal
      title={`${S.remove} ${s.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{S.cancel}</button>
        <button className="btn btn-danger" onClick={go}>{direct ? S.remove : 'Send to HO HRM'}</button>
      </>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">{s.staffId} · {s.designation} · {s.program}. The record moves to the Removed tab and the person's login stops working; nothing is deleted.{!direct && ' HO HRM validates every removal first.'}</p>
        <Notice kind="info">Remove is mainly for people added by mistake. Resigned? Use <strong>Resign</strong>. Moved to another office? Use <strong>Transfer</strong>.</Notice>
        <Field label={S.removeReason} htmlFor="r-reason" error={touched && !reason ? 'Choose a reason.' : undefined}>
          <select id="r-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="">Choose…</option>
            {REMOVE_REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </Field>
        <Field label={reason === 'Other' ? S.note : `${S.note} (optional)`} htmlFor="r-note" error={touched && reason === 'Other' && !note.trim() ? 'Required for “Other”.' : undefined}>
          <input id="r-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <Field label={S.effectiveDate} htmlFor="r-date" hint={date ? fmtDate(date) : undefined}>
          <input id="r-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
