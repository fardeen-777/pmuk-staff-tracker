// Confirmation evaluation forms (v2.3): the Confirmation admin sends a blank Excel form per person, the head of the office
// (BM / AM / RM) has it filled by the employee and themselves, and sends it back.
import { useRef, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Icon } from './ui';
import { isConfirmAdmin, perm } from '../data/scope';
import { IdLink } from './Links';
import type { FileRec, Office, Staff, StaffRequest } from '../data/types';
import { cls, fmtDate, fmtDateTime, todayYmd } from '../lib/util';
import { saveFile } from '../lib/excel';

const EXCEL = '.xlsx,.xls,.xlsm,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Is this person the head of the office (BM of the branch, AM of the Area Office, RM of the Region Office)? */
export function isHeadOf(me: { role: string; officeId: string | null; areaId: string | null; regionId: string | null }, o: Office | undefined): boolean {
  if (!o) return false;
  if (o.type === 'Branch') return me.role === 'BM' && me.officeId === o.id;
  if (o.type === 'Area Office') return me.role === 'AM' && me.areaId === o.areaId;
  return me.role === 'RM' && me.regionId === o.regionId;
}

export const latest = (files: FileRec[], requestId: string, kind: FileRec['kind']) =>
  files.filter((f) => f.requestId === requestId && f.kind === kind).sort((a, z) => z.uploadedAt.localeCompare(a.uploadedAt))[0];

/** Where a confirmation's paperwork stands, in a few words. */
export function formStatus(files: FileRec[], r: StaffRequest): { text: string; tone: string } {
  const filled = latest(files, r.id, 'FILLED');
  const blank = latest(files, r.id, 'BLANK');
  if (filled) return { text: `Filled form back ${fmtDate(filled.uploadedAt)}`, tone: 'text-ok' };
  const late = !!r.payload.formDue && r.payload.formDue < todayYmd();
  if (blank) return { text: `Form sent ${fmtDate(blank.uploadedAt)} · ${late ? 'overdue' : `due ${fmtDate(r.payload.formDue)}`}`, tone: late ? 'text-danger' : 'text-warn' };
  return { text: 'Form not sent yet', tone: 'text-muted' };
}

export function useDownload() {
  const act = useAction();
  return (f: FileRec) => act(async () => {
    const d = await store.downloadFile(f.id);
    await saveFile(d.name, await d.blob.arrayBuffer(), d.mime);
  });
}

/** The forms on one confirmation, with download / upload buttons for whoever may use them. */
export function FormFiles({ r, compact }: { r: StaffRequest; compact?: boolean }) {
  const { model } = useApp();
  const act = useAction();
  const download = useDownload();
  const pick = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<FileRec['kind']>('FILLED');
  const office = model.allOfficeById.get(r.officeId);
  const me = model.me;
  const files = model.files.filter((f) => f.requestId === r.id).sort((a, z) => a.uploadedAt.localeCompare(z.uploadedAt));
  const open = r.status === 'Pending';
  const canBlank = open && isConfirmAdmin(me);
  // v2.4: HR&Admin of the Region too; the office head only while the FORM switch is on
  const canFilled = open && (isConfirmAdmin(me) || (!!office && ((me.role === 'HRA' && (!me.regionId || me.regionId === office.regionId)) || (isHeadOf(me, office) && perm(me, 'FORM', office)))));
  const upload = (k: FileRec['kind']) => { setKind(k); pick.current?.click(); };
  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    act(() => store.uploadFile(r.id, kind, f), kind === 'BLANK' ? `Form sent. The ${office?.type === 'Branch' ? 'Branch Manager' : 'office head'} has been told.` : 'Filled form sent back. The Confirmation admin has been told.');
  };
  return (
    <div className={cls('space-y-1', compact && 'text-[13px]')}>
      {files.length === 0 && <div className="text-xs text-muted">No form yet.</div>}
      {files.map((f) => (
        <div key={f.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={cls('chip', f.kind === 'BLANK' ? 'bg-sunken text-muted' : 'bg-ok/10 text-ok')}>{f.kind === 'BLANK' ? 'Form' : 'Filled'}</span>
          <button className="link min-w-0 break-all text-left" onClick={() => download(f)} title={`Download ${f.name}`}>{f.name}</button>
          <span className="text-xs text-muted">{f.uploadedBy.replace(/ \(.*\)$/, '')} · {fmtDateTime(f.uploadedAt)}</span>
          {open && (f.uploadedByUser === me.userId || me.role === 'Admin') && (
            <button className="text-xs text-danger hover:underline" onClick={() => act(() => store.deleteFile(f.id), 'File deleted.')}>Delete</button>
          )}
        </div>
      ))}
      {(canBlank || canFilled) && (
        <div className="flex flex-wrap gap-1 pt-0.5">
          {canBlank && <button className="btn btn-sm" onClick={() => upload('BLANK')}><Icon name="upload" className="h-3.5 w-3.5" /> Send form</button>}
          {canFilled && <button className={cls('btn btn-sm', !isConfirmAdmin(me) && 'btn-primary')} onClick={() => upload('FILLED')}><Icon name="upload" className="h-3.5 w-3.5" /> Upload filled form</button>}
          <input ref={pick} type="file" accept={EXCEL} className="sr-only" onChange={onFile} aria-label="Choose an Excel file" />
        </div>
      )}
    </div>
  );
}

/** Office page box for the head of the office: confirmation forms to download, fill and send back. */
export function OfficeConfirmations({ office, staff }: { office: Office; staff: Staff[] }) {
  const { model } = useApp();
  const ids = new Set(staff.map((s) => s.id));
  const list = model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Pending' && r.officeId === office.id && r.staffRef && ids.has(r.staffRef));
  if (!list.length) return null;
  const head = isHeadOf(model.me, office);
  return (
    <div className="panel mb-4 border-brand/40 p-3">
      <h2 className="mb-1 text-sm font-semibold">Confirmations due ({list.length})</h2>
      {head && <p className="mb-2 text-xs text-muted">Download each form, have the employee and yourself fill it in, then upload it back here.</p>}
      <ul className="divide-y divide-line">
        {list.map((r) => {
          const st = formStatus(model.files, r);
          return (
            <li key={r.id} className="grid gap-2 py-2 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]">
              <div className="min-w-0">
                <div><IdLink staffRef={r.staffRef} staffId={r.staffId} /> · <strong>{r.name}</strong></div>
                <div className="text-xs text-muted">{r.designation} · {r.payload.training ? 'training' : 'probation'} ends {fmtDate(r.payload.probationEnd)}</div>
                <div className={cls('text-xs font-medium', st.tone)}>{st.text}</div>
              </div>
              <FormFiles r={r} compact />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
