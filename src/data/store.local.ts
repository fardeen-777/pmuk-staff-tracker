// ============================================================================
// Storage adapter — the ONLY module that reads or writes persisted data.
// Phase 1: browser IndexedDB (via backend.ts) + BroadcastChannel for cross-tab live updates.
// Phase 2: re-implement the exported functions on Supabase (tables mirroring types.ts, Supabase Auth,
// row-level security matching scope.ts, Realtime on `activity`). Components never change.
// ============================================================================

import type {
  Activity, ActionType, Actor, Area, Change, Designation, Employment, FileRec, HoRole, OfficeComment, PermRow, Leave, LeaveCategory, LeaveType, Notice, Office, Program, Region,
  Resignation, Role, Settings, Staff, StaffRequest, Transfer, User, Candidate, DeletedKind, DeletedRec } from './types';
import { OFFICE_LEVEL, ROLE_LABEL } from './types';
import { ALL_STORES, openBackend, type Backend, type StoreName, type TxApi } from './backend';
import { buildDemoSeed } from './seed';
import { defaultDesignations, guessAbbr, isTrainee, needsProgram } from './designations';
import {
  actorFor, buildStaffUsers, canEditRoster, canOpenOffices, canRestore, canTransfer, canViewOffice, defaultPassword, isAdmin, isHeadOffice,
  roleForStaff, signsIn, type PasswordSource,
} from './scope';
import { areaKey, fmtDate, normText, nowIso, officeKey, todayYmd, uuid } from '../lib/util';
import type { ImportPlan } from './importer';

const SCHEMA = 3;
const SESSION_KEY = 'pmuk.session';
const PING_KEY = 'pmuk.ping';
const DEFAULT_SETTINGS: Settings = { staleDays: 30, forcePasswordChange: false };

// ---------------------------------------------------------------- state
let backend: Backend | null = null;
let readyPromise: Promise<void> | null = null;
let cache: Snapshot | null = null;
let meId: string | null = null;
const tabId = uuid();
let channel: BroadcastChannel | null = null;

interface Snapshot {
  regions: Region[];
  areas: Area[];
  offices: Office[];
  staff: Staff[];
  users: User[];
  activity: Activity[];
  transfers: Transfer[];
  leaves: Leave[];
  resignations: Resignation[];
  designations: Designation[];
  settings: Settings;
  staffById: Map<string, Staff>;
  officeById: Map<string, Office>;
}

export interface StoreEvent {
  source: 'local' | 'remote';
  newActivity: Activity[];
  loggedOut?: boolean;
}
type Listener = (e: StoreEvent) => void;
const listeners = new Set<Listener>();

export class StoreError extends Error {}
const fail = (msg: string): never => {
  throw new StoreError(msg);
};

// ---------------------------------------------------------------- browser-storage helpers (session only)
function ssGet(k: string): string | null {
  try { return sessionStorage.getItem(k); } catch { return null; }
}
function lsGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function ssSet(k: string, v: string | null) {
  try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* blocked */ }
}
function lsSet(k: string, v: string | null) {
  try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* blocked */ }
}

// ---------------------------------------------------------------- lifecycle
export function ready(): Promise<void> {
  if (!readyPromise) readyPromise = init();
  return readyPromise;
}

async function init() {
  backend = await openBackend();
  const metas = await backend.getAll<{ key: string; value: unknown }>('meta');
  // first run, or data from an older version of the prototype → start again from the demo seed
  if (metas.find((m) => m.key === 'schema')?.value !== SCHEMA) await writeSeed();
  try {
    channel = new BroadcastChannel('pmuk-staff-tracker');
    channel.onmessage = (ev) => onRemote(ev.data);
  } catch { channel = null; }
  try {
    window.addEventListener('storage', (ev) => {
      if (ev.key === PING_KEY && ev.newValue) {
        try { onRemote(JSON.parse(ev.newValue)); } catch { /* ignore */ }
      }
    });
  } catch { /* no window */ }
}

export function storageKind(): 'indexeddb' | 'memory' | 'database' {
  return backend?.kind ?? 'memory';
}

async function writeSeed() {
  const s = buildDemoSeed();
  await backend!.tx(ALL_STORES, async (t) => {
    ALL_STORES.forEach((n) => t.clear(n));
    s.regions.forEach((x) => t.put('regions', x));
    s.areas.forEach((x) => t.put('areas', x));
    s.offices.forEach((x) => t.put('offices', x));
    s.staff.forEach((x) => t.put('staff', x));
    s.users.forEach((x) => t.put('users', x));
    s.activity.forEach((x) => t.put('activity', x));
    s.transfers.forEach((x) => t.put('transfers', x));
    s.leaves.forEach((x) => t.put('leaves', x));
    t.put('meta', { key: 'designations', value: defaultDesignations() });
    t.put('meta', { key: 'settings', value: DEFAULT_SETTINGS });
    t.put('meta', { key: 'schema', value: SCHEMA });
  });
  cache = null;
}

async function snap(): Promise<Snapshot> {
  await ready();
  if (cache) return cache;
  const b = backend!;
  const [regions, areas, offices, staff, users, activity, transfers, leaves, resignations, meta] = await Promise.all([
    b.getAll<Region>('regions'), b.getAll<Area>('areas'), b.getAll<Office>('offices'), b.getAll<Staff>('staff'),
    b.getAll<User>('users'), b.getAll<Activity>('activity'), b.getAll<Transfer>('transfers'), b.getAll<Leave>('leaves'),
    b.getAll<Resignation>('resignations'), b.getAll<{ key: string; value: unknown }>('meta'),
  ]);
  resignations.sort((a, z) => z.appliedOn.localeCompare(a.appliedOn) || z.createdAt.localeCompare(a.createdAt));
  activity.sort((a, z) => (a.timestamp < z.timestamp ? 1 : -1));
  transfers.sort((a, z) => z.effectiveDate.localeCompare(a.effectiveDate) || z.createdAt.localeCompare(a.createdAt));
  leaves.sort((a, z) => z.from.localeCompare(a.from));
  const designations = ((meta.find((m) => m.key === 'designations')?.value as Designation[]) ?? defaultDesignations()).map((d) => ({ ...d, abbr: d.abbr || guessAbbr(d.name) }));
  cache = {
    regions, areas, offices, staff, users, activity, transfers, leaves, resignations, designations,
    settings: { ...DEFAULT_SETTINGS, ...((meta.find((m) => m.key === 'settings')?.value as Settings) ?? {}) },
    staffById: new Map(staff.map((x) => [x.id, x])),
    officeById: new Map(offices.map((x) => [x.id, x])),
  };
  return cache;
}

function actorOf(s: Snapshot, userId: string | null): Actor | null {
  const u = userId ? s.users.find((x) => x.id === userId) : undefined;
  return u ? actorFor(u, s.staffById, s.officeById) : null;
}

/** The signed-in person, worked out fresh from the current data. */
async function who(): Promise<{ a: Actor; s: Snapshot }> {
  const s = await snap();
  const a = actorOf(s, meId);
  if (!a) {
    meId = null;
    return fail('Please sign in again.');
  }
  return { a, s };
}

// ---------------------------------------------------------------- change events
/** v2.4.33: bulk actions — the browser copy refreshes after each step anyway. */
export const quietly = <T,>(fn: () => Promise<T>): Promise<T> => fn();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function emit(source: 'local' | 'remote', activityIds: string[]) {
  const s = await snap();
  const a = actorOf(s, meId);
  if (meId && !a) {
    meId = null;
    ssSet(SESSION_KEY, null);
    lsSet(SESSION_KEY, null);
    listeners.forEach((l) => l({ source, newActivity: [], loggedOut: true }));
    return;
  }
  const visible = a ? s.activity.filter((x) => activityIds.includes(x.id) && canSeeActivity(a, x, s)) : [];
  listeners.forEach((l) => l({ source, newActivity: visible }));
}

const handled = new Set<string>();
async function onRemote(msg: { from: string; activityIds: string[]; id?: string }) {
  if (!msg || msg.from === tabId) return;
  // the same change can arrive by BroadcastChannel and by the storage event
  if (msg.id) {
    if (handled.has(msg.id)) return;
    handled.add(msg.id);
  }
  cache = null;
  await emit('remote', msg.activityIds ?? []);
}

async function committed(activityIds: string[]) {
  cache = null;
  const msg = { from: tabId, activityIds, at: Date.now(), id: uuid() };
  try { channel?.postMessage(msg); } catch { /* closed */ }
  lsSet(PING_KEY, JSON.stringify(msg));
  await emit('local', activityIds);
}

async function write(stores: StoreName[], fn: (t: TxApi) => Promise<string[]>): Promise<void> {
  await ready();
  const ids = await backend!.tx(stores, fn);
  await committed(ids);
}

// ---------------------------------------------------------------- auth / session
const ROLE_SHORT: Record<Role, string> = { Admin: 'Admin', HO: 'HO', RM: 'RM', AM: 'AM', BM: 'BM', HRA: 'HR&Admin', Staff: 'Staff' };
const actorLabel = (a: Actor) => `${a.fullName} (${ROLE_SHORT[a.role]})`;

function actorOfficeLabel(a: Actor, s: Snapshot): string {
  if (a.role === 'Admin' || a.role === 'HO') return 'Head Office';
  if (a.officeId) return label(s, s.officeById.get(a.officeId)) || 'Office';
  if (a.areaId) return s.areas.find((x) => x.id === a.areaId)?.name ?? 'Area';
  if (a.regionId) return s.regions.find((r) => r.id === a.regionId)?.name ?? 'Region';
  return 'Head Office';
}

