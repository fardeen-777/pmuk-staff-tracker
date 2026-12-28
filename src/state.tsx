import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as store from './data/store';
import { setPermRows } from './data/scope';
import type { Activity, RequestKind } from './data/types';

export type SummaryTab = 'region' | 'area' | 'office' | 'designation';
export type AdminTab = 'users' | 'offices' | 'designations' | 'data';
export type Route =
  | { page: 'home' }
  | { page: 'office'; id: string }
  | { page: 'search' }
  | { page: 'summary'; tab: SummaryTab }
  | { page: 'activity' }
  | { page: 'leave' }
  | { page: 'transfers' }
  | { page: 'resign' }
  | { page: 'probations' }
  | { page: 'inactive'; tab?: 'trainees' | 'temp' | 'posted' }
  | { page: 'permissions' }
  | { page: 'recruitment' }
  | { page: 'requests'; kind?: RequestKind }
  | { page: 'admin'; tab: AdminTab };

// Hash names use only ASCII letters, digits and hyphens.
export function parseHash(h: string): Route {
  const s = h.replace(/^#/, '');
  if (s.startsWith('office-')) return { page: 'office', id: s.slice(7) };
  if (s === 'search') return { page: 'search' };
  if (s.startsWith('summary')) {
    const tab = s.slice(8) as SummaryTab;
    return { page: 'summary', tab: ['region', 'area', 'office', 'designation'].includes(tab) ? tab : 'region' };
  }
  if (s === 'activity') return { page: 'activity' };
  if (s === 'leave') return { page: 'leave' };
  if (s === 'transfers') return { page: 'transfers' };
  if (s === 'resign' || s === 'resignations') return { page: 'resign' };
  if (s === 'probations') return { page: 'probations' };
  if (s === 'trainees' || s === 'inactive' || s === 'inactive-trainees') return { page: 'inactive', tab: 'trainees' };
  if (s === 'inactive-temp') return { page: 'inactive', tab: 'temp' };
  if (s === 'trainees-posted') return { page: 'inactive', tab: 'posted' };
  if (s === 'permissions') return { page: 'permissions' };
  if (s === 'recruitment') return { page: 'recruitment' };
  if (s === 'requests') return { page: 'requests' };
  const rk = s.match(/^requests-(hire|transfer|resign|remove)$/);
  if (rk) return { page: 'requests', kind: rk[1].toUpperCase() as RequestKind };
  if (s.startsWith('admin')) {
    const tab = s.slice(6) as AdminTab;
    return { page: 'admin', tab: ['users', 'offices', 'designations', 'data'].includes(tab) ? tab : 'users' };
  }
  return { page: 'home' };
}
export function toHash(r: Route): string {
  switch (r.page) {
    case 'home': return '';
    case 'office': return 'office-' + r.id;
    case 'search': return 'search';
    case 'summary': return 'summary-' + r.tab;
    case 'activity': return 'activity';
    case 'leave': return 'leave';
    case 'transfers': return 'transfers';
    case 'resign': return 'resignations';
    case 'probations': return 'probations';
    case 'inactive': return r.tab === 'temp' ? 'inactive-temp' : r.tab === 'posted' ? 'trainees-posted' : 'inactive';
    case 'permissions': return 'permissions';
    case 'recruitment': return 'recruitment';
    case 'requests': return r.kind ? `requests-${r.kind.toLowerCase()}` : 'requests';
    case 'admin': return 'admin-' + r.tab;
  }
}

export interface SummaryFilter {
  regionId: string;
  areaId: string;
  type: string;
  since: string; // yyyy-mm-dd
  notUpdatedOnly: boolean;
}

interface Toast { id: number; text: ReactNode; kind: 'ok' | 'error' | 'info' }

interface Ctx {
  model: store.Model;
  route: Route;
  nav: (r: Route, opts?: NavOpts) => void;
  highlight: string | null;
  /** v2.4.4: office tab to open with (Removed / Transferred out) */
  openTab: string | null;
  /** v2.4.4: the person profile window (click a Staff ID anywhere) */
  profile: string | null;
  openProfile: (staffRef: string | null) => void;
  openBreakdown: boolean;
  refresh: () => Promise<void>;
  toast: (text: ReactNode, kind?: Toast['kind']) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  summaryFilter: SummaryFilter;
  setSummaryFilter: (f: Partial<SummaryFilter>) => void;
  liveActivity: Activity[]; // newest remote changes this session (admin)
  version: number; // bumps on every data change, for screens that load their own data
  logout: () => void;
}

const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

/** Run an async store call and turn its error into a toast. Returns true on success. */
export function useAction() {
  const { toast } = useApp();
  return useCallback(
    // okText may be a function of the result, e.g. "sent for validation" vs "done"
    async <T,>(fn: () => Promise<T>, okText?: ReactNode | ((result: T) => ReactNode)): Promise<boolean> => {
      try {
        const res = await fn();
        const text = typeof okText === 'function' ? (okText as (r: T) => ReactNode)(res) : okText;
        if (text) toast(text, 'ok');
        return true;
      } catch (e) {
        toast((e as Error).message || 'Something went wrong.', 'error');
        return false;
      }
    },
    [toast],
  );
}

export interface NavOpts { highlight?: string; breakdown?: boolean; tab?: string }

/** v2.4.4: page filters that survive leaving the page and coming back (per sign-in, this browser tab only). */
const KEEP = new Map<string, unknown>();
export function useKeep<T>(key: string, init: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => (KEEP.has(key) ? (KEEP.get(key) as T) : init));
  useEffect(() => { KEEP.set(key, v); }, [key, v]);
  return [v, setV];
}

