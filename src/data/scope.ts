import type { Actor, Designation, Feature, HoRole, Office, OfficeType, PermRow, Role, Staff, StepRole, User } from './types';
import { abbrFor } from './designations';

// Who may see and do what. Used by the store (enforcement, like Phase 2 row-level security) and by the UI.
// The database (supabase/schema.sql) has the final say; these mirror it so buttons only show when they will work.
//
//   Admin (HO HRM)  everything, always (Permissions switches never apply to Admin)
//   HO User         every office; starts the same requests as HR&Admin (new hires only as Hiring admin)
//   RM / AM / BM    own Region Office / Area Office / Branch; what they may start depends on Permissions (v2.4)
//   HRA             own Region (or all); starts everything there, validates the Region's requests
//   Staff           cannot sign in (field staff are on the roster but have no login)
//
// v2.4 switches (Admin → Permissions): LEAVE TRANSFER RESIGN HIRE REMOVE EDIT REMARKS REVIEW FORM per role and Region.
// Off = the button goes and that person's validation step drops out of the chain.

/** Role a staff login gets from the person's designation and office type. */
export function roleForStaff(designation: string, officeType: OfficeType): Role {
  const d = designation.toLowerCase();
  if (officeType === 'Region Office' && d.includes('regional manager')) return 'RM';
  if (officeType === 'Region Office' && d.includes('(hr&admin)')) return 'HRA';
  if (officeType === 'Area Office' && d.includes('area manager')) return 'AM';
  if (officeType === 'Branch' && d === 'branch manager') return 'BM';
  return 'Staff';
}

/** Works out role and scope for a login. Null when the login can't be used (inactive, person removed, office gone). */
export function actorFor(u: User, staffById: Map<string, Staff>, officeById: Map<string, Office>): Actor | null {
  if (!u.isActive) return null;
  const base = { userId: u.id, username: u.username, fullName: u.fullName, passwordIsDefault: u.passwordIsDefault };
  if (!u.staffRef) {
    if (!u.role) return null;
    return { ...base, role: u.role, regionId: u.regionId, areaId: u.areaId, officeId: u.officeId, staffRef: null, hoRoles: u.role === 'HO' ? u.hoRoles ?? [] : [] };
  }
  const s = staffById.get(u.staffRef);
  if (!s || s.status !== 'Active') return null;
  const o = officeById.get(s.officeId);
  if (!o) return null;
  const role = u.role ?? roleForStaff(s.designation, o.type);
  if (role === 'Staff') return null; // only Admin, RM, AM, BM, HR&Admin (and people Admin gives a role) sign in
  return {
    ...base,
    fullName: s.name,
    role,
    regionId: role === 'Admin' || role === 'HO' ? null : o.regionId,
    areaId: role === 'Admin' || role === 'HO' || role === 'RM' || role === 'HRA' ? null : o.areaId,
    officeId: role === 'BM' ? o.id : null,
    staffRef: s.id,
  };
}

export function canViewOffice(a: Actor, o: Office): boolean {
  switch (a.role) {
    case 'Admin':
    case 'HO':
      return true;
    case 'HRA':
      return !a.regionId || o.regionId === a.regionId;
    case 'RM':
      return o.regionId === a.regionId;
    case 'AM':
      return o.areaId !== null && o.areaId === a.areaId;
    case 'BM':
      return o.id === a.officeId;
    case 'Staff':
      return false;
  }
}

// ---------------------------------------------------------------- feature switches (v2.4), same rules as app.role_on
let PERM_ROWS: PermRow[] = [];
export function setPermRows(rows: PermRow[]) { PERM_ROWS = rows; }
/** Is this role switched on for this feature in this Region? Region setting, then the all-Regions one, then on. */
export function roleOn(role: string, feature: Feature, regionId: string | null | undefined, rows: PermRow[] = PERM_ROWS): boolean {
  if (role === 'Admin') return true;
  const reg = regionId ? rows.find((p) => p.feature === feature && p.role === role && p.regionId === regionId) : undefined;
  if (reg) return reg.enabled;
  const all = rows.find((p) => p.feature === feature && p.role === role && p.regionId === '');
  return all ? all.enabled : true;
}
export const perm = (a: Actor, feature: Feature, o: Office) => a.role === 'Admin' || roleOn(a.role, feature, o.regionId);