export async function login(username: string, password: string, remember: boolean): Promise<Actor> {
  const s = await snap();
  const key = username.trim().toLowerCase();
  const u = s.users.find((x) => x.username.toLowerCase() === key);
  if (!u) {
    const demoOnly = s.staff.length > 0 && s.staff.every((x) => !/^\d{10}$/.test(x.staffId) || x.staffId.startsWith('09')); // demo IDs start with 09
    return fail(demoOnly
      ? 'This Staff ID is not in the tracker yet. Only the demo data is loaded in this browser: sign in as admin and import the MF Field Staff Status file (Admin → Data) first.'
      : 'This Staff ID has no login. Check the number (with the leading zero), or ask HO HRM.');
  }
  // spaces copied from Excel around the password are ignored
  if (u.password !== password && u.password !== password.trim()) return fail('Wrong password. Forgot it? Ask HO HRM to reset it.');
  if (!u.isActive) return fail('This login is deactivated. Contact HO HRM.');
  const a = actorFor(u, s.staffById, s.officeById);
  if (!a) {
    const st = u.staffRef ? s.staffById.get(u.staffRef) : null;
    return fail(st && st.status === 'Active'
      ? 'Only Branch Managers, Area Managers, Regional Managers and HR&Admin can sign in. Contact HO HRM if you need access.'
      : 'This login is not active because the staff member is no longer on the roster. Contact HO HRM.');
  }
  meId = u.id;
  const sess = JSON.stringify({ userId: u.id, remember, at: nowIso() });
  ssSet(SESSION_KEY, sess);
  lsSet(SESSION_KEY, remember ? sess : null);
  await logActivity({ action: 'LOGIN', readByAdmin: true });
  return a;
}

export function logout() {
  meId = null;
  ssSet(SESSION_KEY, null);
  lsSet(SESSION_KEY, null);
}

export async function restoreSession(): Promise<Actor | null> {
  const raw = ssGet(SESSION_KEY) ?? lsGet(SESSION_KEY);
  if (!raw) return null;
  try {
    const { userId } = JSON.parse(raw) as { userId: string };
    const a = actorOf(await snap(), userId);
    meId = a ? userId : null;
    if (a) ssSet(SESSION_KEY, raw);
    return a;
  } catch {
    return null;
  }
}

export async function changePassword(current: string, next: string): Promise<void> {
  const { a, s } = await who();
  const u = s.users.find((x) => x.id === a.userId)!;
  if (u.password !== current) fail('Your current password is wrong.');
  next = next.trim();
  if (next.length < 6) fail('The new password needs at least 6 characters.');
  if (next === current) fail('Choose a password different from the current one.');
  await write(['users', 'activity'], async (t) => {
    t.put('users', { ...u, password: next, passwordIsDefault: false, passwordChangedAt: nowIso() });
    // the Admin is told, so the login list can be kept up to date (the Admin's own change is not a notification)
    const x = buildActivity(a, s, { action: 'PASSWORD', note: `${u.username} changed their password` });
    t.put('activity', x);
    return [x.id];
  });
}

// ---------------------------------------------------------------- labels
let dupCache: { snap: Snapshot; set: Set<string> } | null = null;
function label(s: Snapshot, o: Office | undefined | null): string {
  if (!o) return '';
  if (!dupCache || dupCache.snap !== s) {
    const seen = new Map<string, Set<string>>();
    s.offices.forEach((x) => {
      const k = x.name.toLowerCase();
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(x.regionId);
    });
    dupCache = { snap: s, set: new Set([...seen.entries()].filter(([, r]) => r.size > 1).map(([k]) => k)) };
  }
  if (!dupCache.set.has(o.name.toLowerCase())) return o.name;
  const r = s.regions.find((x) => x.id === o.regionId)?.name.replace(/\s*Region$/i, '') ?? '';
  return `${o.name} (${r})`;
}

// ---------------------------------------------------------------- reads
export interface Model {
  me: Actor;
  regions: Region[];
  areas: Area[];
  offices: Office[]; // offices the user may view (Staff: their own office, for labels only)
  staff: Staff[]; // active + removed, currently in those offices (Staff: only themselves)
  transfers: Transfer[]; // from or to an office in scope
  leaves: Leave[]; // of people in scope, or recorded at an office in scope
  requests: StaffRequest[]; // requests about people / offices in scope, or that wait for this person
  notices: Notice[]; // this person's notifications (database mode)
  files: FileRec[]; // confirmation forms (database mode)
  perms: PermRow[]; // v2.4 feature switches (database mode)
  comments: OfficeComment[]; // v2.4 office comment box (database mode)
  commentSeen: Record<string, string>; // office id → when I last looked
  traineeTotals: Record<string, number>; // Region name → trainees (country-wide, no names)
  tempResignTotals: Record<string, number>; // v2.4.6: Region name → temporarily resigned
  deleted?: DeletedRec[]; // v2.4.24: deleted records (all for those who may restore; others: LEAVER only)
  hidden?: { requests: StaffRequest[]; transfers: Transfer[]; leaves: Leave[] }; // the deleted items themselves (deleters only)
  designations: Designation[];
  settings: Settings;
  unread: number;
  storage: 'indexeddb' | 'memory' | 'database';
  label: (o: Office | string | null | undefined) => string;
  officeById: Map<string, Office>; // in scope
  allOfficeById: Map<string, Office>; // every office, for names in history
  regionById: Map<string, Region>;
  areaById: Map<string, Area>;
}

/** Everything the signed-in user may see, in one call. */
export async function loadModel(): Promise<Model> {
  const { a, s } = await who();
  const admin = isAdmin(a);
  const wide = isHeadOffice(a);
  let offices: Office[];
  let staff: Staff[];
  if (a.role === 'Staff') {
    const self = s.staffById.get(a.staffRef!)!;
    offices = [s.officeById.get(self.officeId)!];
    staff = [self];
  } else {
    offices = s.offices.filter((o) => canViewOffice(a, o) && (o.isActive || admin));
    const ids = new Set(offices.map((o) => o.id));
    staff = s.staff.filter((x) => ids.has(x.officeId));
  }
  const officeIds = new Set(offices.map((o) => o.id));
  const staffIds = new Set(staff.map((x) => x.id));
  const inScope = (officeId: string) => a.role !== 'Staff' && (officeIds.has(officeId) || (wide && s.officeById.has(officeId)));
  const regionIds = new Set(offices.map((o) => o.regionId));
  const areaIds = new Set(offices.map((o) => o.areaId).filter(Boolean) as string[]);
  return {
    me: a,
    regions: s.regions.filter((r) => wide || regionIds.has(r.id)).sort((x, z) => x.name.localeCompare(z.name)),
    areas: s.areas.filter((x) => wide || areaIds.has(x.id)).sort((x, z) => x.name.localeCompare(z.name)),
    offices,
    staff,
    transfers: s.transfers.filter((t) => staffIds.has(t.staffRef) || inScope(t.fromOfficeId) || inScope(t.toOfficeId)),
    leaves: s.leaves.filter((l) => staffIds.has(l.staffRef) || inScope(l.officeId)),
    // browser mode keeps only resignations (validated by the Admin alone); shown in the same shape as database requests
    requests: s.resignations.filter((r) => staffIds.has(r.staffRef) || inScope(r.officeId)).map(resignAsRequest),
    notices: [],
    files: [],
    perms: [],
    comments: [],
    commentSeen: {},
    traineeTotals: {},
    tempResignTotals: {},
    designations: s.designations,
    settings: s.settings,
    unread: admin ? s.activity.filter((x) => !x.readByAdmin).length : 0,
    storage: storageKind(),
    label: (o) => label(s, typeof o === 'string' ? s.officeById.get(o) : o),
    officeById: new Map(offices.map((o) => [o.id, o])),
    allOfficeById: s.officeById,
    regionById: new Map(s.regions.map((r) => [r.id, r])),
    areaById: new Map(s.areas.map((x) => [x.id, x])),
  };
}

/** Duplicate check across ALL offices (§4.1). */
export async function findActiveByStaffId(staffId: string, excludeRef?: string): Promise<{ office: string; name: string; designation: string }[]> {
  const { s } = await who();
  const id = staffId.trim();
  if (!id) return [];
  return s.staff
    .filter((x) => x.status === 'Active' && x.staffId === id && x.id !== excludeRef)
    .map((x) => ({ office: label(s, s.officeById.get(x.officeId)), name: x.name, designation: x.designation }));
}

export interface SearchResult {
  offices: Office[];
  staff: Staff[];
}
export async function search(q: string): Promise<SearchResult> {
  const m = await loadModel();
  const t = q.trim().toLowerCase();
  if (!t || m.me.role === 'Staff') return { offices: [], staff: [] };
  const offices = m.offices
    .filter((o) => m.label(o).toLowerCase().includes(t))
    .sort((a, z) => +!m.label(a).toLowerCase().startsWith(t) - +!m.label(z).toLowerCase().startsWith(t) || a.name.localeCompare(z.name))
    .slice(0, 8);
  const staff = m.staff
    .filter((x) => x.status === 'Active' && (x.staffId.includes(t) || x.name.toLowerCase().includes(t)))
    .slice(0, 10);
  return { offices, staff };
}

// ---------------------------------------------------------------- activity
function canSeeActivity(a: Actor, x: Activity, s: Snapshot): boolean {
  if (isAdmin(a)) return true;
  if (a.role === 'Staff') return false;
  const see = (officeId: string | null, regionId: string | null, areaId: string | null) => {
    if (!officeId) return false;
    const o = s.officeById.get(officeId);
    if (o) return canViewOffice(a, o);
    if (a.role === 'RM' || a.role === 'HRA') return !a.regionId || regionId === a.regionId;
    if (a.role === 'AM') return areaId === a.areaId;
    return false;
  };
  return see(x.officeId, x.regionId, x.areaId) || see(x.toOfficeId, x.toRegionId, x.toAreaId);
}

