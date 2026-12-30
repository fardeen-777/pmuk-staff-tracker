import { isAccounts } from '../lib/stats';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Icon, Modal, Notice, PageHead, ProgramChip, Stat, Tabs } from '../components/ui';
import { RejoinDialog, LeaveDialog, RequestDecision, ResignDialog, TransferDialog, type DecisionMode } from '../components/StaffDialogs';
import { EditRequestDialog } from '../components/EditRequest';
import { canEditRemarks, canEditRoster, canRestore, canReview, canStartHire, canStartLeave, canStartResign, canStartRoster, canStartTransfer, signsIn } from '../data/scope';
import { isTrainee, needsProgram } from '../data/designations';
import { OFFICE_LEVEL, PROGRAMS, REMOVE_REASONS, type Employment, type Office, type Program, type Staff, type StaffRequest, type Transfer, isOnHold } from '../data/types';
import { OfficeComments, RemarksDialog } from '../components/OfficeExtras';
import { IdLink, OfficeLink, PersonLink } from '../components/Links';
import { cls, fmtDate, fmtDateTime, isPmePart, joinedFromId, joinedKey, staffIdWarning, todayYmd } from '../lib/util';
import { activeLeaveMap, leaveStatus, leaveText, recentTransferIn, remarksWithLeave } from '../lib/leave';
import { canCancel, canEditRequest, isOverdue, myWaitingStep, openRequestMap, pendingByStaff, probationRemark, progress, requestRemark } from '../lib/requests';
import { OfficeConfirmations } from '../components/ConfirmForms';
import { downloadXlsx, fileStamp, safeName } from '../lib/excel';
import { S } from '../strings';
import { DesignationBreakdown } from './DesignationBreakdown';

type SortKey = 'seniority' | 'staffId' | 'name' | 'designation' | 'program' | 'joined';
type RosterTab = 'active' | 'transferred' | 'removed';

export function OfficePage({ officeId }: { officeId: string }) {
  const { model, nav, highlight, openBreakdown, openTab } = useApp();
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
  return <Roster key={`${highlight ?? ''}:${openTab ?? ''}`} office={office} highlight={highlight} openBreakdown={openBreakdown} openTab={openTab} />;
}