const EDITORS: Role[] = ['Admin', 'HO', 'RM', 'AM', 'BM', 'HRA'];
const TRANSFERRERS: Role[] = ['Admin', 'HO', 'HRA'];

export const canEditRoster = (a: Actor, o: Office, f: Feature = 'EDIT') => o.isActive && EDITORS.includes(a.role) && canViewOffice(a, o) && perm(a, f, o);
export const canEditRemarks = (a: Actor, o: Office) => canEditRoster(a, o, 'REMARKS');
export const canReview = (a: Actor, o: Office) => canEditRoster(a, o, 'REVIEW');

export const canTransfer = (a: Actor, from: Office, to?: Office) =>
  TRANSFERRERS.includes(a.role) && from.isActive && canViewOffice(a, from) && (!to || (to.isActive && canViewOffice(a, to)));

export const canTransferAny = (a: Actor) => TRANSFERRERS.includes(a.role);
export const canRestore = (a: Actor) => a.role === 'Admin' || a.role === 'RM';
export const isAdmin = (a: Actor) => a.role === 'Admin';
/** Admin and HO Users see every office, the head-office dashboard and summaries. */
export const isHeadOffice = (a: Actor) => a.role === 'Admin' || a.role === 'HO';
/** Opening new Areas and branches. Renaming, moving and deactivating stay with the Admin. */
export const canOpenOffices = isHeadOffice;
export const canValidateResignation = isAdmin;
/** Designations whose holders sign in (BM, AM, RM, HR&Admin): only these need a date of birth on the roster. */
export const signsIn = (designation: string, officeType: OfficeType) => roleForStaff(designation, officeType) !== 'Staff';

// ---------------------------------------------------------------- default passwords

/** dd mm yy of a yyyy-mm-dd date, no separators: 1994-12-01 → 011294 */
export function ddmmyy(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  return `${d}${m}${y.slice(2)}`;
}

export type PasswordSource = 'Date of birth' | 'Joining date (no date of birth)' | 'Staff ID (no dates)';

/** <designation code>@<ddmmyy of date of birth>, e.g. cm@011294. Falls back to the joining date, then the Staff ID. */
export function defaultPassword(s: Pick<Staff, 'designation' | 'dob' | 'joinedOn' | 'staffId'>, designations: Designation[]): { password: string; source: PasswordSource } {
  const code = abbrFor(s.designation, designations);
  if (s.dob) return { password: `${code}@${ddmmyy(s.dob)}`, source: 'Date of birth' };
  if (s.joinedOn) return { password: `${code}@${ddmmyy(s.joinedOn)}`, source: 'Joining date (no date of birth)' };
  return { password: `${code}@${s.staffId.replace(/\D/g, '').slice(-6).padStart(6, '0')}`, source: 'Staff ID (no dates)' };
}

/**
 * Login records for staff. Every staff record gets one, but only people whose designation gives a manager role
 * (or whom Admin gives a role) can use it. Keeping a record for everyone means a newly promoted or transferred BM,
 * AM, RM or HR&Admin can sign in straight away. Duplicate Staff IDs get "-2", "-3" … so every username is unique.
 */
export function buildStaffUsers(staff: Staff[], designations: Designation[], taken: Set<string>): User[] {
  const out: User[] = [];
  for (const s of staff) {
    let username = s.staffId;
    for (let i = 2; taken.has(username.toLowerCase()); i++) username = `${s.staffId}-${i}`;
    taken.add(username.toLowerCase());
    out.push({
      id: 'u-' + s.id,
      username,
      password: defaultPassword(s, designations).password,
      passwordIsDefault: true,
      fullName: s.name,
      staffRef: s.id,
      role: null,
      regionId: null,
      areaId: null,
      officeId: null,
      isActive: true,
    });
  }
  return out;
}