export function AppProvider({ initial, onLogout, children }: { initial: store.Model; onLogout: (msg?: string) => void; children: ReactNode }) {
  // the Permissions switches must be known before the first render, or every button shows until the next refresh
  const [model, setModel] = useState(() => { setPermRows(initial.perms ?? []); return initial; });
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  const [highlight, setHighlight] = useState<string | null>(null);
  const [openTab, setOpenTab] = useState<string | null>(null);
  const [profile, openProfile] = useState<string | null>(null);
  useState(() => { KEEP.clear(); return 0; }); // a new sign-in starts with clean filters
  const [openBreakdown, setOpenBreakdown] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [liveActivity, setLive] = useState<Activity[]>([]);
  const [version, setVersion] = useState(0);
  const [summaryFilter, setSF] = useState<SummaryFilter>(() => {
    const d = new Date();
    const since = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d).slice(0, 8) + '01';
    return { regionId: '', areaId: '', type: '', since, notUpdatedOnly: false };
  });
  const tid = useRef(1);

  const toast = useCallback((text: ReactNode, kind: Toast['kind'] = 'info') => {
    const id = tid.current++;
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 4500);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const refresh = useCallback(async () => {
    try {
      const m = await store.loadModel();
      setPermRows(m.perms ?? []);
      setModel(m);
      setVersion((v) => v + 1);
    } catch {
      onLogout('Your session ended. Please sign in again.');
    }
  }, [onLogout]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(
    () =>
      store.subscribe((e) => {
        if (e.loggedOut) return onLogout('Your account was deactivated or changed. Please sign in again.');
        void refresh();
        if (e.source === 'remote' && model.me.role === 'Admin') {
          const fresh = e.newActivity.filter((a) => a.action !== 'LOGIN' && !a.readByAdmin);
          if (fresh.length) setLive((l) => [...fresh, ...l].slice(0, 50));
        }
      }),
    [refresh, onLogout, model.me.role],
  );

  const nav = useCallback((r: Route, opts?: NavOpts) => {
    setHighlight(opts?.highlight ?? null);
    setOpenTab(opts?.tab ?? null);
    openProfile(null);
    setOpenBreakdown(!!opts?.breakdown);
    const h = toHash(r);
    try {
      if (location.hash.replace(/^#/, '') !== h) location.hash = h;
    } catch { /* hash blocked */ }
    setRoute(r);
    window.scrollTo({ top: 0 });
  }, []);

  const setSummaryFilter = useCallback((f: Partial<SummaryFilter>) => setSF((s) => ({ ...s, ...f })), []);

  const value = useMemo<Ctx>(
    () => ({
      model, route, nav, highlight, openTab, profile, openProfile, openBreakdown, refresh, toast, toasts, dismissToast, summaryFilter, setSummaryFilter, liveActivity, version,
      logout: () => onLogout(),
    }),
    [model, route, nav, highlight, openTab, profile, openBreakdown, refresh, toast, toasts, dismissToast, summaryFilter, setSummaryFilter, liveActivity, version, onLogout],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