export interface ActivityFilter {
  from?: string;
  to?: string;
  regionId?: string;
  areaId?: string;
  officeId?: string;
  userId?: string;
  action?: ActionType | '';
  unreadOnly?: boolean;
  includeLogins?: boolean;
  limit?: number;
}

const dhakaDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date(iso));

export async function listActivity(f: ActivityFilter = {}): Promise<Activity[]> {
  const { a, s } = await who();
  const out = s.activity.filter((x) => {
    if (!canSeeActivity(a, x, s)) return false;
    if (x.action === 'LOGIN' && !f.includeLogins && f.action !== 'LOGIN') return false;
    if (f.action && x.action !== f.action) return false;
    if (f.unreadOnly && x.readByAdmin) return false;
    if (f.regionId && x.regionId !== f.regionId && x.toRegionId !== f.regionId) return false;
    if (f.areaId && x.areaId !== f.areaId && x.toAreaId !== f.areaId) return false;
    if (f.officeId && x.officeId !== f.officeId && x.toOfficeId !== f.officeId) return false;
    if (f.userId && x.userId !== f.userId) return false;
    if (f.from && dhakaDay(x.timestamp) < f.from) return false;
    if (f.to && dhakaDay(x.timestamp) > f.to) return false;
    return true;
  });
  return f.limit ? out.slice(0, f.limit) : out;
}

export async function markRead(ids: string[] | 'all'): Promise<void> {
  const { a } = await who();
  if (!isAdmin(a)) fail('Only the Admin has notifications.');
  await write(['activity'], async (t) => {
    const all = await t.getAll<Activity>('activity');
    all.forEach((x) => {
      if (!x.readByAdmin && (ids === 'all' || ids.includes(x.id))) t.put('activity', { ...x, readByAdmin: true });
    });
    return [];
  });
}

interface ActInput {
  action: ActionType;
  office?: Office | null;
  toOffice?: Office | null;
  staff?: Staff | null;
  changes?: Change[];
  note?: string | null;
  linkId?: string | null;
  readByAdmin?: boolean;
}

function buildActivity(a: Actor, s: Snapshot, x: ActInput): Activity {
  return {
    id: uuid(),
    timestamp: nowIso(),
    userId: a.userId,
    userName: a.fullName,
    role: a.role,
    actorOffice: actorOfficeLabel(a, s),
    action: x.action,
    officeId: x.office?.id ?? null,
    officeName: x.office ? label(s, x.office) : null,
    regionId: x.office?.regionId ?? null,
    areaId: x.office?.areaId ?? null,
    toOfficeId: x.toOffice?.id ?? null,
    toOfficeName: x.toOffice ? label(s, x.toOffice) : null,
    toRegionId: x.toOffice?.regionId ?? null,
    toAreaId: x.toOffice?.areaId ?? null,
    staffRef: x.staff?.id ?? null,
    staffName: x.staff?.name ?? null,
    staffId: x.staff?.staffId ?? null,
    summary: x.staff ? [x.staff.designation, x.staff.program].filter(Boolean).join(', ') : null,
    changes: x.changes ?? [],
    note: x.note ?? null,
    linkId: x.linkId ?? null,
    readByAdmin: x.readByAdmin ?? isAdmin(a), // the Admin's own actions don't notify the Admin
  };
}

async function logActivity(x: ActInput) {
  const { a, s } = await who();
  const act = buildActivity(a, s, x);
  await write(['activity'], async (t) => {
    t.put('activity', act);
    return [act.id];
  });
}

// ---------------------------------------------------------------- staff mutations
export interface StaffInput {
  staffId: string;
  name: string;
  designation: string;
  program: Program | '';
  remarks: string;
  dob: string; // yyyy-mm-dd or ''
  joinedOn?: string; // yyyy-mm-dd or ''; required for a new hire
  employment?: Employment;
  probationMonths?: number | null;
  gender?: '' | 'Male' | 'Female';
  district?: string;
  traineeId?: string;
}

function allowedDesignations(s: Snapshot, o: Office): string[] {
  const lvl = OFFICE_LEVEL[o.type];
  return s.designations.filter((d) => d.level === lvl && !d.retired).sort((a, z) => a.order - z.order).map((d) => d.name);
}

function validate(s: Snapshot, o: Office, i: StaffInput, existing?: Staff): StaffInput {
  const v: StaffInput = {
    staffId: i.staffId.trim(),
    name: normText(i.name),
    designation: i.designation,
    program: i.program,
    remarks: i.remarks.trim(),
    dob: i.dob,
    gender: i.gender ?? existing?.gender ?? '',
    district: normText(i.district ?? existing?.district ?? ''),
    traineeId: (i.traineeId ?? existing?.traineeId ?? '').trim(),
  };
  if (!v.staffId) fail('Staff ID is required.');
  if (!v.name) fail('Name is required.');
  if (!v.designation) fail('Designation is required.');
  if (isTrainee(v.designation)) v.program = '';
  else if (!v.program && needsProgram(v.designation, s.designations)) fail(`Choose PME or PMF for a ${v.designation}.`);
  // only people who sign in (BM, AM, RM, HR&Admin) need a date of birth: when added, or when they become one
  if (!v.dob && signsIn(v.designation, o.type) && (!existing || existing.designation !== v.designation))
    fail('Date of birth is required for a Branch Manager, Area Manager, Regional Manager or HR&Admin.');
  if (v.dob && (v.dob < '1940-01-01' || v.dob > todayYmd())) fail('Check the date of birth.');
  const keepsOld = existing && existing.designation === v.designation;
  if (!keepsOld && !allowedDesignations(s, o).includes(v.designation)) fail(`"${v.designation}" is not on the ${o.type} designation list.`);
  return v;
}

const stamp = (o: Office, a: Actor): Office => ({ ...o, lastUpdatedOn: nowIso(), lastUpdatedBy: actorLabel(a) });

async function editableOffice(t: TxApi, officeId: string, a: Actor): Promise<Office> {
  const o = await t.get<Office>('offices', officeId);
  if (!o) return fail('Office not found.');
  if (!canEditRoster(a, o)) fail(!o.isActive ? 'This office is deactivated.' : a.role === 'HRA' ? 'HR&Admin can make transfers only.' : 'You cannot edit this office.');
  return o;
}

/** In the database version a non-Admin's hire / transfer / removal / resignation waits as a request (applied: false). */
export interface ActResult { applied: boolean; scheduled?: boolean; requestId?: string; duplicateAt?: string | null }

export async function addStaff(officeId: string, input: StaffInput & { force?: boolean }): Promise<ActResult> {
  const { a, s } = await who();
  const o0 = s.officeById.get(officeId) ?? fail('Office not found.');
  const v = validate(s, o0, input);
  const now = nowIso();
  const rec: Staff = {
    id: uuid(), staffId: v.staffId, name: v.name, designation: v.designation, program: v.program, remarks: v.remarks,
    gender: v.gender, district: v.district, traineeId: v.traineeId,
    officeId, dob: v.dob || null, joinedOn: null, status: 'Active',
    removedReason: null, removedNote: null, removedOn: null, removedBy: null,
    createdAt: now, createdBy: actorLabel(a), updatedAt: now, updatedBy: actorLabel(a),
  };
  const [login] = buildStaffUsers([rec], s.designations, new Set(s.users.map((u) => u.username.toLowerCase())));
  await write(['offices', 'staff', 'users', 'activity'], async (t) => {
    const o = await editableOffice(t, officeId, a);
    t.put('staff', rec);
    t.put('users', login);
    t.put('offices', stamp(o, a));
    const gets = roleForStaff(rec.designation, o.type);
    const x = buildActivity(a, s, { action: 'ADD', office: o, staff: rec, note: gets !== 'Staff' ? `Can sign in as ${ROLE_LABEL[gets]} with Staff ID ${login.username}` : null });
    t.put('activity', x);
    return [x.id];
  });
  return { applied: true };
}

const FIELD_LABEL: Record<'staffId' | 'name' | 'designation' | 'program' | 'remarks' | 'dob', string> = {
  staffId: 'Staff ID', name: 'Name', designation: 'Designation', program: 'PME / PMF', remarks: 'Remarks', dob: 'Date of birth',
};

export async function updateStaff(ref: string, input: StaffInput): Promise<void> {
  const { a, s } = await who();
  await write(['offices', 'staff', 'users', 'activity'], async (t) => {
    const cur = (await t.get<Staff>('staff', ref)) ?? fail('Staff record not found.');
    if (cur.status !== 'Active') fail('Restore this person before editing.');
    const o = await editableOffice(t, cur.officeId, a);
    const v = validate(s, o, input, cur);
    const changes: Change[] = [];
    (Object.keys(FIELD_LABEL) as (keyof typeof FIELD_LABEL)[]).forEach((k) => {
      const before = String((k === 'dob' ? cur.dob : cur[k]) ?? '');
      const after = String(v[k] ?? '');
      if (before !== after) changes.push({ field: FIELD_LABEL[k], from: k === 'dob' ? fmtDate(before) : before, to: k === 'dob' ? fmtDate(after) : after });
    });
    if (!changes.length) return [];
    const next: Staff = { ...cur, ...v, prevStaffId: cur.staffId !== v.staffId ? cur.staffId : cur.prevStaffId, dob: v.dob || null, joinedOn: v.joinedOn || cur.joinedOn, employment: cur.employment, probationMonths: cur.probationMonths, updatedAt: nowIso(), updatedBy: actorLabel(a) };
    t.put('staff', next);
    // a Staff ID change renames the login too
    if (cur.staffId !== next.staffId) {
      const u = (await t.getAll<User>('users')).find((x) => x.staffRef === cur.id);
      if (u) t.put('users', { ...u, username: next.staffId });
    }
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, { action: 'EDIT', office: o, staff: next, changes });
    t.put('activity', x);
    return [x.id];
  });
}

