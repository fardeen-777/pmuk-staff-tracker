import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Modal, Notice, ProgramChip } from './ui';
import { canStartLeave, canStartTransfer, leaveIsDirect } from '../data/scope';
import { isTrainee, needsProgram } from '../data/designations';
import { LEAVE_CATEGORIES, LEAVE_TYPES, OFFICE_LEVEL, PROGRAMS, type Leave, type LeaveCategory, type LeaveType, type Office, type Staff, type StaffRequest } from '../data/types';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { leaveDays, leaveStatus, leaveText, resignText } from '../lib/leave';
import { KIND_LABEL, requestWhat } from '../lib/requests';
import { sortOffices } from '../lib/stats';

// ------------------------------------------------------------------ office picker (type to narrow, grouped by Region)
export function OfficeSelect({ id, value, onChange, offices, placeholder = 'Choose…' }: { id: string; value: string; onChange: (v: string) => void; offices: Office[]; placeholder?: string }) {
  const { model } = useApp();
  const [q, setQ] = useState('');
  const list = sortOffices(model, offices);
  const shown = list.filter((o) => !q || model.label(o).toLowerCase().includes(q.toLowerCase()) || o.id === value);
  const regions = [...new Set(shown.map((o) => o.regionId))];
  return (
    <div className="space-y-1.5">
      {list.length > 12 && <input id={id + '-q'} className="input" placeholder="Type to narrow the list" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter offices" />}
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {regions.map((r) => (
          <optgroup key={r} label={model.regionById.get(r)?.name}>
            {shown.filter((o) => o.regionId === r).map((o) => (
              <option key={o.id} value={o.id}>{model.label(o)}{o.type === 'Branch' && o.areaId ? ` — ${model.areaById.get(o.areaId)?.name}` : o.type !== 'Branch' ? ` — ${o.type}` : ''}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

// ------------------------------------------------------------------ leave
const MATERNITY_DAYS = 112; // 16 weeks
const STATUS_CHIP: Record<string, string> = {
  'On leave now': 'bg-warn-soft text-warn',
  Upcoming: 'bg-pme/10 text-pme',
  Finished: 'bg-sunken text-muted',
  Cancelled: 'bg-sunken text-muted line-through',
};
export function LeaveStatusChip({ l }: { l: Leave }) {
  const st = leaveStatus(l);
  return <span className={cls('chip whitespace-nowrap', STATUS_CHIP[st])}>{st}</span>;
}

/** Record leave for one person, and see / change their earlier leave. */
export function LeaveDialog({ staff, edit, onClose }: { staff: Staff; edit?: Leave; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const office = model.allOfficeById.get(staff.officeId);
  const editable = !!office && canStartLeave(model.me, office) && staff.status === 'Active';
  const direct = leaveIsDirect(model.me);
  const pending = model.requests.find((r) => r.kind === 'LEAVE' && r.status === 'Pending' && r.staffRef === staff.id);
  const history = model.leaves.filter((l) => l.staffRef === staff.id).sort((a, z) => z.from.localeCompare(a.from));
  const [editing, setEditing] = useState<Leave | null>(edit ?? null);
  const blank = { from: todayYmd(), to: '', type: '' as LeaveType | '', category: '' as LeaveCategory | '', note: '' };
  const [v, setV] = useState(edit ? { from: edit.from, to: edit.to, type: edit.type, category: edit.category, note: edit.note } : blank);
  const [closing, setClosing] = useState<{ l: Leave; mode: 'end' | 'cancel'; endOn: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const startEdit = (l: Leave) => {
    setEditing(l);
    setV({ from: l.from, to: l.to, type: l.type, category: l.category, note: l.note });
    setClosing(null);
  };
  const save = async () => {
    setBusy(true);
    const ok = await act(
      () => store.saveLeave({ id: editing?.id, staffRef: staff.id, ...v }),
      (res) => !res.applied ? `Leave sent to HR&Admin for validation. It shows as "Leave pending" until then.`
        : editing ? 'Leave updated.' : `Leave recorded for ${staff.name}. The Area Manager has been notified.`,
    );
    setBusy(false);
    if (ok) onClose();
  };
  const days = v.from && v.to && v.to >= v.from ? leaveDays({ from: v.from, to: v.to }) : 0;

  return (
    <Modal
      title={`Leave — ${staff.name}`}
      onClose={onClose}
      wide
      footer={editable ? <>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn btn-primary" disabled={busy || !!pending} onClick={save}>{!direct ? 'Send to HR&Admin' : editing ? 'Save changes' : 'Record leave'}</button>
      </> : <button className="btn" onClick={onClose}>Close</button>}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          <span className="font-mono">{staff.staffId}</span> · {staff.designation} · <ProgramChip p={staff.program} /> · {model.label(office)}
        </p>
        {pending && <Notice kind="info">Leave pending: {fmtDate(pending.payload.from)} to {fmtDate(pending.payload.to)} ({pending.payload.category}, {pending.payload.type}), sent by {pending.createdBy}. Waiting for HR&Admin.</Notice>}
        {editable && !direct && !pending && <Notice kind="info">Leave you record goes to HR&Admin (or HO HRM) for validation first.</Notice>}
        {editable && (
          <section className="rounded-md border border-line p-3">
            <h3 className="mb-2 text-sm font-semibold">{editing ? `Change leave (${fmtDate(editing.from)} to ${fmtDate(editing.to)})` : 'New leave'}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="First day" htmlFor="lv-from" hint={v.from ? fmtDate(v.from) : undefined}>
                <input id="lv-from" type="date" className="input" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />
              </Field>
              <Field label="Last day" htmlFor="lv-to" hint={v.to ? `${fmtDate(v.to)}${days ? ` · ${days} day${days === 1 ? '' : 's'}` : ''}` : undefined}>
                <input id="lv-to" type="date" className="input" min={v.from || undefined} value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />
              </Field>
              <Field label="Leave type" htmlFor="lv-type">
                <select id="lv-type" className="input" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as LeaveType })}>
                  <option value="">Choose…</option>
                  {LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Leave reason" htmlFor="lv-cat">
                <select id="lv-cat" className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as LeaveCategory })}>
                  <option value="">Choose…</option>
                  {LEAVE_CATEGORIES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Field>
            </div>
            <div className="mt-3">
              <Field label={v.category === 'Other' || v.type === 'Other' ? 'Note' : 'Note (optional)'} htmlFor="lv-note">
                <input id="lv-note" className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder={v.category === 'Other' || v.type === 'Other' ? 'Reason for leave' : ''} />
              </Field>
            </div>
            {v.type === 'Maternity' && days > MATERNITY_DAYS && (
              <div className="mt-2"><Notice>That is {days} days: longer than the usual 16 weeks ({MATERNITY_DAYS} days) of maternity leave. Check the dates; you can still save it.</Notice></div>
            )}
            {v.from && v.to && v.to >= v.from && (
              <p className="mt-2 text-sm">Remarks will show: <span className="font-medium text-warn">{leaveText({ from: v.from, to: v.to })}</span></p>
            )}
            {editing && <button className="link mt-2 text-sm" onClick={() => { setEditing(null); setV(blank); }}>Record a new leave instead</button>}
          </section>
        )}
        {!editable && <Notice kind="info">You can see this person's leave but not change it.</Notice>}

        <section>
          <h3 className="mb-2 text-sm font-semibold">Leave history ({history.length})</h3>
          {history.length === 0 ? (
            <p className="text-sm text-muted">No leave recorded.</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {history.map((l) => {
                const st = leaveStatus(l);
                return (
                  <li key={l.id} className="p-2.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className={cls('font-medium', l.cancelled && 'line-through text-muted')}>{fmtDate(l.from)} to {fmtDate(l.to)} <span className="num font-normal text-muted">· {leaveDays(l)} days</span></div>
                        <div className="text-xs text-muted">{l.type} · {l.category}{l.note && ` · ${l.note}`} · recorded by {l.createdBy}{l.officeId !== staff.officeId && ` at ${l.officeName}`}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <LeaveStatusChip l={l} />
                        {editable && (st === 'On leave now' || st === 'Upcoming') && (
                          <>
                            <button className="btn btn-ghost btn-sm" onClick={() => startEdit(l)}>Change</button>
                            {st === 'On leave now' && <button className="btn btn-ghost btn-sm" onClick={() => setClosing({ l, mode: 'end', endOn: todayYmd() })}>End early</button>}
                            <button className="btn btn-ghost btn-sm text-danger" onClick={() => setClosing({ l, mode: 'cancel', endOn: '' })}>Cancel</button>
                          </>
                        )}
                      </div>
                    </div>
                    {closing?.l.id === l.id && (
                      <div className="mt-2 flex flex-wrap items-end gap-2 rounded-md bg-sunken p-2">
                        {closing.mode === 'end' ? (
                          <>
                            <div>
                              <label className="label" htmlFor="lv-end">Last day of leave</label>
                              <input id="lv-end" type="date" className="input" min={l.from} max={l.to} value={closing.endOn} onChange={(e) => setClosing({ ...closing, endOn: e.target.value })} />
                            </div>
                            <button className="btn btn-primary btn-sm" onClick={async () => (await act(() => store.closeLeave(l.id, { endOn: closing.endOn }), 'Leave ended.')) && setClosing(null)}>End leave</button>
                          </>
                        ) : (
                          <>
                            <span className="text-sm">Cancel this leave? It stays in the history marked as cancelled.</span>
                            <button className="btn btn-danger btn-sm" onClick={async () => (await act(() => store.closeLeave(l.id, 'cancel'), 'Leave cancelled.')) && setClosing(null)}>Cancel leave</button>
                          </>
                        )}
                        <button className="btn btn-ghost btn-sm" onClick={() => setClosing(null)}>Back</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ transfer (HR&Admin / Admin)
export function TransferDialog({ staff: given, onClose }: { staff?: Staff; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const [staffRef, setStaffRef] = useState(given?.id ?? '');
  const [q, setQ] = useState('');
  const staff = model.staff.find((x) => x.id === staffRef);
  const from = staff ? model.allOfficeById.get(staff.officeId) : undefined;
  const candidates = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return [];
    return model.staff
      .filter((x) => x.status === 'Active' && (x.staffId.includes(t) || x.name.toLowerCase().includes(t)))
      .filter((x) => { const o = model.allOfficeById.get(x.officeId); return o && canStartTransfer(me, o, x); })
      .slice(0, 8);
  }, [q, model, me]);
  // any active office in the country can be the destination; its HR&Admin and head validate the request
  const targets = from ? [...model.allOfficeById.values()].filter((o) => o.id !== from.id && o.isActive) : [];
  const direct = me.role === 'Admin';
  const [to, setTo] = useState('');
  const toOffice = model.allOfficeById.get(to);
  const opts = toOffice ? model.designations.filter((d) => d.level === OFFICE_LEVEL[toOffice.type] && !d.retired).sort((a, z) => a.order - z.order).map((d) => d.name) : [];
  const [desig, setDesig] = useState('');
  const [date, setDate] = useState(direct ? todayYmd() : ''); // HO HRM: effective date; others: optional suggestion
  const [appliedOn, setAppliedOn] = useState(direct ? '' : todayYmd());
  const [orderRef, setOrderRef] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setDesig(staff && opts.includes(staff.designation) ? staff.designation : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to, staffRef]);

  const go = async () => {
    if (!staff) return;
    if (await act(() => store.transferStaff({ staffRef: staff.id, toOfficeId: to, toDesignation: desig, effectiveDate: date, appliedOn, orderRef, note }),
      (res) => res.applied ? `${staff.name} transferred to ${model.label(toOffice)}.`
        : res.scheduled ? `Scheduled: ${staff.name} moves to ${model.label(toOffice)} on ${fmtDate(date)}. Until then they stay on this roster.`
        : `Transfer request sent. ${staff.name} moves once it is validated.`)) onClose();
  };
  const fromOffice = staff ? model.allOfficeById.get(staff.officeId) : undefined;
  const dateErr = !direct && !appliedOn ? 'Choose the application date.' : appliedOn > todayYmd() ? 'The application date cannot be in the future.'
    : direct && !date ? 'Choose the effective date.' : date && appliedOn && date < appliedOn ? 'The effective date cannot be before the application date.' : '';
  const scopeNote = !direct && toOffice
    ? `This sends a request. ${staff?.name ?? 'The person'} stays here until ${model.me.role === 'HRA' ? '' : `the HR&Admin of ${fromOffice ? model.regionById.get(fromOffice.regionId)?.name : 'this Region'}, `}the Transfer admin and HO HRM validate it. The destination's HR&Admin, head and Area Manager are told.`
    : !direct ? 'Choose the destination: any office in any Region.' : null;

  return (
    <Modal
      title={staff ? `Transfer ${staff.name}` : 'New transfer'}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!staff || !to || !desig || !!dateErr} onClick={go}>{direct ? 'Transfer' : 'Send request'}</button>
      </>}
    >
      <div className="space-y-3">
        {!given && (
          <Field label="Staff member" htmlFor="tr-staff-q" hint={staff ? undefined : 'Type a Staff ID or name'}>
            {staff ? (
              <div className="flex items-center justify-between gap-2 rounded-md border border-line px-2.5 py-1.5 text-sm">
                <span className="min-w-0 truncate"><span className="font-mono">{staff.staffId}</span> · {staff.name}</span>
                <button className="link text-xs" onClick={() => { setStaffRef(''); setTo(''); }}>Change</button>
              </div>
            ) : (
              <>
                <input id="tr-staff-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
                {candidates.length > 0 && (
                  <ul className="mt-1 max-h-56 overflow-y-auto rounded-md border border-line">
                    {candidates.map((c) => (
                      <li key={c.id}>
                        <button className="w-full px-2.5 py-1.5 text-left text-sm hover:bg-sunken" onClick={() => setStaffRef(c.id)}>
                          <span className="font-mono">{c.staffId}</span> · {c.name} <span className="text-muted">· {c.designation} · {model.label(c.officeId)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Field>
        )}
        {staff && from && (
          <p className="text-sm text-muted">
            Now: <span className="text-ink">{staff.designation}</span> at <span className="text-ink">{model.label(from)}</span>. The person moves with their record, leave history and login; the old office keeps a “Transferred” entry.
          </p>
        )}
        {staff && (
          <>
            <Field label="Destination office" htmlFor="tr-office">
              <OfficeSelect id="tr-office" value={to} onChange={setTo} offices={targets} />
            </Field>
            <Field label="Designation at the new office" htmlFor="tr-desig">
              <select id="tr-desig" className="input" value={desig} onChange={(e) => setDesig(e.target.value)} disabled={!to}>
                <option value="">Choose…</option>
                {opts.map((o) => <option key={o}>{o}</option>)}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={direct ? 'Application date (optional)' : 'Application date'} htmlFor="tr-applied" hint={appliedOn ? fmtDate(appliedOn) : 'The date on the application.'}>
                <input id="tr-applied" type="date" className="input" max={todayYmd()} value={appliedOn} onChange={(e) => setAppliedOn(e.target.value)} />
              </Field>
              <Field label={direct ? 'Effective date' : 'Suggested effective date (optional)'} htmlFor="tr-date" hint={date ? fmtDate(date) : direct ? undefined : 'HO HRM sets the final date when validating.'}>
                <input id="tr-date" type="date" className="input" min={appliedOn || undefined} value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
            </div>
            {dateErr && (appliedOn || direct) && <p className="-mt-1 text-xs text-danger">{dateErr}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Office order no. (optional)" htmlFor="tr-order">
                <input id="tr-order" className="input" value={orderRef} onChange={(e) => setOrderRef(e.target.value)} />
              </Field>
              <Field label="Note (optional)" htmlFor="tr-note">
                <input id="tr-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. On promotion, on request" />
              </Field>
            </div>
            {scopeNote && <Notice kind="info">{scopeNote}</Notice>}
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ resignation
/** Start a resignation. HO HRM's applies at once (with the leaving date); everyone else's goes up the line for validation. */
// v2.4.11: HR's Inactive Type list. On Hold / Suspended are temporary (they can rejoin).
export const RESIGN_REASONS = ['Resigned', 'Terminated', 'Dismissed', 'On Hold', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other'] as const;
export type ResignType = 'Normal' | 'Temporary';

export function ResignDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const direct = model.me.role === 'Admin';
  const [reasonType, setReasonType] = useState('');
  // v2.4.26: no separate Temporary button — the reason decides (On Hold / Suspended = temporary, can rejoin)
  const type: ResignType = reasonType === 'On Hold' || reasonType === 'Suspended' ? 'Temporary' : 'Normal';
  const [reason, setReason] = useState('');
  const [appliedOn, setApplied] = useState(direct ? '' : todayYmd());
  const [leaves, setLeaves] = useState(direct ? todayYmd() : ''); // effective date = last working day (HO HRM: required; others: optional)
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const temp = type === 'Temporary';
  const err = !reasonType ? 'Choose the reason.' : reasonType === 'Other' && !reason.trim() ? 'Write the reason (needed for "Other").'
    : !direct && !appliedOn ? 'Choose the application date.' : appliedOn > todayYmd() ? 'The application date cannot be in the future.'
    : direct && !leaves ? 'The effective date is required.' : leaves && appliedOn && leaves < appliedOn ? 'The effective date cannot be before the application date.' : '';
  const go = async () => {
    setTouched(true);
    if (err) return;
    setBusy(true);
    const ok = await act(() => store.applyResignation({ staffRef: staff.id, resignType: type, reasonType, reason, appliedOn, effectiveOn: direct ? leaves : undefined, suggestedOn: direct ? undefined : leaves || undefined }),
      (res) => res.applied ? `${staff.name} ${temp ? 'temporarily resigned' : 'resigned'}; off the roster from ${fmtDate(leaves)}. Everyone concerned is notified.`
        : res.scheduled ? `Scheduled: ${staff.name} leaves the roster on ${fmtDate(leaves)}. Until then they stay on it.`
        : `${temp ? 'Temporary resignation' : 'Resignation'} sent for validation. ${staff.name} stays on the roster until it is validated.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal
      title={`Resignation — ${staff.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" disabled={busy} onClick={go}>{direct ? (temp ? 'Record temporary resignation' : 'Resign now') : 'Send for validation'}</button>
      </>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">
          <span className="font-mono">{staff.staffId}</span> · {staff.designation} · <ProgramChip p={staff.program} /> · {model.label(staff.officeId)}
        </p>
        {!direct && <Notice kind="info">{staff.name} stays on this roster while HR&Admin, the Resign admin and HO HRM validate. Until then the remarks show “{resignText({ appliedOn: appliedOn || todayYmd() })}”.</Notice>}
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <Field label="Reason" htmlFor="rs-rtype" error={touched && !reasonType ? 'Choose the reason.' : undefined}>
            <select id="rs-rtype" className="input" value={reasonType} onChange={(e) => setReasonType(e.target.value)}>
              <option value="">Choose…</option>
              {RESIGN_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          </Field>
          <Field label={reasonType === 'Other' ? 'Details' : 'Details (optional)'} htmlFor="rs-reason" error={touched && reasonType === 'Other' && !reason.trim() ? 'Write the reason.' : undefined}>
            <input id="rs-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={reasonType === 'Other' ? 'e.g. Higher studies, new job' : ''} />
          </Field>
        </div>
        {temp && <p className="-mt-1 text-xs text-muted">{reasonType}: leaves the roster and total staff, shows under Inactive staff → Temporary resigns & suspended, and can rejoin later.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={direct ? 'Application date (optional)' : 'Application date'} htmlFor="rs-date" error={touched && err && reasonType && !err.startsWith('The effective') && !err.startsWith('Write') ? err : undefined} hint={appliedOn ? fmtDate(appliedOn) : undefined}>
            <input id="rs-date" type="date" className="input" max={todayYmd()} value={appliedOn} onChange={(e) => setApplied(e.target.value)} />
          </Field>
          <Field label={direct ? 'Effective date (last working day)' : 'Effective date — last working day (optional)'} htmlFor="rs-leaves" error={touched && err.startsWith('The effective') ? err : undefined}
            hint={leaves ? fmtDate(leaves) : direct ? undefined : 'HO HRM sets the final date when validating.'}>
            <input id="rs-leaves" type="date" className="input" min={appliedOn || undefined} value={leaves} onChange={(e) => setLeaves(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}

/** v2.4.6: bring back someone who resigned temporarily. HO HRM: at once; HR&Admin and HO Users: sent to HO HRM. */
export function RejoinDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const direct = model.me.role === 'Admin';
  const [to, setTo] = useState(staff.officeId);
  const toOffice = model.allOfficeById.get(to);
  const opts = toOffice ? model.designations.filter((d) => d.level === OFFICE_LEVEL[toOffice.type] && !d.retired).sort((a, z) => a.order - z.order).map((d) => d.name) : [];
  const [desig, setDesig] = useState(staff.designation);
  const [date, setDate] = useState(todayYmd());
  const offices = [...model.offices].filter((o) => o.isActive).sort((a, z) => model.label(a).localeCompare(model.label(z)));
  const err = !to ? 'Choose the office.' : !desig || !opts.includes(desig) ? 'Choose the designation at this office.' : !date ? 'Choose the rejoining date.' : date > todayYmd() ? 'The rejoining date cannot be in the future.'
    : staff.removedOn && date < staff.removedOn ? 'The rejoining date cannot be before the resignation.' : '';
  const go = async () => {
    if (await act(() => store.rejoinStaff({ staffRef: staff.id, toOfficeId: to, designation: desig, date }),
      (res) => res.applied ? `${staff.name} rejoined at ${toOffice ? model.label(toOffice) : 'the office'}.` : `Rejoining sent to HO HRM for validation.`)) onClose();
  };
  return (
    <Modal title={`Rejoin — ${staff.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!!err} onClick={go}>{direct ? 'Rejoin now' : 'Send for validation'}</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted"><span className="font-mono">{staff.staffId}</span> · {staff.designation} · {staff.removedReason === 'Suspended' ? 'suspended' : 'temporarily resigned'}{staff.removedOn && ` on ${fmtDate(staff.removedOn)}`}{staff.removedNote && ` · ${staff.removedNote}`}</p>
        <Field label="Rejoins at" htmlFor="rj-office" hint={to !== staff.officeId ? 'A different office: recorded as a transfer in the work history.' : 'Same office as before.'}>
          <select id="rj-office" className="input" value={to} onChange={(e) => { setTo(e.target.value); setDesig(''); }}>
            {!model.officeById.has(staff.officeId) && <option value={staff.officeId}>{model.label(staff.officeId)}</option>}
            {offices.map((o) => <option key={o.id} value={o.id}>{model.label(o)}</option>)}
          </select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Designation" htmlFor="rj-desig">
            <select id="rj-desig" className="input" value={desig} onChange={(e) => setDesig(e.target.value)}>
              <option value="">Choose…</option>
              {opts.map((d) => <option key={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="Rejoining date" htmlFor="rj-date" hint={date ? fmtDate(date) : undefined}>
            <input id="rj-date" type="date" className="input" max={todayYmd()} min={staff.removedOn ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {err && <p className="text-xs text-danger">{err}</p>}
        {!direct && <Notice kind="info">{staff.name} stays under Temporary resigns until HO HRM validates.</Notice>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ requests: approve / reject / cancel / undo
export type DecisionMode = 'approve' | 'reject' | 'cancel' | 'undo';
const suggestedDate = (r: StaffRequest): string | undefined =>
  (r.kind === 'TRANSFER' || r.kind === 'POSTING' ? r.payload.effectiveDate : r.payload.effectiveOn || r.payload.suggestedOn) || undefined;
/** The date a validation uses unless HO HRM changes it: the one in the request, else today (never before the application). */
export const defaultDecisionDate = (r: StaffRequest): string =>
  suggestedDate(r) || (todayYmd() < (r.payload.appliedOn ?? '') ? r.payload.appliedOn! : todayYmd());
export const decisionNeedsDate = (r: StaffRequest) => r.kind === 'RESIGN' || r.kind === 'TRANSFER' || r.kind === 'POSTING';
export function RequestDecision({ r, mode, onClose, undoLabel }: { r: StaffRequest; mode: DecisionMode; onClose: () => void; undoLabel?: string }) {
  const act = useAction();
  const { model } = useApp();
  const admin = model.me.role === 'Admin';
  const [note, setNote] = useState('');
  const suggested = suggestedDate(r);
  const [date, setDate] = useState(defaultDecisionDate(r));
  const [busy, setBusy] = useState(false);
  const needsDate = admin && mode === 'approve' && decisionNeedsDate(r);
  // v2.4: confirming a trainee — HO HRM picks the new designation (and PME / PMF where it needs one)
  const office = model.allOfficeById.get(r.officeId);
  const trainee = admin && mode === 'approve' && r.kind === 'CONFIRM' && isTrainee(r.designation);
  const nextOpts = office ? model.designations.filter((d) => d.level === OFFICE_LEVEL[office.type] && !d.retired && !isTrainee(d.name)).sort((a, z) => a.order - z.order) : [];
  const [next, setNext] = useState({ designation: '', program: '' });
  const nextNeedsProgram = !!next.designation && needsProgram(next.designation, model.designations);
  const nextErr = trainee && (!next.designation ? 'Choose the new designation.' : nextNeedsProgram && !next.program ? 'Choose PME or PMF.' : '');
  const noForm = r.kind === 'CONFIRM' && mode === 'approve' && !model.files.some((f) => f.requestId === r.id && f.kind === 'FILLED');
  const finishes = admin || r.kind === 'LEAVE'; // HO HRM's approval (or HR&Admin's on leave) carries it out
  const title = { approve: admin ? 'Validate' : 'Approve', reject: r.kind === 'CONFIRM' ? 'Do not confirm' : 'Reject', cancel: 'Cancel request', undo: undoLabel ?? 'Undo' }[mode];
  const what = r.kind === 'CONFIRM' ? 'confirmation' : KIND_LABEL[r.kind].toLowerCase();
  const go = async () => {
    setBusy(true);
    const ok = await act(
      () => mode === 'approve' ? store.actOnRequest(r.id, true, note, needsDate ? date : undefined, false,
        trainee ? { designation: next.designation, program: nextNeedsProgram ? next.program : '' } : undefined)
        : mode === 'reject' ? store.actOnRequest(r.id, false, note)
        : mode === 'cancel' ? store.cancelRequest(r.id, note)
        : store.undoRequest(r.id),
      mode === 'approve' ? (finishes ? `Done: ${what} of ${r.name}.` : 'Your approval is recorded.')
        : mode === 'reject' ? (r.kind === 'CONFIRM' ? `${r.name} stays on probation.` : admin ? 'Rejected.' : 'Rejected. HO HRM makes the final call.')
        : mode === 'cancel' ? 'Request cancelled.' : undoLabel ? `${undoLabel}d: ${r.name} is back${r.kind === 'POSTING' ? ' on the Trainees tab' : ''}.` : `Undone: ${what} of ${r.name}.`,
    );
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal
      title={`${title} — ${what} of ${r.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Back</button>
        <button className={cls('btn', mode === 'approve' ? 'btn-primary' : 'btn-danger')} disabled={busy || (mode === 'reject' && !note.trim()) || (needsDate && !date) || !!nextErr} onClick={go}>
          {mode === 'approve' && noForm ? `${title} without the form` : title}
        </button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <p><span className="font-mono">{r.staffId}</span> · {r.name} · {r.designation}</p>
        <p className="text-muted">{requestWhat(r)} · started by {r.createdBy}</p>
        {mode === 'approve' && admin && r.kind !== 'LEAVE' && <Notice kind="info">Your validation finishes it, even if some steps are still waiting or rejected. They are all told.</Notice>}
        {mode === 'approve' && r.kind === 'CONFIRM' && <Notice kind="info">{admin ? `${r.name} becomes permanent and the probation remark goes away.` : 'After you, HO HRM validates; then the person becomes permanent.'}</Notice>}
        {mode === 'approve' && r.kind === 'POSTING' && <Notice kind="info">{admin ? `${r.name} becomes permanent as ${r.payload.toDesignation}${r.toOfficeName && r.toOfficeName !== r.officeName ? ` and moves to ${r.toOfficeName}` : ''}. The remark becomes “Posted to ${r.toOfficeName ?? r.officeName}”.` : 'After you, HO HRM validates; then the posting takes effect.'}</Notice>}
        {mode === 'approve' && r.kind === 'UNDO' && <Notice kind="info">{r.name} goes back to the Trainees tab as a trainee at the training office, with the old remark.</Notice>}
        {mode === 'approve' && r.kind === 'EXTEND' && <Notice kind="info">{admin ? `Training ends ${fmtDate(r.payload.newEnd)} instead of ${fmtDate(r.payload.oldEnd)}.` : 'After you, HO HRM validates; then the training end date changes.'}</Notice>}
        {noForm && <Notice>The filled confirmation form has not been uploaded yet. You can still go ahead.</Notice>}
        {mode === 'reject' && r.kind === 'CONFIRM' && <Notice kind="info">Nothing is removed: {r.name} stays on probation, and the remark says the deadline was exceeded once probation has ended.</Notice>}
        {mode === 'reject' && !admin && r.kind !== 'CONFIRM' && <Notice kind="info">HO HRM sees your rejection and makes the final call.</Notice>}
        {mode === 'undo' && r.status === 'Scheduled' && <Notice>Nothing has happened yet: the scheduled {r.kind === 'TRANSFER' ? 'transfer' : r.kind === 'POSTING' ? 'posting' : 'resignation'} is dropped and {r.name} stays where they are. Everyone concerned is told.</Notice>}
        {mode === 'undo' && r.status !== 'Scheduled' && <Notice>This reverses it: {
          r.kind === 'TRANSFER' ? `${r.name} goes back to ${r.officeName} as ${r.payload.fromDesignation}`
            : r.kind === 'POSTING' ? `${r.name} goes back to being a trainee at ${r.officeName}, with the old remark`
            : r.kind === 'EXTEND' ? `the training end goes back to ${fmtDate(r.payload.oldEnd)}`
            : r.kind === 'HIRE' ? `${r.name} is removed as “Added by mistake”`
            : r.kind === 'CONFIRM' ? `${r.name} goes back on probation${r.payload.oldDesignation ? ` as ${r.payload.oldDesignation}` : ''}`
            : r.kind === 'LEAVE' ? (r.payload.prev ? 'the leave goes back to how it was before this change' : 'the leave is deleted (shown as cancelled)')
            : r.kind === 'STAFFID' ? `the Staff ID goes back to ${r.payload.from}`
            : `${r.name} comes back on the roster`}. Everyone concerned is told.</Notice>}
        {needsDate && (
          <Field label={r.kind === 'TRANSFER' || r.kind === 'POSTING' ? 'Effective date' : 'Effective date (last working day)'} htmlFor="rq-date"
            hint={<>{date ? fmtDate(date) : ''}{r.payload.appliedOn && ` · applied ${fmtDate(r.payload.appliedOn)}`}{suggested && ` · suggested ${fmtDate(suggested)}`}
              {date > todayYmd() && <span className="block text-pme">After today: it waits as “Scheduled” and takes effect on that date.</span>}</>}>
            <input id="rq-date" type="date" className="input" min={r.payload.appliedOn ?? undefined} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        {trainee && (
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label="New designation" htmlFor="rq-desig" error={!next.designation ? undefined : nextErr || undefined}>
              <select id="rq-desig" className="input" value={next.designation} onChange={(e) => setNext({ designation: e.target.value, program: '' })}>
                <option value="">Choose…</option>
                {nextOpts.map((d) => <option key={d.name}>{d.name}</option>)}
              </select>
            </Field>
            {nextNeedsProgram && (
              <Field label="PME / PMF" htmlFor="rq-prog">
                <select id="rq-prog" className="input" value={next.program} onChange={(e) => setNext({ ...next, program: e.target.value })}>
                  <option value="">Choose…</option>
                  {PROGRAMS.map((p) => <option key={p}>{p}</option>)}
                </select>
              </Field>
            )}
          </div>
        )}
        {mode !== 'undo' && (
          <Field label={mode === 'reject' ? 'Why? (required)' : 'Note (optional)'} htmlFor="rq-note">
            <input id="rq-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ v2.4.33: one decision on many requests
/** Approve, reject, cancel or undo every ticked request, one after another; failures are listed, the rest go through. */
export function BulkDecision({ rs, mode, onClose }: { rs: StaffRequest[]; mode: DecisionMode; onClose: () => void }) {
  const { model, toast } = useApp();
  const admin = model.me.role === 'Admin';
  const [note, setNote] = useState('');
  const [next, setNext] = useState({ designation: '', program: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState<{ r: StaffRequest; error: string }[] | null>(null);

  const trainees = admin && mode === 'approve' ? rs.filter((r) => r.kind === 'CONFIRM' && isTrainee(r.designation)) : [];
  const nextOpts = useMemo(() => {
    if (!trainees.length) return [];
    const levels = new Set(trainees.map((r) => { const o = model.allOfficeById.get(r.officeId); return o ? OFFICE_LEVEL[o.type] : ''; }));
    return model.designations.filter((d) => levels.size === 1 && levels.has(d.level) && !d.retired && !isTrainee(d.name)).sort((a, z) => a.order - z.order);
  }, [trainees.length, model]); // eslint-disable-line react-hooks/exhaustive-deps
  const nextNeedsProgram = !!next.designation && needsProgram(next.designation, model.designations);
  const nextErr = trainees.length > 0 && (!nextOpts.length ? 'These trainees are at different office levels: confirm them in separate groups.'
    : !next.designation ? 'Choose the new designation for the trainees.' : nextNeedsProgram && !next.program ? 'Choose PME or PMF.' : '');
  const dated = admin && mode === 'approve' ? rs.filter(decisionNeedsDate) : [];
  const noForm = mode === 'approve' ? rs.filter((r) => r.kind === 'CONFIRM' && !model.files.some((f) => f.requestId === r.id && f.kind === 'FILLED')).length : 0;
  const title = { approve: admin ? 'Validate' : 'Approve', reject: 'Reject', cancel: 'Cancel', undo: 'Undo' }[mode];

  const go = async () => {
    setBusy(true);
    setDone(0);
    const bad: { r: StaffRequest; error: string }[] = [];
    await store.quietly(async () => {
      for (const r of rs) {
        try {
          if (mode === 'approve') {
            const t = trainees.includes(r);
            await store.actOnRequest(r.id, true, note, admin && decisionNeedsDate(r) ? defaultDecisionDate(r) : undefined, false,
              t ? { designation: next.designation, program: nextNeedsProgram ? next.program : '' } : undefined);
          } else if (mode === 'reject') await store.actOnRequest(r.id, false, note);
          else if (mode === 'cancel') await store.cancelRequest(r.id, note);
          else await store.undoRequest(r.id);
        } catch (e) {
          bad.push({ r, error: (e as Error).message || 'Something went wrong.' });
        }
        setDone((n) => n + 1);
      }
    });
    setBusy(false);
    const ok = rs.length - bad.length;
    const verb = { approve: admin ? 'validated' : 'approved', reject: 'rejected', cancel: 'cancelled', undo: 'undone' }[mode];
    if (ok) toast(`${ok} request${ok === 1 ? '' : 's'} ${verb}.`, 'ok');
    if (bad.length) setFailed(bad);
    else onClose();
  };

  if (failed) {
    return (
      <Modal title={`${failed.length} not done`} onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
        <div className="space-y-2 text-sm">
          <p className="text-muted">{rs.length - failed.length} went through. These did not:</p>
          <ul className="space-y-1">
            {failed.map(({ r, error }) => (
              <li key={r.id} className="rounded-md border border-danger/30 bg-danger-soft px-2 py-1">
                <span className="font-mono">{r.staffId}</span> · {r.name} · {KIND_LABEL[r.kind]}<br /><span className="text-danger">{error}</span>
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={`${title} ${rs.length} request${rs.length === 1 ? '' : 's'}`}
      onClose={busy ? () => undefined : onClose}
      wide
      footer={<>
        <button className="btn" disabled={busy} onClick={onClose}>Back</button>
        <button className={cls('btn', mode === 'approve' ? 'btn-primary' : 'btn-danger')} disabled={busy || (mode === 'reject' && !note.trim()) || !!nextErr} onClick={go}>
          {busy ? `Working… ${done} of ${rs.length}` : `${title} ${rs.length}`}
        </button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-md border border-line">
          {rs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 px-2 py-1">
              <span className="font-mono text-xs">{r.staffId}</span>
              <span className="font-medium">{r.name}</span>
              <span className="text-xs text-muted">{KIND_LABEL[r.kind]} · {requestWhat(r)}</span>
              {dated.includes(r) && <span className="ml-auto text-xs">{fmtDate(defaultDecisionDate(r))}{defaultDecisionDate(r) > todayYmd() && <span className="text-pme"> · scheduled</span>}</span>}
            </li>
          ))}
        </ul>
        {mode === 'approve' && admin && <Notice kind="info">Your validation finishes each one, even if some steps are still waiting or rejected. Everyone concerned is told.</Notice>}
        {dated.length > 0 && <Notice kind="info">Transfers, resignations and postings use the date in each request (shown on the right), or today if it has none. A date after today waits as “Scheduled”. To use another date, validate that one on its own.</Notice>}
        {noForm > 0 && <Notice>{noForm} confirmation{noForm === 1 ? ' has' : 's have'} no filled form uploaded yet. You can still go ahead.</Notice>}
        {mode === 'reject' && !admin && <Notice kind="info">HO HRM sees your rejection and makes the final call.</Notice>}
        {mode === 'undo' && <Notice>Each one is reversed as if you pressed its own Undo. Everyone concerned is told.</Notice>}
        {trainees.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <Field label={`New designation for the ${trainees.length} trainee${trainees.length === 1 ? '' : 's'}`} htmlFor="bk-desig" error={next.designation || !nextOpts.length ? nextErr || undefined : undefined}>
              <select id="bk-desig" className="input" value={next.designation} disabled={!nextOpts.length} onChange={(e) => setNext({ designation: e.target.value, program: '' })}>
                <option value="">Choose…</option>
                {nextOpts.map((d) => <option key={d.name}>{d.name}</option>)}
              </select>
            </Field>
            {nextNeedsProgram && (
              <Field label="PME / PMF" htmlFor="bk-prog">
                <select id="bk-prog" className="input" value={next.program} onChange={(e) => setNext({ ...next, program: e.target.value })}>
                  <option value="">Choose…</option>
                  {PROGRAMS.map((p) => <option key={p}>{p}</option>)}
                </select>
              </Field>
            )}
          </div>
        )}
        {mode !== 'undo' && (
          <Field label={mode === 'reject' ? 'Why? (required, same reason for all)' : 'Note (optional, same for all)'} htmlFor="bk-note">
            <input id="bk-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
      </div>
    </Modal>
  );
}
