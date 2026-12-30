// v2.4.36: Edit a waiting (or scheduled) request — the same details the starter entered, for every kind.
// HO HRM, the starter and anyone with a step in the chain can edit. Approvals already given stay; everyone is told what changed.
import { useState, type ReactNode } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Modal, Notice } from './ui';
import { OfficeSelect, RESIGN_REASONS } from './StaffDialogs';
import { needsProgram } from '../data/designations';
import { LEAVE_CATEGORIES, LEAVE_TYPES, OFFICE_LEVEL, PROGRAMS, REMOVE_REASONS, type StaffRequest } from '../data/types';
import { fmtDate, todayYmd } from '../lib/util';
import { KIND_LABEL, requestEdits } from '../lib/requests';
import { addMonthsYmd } from './TraineeDialogs';

type V = Record<string, string>;
const s = (x: unknown) => (x === null || x === undefined ? '' : String(x));

/** The editable values of a request, as the form starts them. */
function initial(r: StaffRequest): V {
  const p = r.payload as Record<string, unknown>;
  const pick = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, s(p[k])]));
  switch (r.kind) {
    case 'TRANSFER': return { toOfficeId: s(r.toOfficeId), ...pick('toDesignation', 'appliedOn', 'effectiveDate', 'orderRef', 'note') };
    case 'POSTING': return { toOfficeId: s(r.toOfficeId), ...pick('toDesignation', 'toProgram', 'effectiveDate', 'note') };
    case 'RESIGN': return pick('reasonType', 'reason', 'appliedOn', 'suggestedOn', 'effectiveOn');
    case 'LEAVE': return pick('from', 'to', 'type', 'category', 'note');
    case 'REMOVE': return pick('reason', 'note', 'date');
    case 'REJOIN': return { toOfficeId: s(r.toOfficeId ?? r.officeId), ...pick('designation', 'date') };
    case 'EXTEND': return pick('months', 'reason');
    case 'STAFFID': return pick('to');
    case 'HIRE': return pick('staffId', 'name', 'designation', 'program', 'employment', 'probationMonths', 'joinedOn', 'trainingStart', 'trainingEnd',
      'contractEnd', 'gender', 'dob', 'district', 'remarks');
    default: return {};
  }
}