export interface RemoveInput {
  reason: string;
  note: string;
  effectiveDate: string;
}

export async function removeStaff(ref: string, r: RemoveInput): Promise<ActResult> {
  const { a, s } = await who();
  if (!r.reason) fail('Choose a reason.');
  if (r.reason === 'Resigned') fail('Use the Resign button for resignations. HO HRM validates them.');
  if (r.reason === 'Other' && !r.note.trim()) fail('Write a note for "Other".');
  if (!r.effectiveDate) fail('Choose the effective date.');
  await write(['offices', 'staff', 'activity'], async (t) => {
    const cur = (await t.get<Staff>('staff', ref)) ?? fail('Staff record not found.');
    if (cur.status !== 'Active') fail('This person is already removed.');
    if (cur.id === a.staffRef) fail('You cannot remove yourself.');
    const o = await editableOffice(t, cur.officeId, a);
    const next: Staff = {
      ...cur, status: 'Removed', removedReason: r.reason, removedNote: r.note.trim() || null, removedOn: r.effectiveDate,
      removedBy: actorLabel(a), updatedAt: nowIso(), updatedBy: actorLabel(a),
    };
    t.put('staff', next);
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, {
      action: 'REMOVE', office: o, staff: next,
      note: `${r.reason}${r.note.trim() ? ` — ${r.note.trim()}` : ''}, effective ${fmtDate(r.effectiveDate)}. Login stopped.`,
    });
    t.put('activity', x);
    return [x.id];
  });
  return { applied: true };
}

export async function restoreStaff(ref: string): Promise<void> {
  const { a, s } = await who();
  if (!canRestore(a)) fail('Only the Admin or the Regional Manager can restore staff.');
  await write(['offices', 'staff', 'activity'], async (t) => {
    const cur = (await t.get<Staff>('staff', ref)) ?? fail('Staff record not found.');
    if (cur.status !== 'Removed') fail('This person is already active.');
    const o = await editableOffice(t, cur.officeId, a);
    const next: Staff = {
      ...cur, status: 'Active', removedReason: null, removedNote: null, removedOn: null, removedBy: null,
      updatedAt: nowIso(), updatedBy: actorLabel(a),
    };
    t.put('staff', next);
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, { action: 'RESTORE', office: o, staff: next, note: `Was removed: ${cur.removedReason ?? ''}. Login works again.` });
    t.put('activity', x);
    return [x.id];
  });
}

export async function markReviewed(officeId: string): Promise<void> {
  const { a, s } = await who();
  await write(['offices', 'activity'], async (t) => {
    const o = await editableOffice(t, officeId, a);
    const next = { ...o, lastReviewedOn: nowIso(), lastReviewedBy: actorLabel(a) };
    t.put('offices', next);
    const x = buildActivity(a, s, { action: 'REVIEWED', office: next, note: 'Roster reviewed — no changes' });
    t.put('activity', x);
    return [x.id];
  });
}

// ---------------------------------------------------------------- transfers (HR&Admin and Admin only)
export interface TransferInput {
  staffRef: string;
  toOfficeId: string;
  toDesignation: string;
  effectiveDate: string; // HO HRM: required; others: an optional suggestion
  appliedOn?: string; // v2.4: application date (required for everyone but HO HRM)
  orderRef: string;
  note: string;
}

export async function transferStaff(i: TransferInput): Promise<ActResult> {
  const { a, s } = await who();
  if (!i.toOfficeId) fail('Choose the new office.');
  if (!i.toDesignation) fail('Choose the designation at the new office.');
  if (!i.effectiveDate) fail('Choose the effective date.');
  await write(['offices', 'staff', 'transfers', 'activity'], async (t) => {
    const cur = (await t.get<Staff>('staff', i.staffRef)) ?? fail('Staff record not found.');
    if (cur.status !== 'Active') fail('Only active staff can be transferred.');
    const from = (await t.get<Office>('offices', cur.officeId)) ?? fail('Office not found.');
    const to = (await t.get<Office>('offices', i.toOfficeId)) ?? fail('Office not found.');
    if (!canTransfer(a, from, to))
      fail(a.role === 'HRA' && a.regionId ? 'HR&Admin can transfer only between offices of their own Region. Ask HO HRM for transfers between Regions.' : 'Only HR&Admin or HO HRM can make transfers.');
    if (from.id === to.id) fail('Choose a different office.');
    if (!allowedDesignations(s, to).includes(i.toDesignation)) fail(`"${i.toDesignation}" is not on the ${to.type} designation list.`);
    const now = nowIso();
    const tr: Transfer = {
      id: uuid(), staffRef: cur.id, staffId: cur.staffId, name: cur.name, program: cur.program,
      fromOfficeId: from.id, fromOfficeName: label(s, from), fromAreaId: from.areaId, fromRegionId: from.regionId, fromDesignation: cur.designation,
      toOfficeId: to.id, toOfficeName: label(s, to), toAreaId: to.areaId, toRegionId: to.regionId, toDesignation: i.toDesignation,
      effectiveDate: i.effectiveDate, orderRef: normText(i.orderRef), note: i.note.trim(),
      createdAt: now, createdBy: actorLabel(a), createdByRole: a.role,
    };
    const moved: Staff = { ...cur, officeId: to.id, designation: i.toDesignation, updatedAt: now, updatedBy: actorLabel(a) };
    t.put('transfers', tr);
    t.put('staff', moved);
    t.put('offices', stamp(from, a));
    t.put('offices', stamp(to, a));
    const changes: Change[] = [{ field: 'Office', from: tr.fromOfficeName, to: tr.toOfficeName }];
    if (cur.designation !== i.toDesignation) changes.push({ field: 'Designation', from: cur.designation, to: i.toDesignation });
    const x = buildActivity(a, s, {
      action: 'TRANSFER', office: from, toOffice: to, staff: cur, changes, linkId: tr.id,
      note: `Effective ${fmtDate(i.effectiveDate)}${tr.orderRef ? ` · Order ${tr.orderRef}` : ''}${tr.note ? ` · ${tr.note}` : ''}`,
    });
    t.put('activity', x);
    return [x.id];
  });
  return { applied: true };
}

// ---------------------------------------------------------------- leave
export interface LeaveInput {
  id?: string;
  staffRef: string;
  from: string;
  to: string;
  type: LeaveType | '';
  category: LeaveCategory | '';
  note: string;
}

export const leaveText = (l: Pick<Leave, 'from' | 'to'>) => `On leave from ${fmtDate(l.from)} to ${fmtDate(l.to)}`;

export async function saveLeave(i: LeaveInput): Promise<ActResult> {
  const { a, s } = await who();
  if (!i.from || !i.to) fail('Choose the first and last day of leave.');
  if (i.to < i.from) fail('The last day is before the first day.');
  if (!i.type) fail('Choose Paid or Unpaid.');
  if (!i.category) fail('Choose the leave reason.');
  if ((i.category === 'Other' || i.type === 'Other') && !i.note.trim()) fail('Write a short note for "Other".');
  await write(['offices', 'staff', 'leaves', 'activity'], async (t) => {
    const st = (await t.get<Staff>('staff', i.staffRef)) ?? fail('Staff record not found.');
    if (st.status !== 'Active') fail('This person is not on the active roster.');
    const o = await editableOffice(t, st.officeId, a);
    const all = (await t.getAll<Leave>('leaves')).filter((l) => l.staffRef === st.id && !l.cancelled && l.id !== i.id);
    const clash = all.find((l) => l.from <= i.to && i.from <= l.to);
    if (clash) fail(`This overlaps another leave (${fmtDate(clash.from)} to ${fmtDate(clash.to)}). Change that one instead.`);
    const prev = i.id ? await t.get<Leave>('leaves', i.id) : undefined;
    if (i.id && !prev) fail('Leave record not found.');
    const now = nowIso();
    const rec: Leave = {
      ...(prev ?? {
        id: uuid(), staffRef: st.id, staffId: st.staffId, name: st.name, designation: st.designation, program: st.program,
        officeId: o.id, officeName: label(s, o), areaId: o.areaId, regionId: o.regionId, cancelled: false,
        createdAt: now, createdBy: actorLabel(a),
      }),
      from: i.from, to: i.to, type: i.type as LeaveType, category: i.category as LeaveCategory, note: i.note.trim(),
      updatedAt: now, updatedBy: actorLabel(a),
    };
    t.put('leaves', rec);
    t.put('offices', stamp(o, a));
    const changes: Change[] = [];
    if (prev) {
      if (prev.from !== rec.from) changes.push({ field: 'From', from: fmtDate(prev.from), to: fmtDate(rec.from) });
      if (prev.to !== rec.to) changes.push({ field: 'To', from: fmtDate(prev.to), to: fmtDate(rec.to) });
      if (prev.type !== rec.type) changes.push({ field: 'Type', from: prev.type, to: rec.type });
      if (prev.category !== rec.category) changes.push({ field: 'Reason', from: prev.category, to: rec.category });
      if (prev.note !== rec.note) changes.push({ field: 'Note', from: prev.note, to: rec.note });
      if (!changes.length) return [];
    }
    const x = buildActivity(a, s, {
      action: 'LEAVE', office: o, staff: st, changes, linkId: rec.id,
      note: `${prev ? 'Leave changed' : 'Leave recorded'}: ${rec.type}, ${rec.category}. ${leaveText(rec)}${rec.note ? ` · ${rec.note}` : ''}`,
    });
    t.put('activity', x);
    return [x.id];
  });
  return { applied: true };
}

