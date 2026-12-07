import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, useKeep } from '../state';
import { Icon, PageHead } from '../components/ui';
import { ActivityItem } from '../components/ActivityItem';
import type { Activity, ActionType } from '../data/types';
import { cls, fmtDateTime } from '../lib/util';
import { downloadCsv, downloadXlsx, fileStamp } from '../lib/excel';
import { S } from '../strings';

const ACTIONS: ActionType[] = ['ADD', 'EDIT', 'REMOVE', 'RESTORE', 'TRANSFER', 'LEAVE', 'REVIEWED', 'IMPORT', 'USER_ADMIN', 'OFFICE_ADMIN', 'SETTINGS', 'LOGIN'];
const PAGE = 100;

export function ActivityPage() {
  const { model, version } = useApp();
  const act = useAction();
  const admin = model.me.role === 'Admin';
  const [f, setF] = useKeep<store.ActivityFilter>('activity.f', {});
  const [rows, setRows] = useState<Activity[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    store.listActivity(f).then(setRows);
  }, [f, version]);
  useEffect(() => {
    store.listActivity({ includeLogins: true }).then((all) => {
      const m = new Map<string, string>();
      all.forEach((a) => m.set(a.userId, `${a.userName} (${a.role})`));
      setUsers([...m.entries()].map(([id, name]) => ({ id, name })).sort((a, z) => a.name.localeCompare(z.name)));
    });
  }, [version]);
  useEffect(() => setLimit(PAGE), [f]);

  const set = (patch: Partial<store.ActivityFilter>) => setF((x) => ({ ...x, ...patch }));
  const areas = model.areas.filter((a) => !f.regionId || a.regionId === f.regionId);
  const offices = useMemo(
    () => model.offices.filter((o) => (!f.regionId || o.regionId === f.regionId) && (!f.areaId || o.areaId === f.areaId)).sort((a, z) => model.label(a).localeCompare(model.label(z))),
    [model, f.regionId, f.areaId],
  );

  const flat = (a: Activity) => [
    fmtDateTime(a.timestamp), a.action, a.userName, a.role, a.actorOffice, a.officeName ?? '', a.staffId ?? '', a.staffName ?? '', a.summary ?? '',
    a.changes.map((c) => `${c.field}: "${c.from}" → "${c.to}"`).join('; '), a.note ?? '', a.readByAdmin ? 'Read' : 'Unread',
  ];
  const HEAD = ['Date & time (Dhaka)', 'Action', 'By', 'Role', 'By office', 'Office', 'Staff ID', 'Staff name', 'Designation, program', 'Changes', 'Note', 'Status'];
  const unreadHere = (rows ?? []).filter((a) => !a.readByAdmin).length;

  return (
    <>
      <PageHead
        title="Activity log"
        sub={admin ? 'Every change to every roster, newest first.' : 'Changes in your offices, newest first. Read-only.'}
        actions={<>
          {admin && <button className="btn" disabled={!model.unread} onClick={() => act(() => store.markRead('all'))}><Icon name="check" /> {S.markAllRead}</button>}
          <button className="btn" disabled={!rows?.length} onClick={() => act(() => downloadXlsx(`Activity_Log_${fileStamp()}.xlsx`, [{ name: 'Activity', headers: HEAD, rows: rows!.map(flat), textCols: [6] }]))}><Icon name="download" /> Excel</button>
          <button className="btn" disabled={!rows?.length} onClick={() => act(() => downloadCsv(`Activity_Log_${fileStamp()}.csv`, HEAD, rows!.map(flat)))}><Icon name="download" /> CSV</button>
        </>}
      />

      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 lg:grid-cols-8">
        <div>
          <label className="label" htmlFor="af-from">From</label>
          <input id="af-from" type="date" className="input" value={f.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
        </div>
        <div>
          <label className="label" htmlFor="af-to">To</label>
          <input id="af-to" type="date" className="input" value={f.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
        </div>
        {model.regions.length > 1 && (
          <div>
            <label className="label" htmlFor="af-region">Region</label>
            <select id="af-region" className="input" value={f.regionId ?? ''} onChange={(e) => set({ regionId: e.target.value || undefined, areaId: undefined, officeId: undefined })}>
              <option value="">All</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        )}
        {areas.length > 1 && (
          <div>
            <label className="label" htmlFor="af-area">Area</label>
            <select id="af-area" className="input" value={f.areaId ?? ''} onChange={(e) => set({ areaId: e.target.value || undefined, officeId: undefined })}>
              <option value="">All</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
        <div className="lg:col-span-2">
          <label className="label" htmlFor="af-office">Office</label>
          <select id="af-office" className="input" value={f.officeId ?? ''} onChange={(e) => set({ officeId: e.target.value || undefined })}>
            <option value="">All</option>
            {offices.map((o) => <option key={o.id} value={o.id}>{model.label(o)}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="af-user">User</label>
          <select id="af-user" className="input" value={f.userId ?? ''} onChange={(e) => set({ userId: e.target.value || undefined })}>
            <option value="">All</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="af-action">Action</label>
          <select id="af-action" className="input" value={f.action ?? ''} onChange={(e) => set({ action: (e.target.value || undefined) as ActionType | undefined })}>
            <option value="">All changes</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{a === 'USER_ADMIN' ? 'USER' : a === 'OFFICE_ADMIN' ? 'OFFICE' : a}</option>)}
          </select>
        </div>
        {admin && (
          <label className="col-span-2 flex items-center gap-2 text-sm sm:col-span-1 lg:col-span-8">
            <input id="af-unread" type="checkbox" className="h-4 w-4" checked={!!f.unreadOnly} onChange={(e) => set({ unreadOnly: e.target.checked || undefined })} />
            Unread only
          </label>
        )}
      </div>

      <div className="mb-2 text-sm text-muted">
        {rows ? `${rows.length.toLocaleString('en-US')} entries` : S.loading}
        {admin && unreadHere > 0 && ` · ${unreadHere} unread`}
      </div>
      <div className="panel divide-y divide-line px-3">
        {rows?.length === 0 && <p className="py-8 text-center text-sm text-muted">No activity matches these filters.</p>}
        {rows?.slice(0, limit).map((a) => (
          <div key={a.id} className={cls(admin && !a.readByAdmin && '-mx-3 border-l-2 border-l-brand bg-brand-soft/40 px-3')}>
            <ActivityItem a={a} onMarkRead={admin ? () => act(() => store.markRead([a.id])) : undefined} />
          </div>
        ))}
      </div>
      {rows && rows.length > limit && (
        <div className="mt-3 text-center">
          <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</button>
        </div>
      )}
    </>
  );
}
