// Data model. Phase 2 Postgres tables use the same shapes.

/**
 * Admin = HO HRM (everything). HO = HO User: every office, all roster work incl. transfers and opening offices, but no
 * Admin pages (users, passwords, import, settings), no activity log and no resignation validation.
 * RM / AM / BM = roster editors for their Region / Area / Branch (add, edit, remove, leave, resignations; no transfers).
 * HRA = HR&Admin (transfers only, within their Region or everywhere when no Region is set).
 * Staff = everyone else: on the roster, but cannot sign in.
 */
export type Role = 'Admin' | 'HO' | 'RM' | 'AM' | 'BM' | 'HRA' | 'Staff';
export type OfficeType = 'Region Office' | 'Area Office' | 'Branch';
/** v2.4: "Common" is gone — staff without a tag have ''. Only some designations carry PME / PMF. */
export type Program = 'PME' | 'PMF' | 'UNITED' | ''; // v2.4.8: UNITED counts with PMF
export type DesignationLevel = 'Region' | 'Area' | 'Branch';
export type StaffStatus = 'Active' | 'Removed';
/** Resignations go through the Resign button and set the reason "Resigned". Remove is mostly for "Added by mistake". */
export type RemoveReason = 'Added by mistake' | 'Terminated' | 'Dismissed' | 'Suspended' | 'Retired' | 'Contract Ended' | 'Death' | 'Absconded' | 'Other'; // v2.4.9: HR's Inactive Types
export type ResignStatus = 'Pending' | 'Validated' | 'Withdrawn';
export type LeaveType = 'Maternity' | 'Sick' | 'Without Pay' | 'With Pay' | 'Earned (Annual)' | 'Casual' | 'Study' | 'Other'; // v2.4.9: HR's roster lists
export type LeaveCategory = 'Sick' | 'Family' | 'Accidental' | 'Personal' | 'Study' | 'Other'; // the leave reason
export type ActionType =
  | 'ADD' | 'EDIT' | 'REMOVE' | 'RESTORE' | 'TRANSFER' | 'LEAVE' | 'REVIEWED'
  | 'LOGIN' | 'USER_ADMIN' | 'IMPORT' | 'OFFICE_ADMIN' | 'SETTINGS' | 'RESIGN' | 'PASSWORD' | 'REQUEST' | 'CONFIRM' | 'FILE';
/** HO admin categories (v2.3), ticked per HO User in Admin → Users. */
export type HoRole = 'HIRING' | 'TRANSFER' | 'RESIGN' | 'CONFIRM' | 'DELETE';
export const HO_ROLE_LABEL: Record<HoRole, string> = { HIRING: 'Hiring admin', TRANSFER: 'Transfer admin', RESIGN: 'Resign admin', CONFIRM: 'Confirmation admin', DELETE: 'Can delete records' };
/** The four admin categories (a General HO user has all four). DELETE (v2.4.24) is separate. */
export const ADMIN_HO_ROLES: HoRole[] = ['HIRING', 'TRANSFER', 'RESIGN', 'CONFIRM'];
/** v2.4.19: an HO user with all four admin roles is a "General HO user". */
export const isGeneralHo = (r?: HoRole[] | null) => ADMIN_HO_ROLES.every((k) => (r ?? []).includes(k));
export const hoRolesLabel = (r?: HoRole[] | null, sep = ' · ') => isGeneralHo(r) ? ['General HO user', ...((r ?? []).includes('DELETE') ? [HO_ROLE_LABEL.DELETE] : [])].join(sep) : (Object.keys(HO_ROLE_LABEL) as HoRole[]).filter((k) => (r ?? []).includes(k)).map((x) => HO_ROLE_LABEL[x]).join(sep);
/** v2.4.24: Admin, and HO users with the DELETE role, may delete (hide) and restore records. */
export const canDeleteRecords = (me: { role: string; hoRoles?: HoRole[] }) => me.role === 'Admin' || (me.role === 'HO' && !!me.hoRoles?.includes('DELETE'));
export type DeletedKind = 'REQUEST' | 'TRANSFER' | 'LEAVE' | 'LEAVER';
export interface DeletedRec { kind: DeletedKind; ref: string; at: string; by: string; note: string }
export type Employment = 'Permanent' | 'Probation' | 'Trainee' | 'Contractual';

