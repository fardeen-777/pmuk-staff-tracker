import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Modal, Notice, ProgramChip } from './ui';
import { canEditRoster, canTransfer } from '../data/scope';
import { LEAVE_CATEGORIES, LEAVE_TYPES, OFFICE_LEVEL, type Leave, type LeaveCategory, type LeaveType, type Office, type Resignation, type Staff } from '../data/types';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { leaveDays, leaveStatus, leaveText, resignText } from '../lib/leave';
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
  const editable = !!office && canEditRoster(model.me, office) && staff.status === 'Active';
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
      editing ? 'Leave updated.' : `Leave recorded for ${staff.name}. HO HRM has been notified.`,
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
        <button className="btn btn-primary" disabled={busy} onClick={save}>{editing ? 'Save changes' : 'Record leave'}</button>
      </> : <button className="btn" onClick={onClose}>Close</button>}
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          <span className="font-mono">{staff.staffId}</span> · {staff.designation} · <ProgramChip p={staff.program} /> · {model.label(office)}
        </p>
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
              <Field label="Leave category" htmlFor="lv-cat">
                <select id="lv-cat" className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as LeaveCategory })}>
                  <option value="">Choose…</option>
                  {LEAVE_CATEGORIES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Field>
            </div>
            <div className="mt-3">
              <Field label={v.category === 'Others' ? 'Note' : 'Note (optional)'} htmlFor="lv-note">
                <input id="lv-note" className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder={v.category === 'Others' ? 'Reason for leave' : ''} />
              </Field>
            </div>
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
                        <div className="text-xs text-muted">{l.category} · {l.type}{l.note && ` · ${l.note}`} · recorded by {l.createdBy}{l.officeId !== staff.officeId && ` at ${l.officeName}`}</div>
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
      .filter((x) => { const o = model.allOfficeById.get(x.officeId); return o && canTransfer(me, o); })
      .slice(0, 8);
  }, [q, model, me]);
  const targets = from ? model.offices.filter((o) => o.id !== from.id && o.isActive && canTransfer(me, from, o)) : [];
  const [to, setTo] = useState('');
  const toOffice = model.allOfficeById.get(to);
  const opts = toOffice ? model.designations.filter((d) => d.level === OFFICE_LEVEL[toOffice.type] && !d.retired).sort((a, z) => a.order - z.order).map((d) => d.name) : [];
  const [desig, setDesig] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [orderRef, setOrderRef] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setDesig(staff && opts.includes(staff.designation) ? staff.designation : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [to, staffRef]);

  const go = async () => {
    if (!staff) return;
    if (await act(() => store.transferStaff({ staffRef: staff.id, toOfficeId: to, toDesignation: desig, effectiveDate: date, orderRef, note }), `${staff.name} transferred to ${model.label(toOffice)}.`)) onClose();
  };
  const scopeNote = me.role === 'HRA' && me.regionId ? `You can transfer between offices of ${model.regionById.get(me.regionId)?.name}. Transfers to another Region are made by HO HRM.` : null;

  return (
    <Modal
      title={staff ? `Transfer ${staff.name}` : 'New transfer'}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!staff || !to || !desig || !date} onClick={go}>Transfer</button>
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
        {scopeNote && <Notice kind="info">{scopeNote}</Notice>}
        {staff && (
          <>
            <Field label="To office" htmlFor="tr-office">
              <OfficeSelect id="tr-office" value={to} onChange={setTo} offices={targets} />
            </Field>
            <Field label="Designation at the new office" htmlFor="tr-desig">
              <select id="tr-desig" className="input" value={desig} onChange={(e) => setDesig(e.target.value)} disabled={!to}>
                <option value="">Choose…</option>
                {opts.map((o) => <option key={o}>{o}</option>)}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Effective date" htmlFor="tr-date" hint={date ? fmtDate(date) : undefined}>
                <input id="tr-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Office order no. (optional)" htmlFor="tr-order">
                <input id="tr-order" className="input" value={orderRef} onChange={(e) => setOrderRef(e.target.value)} />
              </Field>
            </div>
            <Field label="Note (optional)" htmlFor="tr-note">
              <input id="tr-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. On promotion, on request" />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ resignation
const RESIGN_CHIP: Record<Resignation['status'], string> = {
  Pending: 'bg-warn-soft text-warn',
  Validated: 'bg-danger-soft text-danger',
  Withdrawn: 'bg-sunken text-muted',
};
export function ResignStatusChip({ r }: { r: Resignation }) {
  return <span className={cls('chip whitespace-nowrap', RESIGN_CHIP[r.status])}>{r.status === 'Pending' ? 'Waiting for HO' : r.status}</span>;
}

/** Record a resignation application. The person stays on the roster until HO HRM validates it. */
export function ResignDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [reason, setReason] = useState('');
  const [appliedOn, setApplied] = useState(todayYmd());
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const err = !reason.trim() ? 'Write the reason.' : !appliedOn ? 'Choose the application date.' : appliedOn > todayYmd() ? 'The application date cannot be in the future.' : '';
  const go = async () => {
    setTouched(true);
    if (err) return;
    setBusy(true);
    const ok = await act(() => store.applyResignation({ staffRef: staff.id, reason, appliedOn }), `Resignation recorded for ${staff.name}. HO HRM will validate it.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal
      title={`Resignation — ${staff.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" disabled={busy} onClick={go}>Record resignation</button>
      </>}
    >
      <div className="space-y-3">
        <p className="text-sm text-muted">
          <span className="font-mono">{staff.staffId}</span> · {staff.designation} · <ProgramChip p={staff.program} /> · {model.label(staff.officeId)}
        </p>
        <Notice kind="info">{staff.name} stays on this roster until HO HRM validates the resignation. Until then the remarks show “{resignText({ appliedOn: appliedOn || todayYmd() })}”.</Notice>
        <Field label="Reason" htmlFor="rs-reason" error={touched && !reason.trim() ? 'Write the reason.' : undefined}>
          <textarea id="rs-reason" className="input min-h-[72px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Personal reasons, higher studies, new job" />
        </Field>
        <Field label="Application date" htmlFor="rs-date" error={touched && err && reason.trim() ? err : undefined} hint={appliedOn ? fmtDate(appliedOn) : undefined}>
          <input id="rs-date" type="date" className="input" max={todayYmd()} value={appliedOn} onChange={(e) => setApplied(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/** Admin: validate (the person leaves the roster) or withdraw. Editors of the office can withdraw. */
export function ResignDecision({ r, mode, onClose }: { r: Resignation; mode: 'validate' | 'withdraw'; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [date, setDate] = useState(todayYmd() < r.appliedOn ? r.appliedOn : todayYmd());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const staff = model.staff.find((s) => s.id === r.staffRef);
  const go = async () => {
    setBusy(true);
    const ok = mode === 'validate'
      ? await act(() => store.validateResignation(r.id, date), `${r.name} validated. Removed from ${staff ? model.label(staff.officeId) : r.officeName} as Resigned.`)
      : await act(() => store.withdrawResignation(r.id, note), `Resignation of ${r.name} withdrawn. They stay on the roster.`);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal
      title={mode === 'validate' ? `Validate resignation — ${r.name}` : `Withdraw resignation — ${r.name}`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={cls('btn', mode === 'validate' ? 'btn-danger' : 'btn-primary')} disabled={busy || (mode === 'validate' && !date)} onClick={go}>
          {mode === 'validate' ? 'Validate and remove' : 'Withdraw'}
        </button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted"><span className="font-mono">{r.staffId}</span> · {r.designation} · {staff ? model.label(staff.officeId) : r.officeName}</p>
        <p>{resignText(r)} · <span className="text-muted">{r.reason}</span> · recorded by {r.createdBy}</p>
        {mode === 'validate' ? (
          <>
            <p>{r.name} leaves the roster from the date below: the record moves to the office's Removed tab (reason Resigned) and stays on the Resign list.</p>
            <Field label="Leaves from (last working day)" htmlFor="rd-date" hint={date ? fmtDate(date) : undefined}>
              <input id="rd-date" type="date" className="input" min={r.appliedOn} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </>
        ) : (
          <>
            <p>{r.name} stays on the roster. The application stays on the Resign list as Withdrawn.</p>
            <Field label="Note (optional)" htmlFor="rd-note">
              <input id="rd-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Changed their mind" />
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}
