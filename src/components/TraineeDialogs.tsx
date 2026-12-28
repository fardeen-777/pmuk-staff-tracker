// v2.4.22 Trainee actions (Admin and General HO users): Confirm Posting, Extend training.
// Both go through approval: Admin's apply at once (a posting dated after today waits as "Scheduled"); General HO users' go to HO HRM.
import { useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Modal, Notice } from './ui';
import { OfficeSelect } from './StaffDialogs';
import { isTrainee, needsProgram } from '../data/designations';
import { OFFICE_LEVEL, PROGRAMS, type Staff } from '../data/types';
import { canStartHire } from '../data/scope';
import { fmtDate, todayYmd } from '../lib/util';

/** Same as Postgres `date + interval 'N months'`: 31 Jan + 1 month = 28 Feb. */
export function addMonthsYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}

const short = (name?: string) => (name ?? '').replace(/ Branch$/i, '');

export function PostingDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const direct = model.me.role === 'Admin';
  const from = model.allOfficeById.get(staff.officeId);
  const targets = useMemo(() => [...model.allOfficeById.values()].filter((o) => o.isActive), [model.allOfficeById]);
  const [to, setTo] = useState(staff.officeId);
  const toOffice = model.allOfficeById.get(to);
  const opts = toOffice ? model.designations.filter((d) => d.level === OFFICE_LEVEL[toOffice.type] && !d.retired && !isTrainee(d.name)).sort((a, z) => a.order - z.order).map((d) => d.name) : [];
  const [desig, setDesig] = useState('');
  const [program, setProgram] = useState<string>(staff.program ?? '');
  const [date, setDate] = useState(todayYmd());
  const [note, setNote] = useState('');
  const needProg = !!desig && needsProgram(desig, model.designations);
  const err = !to ? 'Choose the branch of the posting.' : !desig || !opts.includes(desig) ? 'Choose the designation at the posting.'
    : needProg && !program ? 'Choose PME, PMF or UNITED.' : !date ? 'Choose the effective date.' : '';
  const moves = !!toOffice && to !== staff.officeId;
  const later = date > todayYmd();
  const preview = toOffice && desig
    ? `${moves ? `Moves from ${short(from?.name)} → ${short(toOffice.name)}` : `Stays at ${short(toOffice.name)}`} as ${desig}${needProg && program ? ` (${program})` : ''}${date ? ` on ${fmtDate(date)}` : ''}. Becomes permanent; the remark becomes “Posted to ${toOffice.name}”.`
    : '';
  const go = async () => {
    if (await act(() => store.postTrainee({ staffRef: staff.id, toOfficeId: to, designation: desig, program: needProg ? program : (program || ''), effectiveDate: date, note }),
      (res) => res.applied ? `${staff.name} posted to ${model.label(toOffice)} as ${desig}.`
        : res.scheduled ? `Scheduled: ${staff.name} is posted to ${model.label(toOffice)} on ${fmtDate(date)}. Until then they stay a trainee.`
        : `Posting sent to HO HRM. ${staff.name} stays a trainee until it is validated.`)) onClose();
  };
  return (
    <Modal title={`Confirm posting — ${staff.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!!err} onClick={go}>{direct ? (later ? 'Schedule posting' : 'Confirm posting') : 'Send for approval'}</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted"><span className="font-mono">{staff.staffId}</span> · Trainee at <span className="text-ink">{model.label(from)}</span>
          {staff.trainingEnd && ` · training ${staff.trainingEnd < todayYmd() ? 'ended' : 'ends'} ${fmtDate(staff.trainingEnd)}`}{staff.remarks && ` · ${staff.remarks}`}</p>
        <Field label="Posted to" htmlFor="po-office" hint="Type to narrow. The trainee's present office is chosen to start with.">
          <OfficeSelect id="po-office" value={to} onChange={(v) => { setTo(v); setDesig(''); }} offices={targets} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <Field label="Designation" htmlFor="po-desig">
            <select id="po-desig" className="input" value={desig} onChange={(e) => setDesig(e.target.value)} disabled={!to}>
              <option value="">Choose…</option>
              {opts.map((d) => <option key={d}>{d}</option>)}
            </select>
          </Field>
          <Field label={needProg ? 'Program' : 'Program (optional)'} htmlFor="po-prog">
            <select id="po-prog" className="input" value={program} onChange={(e) => setProgram(e.target.value)}>
              <option value="">{needProg ? 'Choose…' : '—'}</option>
              {PROGRAMS.map((p) => <option key={p}>{p}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Effective date" htmlFor="po-date" hint={date ? (later ? `${fmtDate(date)} · after today: it waits as “Scheduled”` : fmtDate(date)) : undefined}>
            <input id="po-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Note (optional)" htmlFor="po-note">
            <input id="po-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Office order no." />
          </Field>
        </div>
        {preview && <Notice kind="info">{preview}</Notice>}
        {!direct && <Notice kind="info">This needs approval: it goes to the Confirmation admin and HO HRM. {staff.name} stays a trainee until it is validated.</Notice>}
      </div>
    </Modal>
  );
}

export function ExtendDialog({ staff, times, onClose }: { staff: Staff; times: number; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const direct = model.me.role === 'Admin';
  const [months, setMonths] = useState(1);
  const [reason, setReason] = useState('');
  const end = staff.trainingEnd ?? '';
  const next = end ? addMonthsYmd(end, months) : '';
  const err = !end ? 'This trainee has no training end date. Set it with Edit first.' : !reason.trim() ? 'Write why the training is extended.' : '';
  const go = async () => {
    if (await act(() => store.extendTraining({ staffRef: staff.id, months, reason: reason.trim() }),
      (res) => res.applied ? `Training of ${staff.name} now ends ${fmtDate(next)}.` : `Extension sent to HO HRM for approval.`)) onClose();
  };
  return (
    <Modal title={`Extend training — ${staff.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!!err} onClick={go}>{direct ? 'Extend' : 'Send for approval'}</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted"><span className="font-mono">{staff.staffId}</span> · {model.label(staff.officeId)}{times > 0 && ` · extended ${times} time${times === 1 ? '' : 's'} before`}</p>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
          <Field label="Extend by" htmlFor="ex-months">
            <select id="ex-months" className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} month{n === 1 ? '' : 's'}</option>)}
            </select>
          </Field>
          <Field label="Reason (required)" htmlFor="ex-reason">
            <input id="ex-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Did not pass the evaluation" />
          </Field>
        </div>
        {end && <Notice kind="info">Training ends {fmtDate(end)} → <span className="font-semibold">{fmtDate(next)}</span>. An open confirmation is closed and opens again 15 days before the new end.</Notice>}
        {!end && <p className="text-xs text-danger">{err}</p>}
        {!direct && <Notice kind="info">This needs approval by the Confirmation admin and HO HRM.</Notice>}
      </div>
    </Modal>
  );
}