export interface Region { id: string; name: string; division?: string }
export interface Area { id: string; name: string; regionId: string }

export interface Office {
  id: string;
  name: string;
  type: OfficeType;
  regionId: string;
  areaId: string | null;
  lastUpdatedOn: string | null; // ISO timestamp
  lastUpdatedBy: string | null;
  lastReviewedOn: string | null;
  lastReviewedBy: string | null;
  isActive: boolean;
  code?: string; // v2.4.7 branch code (roster download)
  email?: string; // v2.4.17 branch contact
  phone?: string;
}

export interface Staff {
  id: string; // uuid — stays the same across transfers
  staffId: string; // TEXT — never a number
  name: string;
  designation: string;
  program: Program | '';
  remarks: string;
  officeId: string; // current office
  dob: string | null; // yyyy-mm-dd, used for the default password
  joinedOn: string | null; // yyyy-mm-dd from the source file, when known
  status: StaffStatus;
  employment?: Employment; // v2.3; missing = Permanent
  probationMonths?: number | null; // 3 or 6
  probationEnd?: string | null; // yyyy-mm-dd: joining date + probation months
  confirmedOn?: string | null;
  gender?: '' | 'Male' | 'Female'; // v2.4.7 roster details
  district?: string; // home district
  traineeId?: string;
  prevStaffId?: string; // the Staff ID before the last change
  trainingStart?: string | null; // v2.4.8
  trainingEnd?: string | null;
  contractEnd?: string | null;
  samity?: '' | 'Yes' | 'No'; // set by Admin / HO only
  removedReason: string | null;
  removedNote: string | null;
  removedOn: string | null; // effective date, yyyy-mm-dd
  removedBy: string | null;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

/** One row per transfer. The staff record itself just moves to the new office. */
export interface Transfer {
  id: string;
  staffRef: string;
  staffId: string;
  name: string;
  program: Program | '';
  fromOfficeId: string;
  fromOfficeName: string;
  fromAreaId: string | null;
  fromRegionId: string;
  fromDesignation: string;
  toOfficeId: string;
  toOfficeName: string;
  toAreaId: string | null;
  toRegionId: string;
  toDesignation: string;
  effectiveDate: string; // yyyy-mm-dd
  orderRef: string; // office order / memo number
  note: string;
  createdAt: string;
  createdBy: string;
  createdByRole: Role;
  undoneAt?: string | null; // HO HRM put the person back
  undoneBy?: string | null;
}

export interface Leave {
  id: string;
  staffRef: string;
  staffId: string;
  name: string;
  designation: string;
  program: Program | '';
  officeId: string; // office at the time the leave was recorded
  officeName: string;
  areaId: string | null;
  regionId: string;
  from: string; // yyyy-mm-dd
  to: string; // yyyy-mm-dd, inclusive
  type: LeaveType;
  category: LeaveCategory;
  note: string;
  cancelled: boolean;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

// ---------------------------------------------------------------- requests (v2.2)
export type RequestKind = 'HIRE' | 'TRANSFER' | 'RESIGN' | 'REMOVE' | 'LEAVE' | 'CONFIRM' | 'STAFFID' | 'REJOIN' | 'POSTING' | 'EXTEND' | 'UNDO';
/** v2.4.6: removal reason used for a temporary resignation (the person can rejoin). */
export const TEMP_RESIGNED = 'Temporarily resigned';
export const SUSPENDED = 'Suspended';
/** v2.4.9: people who can come back (Rejoin): temporarily resigned or suspended. */
export const isOnHold = (s: { removedReason?: string | null }) => s.removedReason === TEMP_RESIGNED || s.removedReason === SUSPENDED;
/** A step's role: a login role, or an HO admin category (HO_HIRING, HO_TRANSFER, HO_RESIGN, HO_CONFIRM). */
export type StepRole = Role | `HO_${HoRole}`;
/** Scheduled (v2.4.3): validated, waits for its effective date. */
export type RequestStatus = 'Pending' | 'Scheduled' | 'Approved' | 'Rejected' | 'Cancelled' | 'Undone';
export type StepStatus = 'Waiting' | 'Approved' | 'Rejected' | 'Superseded';
/** One validation a request needs: from whoever holds `role` at `scope` (BM → office, AM → area, RM / HR&Admin → region). */
export interface RequestStep {
  role: StepRole;
  scope: string | null;
  label: string;
  status: StepStatus;
  missing?: boolean; // nobody holds this role there (e.g. a branch without a BM)
  by?: string;
  byUser?: string;
  at?: string;
  note?: string;
  auto?: boolean; // the starter covers this step themselves
}
/** New hire, transfer, resignation or removal waiting for validation (or finished). HO HRM's own actions are recorded as approved requests. */
export interface StaffRequest {
  id: string;
  kind: RequestKind;
  status: RequestStatus;
  staffRef: string | null; // null for a new hire until it is validated
  staffId: string;
  name: string;
  designation: string;
  program: Program | '';
  officeId: string;
  officeName: string;
  toOfficeId: string | null;
  toOfficeName: string | null;
  payload: Record<string, string | null | undefined>;
  steps: RequestStep[];
  createdBy: string;
  createdByUser: string | null;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  resultRef: string | null;
  undoneBy: string | null;
  undoneAt: string | null;
}
/** v2.4 feature switches. */
export type Feature = 'LEAVE' | 'TRANSFER' | 'RESIGN' | 'HIRE' | 'REMOVE' | 'EDIT' | 'REMARKS' | 'REVIEW' | 'FORM';
export const FEATURES: { id: Feature; name: string; hint: string }[] = [
  { id: 'LEAVE', name: 'Leave', hint: 'Record leave' },
  { id: 'TRANSFER', name: 'Transfer', hint: 'Start transfers' },
  { id: 'RESIGN', name: 'Resign', hint: 'Start resignations' },
  { id: 'HIRE', name: 'New hire', hint: 'Add new staff and trainees' },
  { id: 'REMOVE', name: 'Delete', hint: 'Remove someone (added by mistake, terminated…)' },
  { id: 'EDIT', name: 'Edit details', hint: 'Change name, ID, designation, dates' },
  { id: 'REMARKS', name: 'Edit remarks', hint: 'Change the remark only' },
  { id: 'REVIEW', name: 'Mark as reviewed', hint: '"No changes" button' },
  { id: 'FORM', name: 'Upload filled confirmation form', hint: 'Send back the evaluation form' },
];
export type SwitchRole = 'BM' | 'AM' | 'RM' | 'HRA' | 'HO';
export const SWITCH_ROLES: SwitchRole[] = ['BM', 'AM', 'RM', 'HRA', 'HO'];
export interface PermRow { feature: Feature; role: SwitchRole; regionId: string; enabled: boolean }
export interface OfficeComment { id: string; officeId: string; body: string; authorUser: string; author: string; authorRole: string; createdAt: string; editedAt: string | null }

/** A file on a confirmation: BLANK = form sent by the Confirmation admin, FILLED = sent back by the BM. */
export interface FileRec {
  id: string;
  requestId: string;
  staffRef: string | null;
  kind: 'BLANK' | 'FILLED';
  name: string;
  size: number;
  uploadedBy: string;
  uploadedByUser: string | null;
  uploadedAt: string;
}
export interface Notice {
  id: number;
  createdAt: string;
  requestId: string | null;
  text: string;
  read: boolean;
}

/** A resignation application (browser mode only; the database keeps them as requests). */
export interface Resignation {
  id: string;
  staffRef: string;
  staffId: string;
  name: string;
  designation: string;
  program: Program | '';
  officeId: string; // office when applied
  officeName: string;
  areaId: string | null;
  regionId: string;
  reason: string;
  appliedOn: string; // yyyy-mm-dd, the date of the application
  status: ResignStatus;
  effectiveOn: string | null; // yyyy-mm-dd, set on validation (the person leaves the roster from this date)
  decidedBy: string | null; // who validated or withdrew it
  decidedAt: string | null;
  decisionNote: string;
  createdAt: string;
  createdBy: string;
}

/**
 * A login. Staff accounts (staffRef set) take their role and scope from the person's current designation and
 * office, so they follow transfers and stop working when the person is removed. Manual accounts (staffRef null)
 * carry their own role and scope (e.g. the HO Admin, an HO HR&Admin officer).
 */
export interface User {
  id: string;
  username: string; // Staff ID for staff accounts
  password: string; // Phase 1 only — prototype, not secure
  passwordIsDefault: boolean;
  passwordChangedAt?: string | null; // when the person last chose their own password
  fullName: string;
  staffRef: string | null;
  role: Role | null; // manual accounts: the role. Staff accounts: an override, or null to follow the designation
  regionId: string | null; // manual accounts only
  areaId: string | null;
  officeId: string | null;
  isActive: boolean;
  hoRoles?: HoRole[];
}

/** The signed-in person, with role and scope worked out. */
export interface Actor {
  userId: string;
  username: string;
  fullName: string;
  role: Role;
  regionId: string | null;
  areaId: string | null;
  officeId: string | null;
  staffRef: string | null;
  passwordIsDefault: boolean;
  hoRoles?: HoRole[]; // HO Users only
}

export interface Change { field: string; from: string; to: string }

export interface Activity {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  role: Role;
  actorOffice: string;
  action: ActionType;
  officeId: string | null;
  officeName: string | null;
  regionId: string | null;
  areaId: string | null;
  toOfficeId: string | null; // transfers
  toOfficeName: string | null;
  toRegionId: string | null;
  toAreaId: string | null;
  staffRef: string | null;
  staffName: string | null;
  staffId: string | null;
  summary: string | null;
  changes: Change[];
  note: string | null;
  linkId: string | null;
  readByAdmin: boolean;
}

export interface Designation { name: string; level: DesignationLevel; order: number; retired: boolean; abbr: string; needsProgram?: boolean }

export interface Settings {
  staleDays: number;
  forcePasswordChange: boolean; // ask users still on the default password to change it after signing in
}

export const OFFICE_LEVEL: Record<OfficeType, DesignationLevel> = {
  'Region Office': 'Region',
  'Area Office': 'Area',
  Branch: 'Branch',
};

export const PROGRAMS: Program[] = ['PME', 'PMF', 'UNITED'];
export const REMOVE_REASONS: RemoveReason[] = ['Added by mistake', 'Terminated', 'Dismissed', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other'];
export const LEAVE_TYPES: LeaveType[] = ['Maternity', 'Sick', 'Without Pay', 'With Pay', 'Earned (Annual)', 'Casual', 'Study', 'Other'];
export const LEAVE_CATEGORIES: LeaveCategory[] = ['Sick', 'Family', 'Accidental', 'Personal', 'Study', 'Other'];

export const ROLE_LABEL: Record<Role, string> = {
  Admin: 'Admin (HO HRM)',
  HO: 'HO User',
  RM: 'Regional Manager',
  AM: 'Area Manager',
  BM: 'Branch Manager',
  HRA: 'HR&Admin',
  Staff: 'No login',
};

/** v2.4.31 Recruitment — a candidate profile (fields of the CM-1 / ABM (Loan) exam result sheet). */
export interface Candidate {
  id: string; regionId: string; post: string; examVenue: string; examDate: string | null; examSerial: string;
  name: string; fatherName: string; education: string; dob: string | null; ageText: string;
  homeDistrict: string; homeUpazila: string; expCurrent: string; expPrevious: string; cmTenure: string;
  mobile: string; examFee: number | null; marksWritten: number | null; marksViva: number | null; marksPhysical: number | null;
  remarks: string; note: string; status: string; createdAt: string; createdBy: string; updatedAt: string; updatedBy: string;
}
export const RECRUIT_POSTS = ['Community Manager-1', 'Assistant Branch Manager (Loan)'];
/** Recruitment: HO HRM, the Hiring admin, HR&Admin (own Region). */
export const canRecruit = (me: { role: string; hoRoles?: HoRole[] }) => me.role === 'Admin' || me.role === 'HRA' || (me.role === 'HO' && !!me.hoRoles?.includes('HIRING'));
