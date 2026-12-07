import type { Designation, DesignationLevel, Program } from './types';

// §4.3 — default lists, in seniority order. Admin can add, rename, reorder or retire them.
export const DEFAULT_DESIGNATIONS: Record<DesignationLevel, string[]> = {
  Region: [
    'Assistant Director & Regional Manager',
    'Assistant Director (Recovery)',
    'Senior Manager (Finance & Accounts)',
    'Manager (Finance & Accounts)',
    'Senior Manager (HR&Admin)',
    'Manager (HR&Admin)',
    'Assistant Manager (HR&Admin)',
    'Senior Manager (Audit)',
    'Manager (Audit)',
    'Senior Manager (Monitoring)',
    'Manager (Monitoring) (BSRM)',
    'Manager (Legal)',
    'Branch Manager',
    'Driver',
    'Speed boat Driver',
    'Office Assistant',
    'Security Guard',
    'Trainee',
  ],
  Area: ['Senior Manager & Area Manager', 'Office Assistant', 'Trainee'],
  Branch: [
    'Branch Manager',
    'Assistant Branch Manager (Accounts)',
    'Assistant Branch Manager (Acc) Inc. CM-1',
    'Assistant Branch Manager (Loan)',
    'Assistant Branch Manager (Loan) (Recovery)',
    'Community Manager-1',
    'Community Manager-1 (Recovery)',
    'Community Manager-2',
    'Community Manager-2 (Recovery)',
    'Recovery Officer (BM)',
    'Technical Assistant-2',
    'Office Assistant',
    'Trainee',
  ],
};

/** v2.4: designations that carry a PME / PMF tag (Admin → Designations can change this). Everyone else: no tag. */
export const NEEDS_PROGRAM = new Set([
  'Branch Manager', 'Senior Manager & Area Manager', 'Assistant Director & Regional Manager', 'Assistant Director (Recovery)',
  'Assistant Branch Manager (Loan)', 'Assistant Branch Manager (Loan) (Recovery)', 'Community Manager-1', 'Community Manager-1 (Recovery)',
  'Community Manager-2', 'Community Manager-2 (Recovery)', 'Recovery Officer (BM)',
]);
export const TRAINEE = 'Trainee';
export const isTrainee = (s: string | { designation: string }) => (typeof s === 'string' ? s : s.designation) === TRAINEE;
/** Does this designation carry PME / PMF? The designation list's tick box wins; the defaults above otherwise. */
export function needsProgram(designation: string, list: Designation[]): boolean {
  const d = list.find((x) => x.name === designation && x.needsProgram !== undefined);
  return d ? !!d.needsProgram : NEEDS_PROGRAM.has(designation);
}

/**
 * Short code used in the default password (<code>@<ddmmyy of date of birth>), e.g. cm@011294.
 * Admin can change these in Admin → Designations.
 */
export const DEFAULT_ABBR: Record<string, string> = {
  'Assistant Director & Regional Manager': 'rm',
  'Assistant Director (Recovery)': 'adr',
  'Senior Manager (Finance & Accounts)': 'smfa',
  'Manager (Finance & Accounts)': 'mfa',
  'Senior Manager (HR&Admin)': 'smhra',
  'Manager (HR&Admin)': 'mhra',
  'Assistant Manager (HR&Admin)': 'amhra',
  'Senior Manager (Audit)': 'smaudit',
  'Manager (Audit)': 'maudit',
  'Senior Manager (Monitoring)': 'smmon',
  'Manager (Monitoring) (BSRM)': 'bsrm',
  'Manager (Legal)': 'legal',
  'Branch Manager': 'bm',
  Driver: 'driver',
  'Speed boat Driver': 'driver',
  'Office Assistant': 'oa',
  'Security Guard': 'sg',
  'Senior Manager & Area Manager': 'am',
  'Assistant Branch Manager (Accounts)': 'abma',
  'Assistant Branch Manager (Acc) Inc. CM-1': 'abma',
  'Assistant Branch Manager (Loan)': 'abml',
  'Assistant Branch Manager (Loan) (Recovery)': 'abml',
  'Community Manager-1': 'cm',
  'Community Manager-1 (Recovery)': 'cm',
  'Community Manager-2': 'cm',
  'Community Manager-2 (Recovery)': 'cm',
  'Recovery Officer (BM)': 'ro',
  'Technical Assistant-2': 'ta',
  Trainee: 'trainee',
};

/** Fallback code for a designation that has none: initials of its words, lower case. */
export function guessAbbr(name: string): string {
  const w = name.replace(/[()&.,-]/g, ' ').split(/\s+/).filter((x) => /^[A-Za-z]/.test(x));
  return w.map((x) => x[0].toLowerCase()).join('').slice(0, 6) || 'staff';
}

export function defaultDesignations(): Designation[] {
  const out: Designation[] = [];
  (Object.keys(DEFAULT_DESIGNATIONS) as DesignationLevel[]).forEach((level) =>
    DEFAULT_DESIGNATIONS[level].forEach((name, i) => out.push({ name, level, order: i, retired: false, abbr: DEFAULT_ABBR[name] ?? guessAbbr(name), needsProgram: NEEDS_PROGRAM.has(name) })),
  );
  return out;
}

export function abbrFor(designation: string, list: Designation[]): string {
  return list.find((d) => d.name === designation && d.abbr)?.abbr ?? DEFAULT_ABBR[designation] ?? guessAbbr(designation);
}

/** Seniority order across all levels, used by the Designation Summary. */
export const GLOBAL_ORDER = [
  'Assistant Director & Regional Manager',
  'Assistant Director (Recovery)',
  'Senior Manager & Area Manager',
  ...DEFAULT_DESIGNATIONS.Region.slice(2),
  ...DEFAULT_DESIGNATIONS.Branch,
];

/**
 * §7.2 program inference when the source designation carries no PME/PMF tag (v2.4: no "Common" any more):
 * RM, AM, BM, ABM (Loan), CM-1, CM-2 and Recovery roles → PMF; everything else → no tag.
 */
export function inferProgram(designation: string): Program {
  return NEEDS_PROGRAM.has(designation) || /regional manager|area manager|recovery/i.test(designation) ? 'PMF' : '';
}

/** Split "Community Manager-1 (PME)" / "Community Manager-1 PMF" into designation + program. */
export function splitProgramTag(raw: string): { designation: string; program: Program | null } {
  let s = raw.replace(/\s+/g, ' ').trim().replace(/Recovary/gi, 'Recovery');
  const m = s.match(/^(.*?)[\s-]*[([]?\s*(PME|PMF)\s*[)\]]?$/i);
  if (m && m[1].trim()) {
    s = m[1].trim();
    return { designation: s, program: m[2].toUpperCase() as Program };
  }
  return { designation: s, program: null };
}

/** Light normalisation so near-matches from source files map onto the list ("HR & Admin" → "HR&Admin"). */
export function canonicalDesignation(raw: string, known: string[]): string {
  const key = (x: string) => x.toLowerCase().replace(/[\s.]+/g, '').replace(/&/g, 'and');
  const k = key(raw);
  return known.find((n) => key(n) === k) ?? raw;
}