/** End a leave early (back to work) or cancel it altogether. */
export async function closeLeave(id: string, how: { endOn: string } | 'cancel'): Promise<void> {
  const { a, s } = await who();
  await write(['offices', 'staff', 'leaves', 'activity'], async (t) => {
    const l = (await t.get<Leave>('leaves', id)) ?? fail('Leave record not found.');
    if (l.cancelled) fail('This leave is already cancelled.');
    const st = (await t.get<Staff>('staff', l.staffRef)) ?? fail('Staff record not found.');
    const o = await editableOffice(t, st.officeId, a);
    let next: Leave;
    let note: string;
    if (how === 'cancel') {
      next = { ...l, cancelled: true, updatedAt: nowIso(), updatedBy: actorLabel(a) };
      note = `Leave cancelled (was ${fmtDate(l.from)} to ${fmtDate(l.to)})`;
    } else {
      if (how.endOn < l.from) fail('The last day cannot be before the leave started. Cancel the leave instead.');
      if (how.endOn >= l.to) fail('Pick a day before the planned last day.');
      next = { ...l, to: how.endOn, updatedAt: nowIso(), updatedBy: actorLabel(a) };
      note = `Leave ended early: last day ${fmtDate(how.endOn)} (planned ${fmtDate(l.to)})`;
    }
    t.put('leaves', next);
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, { action: 'LEAVE', office: o, staff: st, note, linkId: l.id });
    t.put('activity', x);
    return [x.id];
  });
}

// ---------------------------------------------------------------- resignations
export interface ResignInput {
  staffRef: string;
  /** v2.4.6 */
  resignType?: 'Normal' | 'Temporary';
  reasonType?: string;
  reason: string;
  appliedOn: string; // yyyy-mm-dd ('' allowed for HO HRM)
  effectiveOn?: string; // HO HRM's own resignations apply at once from this date
  suggestedOn?: string; // v2.4: others may suggest a leaving date
}

export const resignText = (r: Pick<Resignation, 'appliedOn'>) => r.appliedOn ? `Resignation applied on ${fmtDate(r.appliedOn)}` : 'Resignation recorded';

/** BM, AM, RM, HO User or Admin records a resignation application. The person stays on the roster until validated. */
export async function applyResignation(i: ResignInput): Promise<ActResult> {
  const { a, s } = await who();
  const reason = i.reason.trim();
  if (!reason) fail('Write the reason for the resignation.');
  if (!i.appliedOn) fail('Choose the application date.');
  if (i.appliedOn > todayYmd()) fail('The application date cannot be in the future.');
  await write(['offices', 'staff', 'resignations', 'activity'], async (t) => {
    const st = (await t.get<Staff>('staff', i.staffRef)) ?? fail('Staff record not found.');
    if (st.status !== 'Active') fail('This person is not on the active roster.');
    const o = await editableOffice(t, st.officeId, a);
    if ((await t.getAll<Resignation>('resignations')).some((r) => r.staffRef === st.id && r.status === 'Pending'))
      fail('A resignation for this person is already waiting for HO HRM.');
    const rec: Resignation = {
      id: uuid(), staffRef: st.id, staffId: st.staffId, name: st.name, designation: st.designation, program: st.program,
      officeId: o.id, officeName: label(s, o), areaId: o.areaId, regionId: o.regionId,
      reason, appliedOn: i.appliedOn, status: 'Pending', effectiveOn: null, decidedBy: null, decidedAt: null, decisionNote: '',
      createdAt: nowIso(), createdBy: actorLabel(a),
    };
    t.put('resignations', rec);
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, { action: 'RESIGN', office: o, staff: st, linkId: rec.id, note: `${resignText(rec)} · ${reason}. Waiting for HO HRM to validate.` });
    t.put('activity', x);
    return [x.id];
  });
  return { applied: false };
}

/** Admin: accept the resignation. The person leaves the roster (Removed, reason Resigned) from the effective date. */
async function validateResignation(id: string, effectiveOn: string): Promise<void> {
  const { a, s } = await requireAdmin();
  if (!effectiveOn) fail('Choose the date the person leaves (last working day).');
  await write(['offices', 'staff', 'resignations', 'activity'], async (t) => {
    const r = (await t.get<Resignation>('resignations', id)) ?? fail('Resignation not found.');
    if (r.status !== 'Pending') fail(`This resignation is already ${r.status.toLowerCase()}.`);
    if (effectiveOn < r.appliedOn) fail('The leaving date cannot be before the application date.');
    const st = (await t.get<Staff>('staff', r.staffRef)) ?? fail('Staff record not found.');
    const o = (await t.get<Office>('offices', st.officeId)) ?? fail('Office not found.');
    const now = nowIso();
    if (st.status === 'Active') {
      t.put('staff', {
        ...st, status: 'Removed', removedReason: 'Resigned', removedNote: r.reason, removedOn: effectiveOn,
        removedBy: actorLabel(a), updatedAt: now, updatedBy: actorLabel(a),
      } satisfies Staff);
      t.put('offices', stamp(o, a));
    }
    t.put('resignations', { ...r, status: 'Validated', effectiveOn, decidedBy: actorLabel(a), decidedAt: now } satisfies Resignation);
    const x = buildActivity(a, s, {
      action: 'RESIGN', office: o, staff: st, linkId: r.id,
      note: `Resignation validated: leaves the roster from ${fmtDate(effectiveOn)} (applied ${fmtDate(r.appliedOn)}). Login stopped.`,
    });
    t.put('activity', x);
    return [x.id];
  });
}

/** Withdraw an application that is still waiting (the person stays). Admin, HO User or the office's manager. */
async function withdrawResignation(id: string, note: string): Promise<void> {
  const { a, s } = await who();
  await write(['offices', 'staff', 'resignations', 'activity'], async (t) => {
    const r = (await t.get<Resignation>('resignations', id)) ?? fail('Resignation not found.');
    if (r.status !== 'Pending') fail(`This resignation is already ${r.status.toLowerCase()}.`);
    const st = (await t.get<Staff>('staff', r.staffRef)) ?? fail('Staff record not found.');
    const o = await editableOffice(t, st.officeId, a);
    t.put('resignations', { ...r, status: 'Withdrawn', decidedBy: actorLabel(a), decidedAt: nowIso(), decisionNote: note.trim() } satisfies Resignation);
    t.put('offices', stamp(o, a));
    const x = buildActivity(a, s, { action: 'RESIGN', office: o, staff: st, linkId: r.id, note: `Resignation withdrawn (applied ${fmtDate(r.appliedOn)})${note.trim() ? ` · ${note.trim()}` : ''}` });
    t.put('activity', x);
    return [x.id];
  });
}

function resignAsRequest(r: Resignation): StaffRequest {
  const st = r.status === 'Pending' ? 'Waiting' : r.status === 'Validated' ? 'Approved' : 'Superseded';
  return {
    id: r.id, kind: 'RESIGN', status: r.status === 'Pending' ? 'Pending' : r.status === 'Validated' ? 'Approved' : 'Cancelled',
    staffRef: r.staffRef, staffId: r.staffId, name: r.name, designation: r.designation, program: r.program,
    officeId: r.officeId, officeName: r.officeName, toOfficeId: null, toOfficeName: null,
    payload: { reason: r.reason, appliedOn: r.appliedOn, effectiveOn: r.effectiveOn },
    steps: [{ role: 'Admin', scope: null, label: 'HO HRM', status: st, by: r.decidedBy ?? undefined, at: r.decidedAt ?? undefined, note: r.decisionNote }],
    createdBy: r.createdBy, createdByUser: null, createdAt: r.createdAt, decidedBy: r.decidedBy, decidedAt: r.decidedAt,
    decisionNote: r.decisionNote, resultRef: r.status === 'Validated' ? r.staffRef : null, undoneBy: null, undoneAt: null,
  };
}

/** Approve / reject. Browser mode: resignations only (HO HRM validates; a rejection withdraws it). */
export interface RejoinInput { staffRef: string; toOfficeId: string; designation: string; date: string }
/** v2.4.22: a trainee's final posting (new office, designation, program, effective date) and a training extension. */
export interface PostingInput { staffRef: string; toOfficeId: string; designation: string; program: string; effectiveDate: string; note: string }
export interface ExtendInput { staffRef: string; months: number; reason: string }
export async function rejoinStaff(_i: RejoinInput): Promise<ActResult> { throw new Error(DB_ONLY_MSG); }
export async function deleteRecord(_k: DeletedKind, _r: string, _n: string): Promise<void> { void _k; void _r; void _n; throw new Error(DB_ONLY_MSG); }
export async function restoreRecord(_k: DeletedKind, _r: string): Promise<void> { void _k; void _r; throw new Error(DB_ONLY_MSG); }
export async function recruitList(): Promise<Candidate[]> { throw new Error(DB_ONLY_MSG); }
export async function recruitSave(_c: Partial<Candidate>): Promise<Candidate> { void _c; throw new Error(DB_ONLY_MSG); }
export async function recruitImport(_r: Record<string, string>[]): Promise<{ added: number; skipped: number; failed: { row: number; name: string; error: string }[] }> { void _r; throw new Error(DB_ONLY_MSG); }
export async function recruitDelete(_id: string): Promise<void> { void _id; throw new Error(DB_ONLY_MSG); }
export async function askUndo(_id: string, _n: string): Promise<ActResult> { void _id; void _n; throw new Error(DB_ONLY_MSG); }
export async function postTrainee(_i: PostingInput): Promise<ActResult> { void _i; throw new Error(DB_ONLY_MSG); }
export async function extendTraining(_i: ExtendInput): Promise<ActResult> { void _i; throw new Error(DB_ONLY_MSG); }

