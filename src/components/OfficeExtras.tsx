// v2.4 office-page extras: the office comment box, the quick remarks pencil and a person's work history.
import { useEffect, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Field, Icon, Modal, ProgramChip } from './ui';
import { canComment } from '../data/scope';
import type { Model } from '../data/store';
import type { Office, OfficeComment, Staff } from '../data/types';
import { cls, fmtDate, fmtDateTime, todayYmd } from '../lib/util';
import { activeLeaveMap, leaveDays, leaveStatus, leaveText, recentTransferIn } from '../lib/leave';
import { openRequestMap, pendingByStaff, probationRemark, requestRemark, STATUS_LABEL } from '../lib/requests';
import { OfficeLink } from './Links';

// ------------------------------------------------------------------ comments
/** Comments on this office I have not seen yet (other people's, newer than my last look). */
export function unseenComments(model: Pick<Model, 'comments' | 'commentSeen' | 'me'>, officeId: string): number {
  const seen = model.commentSeen[officeId] ?? '';
  return model.comments.filter((c) => c.officeId === officeId && c.authorUser !== model.me.userId && c.createdAt > seen).length;
}
/** The small "new comment" dot used in office lists. */
export function CommentDot({ officeId }: { officeId: string }) {
  const { model } = useApp();
  const n = unseenComments(model, officeId);
  if (!n) return null;
  return <span className="ml-1.5 inline-block h-2 w-2 rounded-full bg-brand align-middle" title={`${n} new comment${n === 1 ? '' : 's'}`} aria-label={`${n} new comment${n === 1 ? '' : 's'}`} />;
}