function Roster({ office, highlight, openBreakdown, openTab }: { office: Office; highlight: string | null; openBreakdown: boolean; openTab: string | null }) {
  const { model, nav } = useApp();
  const act = useAction();
  const me = model.me;
  const editable = canEditRoster(me, office); // edit details (EDIT switch)
  const reviewer = canReview(me, office); // "Reviewed, no changes" (REVIEW switch)
  const reviewLabel = `Mark ${office.type === 'Branch' ? 'branch' : office.type === 'Area Office' ? 'area' : 'region'} office as reviewed`; // v2.4.18
  const remarker = canEditRemarks(me, office) && model.storage === 'database'; // remarks pencil (REMARKS switch)
  const starter = canStartRoster(me, office); // removals (HO HRM's apply at once, others wait for HO HRM)
  const hirer = canStartHire(me, office); // new hires: BM / AM / RM for their own office, HR&Admin, HO HRM
  const leaveStarter = canStartLeave(me, office);
  const admin = me.role === 'Admin';
  const [tab, setTab] = useState<RosterTab>(openTab === 'removed' || openTab === 'transferred' ? openTab : 'active');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'seniority', dir: 1 });
  const [form, setForm] = useState<{ mode: 'add' } | { mode: 'edit'; s: Staff } | null>(null);
  const [removing, setRemoving] = useState<Staff | null>(null);
  const [moving, setMoving] = useState<Staff | null>(null);
  const [onLeave, setOnLeave] = useState<Staff | null>(null);
  const [resigning, setResigning] = useState<Staff | null>(null);
  const [deciding, setDeciding] = useState<{ r: StaffRequest; mode: DecisionMode } | null>(null);
  const [editing, setEditing] = useState<StaffRequest | null>(null);
  const [restoring, setRestoring] = useState<Staff | null>(null);
  const [confirmReview, setConfirmReview] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(openBreakdown);
  const [remarking, setRemarking] = useState<Staff | null>(null);
  const [undoingT, setUndoingT] = useState<Transfer | null>(null);

  const level = OFFICE_LEVEL[office.type];
  const desigOrder = useMemo(() => {
    const m = new Map<string, number>();
    model.designations.filter((d) => d.level === level).forEach((d) => m.set(d.name, d.order));
    return m;
  }, [model.designations, level]);

  const all = model.staff.filter((s) => s.officeId === office.id);
  const everyone = all.filter((s) => s.status === 'Active');
  const active = everyone.filter((s) => !isTrainee(s)); // v2.4: trainees never count as staff
  const trainees = everyone.filter((s) => isTrainee(s)).sort((a, z) => a.name.localeCompare(z.name));
  const gone = all.filter((s) => s.status === 'Removed').sort((a, z) => (z.removedOn ?? '').localeCompare(a.removedOn ?? ''));
  const tempGone = gone.filter((s) => isOnHold(s)); // v2.4.6: their own section, can rejoin
  const removed = gone.filter((s) => !isOnHold(s));
  const rejoiner = me.role === 'Admin' || me.role === 'HO' || (me.role === 'HRA' && (!me.regionId || me.regionId === office.regionId));
  const [rejoining, setRejoining] = useState<Staff | null>(null);
  const transferredOut = model.transfers.filter((t) => t.fromOfficeId === office.id);
  const leaveBy = useMemo(() => activeLeaveMap(model.leaves), [model.leaves]);
  const openBy = useMemo(() => openRequestMap(model.requests), [model.requests]);
  const leaveReqBy = useMemo(() => pendingByStaff(model.requests, 'LEAVE'), [model.requests]);
  const staffIdReqBy = useMemo(() => pendingByStaff(model.requests, 'STAFFID'), [model.requests]);
  const newHires = model.requests.filter((r) => r.kind === 'HIRE' && r.status === 'Pending' && r.officeId === office.id);
  const inBy = useMemo(() => recentTransferIn(model.transfers, everyone), [model.transfers, everyone]);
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
    pmf: active.filter((s) => s.program === 'PMF' || s.program === 'UNITED').length,
    trainee: trainees.length,
  };
  const needs = (s: Staff) => needsProgram(s.designation, model.designations);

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
        ...(trainees.length
          ? [{
              name: 'Trainees',
              title: `Trainees at ${model.label(office)} — not counted in total staff`,
              headers: ['SL', 'Staff ID', 'Name', 'Joining date', 'Probation ends', 'Remarks'],
              rows: trainees.map((s, i) => [i + 1, s.staffId, s.name, s.joinedOn ? fmtDate(s.joinedOn) : '', s.trainingEnd ? fmtDate(s.trainingEnd) : '', [probationRemark(s), s.remarks].filter(Boolean).join(' · ')]),
              textCols: [1],
            }]
          : []),
        ...(transferredOut.length
          ? [{
              name: 'Transferred',
              headers: ['Effective date', 'Staff ID', 'Name', 'Designation', 'To office', 'New designation', 'Order no.', 'By'],
              rows: transferredOut.filter((t) => !t.undoneAt).map((t) => [fmtDate(t.effectiveDate), t.staffId, t.name, t.fromDesignation, t.toOfficeName, t.toDesignation, t.orderRef, t.createdBy]),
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

  const missing = (s: Staff) => !s.designation || (!s.program && needs(s));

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
            <button className="link ml-1 text-xs" onClick={() => nav(rq.status !== 'Scheduled' ? { page: 'requests' } : rq.kind === 'TRANSFER' ? { page: 'transfers' } : { page: 'resign' })}>View</button>
          </div>
        )}
        {staffIdReqBy.has(s.id) && (
          <div className="text-[13px] font-medium text-warn">
            {requestRemark(staffIdReqBy.get(s.id)!)}
            <button className="link ml-1 text-xs" onClick={() => nav({ page: 'requests' })}>View</button>
          </div>
        )}
        {l && (
          <button className={cls('block text-left text-[13px] font-medium', leaveStatus(l) === 'On leave now' ? 'text-warn' : 'text-pme')} onClick={() => setOnLeave(s)}>
            {leaveStatus(l) === 'Upcoming' && 'Upcoming: '}{leaveText(l)} <span className="font-normal">({l.type}, {l.category})</span>
          </button>
        )}
        {tin && <div className="text-xs text-muted">Transferred in from <OfficeLink id={tin.fromOfficeId} name={tin.fromOfficeName} />, {fmtDate(tin.effectiveDate)}</div>}
        {(s.remarks || remarker) && (
          <div className="group flex items-start gap-1 text-muted">
            {s.remarks && <span className="min-w-0">{s.remarks}</span>}
            {remarker && (
              <button className={cls('shrink-0 rounded p-0.5 hover:bg-sunken hover:text-ink', !s.remarks && 'opacity-60')} onClick={() => setRemarking(s)} aria-label={`Edit remark for ${s.name}`} title="Edit remark">
                <Icon name="edit" className="h-3 w-3" />{!s.remarks && <span className="sr-only">Add remark</span>}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  // one open transfer / resignation / removal per person: while one waits, those buttons are hidden
  const RowActions = ({ s, compact }: { s: Staff; compact?: boolean }) => {
    const busy = openBy.has(s.id);
    return (
      <div className={cls('flex gap-1', compact ? 'flex-wrap' : 'flex-nowrap justify-end')}>
        {editable && <button className="btn btn-sm" onClick={() => setForm({ mode: 'edit', s })} aria-label={`${S.edit} ${s.name}`}><Icon name="edit" className="h-3.5 w-3.5" />{compact && ` ${S.edit}`}</button>}
        {(leaveStarter || leaveBy.has(s.id)) && <button className="btn btn-sm" onClick={() => setOnLeave(s)} aria-label={`Leave for ${s.name}`}><Icon name="calendar" className="h-3.5 w-3.5" /> {leaveStarter ? 'Leave' : 'View leave'}</button>}
        {!busy && canStartTransfer(me, office, s) && <button className="btn btn-sm" onClick={() => setMoving(s)} aria-label={`Transfer ${s.name}`}><Icon name="move" className="h-3.5 w-3.5" /> Transfer</button>}
        {!busy && canStartResign(me, office, s) && <button className="btn btn-sm" onClick={() => setResigning(s)} aria-label={`Resign ${s.name}`}><Icon name="logout" className="h-3.5 w-3.5" /> Resign</button>}
        {!busy && starter && s.id !== me.staffRef && <button className="btn btn-sm text-danger" onClick={() => setRemoving(s)} aria-label={`${isTrainee(s) ? 'Delete' : S.remove} ${s.name}`}><Icon name="trash" className="h-3.5 w-3.5" />{isTrainee(s) ? ' Delete' : compact && ` ${S.remove}`}</button>}
      </div>
    );
  };

  // v2.4.23: the other part of a branch split by program across two Areas (same branch code)
  const partners = office.type === 'Branch' && office.code ? [...model.allOfficeById.values()].filter((o) => o.type === 'Branch' && o.isActive && o.id !== office.id && o.code === office.code && (isPmePart(o.name) || isPmePart(office.name))) : [];
  return (
    <>
      {/* v2.4.18: "Mark branch / area / region office as reviewed" */}
      <PageHead
        eyebrow={[office.type, area, region].filter(Boolean).join(' · ')}
        title={<>{model.label(office)}{!office.isActive && <span className="chip ml-2 align-middle bg-danger-soft text-danger">Deactivated</span>}</>}
        sub={
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <span>{S.lastUpdated}: {office.lastUpdatedOn ? <><span className="text-ink">{fmtDateTime(office.lastUpdatedOn)}</span>{office.lastUpdatedBy && ` by ${office.lastUpdatedBy}`}</> : <span className="text-danger">{S.never}</span>}</span>
            <span>{S.lastReviewed}: {office.lastReviewedOn ? <><span className="text-ink">{fmtDateTime(office.lastReviewedOn)}</span>{office.lastReviewedBy && ` by ${office.lastReviewedBy}`}</> : S.never}</span>
            {office.type === 'Branch' && (office.code || office.email || office.phone) && (
              <span className="flex w-full flex-wrap gap-x-4 gap-y-1">
                {office.code && <span>Branch code: <span className="font-mono text-ink">{office.code}</span></span>}
                {office.phone && <span>Phone: <a className="link font-mono" href={`tel:${office.phone}`}>{office.phone}</a></span>}
                {office.email && <span>Email: <span className="select-all text-ink">{office.email}</span></span>}
              </span>
            )}
            {partners.map((p) => (
              <span key={p.id} className="w-full">
                {isPmePart(office.name) ? 'PMF part of this branch' : 'PME part of this branch'}: <OfficeLink id={p.id} /> ({model.areaById.get(p.areaId ?? '')?.name ?? '—'})
              </span>
            ))}
          </span>
        }
        actions={
          <>
            {hirer && <button className="btn btn-primary" onClick={() => setForm({ mode: 'add' })}><Icon name="plus" /> {admin ? S.addStaff : 'New hire'}</button>}
            {reviewer && (
              <button className="btn" onClick={() => setConfirmReview(true)} title={S.markReviewedHint}>
                <Icon name="check" /> <span className="hidden sm:inline">{reviewLabel}</span><span className="sm:hidden">Mark as reviewed</span>
              </button>
            )}
            <button className="btn" onClick={exportRoster}><Icon name="download" /> <span className="hidden sm:inline">{S.exportExcel}</span><span className="sm:hidden">Excel</span></button>
          </>
        }
      />

      {!office.isActive && (
        <div className="mb-3"><Notice kind="info">This office is deactivated. Reactivate it in Admin → Offices to edit.</Notice></div>
      )}

      {newHires.length > 0 && (
        <div className="panel mb-4 border-ok/40 p-3">
          <h2 className="mb-1.5 text-sm font-semibold">New hires waiting for validation ({newHires.length}) <span className="font-normal text-muted">· not counted until validated</span></h2>
          <ul className="divide-y divide-line">
            {newHires.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span className="min-w-0">
                  <IdLink staffRef={r.staffRef} staffId={r.staffId} /> · <strong>{r.name}</strong> · {r.designation} <ProgramChip p={r.program} />
                  <span className="text-xs text-muted"> · {r.payload.employment === 'Probation' ? `probation ${r.payload.probationMonths} months` : 'permanent'} · requested by {r.createdBy}, {fmtDate(r.createdAt)} · {progress(r)} validations{isOverdue(r) && <span className="text-danger"> · overdue</span>}</span>
                </span>
                <span className="flex gap-1">
                  {(admin || myWaitingStep(me, r)) && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ r, mode: 'approve' })}><Icon name="check" className="h-3.5 w-3.5" /> {admin ? 'Validate' : 'Approve'}</button>}
                  {(admin || myWaitingStep(me, r)) && <button className="btn btn-sm" onClick={() => setDeciding({ r, mode: 'reject' })}>Reject</button>}
                  {canEditRequest(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(r)} aria-label={`Edit request for ${r.name}`}><Icon name="edit" className="h-3.5 w-3.5" /> Edit</button>}
                  {!admin && canCancel(me, r) && <button className="btn btn-ghost btn-sm" onClick={() => setDeciding({ r, mode: 'cancel' })}>Cancel</button>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <OfficeConfirmations office={office} staff={everyone} />
      <OfficeComments office={office} />

      <div className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Stat label={S.total} value={counts.total} sub="Trainees not included" />
        <Stat label="PME" value={counts.pme} tone="pme" />
        <Stat label="PMF" value={counts.pmf} tone="pmf" />
        <Stat label="Trainees" value={counts.trainee} sub="Counted separately" />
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
          { value: 'transferred', label: <>Transferred out <span className="num text-muted">({transferredOut.filter((t) => !t.undoneAt).length})</span></> },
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
                    <div className="text-xs text-muted"><span className="num">#{i + 1}</span> · <IdLink staffRef={s.id} staffId={s.staffId} /></div>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-sm">{s.designation || <span className="text-danger">No designation</span>}</div>
                  </div>
                  <ProgramChip p={s.program} need={needs(s)} />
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
                  <th>Samity</th>
                  <th>{S.remarks}</th>
                  <th>{sortBtn('joined', S.joined)}</th>
                  <th className="sticky right-0 z-[2] bg-sunken shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)] text-right">{sort.key !== 'seniority' && <button className="link uppercase" onClick={() => setSort({ key: 'seniority', dir: 1 })}>Reset sort</button>}</th>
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
                    <td className="whitespace-nowrap font-mono text-[13px]"><IdLink staffRef={s.id} staffId={s.staffId} />{!joinedFromId(s.staffId) && <span className="ml-1 font-sans text-[10px] uppercase text-warn" title="Not the 10-digit format">legacy</span>}</td>
                    <td className="min-w-[10rem] font-medium">{s.name}</td>
                    <td className="min-w-[11rem]">{s.designation || <span className="text-danger">Missing</span>}</td>
                    <td><ProgramChip p={s.program} need={needs(s)} /></td>
                    <td><SamityCell s={s} /></td>
                    <td className="min-w-[10rem] max-w-[18rem] break-words"><RemarksCell s={s} /></td>
                    <td className="num whitespace-nowrap text-muted">{joinedFromId(s.staffId) ?? '—'}</td>
                    <td className="sticky right-0 z-[1] bg-surface shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)] whitespace-nowrap"><RowActions s={s} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ))}

      {tab === 'active' && tempGone.length > 0 && (
        <section className="mt-5" aria-labelledby="tmp-h">
          <h2 id="tmp-h" className="mb-1.5 text-sm font-semibold">Temporarily resigned / suspended ({tempGone.length}) <span className="font-normal text-muted">· not counted in total staff</span></h2>
          <div className="panel tbl-wrap">
            <table className="tbl">
              <thead><tr>{rejoiner && <th className="w-px" />}<th>{S.staffId}</th><th>{S.name}</th><th>{S.designation}</th><th>Since</th><th>Reason</th></tr></thead>
              <tbody>
                {tempGone.map((s) => {
                  const waiting = model.requests.some((r) => r.kind === 'REJOIN' && r.status === 'Pending' && r.staffRef === s.id);
                  return (
                    <tr key={s.id} ref={s.id === highlight ? (el) => (hiRef.current = el) : undefined} className={cls(s.id === highlight && '[&>td]:bg-brand-soft')}>
                      {rejoiner && (
                        <td className="whitespace-nowrap">
                          {waiting ? <span className="chip bg-warn-soft text-warn">Rejoin waiting</span>
                            : <button className="btn btn-sm" onClick={() => setRejoining(s)} aria-label={`Rejoin ${s.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Rejoin</button>}
                        </td>
                      )}
                      <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                      <td className="min-w-[9rem] font-medium">{s.name}</td>
                      <td className="min-w-[10rem]">{s.designation} {s.program && <ProgramChip p={s.program} />}</td>
                      <td className="num whitespace-nowrap">{s.removedOn ? fmtDate(s.removedOn) : '—'}</td>
                      <td className="min-w-[10rem] text-muted">{s.removedReason === 'Suspended' && <span className="chip mr-1 bg-warn-soft text-warn">Suspended</span>}{s.removedNote ?? (s.removedReason === 'Suspended' ? '' : '—')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'active' && trainees.length > 0 && (
        <section className="mt-5" aria-labelledby="tr-h">
          <h2 id="tr-h" className="mb-1.5 text-sm font-semibold">Trainees ({trainees.length}) <span className="font-normal text-muted">· not counted in total staff</span></h2>
          <div className="panel tbl-wrap">
            <table className="tbl">
              <thead><tr><th className="w-10 text-right">{S.sl}</th><th>{S.staffId}</th><th>{S.name}</th><th>Joined</th><th>{S.remarks}</th><th className="sticky right-0 z-[2] bg-sunken shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)]" /></tr></thead>
              <tbody>
                {trainees.map((s, i) => (
                  <tr key={s.id} ref={s.id === highlight ? (el) => (hiRef.current = el) : undefined} className={cls(s.id === highlight && '[&>td]:bg-brand-soft')}>
                    <td className="num text-right text-muted">{i + 1}</td>
                    <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                    <td className="min-w-[10rem] font-medium">{s.name}</td>
                    <td className="num whitespace-nowrap text-muted">{s.joinedOn ? fmtDate(s.joinedOn) : '—'}</td>
                    <td className="min-w-[10rem] max-w-[20rem] break-words"><RemarksCell s={s} /></td>
                    <td className="sticky right-0 z-[1] bg-surface shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)] whitespace-nowrap"><RowActions s={s} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'transferred' && (transferredOut.length === 0 ? (
        <div className="panel p-8 text-center text-muted">Nobody has been transferred out of this office.</div>
      ) : (
        <div className="panel tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>{admin && <th className="w-px" />}<th>Effective</th><th>{S.staffId}</th><th>{S.name}</th><th>Designation here</th><th>Status</th><th>To office</th><th>New designation</th><th>Order no.</th><th>By</th></tr>
            </thead>
            <tbody>
              {transferredOut.map((t) => (
                <tr key={t.id} className={cls(t.undoneAt && '[&>td]:text-muted')}>
                  {admin && (
                    <td className="whitespace-nowrap">
                      {!t.undoneAt && <button className="btn btn-sm" onClick={() => setUndoingT(t)} aria-label={`Undo transfer of ${t.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button>}
                    </td>
                  )}
                  <td className="whitespace-nowrap">{fmtDate(t.effectiveDate)}</td>
                  <td className="whitespace-nowrap"><IdLink staffRef={t.staffRef} staffId={t.staffId} /></td>
                  <td className="min-w-[9rem]"><PersonLink staffRef={t.staffRef} name={t.name} /></td>
                  <td className="min-w-[10rem]">{t.fromDesignation}</td>
                  <td>{t.undoneAt ? <span className="chip bg-sunken text-muted" title={`Undone by ${t.undoneBy ?? ''}, ${fmtDateTime(t.undoneAt)}`}>Undone</span> : <span className="chip bg-pme/10 text-pme">Transferred</span>}</td>
                  <td className="min-w-[10rem]"><OfficeLink id={t.toOfficeId} name={t.toOfficeName} highlight={t.staffRef} /></td>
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
                {canRestore(me) && office.isActive && <th className="w-px" />}
                <th>{S.staffId}</th><th>{S.name}</th><th>{S.designation}</th><th>{S.program}</th><th>{S.removeReason}</th><th>{S.effectiveDate}</th><th>{S.removedBy}</th>
              </tr>
            </thead>
            <tbody>
              {removed.map((s) => (
                <tr key={s.id} ref={s.id === highlight ? (el) => (hiRef.current = el) : undefined} className={cls(s.id === highlight && '[&>td]:bg-brand-soft')}>
                  {canRestore(me) && office.isActive && (
                    <td className="whitespace-nowrap"><button className="btn btn-sm" onClick={() => setRestoring(s)} aria-label={`Undo removal of ${s.name}`}><Icon name="undo" className="h-3.5 w-3.5" /> Undo</button></td>
                  )}
                  <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                  <td className="min-w-[9rem] font-medium">{s.name}</td>
                  <td className="min-w-[10rem]">{s.designation}</td>
                  <td><ProgramChip p={s.program} /></td>
                  <td className="min-w-[8rem]"><span className="chip bg-danger-soft text-danger">Removed</span> {s.removedReason}{s.removedNote && <div className="text-xs text-muted">{s.removedNote}</div>}</td>
                  <td className="whitespace-nowrap">{fmtDate(s.removedOn)}</td>
                  <td className="whitespace-nowrap text-muted">{s.removedBy}</td>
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
      {editing && <EditRequestDialog r={editing} onClose={() => setEditing(null)} />}
      {remarking && <RemarksDialog s={remarking} onClose={() => setRemarking(null)} />}
      {rejoining && <RejoinDialog staff={rejoining} onClose={() => setRejoining(null)} />}
      {undoingT && (
        <Modal
          title={`Undo transfer — ${undoingT.name}?`}
          onClose={() => setUndoingT(null)}
          footer={<>
            <button className="btn" onClick={() => setUndoingT(null)}>{S.cancel}</button>
            <button className="btn btn-danger" onClick={async () => (await act(() => store.undoTransfer(undoingT.id), `Undone. ${undoingT.name} is back at ${undoingT.fromOfficeName}.`)) && setUndoingT(null)}>Undo transfer</button>
          </>}
        >
          <p className="text-sm">{undoingT.name} ({undoingT.staffId}) goes back to {undoingT.fromOfficeName} as {undoingT.fromDesignation}. The transfer stays in the records marked “Undone”. Everyone concerned is told.</p>
        </Modal>
      )}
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
          title={reviewLabel}
          onClose={() => setConfirmReview(false)}
          footer={<>
            <button className="btn" onClick={() => setConfirmReview(false)}>{S.cancel}</button>
            <button className="btn btn-primary" onClick={async () => (await act(() => store.markReviewed(office.id), 'Marked as reviewed. HO HRM has been notified.')) && setConfirmReview(false)}>Confirm review</button>
          </>}
        >
          <p className="text-sm">You confirm that the roster of <strong>{model.label(office)}</strong> ({active.length} active staff{trainees.length ? ` and ${trainees.length} trainee${trainees.length === 1 ? '' : 's'}` : ''}) is correct today and nothing has changed. Last Reviewed will be set to {fmtDate(todayYmd())}.</p>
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
  // v2.4.23: the other part of a branch split by program (same code; one is "<Branch> (PME)")
  const pmeSplit = office.type === 'Branch' && office.code ? [...model.allOfficeById.values()].find((o) => o.type === 'Branch' && o.isActive && o.id !== office.id && o.code === office.code && (isPmePart(o.name) || isPmePart(office.name))) : undefined;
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
    trainingStart: staff?.trainingStart ?? '',
    trainingEnd: staff?.trainingEnd ?? '',
    contractEnd: staff?.contractEnd ?? '',
    confirmedOn: staff?.confirmedOn ?? '',
    gender: (staff?.gender ?? '') as '' | 'Male' | 'Female',
    district: staff?.district ?? '',
    traineeId: staff?.traineeId ?? '',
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
  const trainee = isTrainee(v.designation); // v2.4: no PME / PMF. v2.4.8: employment Trainee with real training dates
  const needP = !!v.designation && needsProgram(v.designation, model.designations);
  const months = v.probationMonths;

  useEffect(() => {
    const t = setTimeout(() => store.findActiveByStaffId(v.staffId, staff?.id).then(setDups), 250);
    return () => clearTimeout(t);
  }, [v.staffId, staff?.id]);

  const errs = {
    staffId: !v.staffId.trim() ? 'Staff ID is required.' : '',
    name: !v.name.trim() ? 'Name is required.' : '',
    designation: !v.designation ? 'Choose a designation.' : '',
    program: needP && !v.program ? 'Choose PME or PMF for this designation.' : '',
    dob: needsDob && !v.dob ? 'Date of birth is required for this designation.' : '',
    joinedOn: !staff && !v.joinedOn ? 'Joining date is required for a new hire.' : v.employment === 'Probation' && !trainee && !v.joinedOn ? 'Needed to count the probation.' : trainee && !v.joinedOn && !v.trainingStart ? 'Needed for the training start.' : '',
    employment: !v.employment && !trainee ? 'Choose the employment type.' : '',
    probationMonths: v.employment === 'Probation' && !trainee && canSetProbation && (!months || months < 1 || months > 24 || !Number.isInteger(months)) ? 'Probation is 1 to 24 whole months.' : '',
    trainingEnd: trainee && canSetProbation && v.trainingEnd && v.trainingEnd <= (v.trainingStart || v.joinedOn) ? 'The training must end after it starts.' : '',
    contractEnd: !trainee && v.employment === 'Contractual' && canSetProbation && !v.contractEnd ? 'The contract end date is needed.' : '',
    dup: !staff && dups.length > 0 ? 'This Staff ID is already used. Enter the correct Staff ID.' : '',
  };
  const valid = !Object.values(errs).some(Boolean);

  const emp = (trainee ? 'Trainee' : v.employment === 'Trainee' ? '' : v.employment) as Employment | '';
  const probation = emp === 'Probation';
  const payload = {
    ...v, program: (needP ? v.program : '') as Program | '', employment: (emp || 'Permanent') as Employment, probationMonths: probation ? v.probationMonths ?? 6 : null,
    trainingStart: trainee ? v.trainingStart || v.joinedOn : '', trainingEnd: trainee ? v.trainingEnd : '',
    contractEnd: emp === 'Contractual' ? v.contractEnd : '', confirmedOn: emp === 'Permanent' ? v.confirmedOn : '',
  };
  const addNew = () =>
    act(() => store.addStaff(office.id, payload),
      (res) => res.applied ? `${v.name.trim()} added to ${model.label(office)}.` : `${v.name.trim()} sent for validation as a new hire (HR&Admin, the Hiring admin and HO HRM). They appear on the roster once validated.`);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    setBusy(true);
    const ok = staff
      ? await act(() => store.updateStaff(staff.id, payload),
        !direct && payload.staffId.trim() !== staff.staffId ? `Saved. The new Staff ID (${payload.staffId.trim()}) waits for HO HRM's validation; until then the old one stays.` : 'Saved.')
      : await addNew();
    setBusy(false);
    if (ok) onClose();
  };
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const probEnd = probation && v.joinedOn && v.probationMonths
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
        <div className={cls('grid gap-3', needP && 'sm:grid-cols-[1fr_9rem]')}>
          <Field label={S.designation} htmlFor="f-desig" error={touched && errs.designation}>
            <select id="f-desig" className="input" value={v.designation}
              onChange={(e) => { const d = e.target.value; setV((x) => ({ ...x, designation: d, ...(isAccounts(d) && !x.program ? { program: 'UNITED' as Program } : {}), ...(isTrainee(d) ? { employment: 'Trainee' as Employment, probationMonths: null } : x.employment === 'Trainee' ? { employment: '' as Employment | '' } : {}) })); }}>
              <option value="">Choose…</option>
              {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </Field>
          {/* v2.4.18: program is always offered (PME / PMF / UNITED); required only where the designation needs it */}
          <Field label={needP ? S.program : `${S.program} (optional)`} htmlFor="f-prog" error={touched && errs.program}>
            <select id="f-prog" className="input" value={v.program} onChange={set('program')}>
              <option value="">{needP ? 'Choose…' : 'None'}</option>
              {PROGRAMS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
        </div>
        <p className="-mt-1 text-xs text-muted">{trainee ? 'Trainees are never counted in total staff. HO HRM picks the designation at confirmation.'
          : 'Pick the program here (UNITED counts with PMF); never write (PME) or (PMF) inside the designation.'}</p>
        {pmeSplit && (v.program === 'PME') !== isPmePart(office.name) && v.program !== '' && (
          <Notice kind="warn">{isPmePart(office.name)
            ? <>This is the PME part of the branch ({model.areaById.get(office.areaId ?? '')?.name}). {v.program} staff belong to <span className="font-semibold">{pmeSplit.name}</span> ({model.areaById.get(pmeSplit.areaId ?? '')?.name}).</>
            : <>PME staff of this branch belong to <span className="font-semibold">{pmeSplit.name}</span> ({model.areaById.get(pmeSplit.areaId ?? '')?.name}), not here.</>}</Notice>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Gender" htmlFor="f-gender">
            <select id="f-gender" className="input" value={v.gender} onChange={set('gender')}>
              <option value="">Choose…</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
            </select>
          </Field>
          <Field label="Home district" htmlFor="f-district">
            <input id="f-district" className="input" autoComplete="off" value={v.district} onChange={set('district')} />
          </Field>
          <Field label="Trainee ID (if any)" htmlFor="f-trainee">
            <input id="f-trainee" className="input font-mono" inputMode="numeric" autoComplete="off" value={v.traineeId} onChange={set('traineeId')} />
          </Field>
        </div>
        <Field label={needsDob ? 'Date of birth' : 'Date of birth (optional)'} htmlFor="f-dob" error={touched && errs.dob} hint={v.dob ? fmtDate(v.dob) : needsDob ? 'Needed for this designation.' : undefined}>
          <input id="f-dob" type="date" className="input" max={todayYmd()} value={v.dob} onChange={set('dob')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Joining date" htmlFor="f-joined" error={touched && errs.joinedOn} hint={v.joinedOn ? fmtDate(v.joinedOn) : undefined}>
            <input id="f-joined" type="date" className="input" value={v.joinedOn} onChange={set('joinedOn')} />
          </Field>
          {canSetProbation ? (
            <div className="grid grid-cols-[1fr_6.5rem] gap-2">
              <Field label="Employment" htmlFor="f-emp" error={touched && errs.employment}>
                <select id="f-emp" className="input" value={trainee ? 'Trainee' : emp} disabled={trainee}
                  onChange={(e) => { const x = e.target.value as Employment | ''; setV((o) => ({ ...o, employment: x, probationMonths: x === 'Probation' ? o.probationMonths ?? 6 : null })); }}>
                  {trainee ? <option value="Trainee">Trainee</option> : <>
                    <option value="">Choose…</option>
                    <option value="Permanent">Permanent</option>
                    <option value="Probation">Probation</option>
                    <option value="Contractual">Contractual</option>
                  </>}
                </select>
              </Field>
              {probation && (
                <Field label="Months" htmlFor="f-months" error={touched && errs.probationMonths}>
                  <input id="f-months" type="number" inputMode="numeric" min={1} max={24} step={1} className="input num" value={months ?? ''}
                    onChange={(e) => setV((o) => ({ ...o, probationMonths: e.target.value === '' ? null : Number(e.target.value) }))} />
                </Field>
              )}
            </div>
          ) : (
            <Field label="Employment" htmlFor="f-emp-ro" hint={staff?.employment !== 'Permanent' ? 'Only HO HRM changes this.' : undefined}>
              <input id="f-emp-ro" className="input" readOnly value={!staff ? '' : staff.employment === 'Probation' ? `Probation — ${staff.probationMonths} months`
                : staff.employment === 'Trainee' ? `Trainee — until ${staff.trainingEnd ? fmtDate(staff.trainingEnd) : '?'}`
                : staff.employment === 'Contractual' ? `Contractual — until ${staff.contractEnd ? fmtDate(staff.contractEnd) : '?'}` : 'Permanent'} />
            </Field>
          )}
        </div>
        {canSetProbation && trainee && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Training start" htmlFor="f-tstart" hint={v.trainingStart ? fmtDate(v.trainingStart) : 'Joining date if left empty'}>
              <input id="f-tstart" type="date" className="input" value={v.trainingStart} onChange={set('trainingStart')} />
            </Field>
            <Field label="Training end" htmlFor="f-tend" error={touched && errs.trainingEnd} hint={v.trainingEnd ? fmtDate(v.trainingEnd) : '3 months after the start if left empty'}>
              <input id="f-tend" type="date" className="input" value={v.trainingEnd} onChange={set('trainingEnd')} />
            </Field>
          </div>
        )}
        {canSetProbation && !trainee && emp === 'Contractual' && (
          <Field label="Contract end date" htmlFor="f-cend" error={touched && errs.contractEnd} hint={v.contractEnd ? fmtDate(v.contractEnd) : undefined}>
            <input id="f-cend" type="date" className="input" value={v.contractEnd} onChange={set('contractEnd')} />
          </Field>
        )}
        {canSetProbation && !trainee && emp === 'Permanent' && (
          <Field label="Permanent date (optional)" htmlFor="f-perm" hint={v.confirmedOn ? fmtDate(v.confirmedOn) : 'The date they became permanent'}>
            <input id="f-perm" type="date" className="input" value={v.confirmedOn} onChange={set('confirmedOn')} />
          </Field>
        )}
        {trainee && <p className="-mt-1 text-xs text-muted">HR&amp;Admin is notified 15 days before the training ends, when the confirmation opens. To extend the training, change the training end date.</p>}
        {probEnd && <p className="-mt-1 text-xs text-muted">Probation ends {fmtDate(probEnd)}. The confirmation opens by itself 30 days before, and the remark shows “On probation” until it is confirmed.{staff && direct && staff.probationEnd && staff.probationEnd !== probEnd && ' A new end date opens a fresh confirmation.'}</p>}
        {staff && !direct && <p className="text-xs text-muted">Changes save at once. HO HRM is told when a name, Staff ID, date of birth, joining date or designation changes.</p>}
        <Field label={`${S.remarks} (optional)`} htmlFor="f-remarks" hint="Leave and resignations have their own buttons on the roster.">
          <textarea id="f-remarks" className="input min-h-[64px]" value={v.remarks} onChange={set('remarks')} />
        </Field>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ remove
export function RemoveDialog({ s, onClose }: { s: Staff; onClose: () => void }) {
  const trainee = isTrainee(s); // v2.4.37: shown as Delete for trainees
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
      title={`${trainee ? 'Delete trainee' : S.remove} ${s.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>{S.cancel}</button>
        <button className="btn btn-danger" onClick={go}>{direct ? (trainee ? 'Delete' : S.remove) : 'Send to HO HRM'}</button>
      </>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">{s.staffId} · {s.designation}{s.program ? ` · ${s.program}` : ''}. The record moves to the Removed tab and the person's login stops working; nothing is deleted.{!direct && ' HO HRM validates every removal first.'}</p>
        {trainee
          ? <Notice kind="info">Deletes the trainee from the trainee list. Added by mistake? Their Staff ID becomes free to use again. Left training? Choose the matching reason.</Notice>
          : <Notice kind="info">Remove is mainly for people added by mistake. Resigned? Use <strong>Resign</strong>. Moved to another office? Use <strong>Transfer</strong>.</Notice>}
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

/** v2.4.13: samity tag on the roster. Admin and HO users change it here; everyone else sees it. Roster download: Yes / No. */
const SAMITY_LABEL: Record<string, string> = { Yes: 'Samity assigned', No: 'Not assigned', '': 'Not set' };
function SamityCell({ s }: { s: Staff }) {
  const { model } = useApp();
  const act = useAction();
  const v = (s.samity ?? '') as '' | 'Yes' | 'No';
  const tone = v === 'Yes' ? 'text-ok' : v === 'No' ? 'text-warn' : 'text-muted';
  if (!(model.me.role === 'Admin' || model.me.role === 'HO')) return <span className={cls('whitespace-nowrap text-sm', tone)}>{SAMITY_LABEL[v]}</span>;
  return (
    <select aria-label={`Samity for ${s.name}`} className={cls('input !w-auto !py-1 text-sm', tone)} value={v}
      onChange={(e) => { const x = e.target.value as '' | 'Yes' | 'No'; act(() => store.setSamity([s.id], x), () => `${s.name}: ${SAMITY_LABEL[x].toLowerCase()}.`); }}>
      <option value="Yes">Samity assigned</option>
      <option value="No">Not assigned</option>
      <option value="">Not set</option>
    </select>
  );
}