export async function actOnRequest(id: string, approve: boolean, note: string, effectiveOn?: string, _force?: boolean, _next?: { designation: string; program: string }): Promise<void> {
  if (approve) return validateResignation(id, effectiveOn ?? '');
  if (!note.trim()) fail('Write why you reject it.');
  return withdrawResignation(id, note);
}
export const cancelRequest = (id: string, note: string): Promise<void> => withdrawResignation(id, note);
export const editRequest = async (_id: string, _input: Record<string, unknown>): Promise<void> => { throw new Error('Editing requests needs the online database.'); };
export async function undoRequest(_id: string): Promise<void> {
  fail('Undo works in the database version.');
}
export async function undoTransfer(_id: string): Promise<void> {
  fail('Undo works in the database version.');
}
export async function updateRemarks(ref: string, remarks: string): Promise<void> {
  const cur = (await loadModel()).staff.find((x) => x.id === ref);
  if (!cur) return fail('Staff record not found.');
  await updateStaff(ref, { staffId: cur.staffId, name: cur.name, designation: cur.designation, program: cur.program, remarks, dob: cur.dob ?? '' });
}
export async function setPerm(_f: string, _r: string, _reg: string, _on: boolean | null): Promise<void> { void _f; void _r; void _reg; void _on; return fail(DB_ONLY_MSG); }
export async function saveComment(_o: string, _b: string, _id?: string): Promise<void> { void _o; void _b; void _id; return fail(DB_ONLY_MSG); }
export async function deleteComment(_id: string): Promise<void> { void _id; return fail(DB_ONLY_MSG); }
export async function markCommentSeen(_o: string): Promise<void> { void _o; }
const DB_ONLY_MSG = 'This works only with the shared database.';
export async function markNoticesRead(_ids?: number[]): Promise<void> { void _ids; /* browser mode has no notifications */ }

// ---------------------------------------------------------------- confirmations & files (shared database only)
const DB_ONLY = 'This works only with the shared database.';
export async function startConfirmation(_ref: string): Promise<ActResult> { void _ref; return fail(DB_ONLY); }
export async function uploadFile(_requestId: string, _kind: FileRec['kind'], _file: File): Promise<FileRec> { void _requestId; void _kind; void _file; return fail(DB_ONLY); }
export async function downloadFile(_id: string): Promise<{ name: string; mime: string; blob: Blob }> { void _id; return fail(DB_ONLY); }
export async function deleteFile(_id: string): Promise<void> { void _id; return fail(DB_ONLY); }

// ---------------------------------------------------------------- admin: users
const requireAdmin = async () => {
  const w = await who();
  if (!isAdmin(w.a)) fail('Admin only.');
  return w;
};

export interface UserRow {
  user: User; // user.password: the current password (Admin only), '' when it is not known
  passwordChangedAt: string | null; // when the person last chose their own password
  staff: Staff | null;
  office: Office | null;
  role: Role | null; // effective role, null when the login can't be used
  derivedRole: Role | null; // role from designation (staff accounts)
  scope: string;
  status: 'Active' | 'Deactivated' | 'Staff removed';
}

export async function listUsers(): Promise<UserRow[]> {
  const { s } = await requireAdmin();
  return s.users.map((u) => {
    const st = u.staffRef ? s.staffById.get(u.staffRef) ?? null : null;
    const o = st ? s.officeById.get(st.officeId) ?? null : null;
    const act = actorFor(u, s.staffById, s.officeById);
    const derived = st && o ? roleForStaff(st.designation, o.type) : null;
    const role = act?.role ?? u.role ?? derived;
    const scope =
      role === 'Admin' ? 'Everything' : role === 'HO' ? 'All offices'
        : st && o ? (role === 'RM' || role === 'HRA' ? s.regions.find((r) => r.id === o.regionId)?.name ?? ''
          : role === 'AM' ? s.areas.find((x) => x.id === o.areaId)?.name ?? '' : label(s, o))
          : role === 'HRA' && !u.regionId ? 'All Regions'
            : u.officeId ? label(s, s.officeById.get(u.officeId)) : u.areaId ? s.areas.find((x) => x.id === u.areaId)?.name ?? '' : s.regions.find((r) => r.id === u.regionId)?.name ?? '';
    return {
      user: u, passwordChangedAt: u.passwordChangedAt ?? null, staff: st, office: o, role, derivedRole: derived, scope,
      status: (!u.isActive ? 'Deactivated' : st && st.status !== 'Active' ? 'Staff removed' : 'Active') as UserRow['status'],
    };
  }).sort((x, z) => (x.staff ? 1 : 0) - (z.staff ? 1 : 0) || x.user.username.localeCompare(z.user.username));
}

export interface ManualUserInput {
  id?: string;
  username: string;
  fullName: string;
  role: Role;
  regionId: string | null;
  areaId: string | null;
  officeId: string | null;
  isActive: boolean;
  password?: string;
  hoRoles?: HoRole[];
}

/** Accounts not tied to a staff record (HO Admin, HO HR&Admin officers…). */
export async function saveManualUser(i: ManualUserInput): Promise<void> {
  const { a: admin, s } = await requireAdmin();
  const username = i.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail('Username: 3–40 characters, letters, digits, dot, dash or underscore.');
  if (!normText(i.fullName)) fail('Full name is required.');
  if (s.users.some((u) => u.username.toLowerCase() === username && u.id !== i.id)) fail(`Username "${username}" is already taken.`);
  let regionId: string | null = null, areaId: string | null = null, officeId: string | null = null;
  if (i.role === 'RM') regionId = i.regionId || fail('Choose the Region.');
  else if (i.role === 'HRA') regionId = i.regionId || null; // empty = all Regions (HO)
  else if (i.role === 'AM') {
    const ar = s.areas.find((x) => x.id === i.areaId) ?? fail('Choose the Area.');
    areaId = ar.id; regionId = ar.regionId;
  } else if (i.role === 'BM') {
    const o = s.offices.find((x) => x.id === i.officeId && x.type === 'Branch') ?? fail('Choose the Branch.');
    officeId = o.id; areaId = o.areaId; regionId = o.regionId;
  } else if (i.role === 'Staff') fail('Staff logins are created from the roster.');
  // Admin and HO: no scope (everything)
  const prev = i.id ? s.users.find((u) => u.id === i.id) : undefined;
  if (prev?.staffRef) fail('This is a staff login; change the person on the roster instead.');
  if (!prev && !i.password) fail('Set a password for the new user.');
  if (i.password && i.password.length < 6) fail('Password: at least 6 characters.');
  if (prev && prev.id === admin.userId && (!i.isActive || i.role !== 'Admin')) fail('You cannot deactivate or demote your own account.');
  const next: User = {
    id: prev?.id ?? 'u-' + uuid(), username, fullName: normText(i.fullName), role: i.role, regionId, areaId, officeId,
    isActive: i.isActive, staffRef: null, password: i.password || prev?.password || '', passwordIsDefault: false,
    passwordChangedAt: i.password ? null : prev?.passwordChangedAt ?? null,
  };
  await write(['users', 'activity'], async (t) => {
    t.put('users', next);
    const x = buildActivity(admin, s, {
      action: 'USER_ADMIN', note: `${prev ? 'Updated' : 'Created'} login ${next.username} — ${ROLE_LABEL[next.role!]}`,
      changes: prev && prev.role !== next.role ? [{ field: 'Role', from: ROLE_LABEL[prev.role!], to: ROLE_LABEL[next.role!] }] : [],
    });
    t.put('activity', x);
    return [x.id];
  });
}

/** Admin actions on any login: activate/deactivate, reset password (null = back to the default), role override. */
export async function updateLogin(userId: string, change: { isActive?: boolean; password?: string | null; roleOverride?: Role | null }): Promise<string | void> {
  const { a: admin, s } = await requireAdmin();
  const u = s.users.find((x) => x.id === userId) ?? fail('Login not found.');
  const next: User = { ...u };
  const changes: Change[] = [];
  let shown: string | undefined;
  if (change.isActive !== undefined && change.isActive !== u.isActive) {
    if (u.id === admin.userId) fail('You cannot deactivate your own account.');
    next.isActive = change.isActive;
    changes.push({ field: 'Status', from: u.isActive ? 'Active' : 'Deactivated', to: change.isActive ? 'Active' : 'Deactivated' });
  }
  if (change.password !== undefined) {
    if (change.password === null) {
      const st = u.staffRef ? s.staffById.get(u.staffRef) : null;
      if (!st) fail('Only staff logins have a default password. Type a new one instead.');
      next.password = defaultPassword(st!, s.designations).password;
      next.passwordIsDefault = true;
      next.passwordChangedAt = null;
      shown = next.password;
    } else {
      if (change.password.length < 6) fail('Password: at least 6 characters.');
      next.password = change.password;
      next.passwordIsDefault = false;
      next.passwordChangedAt = null;
    }
    changes.push({ field: 'Password', from: '', to: change.password === null ? 'reset to default' : 'reset' });
  }
  if (change.roleOverride !== undefined) {
    if (!u.staffRef) fail('Use Edit for this login.');
    if (u.id === admin.userId) fail('You cannot change your own role.');
    next.role = change.roleOverride;
    changes.push({ field: 'Role', from: u.role ? ROLE_LABEL[u.role] : 'From designation', to: change.roleOverride ? ROLE_LABEL[change.roleOverride] : 'From designation' });
  }
  if (!changes.length) return;
  await write(['users', 'activity'], async (t) => {
    t.put('users', next);
    const x = buildActivity(admin, s, { action: 'USER_ADMIN', changes, note: `Login ${u.username} (${u.fullName})` });
    t.put('activity', x);
    return [x.id];
  });
  return shown;
}

