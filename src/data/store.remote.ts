// ============================================================================
// Storage adapter, Phase 2: the shared Supabase (Postgres) database.
// Same functions and return shapes as store.local.ts. Every call goes to a database function
// (supabase/schema.sql) that checks the session and the user's rights; the browser only holds a session token.
// Live updates: the page asks the database every 15 seconds whether anything changed.
// ============================================================================

import type { Activity, Actor, Area, Candidate, DeletedKind, DeletedRec, Designation, FileRec, Leave, Notice, Office, OfficeComment, PermRow, Region, Role, Settings, Staff, StaffRequest, Transfer } from './types';
import { StoreError, type ActResult, type ActivityFilter, type ImportResult, type LeaveInput, type LoginListRow, type ManualUserInput, type Model,
  type RejoinInput, type PostingInput, type ExtendInput, type RemoveInput, type ResignInput, type SearchResult, type StaffInput, type StoreEvent, type TransferInput, type UserRow } from './store.local';
import type { ImportPlan } from './importer';
import { guessAbbr } from './designations';
import { SUPABASE_KEY, SUPABASE_URL } from '../config';

const TOKEN_KEY = 'pmuk.token';
const POLL_MS = 15000;

let token: string | null = null;
let cache: Loaded | null = null;
let loading: Promise<Loaded> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastSeq = 0;
const listeners = new Set<(e: StoreEvent) => void>();

interface Loaded {
  me: Actor;
  version: number;
  lastSeq: number;
  regions: Region[];
  areas: Area[];
  allOffices: Office[];
  scopeOfficeIds: string[];
  staff: Staff[];
  transfers: Transfer[];
  leaves: Leave[];
  requests?: StaffRequest[]; // missing until the database is updated to v2.2
  notices?: Notice[];
  files?: FileRec[]; // v2.3
  perms?: PermRow[]; // v2.4
  comments?: OfficeComment[];
  commentSeen?: Record<string, string>;
  traineeTotals?: Record<string, number>;
  deleted?: DeletedRec[]; // v2.4.24
  tempResignTotals?: Record<string, number>;
  designations: Designation[];
  settings: Settings;
  unread: number;
}

// ---------------------------------------------------------------- token storage (session only)
function readToken(): string | null {
  try { return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
function writeToken(t: string | null, remember = false) {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (t) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, t);
  } catch { /* storage blocked: the session lasts until the tab closes */ }
}