// ---------------------------------------------------------------- requests (v2.3), same rules as supabase/schema.sql
export const hasHoRole = (a: Actor, r: HoRole) => a.role === 'HO' && (a.hoRoles ?? []).includes(r);
/** Does this validation step belong to me? (BM → my branch, AM → my Area, RM / HR&Admin → my Region, HO_x → HO admin category.) */
export function stepIsMine(a: Actor, st: { role: StepRole; scope: string | null }): boolean {
  if (st.role.startsWith('HO_')) return hasHoRole(a, st.role.slice(3) as HoRole);
  if (a.role !== st.role) return false;
  switch (st.role) {
    case 'BM': return a.officeId === st.scope;
    case 'AM': return a.areaId === st.scope;
    case 'RM': return a.regionId === st.scope;
    case 'HRA': return a.regionId === null || a.regionId === st.scope;
    default: return true;
  }
}
const STARTERS: Role[] = ['Admin', 'HO', 'RM', 'AM', 'BM', 'HRA'];
/** Removals: anyone who signs in, in offices they can see. Only HO HRM's go straight through. */
export const canStartRoster = (a: Actor, o: Office) => o.isActive && STARTERS.includes(a.role) && canViewOffice(a, o) && perm(a, 'REMOVE', o);
/** Transfers, resignations, new hires and leave: the BM (own branch), AM (own Area Office's staff), RM (own Region Office's
    staff), HR&Admin (own Region) and HO HRM. A BM's, AM's or RM's resignation: HR&Admin, the Resign admin or HO HRM. */
export function canStart(a: Actor, o: Office, kind: 'TRANSFER' | 'RESIGN' | 'HIRE' | 'LEAVE', target: Role = 'Staff'): boolean {
  if (!o.isActive) return false;
  if (a.role === 'Admin') return true;
  if (!perm(a, kind, o)) return false;
  if (a.role === 'HO') return kind !== 'HIRE' || hasHoRole(a, 'HIRING');
  if (kind === 'RESIGN' && (target === 'BM' || target === 'AM' || target === 'RM')) return a.role === 'HRA' && canViewOffice(a, o);
  switch (a.role) {
    case 'HRA': return canViewOffice(a, o);
    case 'BM': return o.type === 'Branch' && o.id === a.officeId;
    case 'AM': return o.type === 'Area Office' && o.areaId === a.areaId;
    case 'RM': return o.type === 'Region Office' && o.regionId === a.regionId;
    default: return false;
  }
}
export const canStartTransfer = (a: Actor, o: Office, s?: Staff) => (!s || s.id !== a.staffRef) && canStart(a, o, 'TRANSFER');
export const canStartResign = (a: Actor, o: Office, s: Staff) => s.id !== a.staffRef && canStart(a, o, 'RESIGN', roleForStaff(s.designation, o.type));
export const canStartHire = (a: Actor, o: Office) => canStart(a, o, 'HIRE');
export const canStartLeave = (a: Actor, o: Office) => canStart(a, o, 'LEAVE');
/** Leave goes straight through for HR&Admin and HO HRM; a BM's / AM's / RM's waits for HR&Admin. */
export const leaveIsDirect = (a: Actor) => a.role === 'Admin' || a.role === 'HRA';
/** The Probations tab: HO HRM, the Hiring admin and the Confirmation admin. */
export const canSeeProbations = (a: Actor) => a.role === 'Admin' || hasHoRole(a, 'HIRING') || hasHoRole(a, 'CONFIRM');
export const isConfirmAdmin = (a: Actor) => a.role === 'Admin' || hasHoRole(a, 'CONFIRM');
/** v2.4: who may write in an office's comment box: HO HRM, the office's head, HR&Admin of the Region. */
export function canComment(a: Actor, o: Office): boolean {
  if (a.role === 'Admin') return true;
  if (a.role === 'HRA') return a.regionId === null || a.regionId === o.regionId;
  if (o.type === 'Branch') return a.role === 'BM' && a.officeId === o.id;
  if (o.type === 'Area Office') return a.role === 'AM' && a.areaId === o.areaId;
  return a.role === 'RM' && a.regionId === o.regionId;
}