export interface LoginListRow {
  username: string;
  name: string;
  designation: string;
  program: string;
  office: string;
  officeType: string;
  area: string;
  region: string;
  role: Role;
  password: string; // the current password
  passwordSource: PasswordSource | 'Changed by the user' | 'Set by Admin';
  passwordChangedAt: string | null;
  note: string;
}

/** Every login that can be used, with its current password, for the Admin's login list. HO logins come first. */
export async function loginList(): Promise<LoginListRow[]> {
  const { s } = await requireAdmin();
  const dupIds = new Set<string>();
  const seen = new Set<string>();
  s.staff.filter((x) => x.status === 'Active').forEach((x) => (seen.has(x.staffId) ? dupIds.add(x.staffId) : seen.add(x.staffId)));
  const rows: LoginListRow[] = [];
  for (const u of s.users) {
    if (!u.staffRef && u.role && u.isActive) {
      rows.push({
        username: u.username, name: u.fullName, designation: '', program: '', office: 'Head Office', officeType: 'Head Office', area: '', region: '',
        role: u.role, password: u.password, passwordSource: u.passwordChangedAt ? 'Changed by the user' : 'Set by Admin',
        passwordChangedAt: u.passwordChangedAt ?? null, note: '',
      });
    }
  }
  for (const u of s.users) {
    const st = u.staffRef ? s.staffById.get(u.staffRef) : null;
    if (!st || st.status !== 'Active' || !u.isActive) continue;
    const o = s.officeById.get(st.officeId)!;
    if (!actorFor(u, s.staffById, s.officeById)) continue; // no login (Staff)
    const def = defaultPassword(st, s.designations);
    rows.push({
      username: u.username, name: st.name, designation: st.designation, program: st.program, office: label(s, o), officeType: o.type,
      area: o.areaId ? s.areas.find((x) => x.id === o.areaId)?.name ?? '' : '', region: s.regions.find((r) => r.id === o.regionId)?.name ?? '',
      role: u.role ?? roleForStaff(st.designation, o.type),
      password: u.password,
      passwordSource: u.passwordIsDefault ? def.source : u.passwordChangedAt ? 'Changed by the user' : 'Set by Admin',
      passwordChangedAt: u.passwordChangedAt ?? null,
      note: dupIds.has(st.staffId) ? `Staff ID ${st.staffId} is used by two people; this login is ${u.username}` : '',
    });
  }
  return rows;
}

// ---------------------------------------------------------------- admin: offices
async function officeAdmin(note: string, office: Office | null, changes: Change[], mutate: (t: TxApi) => Promise<void>, opening = false) {
  // HO Users may open new Areas and branches; everything else here is the Admin's
  const { a, s } = opening ? await who() : await requireAdmin();
  if (opening && !canOpenOffices(a)) fail('Only HO HRM and HO Users can open offices.');
  await write(['regions', 'areas', 'offices', 'users', 'activity'], async (t) => {
    await mutate(t);
    const x = buildActivity(a, s, { action: 'OFFICE_ADMIN', office, changes, note });
    t.put('activity', x);
    return [x.id];
  });
}

export async function addArea(regionId: string, name: string): Promise<void> {
  const s = await snap();
  const r = s.regions.find((x) => x.id === regionId) ?? fail('Choose the Region.');
  let n = normText(name);
  if (!n) fail('Area name is required.');
  if (!/area$/i.test(n)) n += ' Area';
  const id = areaKey(r.id, n);
  if (s.areas.some((x) => x.id === id)) fail(`${n} already exists in ${r.name}.`);
  const ao: Office = {
    id: officeKey('Area Office', r.id, id, `${n} Office`), name: `${n} Office`, type: 'Area Office', regionId: r.id, areaId: id,
    lastUpdatedOn: null, lastUpdatedBy: null, lastReviewedOn: null, lastReviewedBy: null, isActive: true,
  };
  await officeAdmin(`Added ${n} and its Area Office to ${r.name}`, ao, [], async (t) => {
    t.put('areas', { id, name: n, regionId: r.id });
    t.put('offices', ao);
  }, true);
}

export async function addBranch(areaId: string, name: string): Promise<void> {
  const s = await snap();
  const ar = s.areas.find((x) => x.id === areaId) ?? fail('Choose the Area.');
  let n = normText(name);
  if (!n) fail('Branch name is required.');
  if (!/branch/i.test(n)) n += ' Branch';
  const id = officeKey('Branch', ar.regionId, ar.id, n);
  if (s.offices.some((o) => o.id === id)) fail(`${n} already exists in this Region.`);
  const o: Office = {
    id, name: n, type: 'Branch', regionId: ar.regionId, areaId: ar.id,
    lastUpdatedOn: null, lastUpdatedBy: null, lastReviewedOn: null, lastReviewedBy: null, isActive: true,
  };
  await officeAdmin(`Added ${n} to ${ar.name}`, o, [], async (t) => t.put('offices', o), true);
}

export async function setSamity(refs: string[], value: '' | 'Yes' | 'No'): Promise<number> {
  const s = await snap();
  let n = 0;
  for (const id of refs) {
    const st = s.staffById.get(id);
    if (!st || (st.samity ?? '') === value) continue;
    n++;
  }
  if (n) await write(['staff'], async (t) => { refs.forEach((id) => { const st = s.staffById.get(id); if (st) t.put('staff', { ...st, samity: value }); }); return []; });
  return n;
}
export async function setOfficeContact(officeId: string, email: string, phone: string): Promise<void> {
  const s = await snap();
  const o = s.officeById.get(officeId) ?? fail('Office not found.');
  let ph = phone.replace(/\D/g, '');
  if (ph && !ph.startsWith('0')) ph = '0' + ph;
  if (ph && ph.length !== 11) fail('Phone number must be 11 digits, like 01730793034.');
  const em = email.trim().toLowerCase();
  await officeAdmin('Changed contact details', { ...o, email: em, phone: ph }, [{ field: 'Email', from: o.email ?? '', to: em }, { field: 'Phone', from: o.phone ?? '', to: ph }], async (t) => t.put('offices', { ...o, email: em, phone: ph }));
}
export async function setOfficeCode(officeId: string, code: string): Promise<void> {
  const s = await snap();
  const o = s.officeById.get(officeId) ?? fail('Office not found.');
  const n = code.trim();
  if (n === (o.code ?? '')) return;
  await officeAdmin('Changed branch code', { ...o, code: n }, [{ field: 'Branch code', from: o.code ?? '', to: n }], async (t) => t.put('offices', { ...o, code: n }));
}
export async function renameOffice(officeId: string, name: string): Promise<void> {
  const s = await snap();
  const o = s.officeById.get(officeId) ?? fail('Office not found.');
  const n = normText(name);
  if (!n) fail('Name is required.');
  if (n === o.name) return;
  await officeAdmin('Renamed office', { ...o, name: n }, [{ field: 'Name', from: o.name, to: n }], async (t) => t.put('offices', { ...o, name: n }));
}

export async function setOfficeActive(officeId: string, active: boolean): Promise<void> {
  const s = await snap();
  const o = s.officeById.get(officeId) ?? fail('Office not found.');
  if (o.isActive === active) return;
  if (!active && s.staff.some((x) => x.officeId === o.id && x.status === 'Active')) fail('Transfer or remove the active staff of this office first.');
  await officeAdmin(active ? 'Reactivated office' : 'Deactivated office', o,
    [{ field: 'Status', from: o.isActive ? 'Active' : 'Deactivated', to: active ? 'Active' : 'Deactivated' }],
    async (t) => t.put('offices', { ...o, isActive: active }));
}

export async function moveBranch(officeId: string, areaId: string): Promise<void> {
  const s = await snap();
  const o = s.officeById.get(officeId) ?? fail('Office not found.');
  if (o.type !== 'Branch') fail('Only branches can be moved.');
  const ar = s.areas.find((x) => x.id === areaId) ?? fail('Choose the Area.');
  if (o.areaId === ar.id) return;
  const fromArea = s.areas.find((x) => x.id === o.areaId)?.name ?? '';
  const moved = { ...o, areaId: ar.id, regionId: ar.regionId };
  // staff logins follow automatically: their scope comes from the office
  await officeAdmin('Moved branch', moved, [{ field: 'Area', from: fromArea, to: ar.name }], async (t) => t.put('offices', moved));
}

// ---------------------------------------------------------------- admin: designations & settings
export async function saveDesignations(list: Designation[]): Promise<void> {
  const { a, s } = await requireAdmin();
  const seen = new Set<string>();
  list.forEach((d) => {
    const k = d.level + '|' + d.name.trim().toLowerCase();
    if (!d.name.trim()) fail('A designation name is empty.');
    if (!/^[a-z0-9]{1,12}$/.test(d.abbr)) fail(`Password code for "${d.name}": 1–12 lower-case letters or digits.`);
    if (seen.has(k)) fail(`"${d.name}" appears twice in the ${d.level} list.`);
    seen.add(k);
  });
  const clean = list.map((d) => ({ ...d, name: normText(d.name) }));
  await write(['meta', 'activity'], async (t) => {
    t.put('meta', { key: 'designations', value: clean });
    const x = buildActivity(a, s, { action: 'SETTINGS', note: 'Updated designation lists' });
    t.put('activity', x);
    return [x.id];
  });
}