/** v2.4.30: add a new trainee from the Trainees tab. Goes through the new-hire chain (HO HRM: at once). */
export function AddTraineeDialog({ onClose }: { onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const targets = useMemo(() => [...model.allOfficeById.values()].filter((o) => o.isActive && o.type === 'Branch' && canStartHire(me, o)), [model.allOfficeById, me]);
  const [name, setName] = useState('');
  const [sid, setSid] = useState('');
  const [office, setOffice] = useState('');
  const [from, setFrom] = useState(todayYmd());
  const [to, setTo] = useState(addMonthsYmd(todayYmd(), 3));
  const [toTouched, setToTouched] = useState(false);
  const [remarks, setRemarks] = useState('');
  const o = model.allOfficeById.get(office);
  const err = !name.trim() ? 'Write the name.' : !office ? 'Choose the branch of the first posting.' : !from ? 'Choose the training start date.'
    : !to ? 'Choose the training end date.' : to <= from ? 'The training must end after it starts.' : '';
  const go = async () => {
    const staffId = sid.trim() || 'Missing ID';
    if (await act(() => store.addStaff(office, { staffId, name: name.trim(), designation: 'Trainee', program: '', remarks: remarks.trim(), dob: '',
        joinedOn: from, employment: 'Trainee', trainingStart: from, trainingEnd: to } as never),
      (res) => res.applied ? `${name.trim()} added as a trainee at ${model.label(o)}.` : `${name.trim()} sent for validation as a new trainee (HR&Admin, the Hiring admin and HO HRM).`)) onClose();
  };
  return (
    <Modal title="Add a new trainee" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!!err} onClick={go}>{me.role === 'Admin' ? 'Add trainee' : 'Send for approval'}</button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
          <Field label="Name" htmlFor="at-name"><input id="at-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
          <Field label="Staff ID (if any)" htmlFor="at-id" hint="Empty = “Missing ID”"><input id="at-id" className="input font-mono" value={sid} onChange={(e) => setSid(e.target.value)} /></Field>
        </div>
        <Field label="First posting (branch)" htmlFor="at-office" hint="Type to narrow.">
          <OfficeSelect id="at-office" value={office} onChange={setOffice} offices={targets} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Training from" htmlFor="at-from" hint={from ? fmtDate(from) : undefined}>
            <input id="at-from" type="date" className="input" value={from} onChange={(e) => { setFrom(e.target.value); if (!toTouched && e.target.value) setTo(addMonthsYmd(e.target.value, 3)); }} />
          </Field>
          <Field label="Training to" htmlFor="at-to" hint={to ? `${fmtDate(to)}${toTouched ? '' : ' · 3 months, change if needed'}` : undefined}>
            <input id="at-to" type="date" className="input" value={to} onChange={(e) => { setTo(e.target.value); setToTouched(true); }} />
          </Field>
        </div>
        <Field label="Remarks (optional)" htmlFor="at-rem"><input id="at-rem" className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        {err && (name || office) && <p className="text-xs text-danger">{err}</p>}
        {me.role !== 'Admin' && <Notice kind="info">A new trainee is validated like a new hire: HR&Admin of the Region, the Hiring admin and HO HRM.</Notice>}
      </div>
    </Modal>
  );
}
