import { RecruitmentPage } from './RecruitmentPage';
import { canRecruit } from '../data/types';
import { useEffect, useRef, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, type Route } from '../state';
import { S } from '../strings';
import { Field, Icon, Modal, PalettePicker, ThemeToggle } from '../components/ui';
import { ActivityItem } from '../components/ActivityItem';
import { Mark } from './Login';
import { cls, fmtDateTime } from '../lib/util';
import { hoRolesLabel, ROLE_LABEL, type Activity } from '../data/types';
import { canSeeProbations } from '../data/scope';
import { ProbationsPage } from './ProbationsPage';
import { InactivePage } from './InactivePage';
import { PersonTimeline } from '../components/OfficeExtras';
import { OfficeLink, PersonLink } from '../components/Links';
import { PermissionsPage } from './PermissionsPage';
import { LeavePage } from './LeavePage';
import { TransfersPage } from './TransfersPage';
import { RequestsPage } from './RequestsPage';
import { LeaversPage } from './LeaversPage';
import { waitingForMe } from '../lib/requests';
import { Home } from './Home';
import { OfficePage } from './OfficePage';
import { SearchPage } from './Search';
import { Summaries } from './Summaries';
import { ActivityPage } from './ActivityPage';
import { AdminPage } from './Admin';

export function Shell() {
  const { model, route, nav, logout, toasts, dismissToast, liveActivity, toast, profile, openProfile } = useApp();
  const [menu, setMenu] = useState(false);
  const me = model.me;
  const [pw, setPw] = useState<'ask' | 'force' | null>(
    // HO logins with a temporary password always; staff logins on the default password when Admin turns it on
    me.passwordIsDefault && (!me.staffRef || model.settings.forcePasswordChange) ? 'force' : null,
  );
  const scope =
    me.role === 'Admin' ? 'HO HRM · all offices'
      : me.role === 'HO' ? 'Head Office · all offices'
      : me.officeId ? model.label(me.officeId)
        : me.areaId ? model.areaById.get(me.areaId)?.name
          : me.regionId ? model.regionById.get(me.regionId)?.name
            : 'All Regions';
  const manager = me.role === 'Admin' || me.role === 'HO' || me.role === 'RM' || me.role === 'AM' || me.role === 'HRA';
  const waiting = waitingForMe(me, model.requests).length;
  const roleLabel = me.role === 'HO' && me.hoRoles?.length ? hoRolesLabel(me.hoRoles) : ROLE_LABEL[me.role];
  const dueProbations = canSeeProbations(me) ? model.requests.filter((r) => r.kind === 'CONFIRM' && r.status === 'Pending').length : 0;

  // live notification toast for the Admin
  const seen = useRef(0);
  useEffect(() => {
    if (liveActivity.length > seen.current) {
      liveActivity.slice(0, liveActivity.length - seen.current).reverse().forEach((a) => toast(<ActivityItem a={a} compact />, 'info'));
    }
    seen.current = liveActivity.length;
  }, [liveActivity, toast]);

  // v2.4.34: the less-used pages sit under "More" on wide screens (the phone menu lists everything)
  const items: { label: string; badge?: number; route: Route; show: boolean; match: (r: Route) => boolean; more?: boolean }[] = [
    { label: S.navHome, route: { page: 'home' }, show: true, match: (r) => r.page === 'home' || (me.role === 'BM' && r.page === 'office') },
    { label: S.navSearch, route: { page: 'search' }, show: manager, match: (r) => r.page === 'search' },
    { label: S.navSummaries, route: { page: 'summary', tab: 'region' }, show: manager, match: (r) => r.page === 'summary' },
    { label: 'Leave', route: { page: 'leave' }, show: true, match: (r) => r.page === 'leave' },
    { label: 'Transfers', route: { page: 'transfers' }, show: true, match: (r) => r.page === 'transfers' },
    { label: 'Requests', badge: waiting, route: { page: 'requests' }, show: true, match: (r) => r.page === 'requests' },
    { label: 'Resignations', route: { page: 'resign' }, show: true, match: (r) => r.page === 'resign' },
    { label: 'Probations', badge: dueProbations, route: { page: 'probations' }, show: canSeeProbations(me), match: (r) => r.page === 'probations', more: true },
    { label: 'Trainees', route: { page: 'inactive', tab: 'trainees' }, show: manager || me.role === 'BM', match: (r) => r.page === 'inactive' && r.tab !== 'temp' }, // v2.4.14: one national trainee list
    { label: 'Recruitment', route: { page: 'recruitment' }, show: canRecruit(me), match: (r) => r.page === 'recruitment', more: true }, // v2.4.31
    { label: 'Inactive staff', route: { page: 'inactive', tab: 'temp' }, show: manager || me.role === 'BM', match: (r) => r.page === 'inactive' && r.tab === 'temp', more: true },
    { label: S.navActivity, badge: me.role === 'Admin' && model.storage === 'database' ? model.unread : 0, route: { page: 'activity' }, show: manager && me.role !== 'HO', match: (r) => r.page === 'activity', more: true },
    { label: S.navAdmin, route: { page: 'admin', tab: 'users' }, show: me.role === 'Admin', match: (r) => r.page === 'admin', more: true },
    { label: 'Permissions', route: { page: 'permissions' }, show: me.role === 'Admin', match: (r) => r.page === 'permissions', more: true },
    { label: 'Offices', route: { page: 'admin', tab: 'offices' }, show: me.role === 'HO', match: (r) => r.page === 'admin', more: true },
  ];

  return (
    <div className="flex min-h-screen flex-col">
      <header className="topbar sticky z-40 border-b border-line bg-surface">
        <div className="pk-band" aria-hidden="true" />
        <div className="gutter mx-auto flex h-14 max-w-[1440px] items-center gap-3">
          <button className="btn btn-ghost btn-sm xl:hidden" onClick={() => setMenu((m) => !m)} aria-label="Menu" aria-expanded={menu}>
            <Icon name={menu ? 'x' : 'menu'} />
          </button>
          <button className="flex items-center gap-2" onClick={() => nav({ page: 'home' })}>
            <Mark small />
            <span className="hidden min-w-0 truncate font-display text-base font-semibold sm:inline xl:hidden">{S.appName}</span>
          </button>
          <nav className="ml-2 hidden min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] xl:flex">
            {items.filter((i) => i.show && !i.more).map((i) => (
              <button key={i.label} onClick={() => nav(i.route)} className={cls('inline-flex items-center whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] font-medium 2xl:px-2.5 2xl:text-sm', i.match(route) ? 'bg-brand-soft text-brand' : 'text-muted hover:text-ink')}>
                {i.label}{!!i.badge && <span className="chip ml-1 bg-danger px-1.5 text-white">{i.badge}</span>}
              </button>
            ))}
          </nav>
          <MoreMenu items={items.filter((i) => i.show && i.more)} active={route} />
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {manager && (
              <button className="btn btn-ghost btn-sm xl:hidden" onClick={() => nav({ page: 'search' })} aria-label={S.navSearch}>
                <Icon name="search" />
              </button>
            )}
            {me.role === 'Admin' && model.storage !== 'database' ? <Bell /> : <NoticeBell />}
            <div className="hidden min-w-0 max-w-[11rem] text-right leading-tight sm:block xl:hidden 2xl:block">
              <div className="truncate text-sm font-medium">{me.fullName}</div>
              <div className="truncate text-xs text-muted">{roleLabel} · {scope}</div>
            </div>
            <PalettePicker />
            <ThemeToggle />
            <button className="btn btn-ghost btn-sm" onClick={() => setPw('ask')} title="Change password" aria-label="Change password">
              <Icon name="key" />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={logout} title={S.logout}>
              <Icon name="logout" />
              <span className="hidden 2xl:inline">{S.logout}</span>
            </button>
          </div>
        </div>
        {menu && (
          <nav className="gutter border-t border-line py-2 xl:hidden">
            <div className="mb-2 text-xs text-muted sm:hidden">{me.fullName} · {roleLabel} · {scope}</div>
            <div className="flex flex-col">
              {items.filter((i) => i.show).map((i) => (
                <button key={i.label} onClick={() => { nav(i.route); setMenu(false); }} className={cls('rounded-md px-2 py-2 text-left text-sm font-medium', i.match(route) ? 'bg-brand-soft text-brand' : '')}>
                  {i.label}{!!i.badge && <span className="chip ml-1 bg-danger px-1.5 text-white">{i.badge}</span>}
                </button>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main className="gutter mx-auto w-full max-w-[1200px] flex-1 py-5">
        <Page route={route} />
      </main>
      {profile && <PersonTimeline staffRef={profile} onClose={() => openProfile(null)} />}

      <footer className="gutter mx-auto w-full max-w-[1200px] pb-6 pt-2 text-xs text-muted">
        {model.storage === 'memory' ? (
          <span className="text-danger">This browser is blocking storage, so changes last only until you close the tab.</span>
        ) : (
          <span>{model.storage === 'database' ? 'Changes are saved to the shared database and reach HO straight away.' : S.prototypeWarning}</span>
        )}
      </footer>

      {pw && <ChangePassword forced={pw === 'force'} onClose={() => setPw(null)} />}

      <div className="pointer-events-none fixed inset-x-0 top-14 z-[60] flex flex-col items-center gap-2 p-3 sm:bottom-0 sm:top-auto sm:items-end sm:pb-[calc(12px+env(safe-area-inset-bottom,0px))]" style={{ marginTop: 'env(safe-area-inset-top, 0px)' }} aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cls(
              'pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-lg border px-3 py-2 text-sm shadow-lg',
              t.kind === 'error' ? 'border-danger/40 bg-danger-soft text-danger' : t.kind === 'ok' ? 'border-ok/30 bg-surface' : 'border-line bg-surface',
            )}
          >
            <div className="min-w-0 flex-1">{t.text}</div>
            <button className="text-muted hover:text-ink" onClick={() => dismissToast(t.id)} aria-label="Dismiss"><Icon name="x" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** v2.4.34: "More ▾" — the less-used pages, with their badges added up on the button. */
function MoreMenu({ items, active }: { items: { label: string; badge?: number; route: Route; match: (r: Route) => boolean }[]; active: Route }) {
  const { nav } = useApp();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  if (!items.length) return null;
  const on = items.find((i) => i.match(active));
  const badge = items.reduce((n, i) => n + (i.badge ?? 0), 0);
  return (
    <div ref={box} className="relative hidden shrink-0 xl:block">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu"
        className={cls('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] font-medium 2xl:px-2.5 2xl:text-sm', on ? 'bg-brand-soft text-brand' : 'text-muted hover:text-ink')}>
        {on ? on.label : 'More'}{badge > 0 && <span className="chip ml-0.5 bg-danger px-1.5 text-white">{badge}</span>}
        <Icon name="chevron" className={cls('h-3.5 w-3.5 transition-transform', open ? '-rotate-90' : 'rotate-90')} />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-50 mt-1 min-w-[12rem] rounded-lg border border-line bg-surface p-1 text-ink shadow-xl">
          {items.map((i) => (
            <button key={i.label} role="menuitem" onClick={() => { nav(i.route); setOpen(false); }}
              className={cls('flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-sm', i.match(active) ? 'bg-brand-soft font-medium text-brand' : 'hover:bg-sunken')}>
              {i.label}{!!i.badge && <span className="chip bg-danger px-1.5 text-white">{i.badge}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Page({ route }: { route: Route }) {
  const { model } = useApp();
  const r = model.me.role;
  const manager = r === 'Admin' || r === 'HO' || r === 'RM' || r === 'AM' || r === 'HRA';
  if (route.page === 'office') return <OfficePage key={route.id} officeId={route.id} />;
  if (route.page === 'search' && manager) return <SearchPage />;
  if (route.page === 'summary' && manager) return <Summaries tab={route.tab} />;
  if (route.page === 'activity' && manager && r !== 'HO') return <ActivityPage />;
  if (route.page === 'leave') return <LeavePage />;
  if (route.page === 'transfers') return <TransfersPage />;
  if (route.page === 'resign') return <LeaversPage />;
  if (route.page === 'probations' && canSeeProbations(model.me)) return <ProbationsPage />;
  if (route.page === 'inactive' && model.me.role !== 'Staff') return <InactivePage key={route.tab ?? ''} initial={route.tab} />;
  if (route.page === 'permissions' && model.me.role === 'Admin') return <PermissionsPage />;
  if (route.page === 'recruitment' && canRecruit(model.me)) return <RecruitmentPage />;
  if (route.page === 'requests') return <RequestsPage key={route.kind ?? 'all'} kind={route.kind} />;
  if (route.page === 'admin' && r === 'Admin') return <AdminPage tab={route.tab} />;
  if (route.page === 'admin' && r === 'HO') return <AdminPage tab="offices" />;
  return <Home />;
}

function Bell() {
  const { model, nav } = useApp();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Activity[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) store.listActivity({ unreadOnly: true, limit: 20 }).then(setItems);
  }, [open, model]);
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={box} className="relative">
      <button className="btn btn-ghost btn-sm relative" onClick={() => setOpen((o) => !o)} aria-label={`${S.notifications}: ${model.unread} unread`}>
        <Icon name="bell" />
        {model.unread > 0 && (
          <span className="num absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-[18px] text-white">
            {model.unread > 99 ? '99+' : model.unread}
          </span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-14 z-50 rounded-lg border border-line bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1 sm:w-[28rem]">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div className="font-display font-semibold">{S.notifications}</div>
            <button className="btn btn-sm" disabled={!model.unread} onClick={() => act(() => store.markRead('all'))}>{S.markAllRead}</button>
          </div>
          <div className="max-h-[60vh] divide-y divide-line overflow-y-auto px-3">
            {items.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">{S.noNotifications}</p>
            ) : (
              items.map((a) => <ActivityItem key={a.id} a={a} compact onOpen={() => setOpen(false)} onMarkRead={() => act(() => store.markRead([a.id]))} />)
            )}
          </div>
          <div className="border-t border-line px-3 py-2">
            <button className="link text-sm" onClick={() => { setOpen(false); nav({ page: 'activity' }); }}>{S.viewAllActivity}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Requests, leave and password changes addressed to me (my job, so it follows whoever holds it). Opening one marks it read. */
function NoticeBell() {
  const { model, nav } = useApp();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = model.notices.filter((n) => !n.read).length;
  useEffect(() => {
    const h = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div ref={box} className="relative">
      <button className="btn btn-ghost btn-sm relative" onClick={() => setOpen((o) => !o)} aria-label={`${S.notifications}: ${unread} unread`}>
        <Icon name="bell" />
        {unread > 0 && (
          <span className="num absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-danger px-1 text-center text-[10px] font-semibold leading-[18px] text-white">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>
      {open && (
        <div className="fixed inset-x-2 top-14 z-50 rounded-lg border border-line bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-1 sm:w-[26rem]">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <div className="font-display font-semibold">{S.notifications}</div>
            <button className="btn btn-sm" disabled={!unread} onClick={() => act(() => store.markNoticesRead())}>{S.markAllRead}</button>
          </div>
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto px-3">
            {model.notices.length === 0 ? (
              <li className="py-6 text-center text-sm text-muted">{S.noNotifications}</li>
            ) : model.notices.map((n) => (
              <li key={n.id} className="py-2 text-sm">
                <button className="w-full text-left" onClick={() => {
                  setOpen(false);
                  if (!n.read) store.markNoticesRead([n.id]).catch(() => undefined);
                  const r = n.requestId ? model.requests.find((x) => x.id === n.requestId) : undefined;
                  if (r?.kind === 'CONFIRM' && canSeeProbations(model.me)) nav({ page: 'probations' });
                  else if (r?.kind === 'CONFIRM' && model.officeById.has(r.officeId)) nav({ page: 'office', id: r.officeId });
                  else if (n.requestId) nav({ page: 'requests' });
                  else if (/password/i.test(n.text) && model.me.role === 'Admin') nav({ page: 'admin', tab: 'users' });
                  else nav({ page: 'leave' });
                }}>
                  <span className={cls(!n.read && 'font-medium')}>{!n.read && <span className="mr-1 inline-block h-2 w-2 rounded-full bg-danger align-middle" aria-label="unread" />}{n.text}</span>
                  <span className="block text-xs text-muted">{fmtDateTime(n.createdAt)}</span>
                </button>
                {(() => {
                  // v2.4.4: jump straight to the person or the offices this notice is about
                  const r = n.requestId ? model.requests.find((x) => x.id === n.requestId) : undefined;
                  if (!r) return null;
                  const go = () => { setOpen(false); if (!n.read) store.markNoticesRead([n.id]).catch(() => undefined); };
                  return (
                    <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs">
                      {r.staffRef && <PersonLink staffRef={r.staffRef} name={r.name} onGo={go} className="font-normal" />}
                      <OfficeLink id={r.officeId} highlight={r.staffRef} onGo={go} />
                      {r.toOfficeId && <><span className="text-muted">→</span><OfficeLink id={r.toOfficeId} onGo={go} /></>}
                    </div>
                  );
                })()}
              </li>
            ))}
          </ul>
          <div className="border-t border-line px-3 py-2">
            <button className="link text-sm" onClick={() => { setOpen(false); nav({ page: 'requests' }); }}>Open Requests</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ChangePassword({ forced, onClose }: { forced: boolean; onClose: () => void }) {
  const act = useAction();
  const { logout } = useApp();
  const [v, setV] = useState({ cur: '', next: '', again: '' });
  const err = v.next && v.next.length < 6 ? 'At least 6 characters.' : v.again && v.again !== v.next ? 'The two new passwords are different.' : '';
  const save = async () => {
    if (err || !v.cur || !v.next) return;
    if (await act(() => store.changePassword(v.cur, v.next), 'Password changed.')) onClose();
  };
  return (
    <Modal
      title={forced ? 'Choose your own password' : 'Change password'}
      onClose={forced ? logout : onClose}
      footer={<>
        <button className="btn" onClick={forced ? logout : onClose}>{forced ? 'Sign out' : 'Cancel'}</button>
        <button className="btn btn-primary" disabled={!!err || !v.cur || !v.next || v.again !== v.next} onClick={save}>Change password</button>
      </>}
    >
      <div className="space-y-3">
        {forced && <p className="text-sm">You are still using the first password HO gave you. Choose your own before you continue.</p>}
        <Field label="Current password" htmlFor="pw-cur">
          <input id="pw-cur" type="password" className="input" autoComplete="current-password" value={v.cur} onChange={(e) => setV({ ...v, cur: e.target.value })} />
        </Field>
        <Field label="New password" htmlFor="pw-new" error={v.next && v.next.length < 6 ? 'At least 6 characters.' : undefined}>
          <input id="pw-new" type="password" className="input" autoComplete="new-password" value={v.next} onChange={(e) => setV({ ...v, next: e.target.value })} />
        </Field>
        <Field label="New password again" htmlFor="pw-again" error={v.again && v.again !== v.next ? 'The two new passwords are different.' : undefined}>
          <input id="pw-again" type="password" className="input" autoComplete="new-password" value={v.again} onChange={(e) => setV({ ...v, again: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}