// ---------------------------------------------------------------- calling the database
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        // older "anon" keys are JWTs and go in Authorization too; newer "publishable" keys go in apikey only
        ...(SUPABASE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_KEY}` } : {}),
      },
      body: JSON.stringify(args),
    });
  } catch {
    throw new StoreError('Cannot reach the database. Check the internet connection and try again.');
  }
  const text = await res.text();
  if (!res.ok) {
    let msg = '';
    try { msg = JSON.parse(text).message ?? ''; } catch { /* not JSON */ }
    if (msg === 'Please sign in again.') signedOut();
    if (!msg && (res.status === 404 || res.status === 503)) msg = 'The database is not answering. If it was idle for a week, resume the project in Supabase.';
    throw new StoreError(msg || `The database returned an error (${res.status}).`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

const withToken = <T,>(fn: string, args: Record<string, unknown> = {}) => {
  if (!token) throw new StoreError('Please sign in again.');
  return rpc<T>(fn, { p_token: token, ...args });
};

function signedOut() {
  const had = !!token;
  token = null;
  cache = null;
  writeToken(null);
  stopPolling();
  if (had) listeners.forEach((l) => l({ source: 'remote', newActivity: [], loggedOut: true }));
}

// ---------------------------------------------------------------- live updates
function startPolling() {
  stopPolling();
  pollTimer = setInterval(poll, POLL_MS);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}
let polling = false;
async function poll() {
  if (!token || polling || (typeof document !== 'undefined' && document.hidden)) return;
  polling = true;
  try {
    const p = await rpc<{ version: number; lastSeq: number; unread: number; activity: Activity[] }>('api_poll', { p_token: token, p_after: lastSeq });
    const changed = !cache || p.version !== cache.version;
    const fresh = p.lastSeq !== lastSeq;
    lastSeq = p.lastSeq;
    if (cache && !changed && cache.unread !== p.unread) cache.unread = p.unread;
    if (changed) cache = null;
    if (changed || fresh) listeners.forEach((l) => l({ source: 'remote', newActivity: p.activity }));
  } catch {
    /* offline for a moment: try again next round */
  } finally {
    polling = false;
  }
}

let quiet = 0;
let missed = false;
async function changed() {
  cache = null;
  if (quiet) { missed = true; return; }
  listeners.forEach((l) => l({ source: 'local', newActivity: [] }));
}
/** v2.4.33: run several actions with one screen refresh at the end (bulk actions on Requests). */
export async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  quiet++;
  try {
    return await fn();
  } finally {
    quiet--;
    if (!quiet && missed) {
      missed = false;
      listeners.forEach((l) => l({ source: 'local', newActivity: [] }));
    }
  }
}

// ---------------------------------------------------------------- lifecycle & auth
export async function ready(): Promise<void> {
  token = readToken();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => !document.hidden && poll());
}
export const storageKind = (): 'database' => 'database';
export function subscribe(fn: (e: StoreEvent) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function login(username: string, password: string, remember: boolean): Promise<Actor> {
  const r = await rpc<{ token: string; me: Actor; error?: string }>('api_login', { p_username: username, p_password: password, p_remember: remember });
  if (r.error) throw new StoreError(r.error);
  token = r.token;
  writeToken(token, remember);
  cache = null;
  startPolling();
  return r.me;
}

export function logout() {
  const t = token;
  token = null;
  cache = null;
  writeToken(null);
  stopPolling();
  if (t) rpc('api_logout', { p_token: t }).catch(() => undefined);
}

export async function restoreSession(): Promise<Actor | null> {
  if (!token) return null;
  try {
    const me = await rpc<Actor | null>('api_me', { p_token: token });
    if (!me) { writeToken(null); token = null; return null; }
    startPolling();
    return me;
  } catch {
    return null;
  }
}

export async function changePassword(current: string, next: string): Promise<void> {
  await withToken('api_change_password', { p_current: current, p_next: next });
  await changed();
}

// ---------------------------------------------------------------- reads
async function load(): Promise<Loaded> {
  if (cache) return cache;
  if (!loading) {
    loading = withToken<Loaded>('api_load')
      .then((d) => {
        cache = d;
        lastSeq = Math.max(lastSeq, d.lastSeq);
        return d;
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

let labelCache: { d: Loaded; dup: Set<string>; regions: Map<string, string> } | null = null;
function labeller(d: Loaded) {
  if (!labelCache || labelCache.d !== d) {
    const seen = new Map<string, Set<string>>();
    d.allOffices.forEach((o) => {
      const k = o.name.toLowerCase();
      if (!seen.has(k)) seen.set(k, new Set());
      seen.get(k)!.add(o.regionId);
    });
    labelCache = {
      d,
      dup: new Set([...seen.entries()].filter(([, r]) => r.size > 1).map(([k]) => k)),
      regions: new Map(d.regions.map((r) => [r.id, r.name.replace(/\s*Region$/i, '')])),
    };
  }
  const c = labelCache;
  return (o: Office | undefined | null) => (!o ? '' : c.dup.has(o.name.toLowerCase()) ? `${o.name} (${c.regions.get(o.regionId) ?? ''})` : o.name);
}

export async function loadModel(): Promise<Model> {
  const d = await load();
  const wide = d.me.role === 'Admin' || d.me.role === 'HO';
  const ids = new Set(d.scopeOfficeIds);
  const offices = d.allOffices.filter((o) => ids.has(o.id));
  const regionIds = new Set(offices.map((o) => o.regionId));
  const areaIds = new Set(offices.map((o) => o.areaId).filter(Boolean) as string[]);
  const allOfficeById = new Map(d.allOffices.map((o) => [o.id, o]));
  const lab = labeller(d);
  // v2.4.24: deleted records are taken out of every list; deleters keep them aside for the "Deleted" filter
  const deleted = d.deleted ?? [];
  const del = new Set(deleted.map((x) => x.kind + '|' + x.ref));
  const isDel = (k: string, id: string) => del.has(k + '|' + id);
  const reqs = d.requests ?? [];
  return {
    me: d.me,
    regions: d.regions.filter((r) => wide || regionIds.has(r.id)),
    areas: d.areas.filter((a) => wide || areaIds.has(a.id)),
    offices,
    staff: d.staff,
    transfers: d.transfers.filter((t) => !isDel('TRANSFER', t.id)),
    leaves: d.leaves.filter((l) => !isDel('LEAVE', l.id)),
    requests: reqs.filter((r) => !isDel('REQUEST', r.id)),
    deleted,
    hidden: { transfers: d.transfers.filter((t) => isDel('TRANSFER', t.id)), leaves: d.leaves.filter((l) => isDel('LEAVE', l.id)), requests: reqs.filter((r) => isDel('REQUEST', r.id)) },
    notices: d.notices ?? [],
    files: d.files ?? [],
    perms: d.perms ?? [],
    comments: d.comments ?? [],
    commentSeen: d.commentSeen ?? {},
    traineeTotals: d.traineeTotals ?? {},
    tempResignTotals: d.tempResignTotals ?? {},
    designations: d.designations,
    settings: d.settings,
    unread: d.unread,
    storage: 'database',
    label: (o) => lab(typeof o === 'string' ? allOfficeById.get(o) : o),
    officeById: new Map(offices.map((o) => [o.id, o])),
    allOfficeById,
    regionById: new Map(d.regions.map((r) => [r.id, r])),
    areaById: new Map(d.areas.map((a) => [a.id, a])),
  };
}

export async function findActiveByStaffId(staffId: string, excludeRef?: string) {
  if (!staffId.trim()) return [];
  return withToken<{ office: string; name: string; designation: string }[]>('api_find_staff_id', { p_staff_id: staffId, p_exclude: excludeRef ?? null });
}

export async function search(q: string): Promise<SearchResult> {
  const m = await loadModel();
  const t = q.trim().toLowerCase();
  if (!t) return { offices: [], staff: [] };
  const offices = m.offices
    .filter((o) => m.label(o).toLowerCase().includes(t))
    .sort((a, z) => +!m.label(a).toLowerCase().startsWith(t) - +!m.label(z).toLowerCase().startsWith(t) || a.name.localeCompare(z.name))
    .slice(0, 8);
  const staff = m.staff.filter((x) => x.status === 'Active' && (x.staffId.includes(t) || x.name.toLowerCase().includes(t))).slice(0, 10);
  return { offices, staff };
}

export async function listActivity(f: ActivityFilter = {}): Promise<Activity[]> {
  return withToken<Activity[]>('api_activity', { p_filter: f });
}
export async function markRead(ids: string[] | 'all'): Promise<void> {
  await withToken('api_mark_read', { p_ids: ids === 'all' ? null : ids });
  if (cache) cache.unread = ids === 'all' ? 0 : Math.max(0, cache.unread - ids.length);
  listeners.forEach((l) => l({ source: 'local', newActivity: [] }));
}

// ---------------------------------------------------------------- changes (each one checked by the database)
const act = async (fn: string, args: Record<string, unknown>) => {
  const r = await withToken<unknown>(fn, args);
  await changed();
  return r;
};

export async function addStaff(officeId: string, input: StaffInput & { force?: boolean }): Promise<ActResult> {
  return (await act('api_add_staff', { p_office_id: officeId, p_input: input })) as ActResult;
}
export async function updateStaff(ref: string, input: StaffInput): Promise<void> {
  await act('api_update_staff', { p_ref: ref, p_input: input });
}
export async function removeStaff(ref: string, r: RemoveInput): Promise<ActResult> {
  return (await act('api_remove_staff', { p_ref: ref, p_reason: r.reason, p_note: r.note, p_date: r.effectiveDate || null })) as ActResult;
}
export async function restoreStaff(ref: string): Promise<void> {
  await act('api_restore_staff', { p_ref: ref });
}
export async function markReviewed(officeId: string): Promise<void> {
  await act('api_mark_reviewed', { p_office_id: officeId });
}
export async function transferStaff(i: TransferInput): Promise<ActResult> {
  return (await act('api_transfer', { p_input: i })) as ActResult;
}
export async function saveLeave(i: LeaveInput): Promise<ActResult> {
  return (await act('api_save_leave', { p_input: i })) as ActResult;
}
export async function closeLeave(id: string, how: { endOn: string } | 'cancel'): Promise<void> {
  await act('api_close_leave', { p_id: id, p_end_on: how === 'cancel' ? null : how.endOn });
}

export async function applyResignation(i: ResignInput): Promise<ActResult> {
  return (await act('api_apply_resignation', { p_input: i })) as ActResult;
}
export async function rejoinStaff(i: RejoinInput): Promise<ActResult> {
  return (await act('api_rejoin', { p_input: i })) as ActResult;
}

// ---------------------------------------------------------------- requests (v2.2)
export async function actOnRequest(id: string, approve: boolean, note: string, effectiveOn?: string, force?: boolean,
  next?: { designation: string; program: string }): Promise<void> {
  await act('api_request_act', { p_id: id, p_approve: approve, p_note: note, p_effective_on: effectiveOn || null, p_force: !!force, p_new: next ?? null });
}
// ---------------------------------------------------------------- v2.4
export async function updateRemarks(ref: string, remarks: string): Promise<void> {
  await act('api_update_remarks', { p_ref: ref, p_remarks: remarks });
}
export async function setPerm(feature: string, role: string, regionId: string, enabled: boolean | null): Promise<void> {
  await act('api_perm_set', { p_feature: feature, p_role: role, p_region: regionId, p_enabled: enabled });
}
export async function saveComment(officeId: string, body: string, id?: string): Promise<void> {
  await act('api_comment_save', { p_office_id: officeId, p_body: body, p_id: id ?? null });
}
export async function deleteComment(id: string): Promise<void> {
  await act('api_comment_delete', { p_id: id });
}
export async function markCommentSeen(officeId: string): Promise<void> {
  if (cache) cache = { ...cache, commentSeen: { ...(cache.commentSeen ?? {}), [officeId]: new Date().toISOString() } };
  await withToken('api_comment_seen', { p_office_id: officeId });
  listeners.forEach((l) => l({ source: 'local', newActivity: [] }));
}
/** v2.4.36: change the details of a waiting or scheduled request. */
export async function editRequest(id: string, input: Record<string, unknown>): Promise<void> {
  await act('api_request_edit', { p_id: id, p_input: input });
}
export async function cancelRequest(id: string, note: string): Promise<void> {
  await act('api_request_cancel', { p_id: id, p_note: note });
}
export async function undoRequest(id: string): Promise<void> {
  await act('api_request_undo', { p_id: id });
}
export async function undoTransfer(id: string): Promise<void> {
  await act('api_undo_transfer', { p_id: id });
}
/** Mark notifications read: the ones given, or all. Updates the cached copy at once so the bell count drops straight away. */
export async function markNoticesRead(ids?: number[]): Promise<void> {
  if (cache) {
    const set = ids ? new Set(ids) : null;
    cache = { ...cache, notices: (cache.notices ?? []).map((n) => (!set || set.has(n.id) ? { ...n, read: true } : n)) };
  }
  await withToken('api_notices_read', { p_ids: ids ?? null });
  listeners.forEach((l) => l({ source: 'local', newActivity: [] }));
}

// ---------------------------------------------------------------- delete / restore records (v2.4.24)
export async function deleteRecord(kind: DeletedKind, ref: string, note: string): Promise<void> {
  await act('api_record_delete', { p_kind: kind, p_ref: ref, p_note: note });
}
export async function restoreRecord(kind: DeletedKind, ref: string): Promise<void> {
  await act('api_record_restore', { p_kind: kind, p_ref: ref });
}

// ---------------------------------------------------------------- recruitment (v2.4.31)
export async function recruitList(): Promise<Candidate[]> {
  return (await act('api_recruit_list', {})) as Candidate[];
}
export async function recruitSave(c: Partial<Candidate> & Record<string, unknown>): Promise<Candidate> {
  return (await act('api_recruit_save', { p_input: c })) as Candidate;
}
export async function recruitImport(rows: Record<string, string>[]): Promise<{ added: number; skipped: number; failed: { row: number; name: string; error: string }[] }> {
  return (await act('api_recruit_import', { p_rows: rows })) as { added: number; skipped: number; failed: { row: number; name: string; error: string }[] };
}
export async function recruitDelete(id: string): Promise<void> {
  await act('api_recruit_delete', { p_id: id });
}

// ---------------------------------------------------------------- trainees (v2.4.22)
/** v2.4.28: restore a trainee's posting — HO HRM at once; General HO users ask HO HRM. */
export async function askUndo(requestId: string, note: string): Promise<ActResult> {
  return (await act('api_request_undo_ask', { p_id: requestId, p_note: note })) as ActResult;
}
export async function postTrainee(i: PostingInput): Promise<ActResult> {
  return (await act('api_trainee_posting', { p_input: i })) as ActResult;
}
export async function extendTraining(i: ExtendInput): Promise<ActResult> {
  return (await act('api_trainee_extend', { p_input: i })) as ActResult;
}

// ---------------------------------------------------------------- confirmations & files (v2.3)
export async function startConfirmation(ref: string): Promise<ActResult> {
  return (await act('api_confirm_start', { p_ref: ref })) as ActResult;
}
const MAX_FILE = 5 * 1024 * 1024;
function toB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export async function uploadFile(requestId: string, kind: FileRec['kind'], file: File): Promise<FileRec> {
  if (!/\.(xlsx|xls|xlsm)$/i.test(file.name)) throw new StoreError('Only Excel files (.xlsx, .xls, .xlsm) can be uploaded.');
  if (file.size > MAX_FILE) throw new StoreError('The file is larger than 5 MB.');
  const b64 = toB64(await file.arrayBuffer());
  return (await act('api_file_upload', { p_request_id: requestId, p_kind: kind, p_name: file.name, p_b64: b64 })) as FileRec;
}
export async function downloadFile(id: string): Promise<{ name: string; mime: string; blob: Blob }> {
  const r = await withToken<{ name: string; mime: string; b64: string }>('api_file_get', { p_id: id });
  const bin = atob(r.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { name: r.name, mime: r.mime, blob: new Blob([bytes], { type: r.mime }) };
}
export async function deleteFile(id: string): Promise<void> {
  await act('api_file_delete', { p_id: id });
}

// ---------------------------------------------------------------- admin
export async function listUsers(): Promise<UserRow[]> {
  return withToken<UserRow[]>('api_list_users');
}
export async function saveManualUser(i: ManualUserInput): Promise<void> {
  await act('api_save_manual_user', { p_input: i });
}
export async function updateLogin(userId: string, change: { isActive?: boolean; password?: string | null; roleOverride?: Role | null }): Promise<string | void> {
  const r = await act('api_update_login', { p_user_id: userId, p_change: change });
  return (r as string | null) ?? undefined;
}
export async function loginList(): Promise<LoginListRow[]> {
  return withToken<LoginListRow[]>('api_login_list');
}
export async function addArea(regionId: string, name: string): Promise<void> {
  await act('api_add_area', { p_region_id: regionId, p_name: name });
}
export async function addBranch(areaId: string, name: string): Promise<void> {
  await act('api_add_branch', { p_area_id: areaId, p_name: name });
}
export async function setSamity(refs: string[], value: '' | 'Yes' | 'No'): Promise<number> {
  return (await act('api_set_samity', { p_refs: refs, p_value: value })) as number;
}
export async function setOfficeContact(officeId: string, email: string, phone: string): Promise<void> {
  await act('api_set_office_contact', { p_office_id: officeId, p_email: email, p_phone: phone });
}
export async function setOfficeCode(officeId: string, code: string): Promise<void> {
  await act('api_set_office_code', { p_office_id: officeId, p_code: code });
}
export async function renameOffice(officeId: string, name: string): Promise<void> {
  await act('api_rename_office', { p_office_id: officeId, p_name: name });
}
export async function setOfficeActive(officeId: string, active: boolean): Promise<void> {
  await act('api_set_office_active', { p_office_id: officeId, p_active: active });
}
export async function moveBranch(officeId: string, areaId: string): Promise<void> {
  await act('api_move_branch', { p_office_id: officeId, p_area_id: areaId });
}
export async function saveDesignations(list: Designation[]): Promise<void> {
  await act('api_save_designations', { p_list: list });
}
export async function renameDesignation(level: Designation['level'], from: string, to: string): Promise<void> {
  await act('api_rename_designation', { p_level: level, p_from: from, p_to: to });
}
export async function saveSettings(next: Settings): Promise<void> {
  await act('api_save_settings', { p_settings: next });
}

export async function commitImport(plan: ImportPlan, mode: 'replace' | 'merge', addUnknownDesignations: boolean): Promise<ImportResult> {
  const d = await load();
  let designations: Designation[] | null = null;
  if (addUnknownDesignations && plan.unknownDesignations.length) {
    designations = [...d.designations];
    plan.unknownDesignations.forEach((u) => {
      if (!designations!.some((x) => x.level === u.level && x.name === u.designation)) {
        const order = Math.max(-1, ...designations!.filter((x) => x.level === u.level).map((x) => x.order)) + 1;
        designations!.push({ name: u.designation, level: u.level, order, retired: false, abbr: guessAbbr(u.designation) });
      }
    });
  }
  await withToken('api_import_begin', { p_mode: mode, p_regions: plan.regions, p_areas: plan.areas, p_offices: plan.offices, p_designations: designations });
  let added = 0, skipped = 0;
  for (let i = 0; i < plan.staff.length; i += 1000) {
    const r = await withToken<{ added: number; skipped: number }>('api_import_staff', { p_mode: mode, p_rows: plan.staff.slice(i, i + 1000) });
    added += r.added;
    skipped += r.skipped;
  }
  const fin = await withToken<{ logins: number }>('api_import_finish', {
    p_note: `${mode === 'replace' ? 'Replaced all roster data' : 'Merged'} from ${plan.files.length > 2 ? `${plan.files.length} files (${plan.sourceKind})` : plan.files.join(', ')}: ` +
      `${plan.offices.length} offices, ${added} staff added${skipped ? `, ${skipped} skipped (Staff ID already active)` : ''}`,
  });
  await changed();
  return { offices: plan.offices.length, staffAdded: added, staffSkipped: skipped, loginsCreated: fin.logins };
}

export async function exportBackup(): Promise<string> {
  return JSON.stringify(await withToken('api_backup'));
}
export async function restoreBackup(): Promise<void> {
  throw new StoreError('The online version keeps its own backups in Supabase. Restore from there.');
}
export async function resetDemo(): Promise<void> {
  throw new StoreError('There is no demo data in the online version.');
}
export async function demoLogins(): Promise<{ role: string; username: string; password: string; who: string }[]> {
  return [];
}
