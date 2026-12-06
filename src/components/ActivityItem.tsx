import type { Activity } from '../data/types';
import { cls, fmtDateTime } from '../lib/util';
import { useApp } from '../state';

const VERB: Record<Activity['action'], string> = {
  ADD: 'added',
  EDIT: 'edited',
  REMOVE: 'removed',
  RESTORE: 'restored',
  TRANSFER: 'transferred',
  LEAVE: 'recorded leave for',
  REVIEWED: 'marked as reviewed',
  LOGIN: 'signed in',
  USER_ADMIN: 'changed a user',
  IMPORT: 'imported data',
  OFFICE_ADMIN: 'changed an office',
  SETTINGS: 'changed settings',
  RESIGN: 'updated the resignation of',
  PASSWORD: 'changed their password',
  REQUEST: 'updated a request:',
  CONFIRM: 'confirmed',
  FILE: 'sent a file:',
};

const TAG: Record<Activity['action'], string> = {
  ADD: 'bg-ok/10 text-ok', EDIT: 'bg-pme/10 text-pme', REMOVE: 'bg-danger-soft text-danger', RESTORE: 'bg-ok/10 text-ok', TRANSFER: 'bg-pme/10 text-pme', LEAVE: 'bg-warn-soft text-warn',
  REVIEWED: 'bg-brand-soft text-brand', LOGIN: 'bg-sunken text-muted', USER_ADMIN: 'bg-warn-soft text-warn',
  IMPORT: 'bg-warn-soft text-warn', OFFICE_ADMIN: 'bg-warn-soft text-warn', SETTINGS: 'bg-warn-soft text-warn',
  RESIGN: 'bg-danger-soft text-danger', PASSWORD: 'bg-sunken text-muted', REQUEST: 'bg-warn-soft text-warn',
  CONFIRM: 'bg-brand-soft text-brand', FILE: 'bg-sunken text-muted',
};

const q = (s: string) => (s === '' ? '""' : `"${s}"`);

/** Plain-language entry, e.g. "Md. X (BM, Hizla Branch) added Y (0999991126, Community Manager-1, PME) — 23 November 2026, 11:42". */
export function ActivityItem({ a, compact, onOpen, onMarkRead }: { a: Activity; compact?: boolean; onOpen?: () => void; onMarkRead?: () => void }) {
  const { nav, model } = useApp();
  const canOpen = a.officeId && model.officeById.has(a.officeId);
  const officePart = a.officeName && !(a.action === 'REVIEWED');
  return (
    <div className={cls('flex gap-3 py-2.5', !a.readByAdmin && model.me.role === 'Admin' && 'relative')}>
      <div className="w-[5.25rem] shrink-0 pt-0.5">
        <span className={cls('chip whitespace-nowrap', TAG[a.action])}>{a.action === 'USER_ADMIN' ? 'USER' : a.action === 'OFFICE_ADMIN' ? 'OFFICE' : a.action}</span>
      </div>
      <div className="min-w-0 flex-1 text-sm leading-relaxed">
        <div>
          <span className="font-medium">{a.userName}</span>{' '}
          <span className="text-muted">({a.role === 'HRA' ? 'HR&Admin' : a.role}, {a.actorOffice})</span>{' '}
          {VERB[a.action]}{' '}
          {a.staffName && (
            <>
              <strong>{a.staffName}</strong>{' '}
              <span className="text-muted">
                (<span className="font-mono text-[13px]">{a.staffId}</span>{a.summary ? `, ${a.summary}` : ''})
              </span>{' '}
            </>
          )}
          {a.action === 'REVIEWED' && a.officeName && <strong>{a.officeName}</strong>}
          {officePart && a.staffName && (
            <>
              {a.action === 'ADD' ? 'to' : a.action === 'REMOVE' || a.action === 'TRANSFER' ? 'from' : 'at'}{' '}
              {canOpen && a.action !== 'TRANSFER' ? (
                <button className="link" onClick={() => { onOpen?.(); nav({ page: 'office', id: a.officeId! }, { highlight: a.staffRef ?? undefined }); }}>{a.officeName}</button>
              ) : (
                a.officeName
              )}
              {a.action === 'TRANSFER' && a.toOfficeName && (
                <>
                  {' '}to{' '}
                  {a.toOfficeId && model.officeById.has(a.toOfficeId) ? (
                    <button className="link" onClick={() => { onOpen?.(); nav({ page: 'office', id: a.toOfficeId! }, { highlight: a.staffRef ?? undefined }); }}>{a.toOfficeName}</button>
                  ) : a.toOfficeName}
                </>
              )}
            </>
          )}
          {officePart && !a.staffName && a.officeName && (
            <>
              {' '}— {a.officeName}
            </>
          )}
          <span className="text-muted"> — {fmtDateTime(a.timestamp)}</span>
        </div>
        {a.changes.length > 0 && (
          <ul className={cls('mt-1 space-y-0.5', compact ? 'text-xs' : 'text-[13px]')}>
            {a.changes.map((c, i) => (
              <li key={i} className="break-words">
                <span className="text-muted">{c.field}:</span>{' '}
                {c.from !== '' || a.action === 'EDIT' ? <span className="text-danger line-through decoration-danger/50">{q(c.from)}</span> : null}
                {(c.from !== '' || a.action === 'EDIT') && <span className="text-muted"> → </span>}
                <span className="text-ok">{a.action === 'EDIT' ? q(c.to) : c.to}</span>
              </li>
            ))}
          </ul>
        )}
        {a.note && <div className={cls('mt-0.5 text-muted', compact ? 'text-xs' : 'text-[13px]')}>{a.note}</div>}
      </div>
      {onMarkRead && !a.readByAdmin && (
        <button className="btn btn-ghost btn-sm self-start text-muted" onClick={onMarkRead} title="Mark as read" aria-label="Mark as read">
          <Icon />
        </button>
      )}
    </div>
  );
}

function Icon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