/** Rename a designation everywhere (lists + staff records). */
export async function renameDesignation(level: Designation['level'], from: string, to: string): Promise<void> {
  const { a, s } = await requireAdmin();
  const n = normText(to);
  if (!n) fail('Name is required.');
  if (s.designations.some((d) => d.level === level && d.name === n)) fail(`"${n}" already exists in the ${level} list.`);
  const lvlTypes = (Object.keys(OFFICE_LEVEL) as (keyof typeof OFFICE_LEVEL)[]).filter((k) => OFFICE_LEVEL[k] === level);
  const officeIds = new Set(s.offices.filter((o) => lvlTypes.includes(o.type)).map((o) => o.id));
  await write(['meta', 'staff', 'activity'], async (t) => {
    t.put('meta', { key: 'designations', value: s.designations.map((d) => (d.level === level && d.name === from ? { ...d, name: n } : d)) });
    const staff = await t.getAll<Staff>('staff');
    let count = 0;
    staff.forEach((x) => {
      if (x.designation === from && officeIds.has(x.officeId)) { t.put('staff', { ...x, designation: n }); count++; }
    });
    const x = buildActivity(a, s, { action: 'SETTINGS', changes: [{ field: `${level} designation`, from, to: n }], note: `Renamed on ${count} staff records` });
    t.put('activity', x);
    return [x.id];
  });
}

export async function saveSettings(next: Settings): Promise<void> {
  const { a, s } = await requireAdmin();
  const changes: Change[] = [];
  if (next.staleDays !== s.settings.staleDays) changes.push({ field: 'Stale after (days)', from: String(s.settings.staleDays), to: String(next.staleDays) });
  if (next.forcePasswordChange !== s.settings.forcePasswordChange)
    changes.push({ field: 'Ask to change default password', from: s.settings.forcePasswordChange ? 'Yes' : 'No', to: next.forcePasswordChange ? 'Yes' : 'No' });
  if (!changes.length) return;
  await write(['meta', 'activity'], async (t) => {
    t.put('meta', { key: 'settings', value: next });
    const x = buildActivity(a, s, { action: 'SETTINGS', changes });
    t.put('activity', x);
    return [x.id];
  });
}

// ---------------------------------------------------------------- admin: data
export interface ImportResult {
  offices: number;
  staffAdded: number;
  staffSkipped: number;
  loginsCreated: number;
}

export async function commitImport(plan: ImportPlan, mode: 'replace' | 'merge', addUnknownDesignations: boolean): Promise<ImportResult> {
  const { a, s } = await requireAdmin();
  const now = nowIso();
  const by = actorLabel(a) + ' — import';
  let skipped = 0;
  const activeIds = new Set(mode === 'merge' ? s.staff.filter((x) => x.status === 'Active').map((x) => x.staffId) : []);

  let designations = s.designations;
  if (addUnknownDesignations && plan.unknownDesignations.length) {
    designations = [...s.designations];
    plan.unknownDesignations.forEach((d) => {
      if (!designations.some((x) => x.level === d.level && x.name === d.designation)) {
        const order = Math.max(-1, ...designations.filter((x) => x.level === d.level).map((x) => x.order)) + 1;
        designations.push({ name: d.designation, level: d.level, order, retired: false, abbr: guessAbbr(d.designation) });
      }
    });
  }

  const newStaff: Staff[] = [];
  for (const p of plan.staff) {
    if (mode === 'merge' && activeIds.has(p.staffId)) { skipped++; continue; }
    newStaff.push({
      id: uuid(), staffId: p.staffId, name: p.name, designation: p.designation, program: p.program, remarks: p.remarks,
      officeId: p.officeId, dob: p.dob, joinedOn: p.joinedOn, status: 'Active', removedReason: null, removedNote: null, removedOn: null,
      removedBy: null, createdAt: now, createdBy: by, updatedAt: now, updatedBy: by,
    });
  }
  // replace: staff logins go with the old staff; manual logins (Admin, HO HR&Admin…) stay
  const keptUsers = mode === 'replace' ? s.users.filter((u) => !u.staffRef) : s.users;
  const logins = buildStaffUsers(newStaff, designations, new Set(keptUsers.map((u) => u.username.toLowerCase())));
  const existingOffices = new Map(s.offices.map((o) => [o.id, o]));

  await write(['regions', 'areas', 'offices', 'staff', 'users', 'transfers', 'leaves', 'resignations', 'activity', 'meta'], async (t) => {
    if (mode === 'replace') {
      (['regions', 'areas', 'offices', 'staff', 'users', 'transfers', 'leaves', 'resignations'] as StoreName[]).forEach((n) => t.clear(n));
      keptUsers.forEach((u) => t.put('users', u));
    }
    plan.regions.forEach((r) => t.put('regions', r));
    plan.areas.forEach((x) => t.put('areas', x));
    plan.offices.forEach((o) => {
      const old = existingOffices.get(o.id);
      t.put('offices', mode === 'merge' && old ? { ...old, isActive: true } : o);
    });
    newStaff.forEach((x) => t.put('staff', x));
    logins.forEach((u) => t.put('users', u));
    if (designations !== s.designations) t.put('meta', { key: 'designations', value: designations });
    const x = buildActivity(a, s, {
      action: 'IMPORT',
      note: `${mode === 'replace' ? 'Replaced all roster data' : 'Merged'} from ${plan.files.length > 2 ? `${plan.files.length} files (${plan.sourceKind})` : plan.files.join(', ')}: ` +
        `${plan.offices.length} offices, ${newStaff.length} staff and logins added${skipped ? `, ${skipped} skipped (Staff ID already active)` : ''}`,
      readByAdmin: true,
    });
    t.put('activity', x);
    return [x.id];
  });
  return { offices: plan.offices.length, staffAdded: newStaff.length, staffSkipped: skipped, loginsCreated: logins.length };
}

export async function exportBackup(): Promise<string> {
  await requireAdmin();
  const out: Record<string, unknown> = { app: 'pmuk-staff-tracker', schema: SCHEMA, exportedAt: nowIso() };
  for (const n of ALL_STORES) out[n] = await backend!.getAll(n);
  return JSON.stringify(out);
}

export async function restoreBackup(json: string): Promise<void> {
  const { a, s } = await requireAdmin();
  let data: Record<string, unknown[]>;
  try { data = JSON.parse(json); } catch { return fail('This file is not valid JSON.'); }
  const meta = data as unknown as { app?: string; schema?: number };
  if (meta.app !== 'pmuk-staff-tracker') fail('This is not a PMUK Staff Tracker backup file.');
  if (meta.schema !== SCHEMA) fail('This backup is from an older version of the tracker and cannot be restored here.');
  const users = (data.users ?? []) as User[];
  if (!users.some((x) => x.role === 'Admin' && !x.staffRef && x.isActive)) fail('The backup has no active Admin login; restoring it would lock everyone out.');
  await write(ALL_STORES, async (t) => {
    for (const n of ALL_STORES) {
      t.clear(n);
      ((data[n] ?? []) as object[]).forEach((x) => t.put(n, x));
    }
    const x = buildActivity(a, s, { action: 'IMPORT', note: 'Restored a JSON backup', readByAdmin: true });
    t.put('activity', x);
    return [x.id];
  });
  const fresh = await snap();
  if (!actorOf(fresh, meId)) meId = fresh.users.find((u) => u.role === 'Admin' && !u.staffRef && u.isActive)?.id ?? null;
}

export async function resetDemo(): Promise<void> {
  await requireAdmin();
  await writeSeed();
  const s = await snap();
  meId = s.users.find((x) => x.username === 'admin')?.id ?? null;
  await committed([]);
}

/** A few demo logins for the login page (the demo seed only). */
export async function demoLogins(): Promise<{ role: string; username: string; password: string; who: string }[]> {
  const s = await snap();
  const pick: { role: string; match: (st: Staff, o: Office) => boolean }[] = [
    { role: 'RM', match: (st, o) => o.type === 'Region Office' && roleForStaff(st.designation, o.type) === 'RM' },
    { role: 'HR&Admin', match: (st, o) => roleForStaff(st.designation, o.type) === 'HRA' && st.designation === 'Manager (HR&Admin)' },
    { role: 'AM', match: (st, o) => roleForStaff(st.designation, o.type) === 'AM' && o.name.startsWith('Barishal') },
    { role: 'AM', match: (st, o) => roleForStaff(st.designation, o.type) === 'AM' && o.name.startsWith('Gournadi') },
    { role: 'BM', match: (st, o) => roleForStaff(st.designation, o.type) === 'BM' && o.name === 'Hizla Branch' },
    { role: 'BM', match: (st, o) => roleForStaff(st.designation, o.type) === 'BM' && o.name === 'Barishal Sadar Branch' },
  ];
  const out: { role: string; username: string; password: string; who: string }[] = [];
  const admin = s.users.find((u) => u.username === 'admin' && u.password === 'Admin@2026');
  if (admin) out.push({ role: 'Admin', username: 'admin', password: 'Admin@2026', who: 'HO HRM' });
  const ho = s.users.find((u) => u.role === 'HO' && !u.staffRef && u.isActive && u.username === 'ho.demo');
  if (ho) out.push({ role: 'HO User', username: ho.username, password: ho.password, who: `${ho.fullName}, Head Office` });
  for (const p of pick) {
    const st = s.staff.find((x) => x.status === 'Active' && x.staffId.startsWith('09') && p.match(x, s.officeById.get(x.officeId)!));
    const u = st && s.users.find((x) => x.staffRef === st.id && x.passwordIsDefault && x.isActive);
    if (st && u && !out.some((r) => r.username === u.username))
      out.push({ role: p.role, username: u.username, password: u.password, who: `${st.designation.replace('Assistant Director & ', '').replace('Senior Manager & ', '')}, ${label(s, s.officeById.get(st.officeId))}` });
  }
  return out;
}