export function EditRequestDialog({ r, onClose }: { r: StaffRequest; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [v, setV] = useState<V>(() => initial(r));
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  const sched = r.status === 'Scheduled';
  const staff = r.staffRef ? model.staff.find((x) => x.id === r.staffRef) : undefined;
  const officeFor = (id: string) => model.allOfficeById.get(id);
  const desigsAt = (officeId: string, noTrainee = false) => {
    const o = officeFor(officeId);
    return o ? model.designations.filter((d) => d.level === OFFICE_LEVEL[o.type] && !d.retired && !(noTrainee && d.name === 'Trainee')).sort((a, z) => a.order - z.order).map((d) => d.name) : [];
  };
  const activeOffices = [...model.allOfficeById.values()].filter((o) => o.isActive);
  const changed = JSON.stringify(v) !== JSON.stringify(initial(r));
  const edits = requestEdits(r);

  const go = async () => {
    setBusy(true);
    const ok = await act(() => store.editRequest(r.id, v), 'Request updated. Everyone concerned is told what changed.');
    setBusy(false);
    if (ok) onClose();
  };

  const date = (k: string, label: string, opts: { max?: string; min?: string; hint?: string } = {}) => (
    <Field label={label} htmlFor={`er-${k}`} hint={v[k] ? fmtDate(v[k]) : opts.hint}>
      <input id={`er-${k}`} type="date" className="input" max={opts.max} min={opts.min} value={v[k] ?? ''} onChange={set(k)} />
    </Field>
  );
  const text = (k: string, label: string, placeholder = '') => (
    <Field label={label} htmlFor={`er-${k}`}><input id={`er-${k}`} className="input" value={v[k] ?? ''} placeholder={placeholder} onChange={set(k)} /></Field>
  );
  const pick = (k: string, label: string, options: readonly string[], onPick?: (val: string) => void) => (
    <Field label={label} htmlFor={`er-${k}`}>
      <select id={`er-${k}`} className="input" value={v[k] ?? ''} onChange={onPick ? (e) => onPick(e.target.value) : set(k)}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o}>{o}</option>)}
        {v[k] && !options.includes(v[k]) && <option>{v[k]}</option>}
      </select>
    </Field>
  );
  const grid = (...kids: ReactNode[]) => <div className="grid gap-3 sm:grid-cols-2">{kids}</div>;

  let body: ReactNode = null;
  switch (r.kind) {
    case 'TRANSFER':
      body = <>
        <Field label="Destination office" htmlFor="er-to">
          <OfficeSelect id="er-to" value={v.toOfficeId} onChange={(id) => setV((x) => ({ ...x, toOfficeId: id, toDesignation: desigsAt(id).includes(x.toDesignation) ? x.toDesignation : '' }))}
            offices={activeOffices.filter((o) => o.id !== r.officeId)} />
        </Field>
        {pick('toDesignation', 'Designation at the new office', desigsAt(v.toOfficeId))}
        {grid(date('appliedOn', 'Application date', { max: todayYmd() }),
          date('effectiveDate', sched ? 'Effective date' : 'Suggested effective date (optional)', { min: v.appliedOn || undefined }))}
        {grid(text('orderRef', 'Office order no. (optional)'), text('note', 'Note (optional)'))}
      </>;
      break;
    case 'POSTING': {
      const prog = !!v.toDesignation && needsProgram(v.toDesignation, model.designations);
      body = <>
        <Field label="Posted to" htmlFor="er-to">
          <OfficeSelect id="er-to" value={v.toOfficeId} onChange={(id) => setV((x) => ({ ...x, toOfficeId: id, toDesignation: desigsAt(id, true).includes(x.toDesignation) ? x.toDesignation : '' }))}
            offices={activeOffices.filter((o) => o.type === 'Branch')} />
        </Field>
        {grid(pick('toDesignation', 'Designation', desigsAt(v.toOfficeId, true)), prog ? pick('toProgram', 'Program', PROGRAMS) : null)}
        {grid(date('effectiveDate', 'Effective date'), text('note', 'Note (optional)'))}
      </>;
      break;
    }
    case 'RESIGN':
      body = <>
        {grid(pick('reasonType', 'Reason', RESIGN_REASONS), text('reason', v.reasonType === 'Other' ? 'Details' : 'Details (optional)'))}
        {grid(date('appliedOn', 'Application date', { max: todayYmd() }),
          sched ? date('effectiveOn', 'Effective date (last working day)', { min: v.appliedOn || undefined })
            : date('suggestedOn', 'Suggested effective date (optional)', { min: v.appliedOn || undefined }))}
      </>;
      break;
    case 'LEAVE':
      body = <>
        {grid(date('from', 'First day'), date('to', 'Last day', { min: v.from || undefined }))}
        {grid(pick('type', 'Leave type', LEAVE_TYPES), pick('category', 'Leave reason', LEAVE_CATEGORIES))}
        {text('note', 'Note')}
      </>;
      break;
    case 'REMOVE':
      body = <>
        {grid(pick('reason', 'Reason', REMOVE_REASONS), date('date', 'Effective date'))}
        {text('note', v.reason === 'Other' ? 'Note' : 'Note (optional)')}
      </>;
      break;
    case 'REJOIN':
      body = <>
        <Field label="Rejoins at" htmlFor="er-to">
          <OfficeSelect id="er-to" value={v.toOfficeId} onChange={(id) => setV((x) => ({ ...x, toOfficeId: id, designation: desigsAt(id).includes(x.designation) ? x.designation : '' }))} offices={activeOffices} />
        </Field>
        {grid(pick('designation', 'Designation', desigsAt(v.toOfficeId)), date('date', 'Rejoining date', { max: todayYmd(), min: staff?.removedOn ?? undefined }))}
      </>;
      break;
    case 'EXTEND': {
      const oldEnd = s((r.payload as Record<string, unknown>).oldEnd);
      body = <>
        {grid(
          <Field key="m" label="Extend by" htmlFor="er-months" hint={oldEnd && v.months ? `Training now ends ${fmtDate(addMonthsYmd(oldEnd, Number(v.months)))}` : undefined}>
            <select id="er-months" className="input" value={v.months} onChange={set('months')}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={String(n)}>{n} month{n === 1 ? '' : 's'}</option>)}
            </select>
          </Field>,
          text('reason', 'Why'),
        )}
      </>;
      break;
    }
    case 'STAFFID':
      body = <>{grid(<Field key="f" label="Old Staff ID" htmlFor="er-from"><input id="er-from" className="input" disabled value={s((r.payload as Record<string, unknown>).from)} /></Field>, text('to', 'New Staff ID'))}</>;
      break;
    case 'HIRE': {
      const prog = !!v.designation && needsProgram(v.designation, model.designations);
      body = <>
        {grid(text('staffId', 'Staff ID'), text('name', 'Name'))}
        {grid(pick('designation', 'Designation', desigsAt(r.officeId)), prog ? pick('program', 'Program', PROGRAMS) : null)}
        {grid(pick('employment', 'Employment', ['Permanent', 'Probation', 'Trainee', 'Contractual']), date('joinedOn', 'Joining date'))}
        {v.employment === 'Probation' && grid(pick('probationMonths', 'Probation (months)', ['3', '6', '12']))}
        {v.employment === 'Trainee' && grid(date('trainingStart', 'Training from'), date('trainingEnd', 'Training to', { min: v.trainingStart || undefined }))}
        {v.employment === 'Contractual' && grid(date('contractEnd', 'Contract ends'))}
        {grid(pick('gender', 'Gender', ['Male', 'Female']), date('dob', 'Date of birth'))}
        {grid(text('district', 'Home district'), text('remarks', 'Remarks'))}
      </>;
      break;
    }
  }

  return (
    <Modal
      title={`Edit ${KIND_LABEL[r.kind].toLowerCase()} — ${r.name}`}
      onClose={onClose}
      wide
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !changed} onClick={go}>Save changes</button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <p className="text-muted">
          <span className="font-mono">{r.staffId}</span> · {r.designation} · {r.officeName}
          {sched && <> · <span className="text-pme">scheduled</span></>} · started by {r.createdBy}
        </p>
        {body}
        <Notice kind="info">Approvals already given stay. Everyone in the chain gets a notice showing what changed (old → new).</Notice>
        {edits.length > 0 && (
          <details className="rounded-md border border-line p-2">
            <summary className="cursor-pointer text-xs text-muted">Edited {edits.length} time{edits.length === 1 ? '' : 's'} before</summary>
            <EditHistory r={r} />
          </details>
        )}
      </div>
    </Modal>
  );
}

/** "Edited by … : field old → new" lines, newest first. */
export function EditHistory({ r }: { r: StaffRequest }) {
  const edits = requestEdits(r);
  return (
    <ul className="mt-1 space-y-1 text-xs">
      {[...edits].reverse().map((e, i) => (
        <li key={i}>
          <span className="font-medium">{e.by}</span> <span className="text-muted">· {fmtDate(e.at.slice(0, 10))}</span>
          <ul className="ml-3 list-disc pl-3 text-muted">
            {e.changes.map((c, j) => <li key={j}>{c.field}: {c.from ? fmtLike(c.from) : '—'} → <span className="text-ink">{c.to ? fmtLike(c.to) : '—'}</span></li>)}
          </ul>
        </li>
      ))}
    </ul>
  );
}
const fmtLike = (x: string) => (/^\d{4}-\d{2}-\d{2}$/.test(x) ? fmtDate(x) : x);