export function OfficeComments({ office }: { office: Office }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const list = model.comments.filter((c) => c.officeId === office.id).sort((a, z) => z.createdAt.localeCompare(a.createdAt));
  const writer = canComment(me, office) && model.storage === 'database';
  const unseen = unseenComments(model, office.id);
  const [open, setOpen] = useState(list.length > 0 && list.length <= 3);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<OfficeComment | null>(null);
  const [editText, setEditText] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (unseen > 0 && open) store.markCommentSeen(office.id).catch(() => undefined);
  }, [unseen, open, office.id]);

  if (!writer && list.length === 0) return null;
  const shown = showAll ? list : list.slice(0, 5);
  const post = async () => { if (await act(() => store.saveComment(office.id, draft), 'Comment added.')) setDraft(''); };
  const saveEdit = async () => { if (editing && (await act(() => store.saveComment(office.id, editText, editing.id), 'Comment updated.'))) setEditing(null); };

  return (
    <section className="panel mb-4 p-3" aria-labelledby="oc-h">
      <button className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setOpen((x) => !x)} aria-expanded={open}>
        <h2 id="oc-h" className="text-sm font-semibold">
          Office comments <span className="num font-normal text-muted">({list.length})</span>
          {unseen > 0 && <span className="chip ml-2 bg-brand-soft text-brand">{unseen} new</span>}
        </h2>
        <Icon name="chevron" className={cls('h-4 w-4 text-muted transition-transform', open ? '-rotate-90' : 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-2 space-y-3">
          {writer && (
            <div className="space-y-1.5">
              <label className="sr-only" htmlFor="oc-new">New comment</label>
              <textarea id="oc-new" className="input min-h-[60px]" maxLength={2000} placeholder="A note about this office for HO HRM, HR&Admin and the office manager…" value={draft} onChange={(e) => setDraft(e.target.value)} />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted">Everyone who can see this office can read it. You can change or delete your own.</span>
                <button className="btn btn-sm btn-primary" disabled={!draft.trim()} onClick={post}>Post</button>
              </div>
            </div>
          )}
          {list.length === 0 ? <p className="text-sm text-muted">No comments yet.</p> : (
            <ul className="divide-y divide-line">
              {shown.map((c) => {
                const mine = c.authorUser === me.userId;
                const fresh = !mine && c.createdAt > (model.commentSeen[office.id] ?? '');
                return (
                  <li key={c.id} className={cls('py-2 text-sm', fresh && 'bg-brand-soft/40 -mx-3 px-3')}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span><strong>{c.author}</strong> <span className="text-xs text-muted">· {c.authorRole}</span></span>
                      <span className="text-xs text-muted">{fmtDateTime(c.createdAt)}{c.editedAt && ' · edited'}</span>
                    </div>
                    {editing?.id === c.id ? (
                      <div className="mt-1 space-y-1.5">
                        <textarea className="input min-h-[60px]" maxLength={2000} value={editText} onChange={(e) => setEditText(e.target.value)} aria-label="Edit comment" />
                        <div className="flex gap-1"><button className="btn btn-sm btn-primary" disabled={!editText.trim()} onClick={saveEdit}>Save</button><button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Back</button></div>
                      </div>
                    ) : <p className="mt-0.5 whitespace-pre-wrap break-words">{c.body}</p>}
                    {mine && editing?.id !== c.id && (
                      <div className="mt-1 flex gap-2 text-xs">
                        <button className="link" onClick={() => { setEditing(c); setEditText(c.body); }}>Edit</button>
                        {deleting === c.id
                          ? <><button className="text-danger hover:underline" onClick={async () => (await act(() => store.deleteComment(c.id), 'Comment deleted.')) && setDeleting(null)}>Yes, delete</button><button className="link" onClick={() => setDeleting(null)}>No</button></>
                          : <button className="text-danger hover:underline" onClick={() => setDeleting(c.id)}>Delete</button>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {list.length > 5 && <button className="link text-sm" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Show the latest 5' : `Show all ${list.length}`}</button>}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ remarks pencil
export function RemarksDialog({ s, onClose }: { s: Staff; onClose: () => void }) {
  const act = useAction();
  const [v, setV] = useState(s.remarks);
  const save = async () => { if (await act(() => store.updateRemarks(s.id, v), 'Remark saved.')) onClose(); };
  return (
    <Modal title={`Remark — ${s.name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={v === s.remarks} onClick={save}>Save</button></>}>
      <Field label="Remark" htmlFor="rm-text" hint="Leave, probation and pending requests show by themselves; write anything else here. Up to 500 characters.">
        <textarea id="rm-text" className="input min-h-[80px]" maxLength={500} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ person timeline
interface Ev { date: string; title: string; detail?: string; tone: string; status?: string }

/** Work history: offices and designations, leave, probation, confirmation, resignation. Starts at the 4 Dec 2026 import. */
/** v2.4.8: samity tag — shown to everyone, set by Admin and HO users only. */
function SamityTag({ s }: { s: Staff }) {
  const { model } = useApp();
  const act = useAction();
  const can = model.me.role === 'Admin' || model.me.role === 'HO';
  const v = s.samity ?? '';
  const label = (x: string) => x === 'Yes' ? 'Samity assigned' : x === 'No' ? 'Samity not assigned' : 'Not set'; // roster download: Yes / No
  if (!can) return <span className={v ? 'font-medium' : 'text-muted'}>{label(v)}</span>;
  return (
    <span className="inline-flex overflow-hidden rounded-lg border border-line text-xs" role="group" aria-label="Samity assigned">
      {(['Yes', 'No', ''] as const).map((x) => (
        <button key={x || 'none'} type="button" aria-pressed={v === x}
          className={cls('px-2.5 py-1', v === x ? 'bg-brand text-white' : 'hover:bg-surface-2')}
          onClick={() => v !== x && act(() => store.setSamity([s.id], x), () => `${s.name}: ${label(x).toLowerCase()}.`)}>
          {label(x)}
        </button>
      ))}
    </span>
  );
}

export function PersonTimeline({ staffRef, onClose }: { staffRef: string; onClose: () => void }) {
  const { model } = useApp();
  const s = model.staff.find((x) => x.id === staffRef);
  if (!s) return null;
  const ev: Ev[] = [];
  const name = (id: string) => model.label(model.allOfficeById.get(id) ?? id);
  const transfers = model.transfers.filter((t) => t.staffRef === s.id).sort((a, z) => a.effectiveDate.localeCompare(z.effectiveDate) || a.createdAt.localeCompare(z.createdAt));
  const live = transfers.filter((t) => !t.undoneAt);

  // offices served, oldest first
  const posts: { officeId: string; office: string; designation: string; from: string | null; to: string | null }[] = [];
  let cur = { officeId: live[0]?.fromOfficeId ?? s.officeId, office: live[0]?.fromOfficeName ?? name(s.officeId), designation: live[0]?.fromDesignation ?? s.designation, from: s.joinedOn };
  for (const t of live) {
    posts.push({ ...cur, to: t.effectiveDate });
    cur = { officeId: t.toOfficeId, office: t.toOfficeName, designation: t.toDesignation, from: t.effectiveDate };
  }
  posts.push({ officeId: s.officeId, office: name(s.officeId), designation: s.designation, from: cur.from, to: s.status === 'Removed' ? s.removedOn : null });

  // the profile card: what the office page shows about this person, in one place
  const o = model.allOfficeById.get(s.officeId);
  const area = o?.areaId ? model.areaById.get(o.areaId)?.name : null;
  const region = o ? model.regionById.get(o.regionId)?.name : null;
  const lv = activeLeaveMap(model.leaves).get(s.id);
  const openReq = openRequestMap(model.requests).get(s.id);
  const leaveReq = pendingByStaff(model.requests, 'LEAVE').get(s.id);
  const idReq = pendingByStaff(model.requests, 'STAFFID').get(s.id);
  const tin = recentTransferIn(model.transfers, [s]).get(s.id);
  const prob = probationRemark(s);
  const remarkLines: { text: string; tone: string }[] = [
    ...(prob ? [{ text: prob, tone: prob.includes('exceeded') ? 'text-danger' : 'text-brand' }] : []),
    ...(leaveReq ? [{ text: requestRemark(leaveReq), tone: 'text-warn' }] : []),
    ...(openReq ? [{ text: requestRemark(openReq), tone: openReq.kind === 'TRANSFER' ? 'text-pme' : 'text-danger' }] : []),
    ...(idReq ? [{ text: requestRemark(idReq), tone: 'text-warn' }] : []),
    ...(tin ? [{ text: `Transferred in from ${tin.fromOfficeName}, ${fmtDate(tin.effectiveDate)}`, tone: 'text-muted' }] : []),
    ...(s.remarks ? [{ text: s.remarks, tone: 'text-ink' }] : []),
  ];
  const doneTransfers = [...live].reverse();

  if (s.joinedOn) ev.push({ date: s.joinedOn, title: 'Joined PMUK', detail: posts[0].designation + ' · ' + posts[0].office, tone: 'bg-ok' });
  for (const t of transfers)
    ev.push({ date: t.effectiveDate, title: `Transferred to ${t.toOfficeName}`, detail: `from ${t.fromOfficeName}${t.toDesignation !== t.fromDesignation ? ` · ${t.fromDesignation} → ${t.toDesignation}` : ` · ${t.toDesignation}`}${t.orderRef ? ` · order ${t.orderRef}` : ''}`, tone: 'bg-pme', status: t.undoneAt ? 'Undone' : undefined });
  for (const l of model.leaves.filter((x) => x.staffRef === s.id))
    ev.push({ date: l.from, title: `${l.type} leave (${l.category})`, detail: `${fmtDate(l.from)} – ${fmtDate(l.to)} · ${leaveDays(l)} days${l.note ? ` · ${l.note}` : ''}`, tone: 'bg-warn', status: l.cancelled ? 'Cancelled' : leaveStatus(l) === 'On leave now' ? 'Now' : undefined });
  for (const r of model.requests.filter((x) => x.staffRef === s.id && x.kind !== 'LEAVE' && x.kind !== 'TRANSFER' && x.kind !== 'STAFFID')) {
    const when = (r.kind === 'RESIGN' ? r.payload.effectiveOn || r.payload.appliedOn : r.kind === 'REMOVE' || r.kind === 'REJOIN' ? r.payload.date : null) || (r.decidedAt ?? r.createdAt).slice(0, 10);
    const title = r.kind === 'CONFIRM' ? (r.status === 'Approved' ? `Confirmed${r.payload.newDesignation ? ` as ${r.payload.newDesignation}` : ''}` : 'Confirmation')
      : r.kind === 'RESIGN' ? (r.payload.resignType === 'Temporary' ? 'Temporary resignation' : 'Resignation') : r.kind === 'REMOVE' ? `Removed (${r.payload.reason})`
      : r.kind === 'REJOIN' ? `Rejoined${r.toOfficeName ? ` at ${r.toOfficeName}` : ''}` : 'Hired';
    const detail = r.kind === 'RESIGN' ? [r.payload.appliedOn && `applied ${fmtDate(r.payload.appliedOn)}`, r.payload.effectiveOn && `last day ${fmtDate(r.payload.effectiveOn)}`, (r.payload.reasonType || 'Others') + (r.payload.reason ? ` — ${r.payload.reason}` : '')].filter(Boolean).join(' · ')
      : r.kind === 'CONFIRM' ? `${r.payload.training ? 'training' : 'probation'} ended ${fmtDate(r.payload.probationEnd)}` : r.officeName;
    ev.push({ date: when, title, detail, tone: r.kind === 'RESIGN' || r.kind === 'REMOVE' ? 'bg-danger' : 'bg-brand', status: r.status === 'Approved' ? undefined : STATUS_LABEL[r.status] });
  }
  for (const r of model.requests.filter((x) => x.staffRef === s.id && x.kind === 'TRANSFER' && x.status === 'Pending'))
    ev.push({ date: (r.payload.appliedOn || r.createdAt).slice(0, 10), title: `Transfer to ${r.toOfficeName} requested`, detail: r.payload.effectiveDate ? `suggested ${fmtDate(r.payload.effectiveDate)}` : undefined, tone: 'bg-pme', status: 'Waiting' });
  for (const r of model.requests.filter((x) => x.staffRef === s.id && x.kind === 'TRANSFER' && x.status === 'Scheduled'))
    ev.push({ date: r.payload.effectiveDate ?? '', title: `Transfer to ${r.toOfficeName}`, detail: `validated by ${r.decidedBy}, takes effect on this date`, tone: 'bg-pme', status: 'Scheduled' });
  for (const r of model.requests.filter((x) => x.staffRef === s.id && x.kind === 'STAFFID' && x.status === 'Approved'))
    ev.push({ date: (r.decidedAt ?? r.createdAt).slice(0, 10), title: `Staff ID changed`, detail: `${r.payload.from} → ${r.payload.to}`, tone: 'bg-line' });
  if (s.employment === 'Trainee' && s.trainingEnd)
    ev.push({ date: s.trainingEnd, title: s.trainingEnd < todayYmd() ? 'Training ended — not confirmed yet' : 'Training ends', detail: s.trainingStart ? `started ${fmtDate(s.trainingStart)}` : undefined, tone: 'bg-brand' });
  if (s.employment === 'Contractual' && s.contractEnd)
    ev.push({ date: s.contractEnd, title: 'Contract ends', tone: 'bg-line' });
  if (s.employment === 'Probation' && s.probationEnd)
    ev.push({ date: s.probationEnd, title: s.probationEnd < todayYmd() ? 'Probation ended — not confirmed yet' : 'Probation ends', detail: `${s.probationMonths ?? '?'} months`, tone: 'bg-brand' });
  if (s.confirmedOn && !model.requests.some((r) => r.staffRef === s.id && r.kind === 'CONFIRM' && r.status === 'Approved'))
    ev.push({ date: s.confirmedOn, title: 'Confirmed', tone: 'bg-brand' });
  if (s.status === 'Removed' && !model.requests.some((r) => r.staffRef === s.id && (r.kind === 'RESIGN' || r.kind === 'REMOVE') && r.status === 'Approved'))
    ev.push({ date: s.removedOn ?? '', title: `Left: ${s.removedReason}`, detail: s.removedNote ?? undefined, tone: 'bg-danger' });
  ev.push({ date: s.createdAt.slice(0, 10), title: 'In the tracker from here', detail: 'Records before the 4 Dec 2026 import come later.', tone: 'bg-line' });
  ev.sort((a, z) => z.date.localeCompare(a.date));

  return (
    <Modal title={`${s.name} — profile`} onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="space-y-4 text-sm">
        <section className="rounded-md border border-line bg-sunken/40 p-3" aria-label="Profile">
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[9rem_1fr]">
            <dt className="text-muted">Staff ID</dt><dd className="font-mono">{s.staffId}
              {(s.traineeId || s.prevStaffId) && <span className="ml-2 font-sans text-muted">{[s.traineeId && `Trainee ID ${s.traineeId}`, s.prevStaffId && `previously ${s.prevStaffId}`].filter(Boolean).join(' · ')}</span>}</dd>
            {(s.gender || s.district) && <><dt className="text-muted">Personal</dt><dd>{[s.gender, s.district && `home district ${s.district}`].filter(Boolean).join(' · ')}</dd></>}
            <dt className="text-muted">Current role</dt>
            <dd><span className="font-medium">{s.designation}</span> {s.program && <ProgramChip p={s.program} />}
              <span className="ml-1 text-muted">· {s.employment === 'Probation' ? 'On probation' : s.employment === 'Trainee' ? 'Trainee' : s.employment === 'Contractual' ? 'Contractual' : 'Permanent'}{s.joinedOn && ` · joined ${fmtDate(s.joinedOn)}`}{s.employment === 'Permanent' && s.confirmedOn && ` · permanent since ${fmtDate(s.confirmedOn)}`}</span></dd>
            <dt className="text-muted">Samity assigned</dt>
            <dd><SamityTag s={s} /></dd>
            <dt className="text-muted">{s.status === 'Active' ? 'Office' : 'Last office'}</dt>
            <dd>
              <OfficeLink id={s.officeId} highlight={s.id} tab={s.status === 'Active' ? undefined : 'removed'} className="font-medium" />
              <span className="text-muted">{[area, region].filter(Boolean).map((x) => ` · ${x}`).join('')}</span>
              {s.status === 'Removed' && <div className={s.removedReason === 'Temporarily resigned' ? 'text-warn' : 'text-danger'}>{s.removedReason === 'Temporarily resigned' ? 'Temporarily resigned' : `Left: ${s.removedReason}`}{s.removedOn && `, ${fmtDate(s.removedOn)}`}{s.removedNote && ` · ${s.removedNote}`}</div>}
            </dd>
            <dt className="text-muted">Leave</dt>
            <dd>{lv ? <span className={leaveStatus(lv) === 'On leave now' ? 'font-medium text-warn' : 'text-pme'}>{leaveStatus(lv) === 'Upcoming' ? 'Upcoming: ' : ''}{leaveText(lv)} <span className="font-normal text-muted">({lv.category}, {lv.type})</span></span> : <span className="text-muted">Not on leave</span>}</dd>
            <dt className="text-muted">Transfers</dt>
            <dd>
              {doneTransfers.length === 0 ? <span className="text-muted">None since 4 Dec 2026</span> : (
                <ul className="space-y-0.5">
                  {doneTransfers.map((t) => (
                    <li key={t.id}>
                      <OfficeLink id={t.fromOfficeId} name={t.fromOfficeName} /> <span className="text-muted">→</span> <OfficeLink id={t.toOfficeId} name={t.toOfficeName} />
                      <span className="text-muted"> · effective {fmtDate(t.effectiveDate)}{t.toDesignation !== t.fromDesignation ? ` · ${t.fromDesignation} → ${t.toDesignation}` : ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt className="text-muted">Remarks</dt>
            <dd>{remarkLines.length ? <ul className="space-y-0.5">{remarkLines.map((r, i) => <li key={i} className={cls('break-words', r.tone)}>{r.text}</li>)}</ul> : <span className="text-muted">—</span>}</dd>
          </dl>
        </section>
        <section>
          <h3 className="mb-1.5 font-semibold">Offices and designations</h3>
          <div className="tbl-wrap rounded-md border border-line">
            <table className="tbl">
              <thead><tr><th>From</th><th>To</th><th>Office</th><th>Designation</th></tr></thead>
              <tbody>
                {[...posts].reverse().map((p, i) => (
                  <tr key={i}><td className="whitespace-nowrap">{p.from ? fmtDate(p.from) : '—'}</td><td className="whitespace-nowrap">{p.to ? fmtDate(p.to) : <span className="text-ok">now</span>}</td><td><OfficeLink id={p.officeId} name={p.office} /></td><td>{p.designation}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <h3 className="mb-1.5 font-semibold">Work history</h3>
          <ol className="relative ml-1.5 border-l border-line">
            {ev.map((e, i) => (
              <li key={i} className="mb-3 ml-4">
                <span className={cls('absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full', e.tone)} aria-hidden="true" />
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-xs text-muted">{e.date ? fmtDate(e.date) : '—'}</span>
                  <span className={cls('font-medium', (e.status === 'Undone' || e.status === 'Cancelled') && 'line-through text-muted')}>{e.title}</span>
                  {e.status && <span className="chip bg-sunken text-muted">{e.status}</span>}
                </div>
                {e.detail && <div className="text-xs text-muted">{e.detail}</div>}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Modal>
  );
}
