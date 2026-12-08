// v2.4.4 links used in every record list:
//   a person's NAME  → the office they work in now (their row highlighted; people who left → that office's Removed tab)
//   a STAFF ID       → the person's profile and work history
//   an OFFICE name   → that office
// Someone or something the signed-in user cannot open shows as plain text. Ctrl / middle click opens a new browser tab.
import type { MouseEvent, ReactNode } from 'react';
import { useApp } from '../state';
import { cls } from '../lib/util';

const plainClick = (e: MouseEvent) => !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0);

/** Can the signed-in user open this office? HO HRM: every office, closed ones too. */
export function useCanOpenOffice() {
  const { model } = useApp();
  return (id: string | null | undefined) => !!id && (model.officeById.has(id) || (model.me.role === 'Admin' && model.allOfficeById.has(id)));
}

export function OfficeLink({ id, name, highlight, tab, className, onGo }: {
  id: string | null | undefined; name?: ReactNode; highlight?: string | null; tab?: string; className?: string; onGo?: () => void;
}) {
  const { model, nav } = useApp();
  const canOpen = useCanOpenOffice();
  const o = id ? model.allOfficeById.get(id) : undefined;
  const label = name ?? (o ? model.label(o) : id ?? '—');
  if (!id || !canOpen(id)) return <span className={className}>{label}</span>;
  return (
    <a href={`#office-${id}`} className={cls('link', className)} title={`Open ${o ? model.label(o) : 'the office'}`}
      onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); onGo?.(); nav({ page: 'office', id }, { highlight: highlight ?? undefined, tab }); }}>
      {label}
    </a>
  );
}

/** Where a person is now: their office (active) or the office's Removed tab (left). */
export function usePersonPlace() {
  const { model } = useApp();
  const canOpen = useCanOpenOffice();
  return (staffRef: string | null | undefined) => {
    const s = staffRef ? model.staff.find((x) => x.id === staffRef) : undefined;
    if (!s || !canOpen(s.officeId)) return null;
    // temporarily resigned people sit in their own section on the office's main tab
    return { staff: s, officeId: s.officeId, tab: s.status === 'Active' || s.removedReason === 'Temporarily resigned' ? undefined : 'removed' };
  };
}

export function PersonLink({ staffRef, name, className, onGo }: { staffRef: string | null | undefined; name: ReactNode; className?: string; onGo?: () => void }) {
  const { model, nav } = useApp();
  const place = usePersonPlace()(staffRef);
  if (!place) return <span className={cls('font-medium', className)}>{name}</span>;
  const o = model.allOfficeById.get(place.officeId);
  return (
    <a href={`#office-${place.officeId}`} className={cls('link font-medium', className)}
      title={place.staff.status !== 'Active' ? `${place.staff.removedReason ?? 'Left'} · ${o ? model.label(o) : ''}` : `Works at ${o ? model.label(o) : ''}`}
      onClick={(e) => { if (!plainClick(e)) return; e.preventDefault(); onGo?.(); nav({ page: 'office', id: place.officeId }, { highlight: place.staff.id, tab: place.tab }); }}>
      {name}
    </a>
  );
}

/** Staff ID → profile window. */
export function IdLink({ staffRef, staffId, className }: { staffRef: string | null | undefined; staffId: string; className?: string }) {
  const { model, openProfile } = useApp();
  const known = !!staffRef && model.staff.some((x) => x.id === staffRef);
  if (!known) return <span className={cls('font-mono text-[13px]', className)}>{staffId}</span>;
  return (
    <button className={cls('link font-mono text-[13px]', className)} onClick={() => openProfile(staffRef!)} title="Profile and work history">{staffId}</button>
  );
}
