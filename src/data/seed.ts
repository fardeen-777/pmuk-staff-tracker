// §7.1 built-in demo seed: Barishal Region, Region Office, 2 Areas with Area Offices, 6 branches.
// Names and Staff IDs are invented (IDs start with 09 so they never clash with real ones).

import type { Activity, Area, Leave, Office, Program, Region, Staff, Transfer, User } from './types';
import { areaKey, officeKey, regionKey, uuid } from '../lib/util';
import { buildStaffUsers } from './scope';
import { defaultDesignations } from './designations';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const MALE = ['Rafiqul', 'Mahbubur', 'Anisur', 'Shahidul', 'Kamal', 'Habibur', 'Mizanur', 'Sohel', 'Rezaul', 'Tanvir', 'Jahangir', 'Nazmul', 'Shafiqul', 'Masud', 'Arif', 'Ruhul', 'Selim', 'Faruk', 'Imran', 'Sajjad', 'Delwar', 'Mostafa', 'Abdul Kader', 'Monir'];
const FEMALE = ['Nasrin', 'Shahnaz', 'Rokeya', 'Taslima', 'Farzana', 'Sharmin', 'Nusrat', 'Rupa', 'Moushumi', 'Shirin', 'Sabina', 'Laboni', 'Jesmin', 'Kohinoor', 'Papia', 'Tania'];
const SUR = ['Islam', 'Rahman', 'Hossain', 'Ahmed', 'Uddin', 'Alam', 'Haque', 'Mollah', 'Sarker', 'Talukder', 'Howlader', 'Sikder', 'Khan', 'Mia', 'Bepari', 'Akter', 'Begum', 'Das', 'Mondal', 'Biswas'];

export interface SeedData {
  regions: Region[];
  areas: Area[];
  offices: Office[];
  staff: Staff[];
  users: User[];
  activity: Activity[];
  transfers: Transfer[];
  leaves: Leave[];
}

export function buildDemoSeed(): SeedData {
  const r = rng(20261123);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  let serial = 1101;
  const used = new Set<string>();
  const person = () => {
    for (;;) {
      const female = r() < 0.38;
      const first = pick(female ? FEMALE : MALE);
      const last = female ? pick(['Akter', 'Begum', 'Khatun', 'Sultana', 'Parvin', 'Das', 'Rani']) : pick(SUR.filter((s) => s !== 'Akter' && s !== 'Begum'));
      const name = (female ? '' : r() < 0.6 ? 'Md. ' : '') + `${first} ${last}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  };
  const id = (minYear: number) => {
    const yy = minYear + Math.floor(r() * (2026 - minYear + 1));
    const mm = yy === 2026 ? 1 + Math.floor(r() * 10) : 1 + Math.floor(r() * 12);
    return `09${String(serial++).padStart(4, '0')}${String(mm).padStart(2, '0')}${String(yy % 100).padStart(2, '0')}`;
  };

  const now = new Date().toISOString();
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

  const region: Region = { id: regionKey('Barishal Region'), name: 'Barishal Region' };
  const areaNames = ['Barishal Area', 'Gournadi Area'];
  const areas: Area[] = areaNames.map((n) => ({ id: areaKey(region.id, n), name: n, regionId: region.id }));
  const mkOffice = (type: Office['type'], name: string, areaId: string | null): Office => ({
    id: officeKey(type, region.id, areaId, name),
    name, type, regionId: region.id, areaId,
    lastUpdatedOn: null, lastUpdatedBy: null, lastReviewedOn: null, lastReviewedBy: null, isActive: true,
  });

  const ro = mkOffice('Region Office', 'Barishal Region Office', null);
  const aos = areas.map((a) => mkOffice('Area Office', `${a.name} Office`, a.id));
  const branchSpec: [string, string][] = [
    ['Barishal Area', 'Barishal Sadar Branch'],
    ['Barishal Area', 'Hizla Branch'],
    ['Barishal Area', 'Muladi Branch'],
    ['Gournadi Area', 'Agailjhara Branch'],
    ['Gournadi Area', 'Gournadi Branch'],
    ['Gournadi Area', 'Wazirpur Branch'],
  ];
  const branches = branchSpec.map(([a, n]) => mkOffice('Branch', n, areaKey(region.id, a)));
  const offices = [ro, ...aos, ...branches];

  const staff: Staff[] = [];
  const dob = () => {
    const y = 1972 + Math.floor(r() * 30), m = 1 + Math.floor(r() * 12), d = 1 + Math.floor(r() * 28);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  const add = (officeId: string, designation: string, program: Program, minYear = 2010, remarks = '', staffId?: string) =>
    staff.push({
      id: uuid(), staffId: staffId ?? id(minYear), name: person(), designation, program, remarks, officeId,
      dob: dob(), joinedOn: null,
      status: 'Active', removedReason: null, removedNote: null, removedOn: null, removedBy: null,
      createdAt: now, createdBy: 'Demo seed', updatedAt: now, updatedBy: 'Demo seed',
    });

  // Region Office — every Region designation at least once
  ([
    ['Assistant Director & Regional Manager', 'PMF', 2004],
    ['Assistant Director & Regional Manager', 'PME', 2006],
    ['Assistant Director (Recovery)', 'PMF', 2008],
    ['Senior Manager (Finance & Accounts)', 'Common', 2007],
    ['Manager (Finance & Accounts)', 'Common', 2014],
    ['Senior Manager (HR&Admin)', 'Common', 2009],
    ['Manager (HR&Admin)', 'Common', 2016],
    ['Assistant Manager (HR&Admin)', 'Common', 2020],
    ['Senior Manager (Audit)', 'Common', 2010],
    ['Manager (Audit)', 'Common', 2024],
    ['Manager (Audit)', 'Common', 2025],
    ['Senior Manager (Monitoring)', 'Common', 2012],
    ['Manager (Monitoring) (BSRM)', 'Common', 2024],
    ['Manager (Legal)', 'Common', 2018],
    ['Branch Manager', 'PMF', 2011],
    ['Driver', 'Common', 2012],
    ['Speed boat Driver', 'Common', 2019],
    ['Office Assistant', 'Common', 2010],
    ['Security Guard', 'Common', 2021],
  ] as [string, Program, number][]).forEach(([d, p, y]) => add(ro.id, d, p, y));
  // one legacy-format ID (accepted with a warning)
  add(ro.id, 'Driver', 'Common', 2005, '', '1150/10406');

  aos.forEach((ao) => {
    add(ao.id, 'Senior Manager & Area Manager', 'PME', 2006);
    add(ao.id, 'Senior Manager & Area Manager', 'PMF', 2005);
    add(ao.id, 'Office Assistant', 'Common', 2013);
  });

  const branchRoster: [string, Program][][] = [
    // Barishal Sadar — 14
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Accounts)', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Assistant Branch Manager (Loan)', 'PMF'], ['Assistant Branch Manager (Loan) (Recovery)', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PME'], ['Community Manager-1 (Recovery)', 'PMF'], ['Community Manager-2', 'PMF'], ['Community Manager-2 (Recovery)', 'PMF'], ['Recovery Officer (BM)', 'PMF'], ['Technical Assistant-2', 'Common'], ['Office Assistant', 'Common']],
    // Hizla — 10
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Accounts)', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Assistant Branch Manager (Loan)', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PME'], ['Community Manager-2', 'PMF'], ['Community Manager-2', 'PMF'], ['Office Assistant', 'Common']],
    // Muladi — 9
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Acc) Inc. CM-1', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Assistant Branch Manager (Loan) (Recovery)', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1 (Recovery)', 'PMF'], ['Community Manager-2', 'PMF'], ['Office Assistant', 'Common']],
    // Agailjhara — 8
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Accounts)', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PME'], ['Community Manager-2', 'PMF'], ['Office Assistant', 'Common']],
    // Gournadi — 12
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Accounts)', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Assistant Branch Manager (Loan)', 'PMF'], ['Assistant Branch Manager (Loan)', 'PME'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PME'], ['Community Manager-2', 'PMF'], ['Community Manager-2 (Recovery)', 'PMF'], ['Office Assistant', 'Common']],
    // Wazirpur — 9
    [['Branch Manager', 'PMF'], ['Assistant Branch Manager (Acc) Inc. CM-1', 'Common'], ['Assistant Branch Manager (Loan)', 'PME'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PMF'], ['Community Manager-1', 'PME'], ['Community Manager-1 (Recovery)', 'PMF'], ['Community Manager-2', 'PMF'], ['Office Assistant', 'Common']],
  ];
  branches.forEach((b, i) =>
    branchRoster[i].forEach(([d, p]) => add(b.id, d, p, d.startsWith('Community') ? 2018 : d === 'Branch Manager' ? 2008 : 2012)),
  );
  // a few remarks so the column isn't empty
  const inOffice = (o: Office) => staff.filter((x) => x.officeId === o.id);
  inOffice(branches[0])[7].remarks = 'Attached from Muladi Branch';

  // Varied update history so the summaries have something to show
  const bs = branches[0];
  const bmOf = (o: Office) => inOffice(o).find((x) => x.designation === 'Branch Manager')!;
  const amOf = (o: Office) => inOffice(o).find((x) => x.designation === 'Senior Manager & Area Manager')!;
  const rm = inOffice(ro).find((x) => x.designation.startsWith('Assistant Director & Regional'))!;
  const hra = inOffice(ro).find((x) => x.designation === 'Manager (HR&Admin)')!;
  bs.lastUpdatedOn = daysAgo(6); bs.lastUpdatedBy = `${bmOf(bs).name} (BM)`;
  bs.lastReviewedOn = daysAgo(2); bs.lastReviewedBy = `${bmOf(bs).name} (BM)`;
  branches[2].lastUpdatedOn = daysAgo(41); branches[2].lastUpdatedBy = `${amOf(aos[0]).name} (AM)`;
  branches[4].lastReviewedOn = daysAgo(12); branches[4].lastReviewedBy = `${amOf(aos[1]).name} (AM)`;
  ro.lastUpdatedOn = daysAgo(3); ro.lastUpdatedBy = `${rm.name} (RM)`;

  // Login accounts: every staff member (Staff ID + designation code @ ddmmyy of date of birth) plus the HO Admin
  const users: User[] = [
    {
      id: 'u-admin', username: 'admin', password: 'Admin@2026', passwordIsDefault: false, fullName: 'Fardeen Ahmed',
      staffRef: null, role: 'Admin', regionId: null, areaId: null, officeId: null, isActive: true,
    },
    {
      id: 'u-ho-demo', username: 'ho.demo', password: 'HoDemo@2026', passwordIsDefault: false, fullName: 'HO User (demo)',
      staffRef: null, role: 'HO', regionId: null, areaId: null, officeId: null, isActive: true, hoRoles: ['HIRING', 'CONFIRM'],
    },
    ...buildStaffUsers(staff, defaultDesignations(), new Set(['admin', 'ho.demo'])),
  ];

  // Two past transfers (HR&Admin) and some leave, so those pages have history
  const ymd = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const transfers: Transfer[] = [];
  const moveDemo = (who: Staff, to: Office, days: number) => {
    const from = offices.find((o) => o.id === who.officeId)!;
    transfers.push({
      id: uuid(), staffRef: who.id, staffId: who.staffId, name: who.name, program: who.program,
      fromOfficeId: from.id, fromOfficeName: from.name, fromAreaId: from.areaId, fromRegionId: from.regionId, fromDesignation: who.designation,
      toOfficeId: to.id, toOfficeName: to.name, toAreaId: to.areaId, toRegionId: to.regionId, toDesignation: who.designation,
      effectiveDate: ymd(days), orderRef: `PMUK/HRA/BR/${100 + transfers.length}`, note: '', createdAt: daysAgo(days), createdBy: `${hra.name} (HR&Admin)`, createdByRole: 'HRA',
    });
    who.officeId = to.id;
  };
  moveDemo(inOffice(branches[2]).filter((x) => x.designation === 'Community Manager-1')[0], branches[1], 20); // Muladi → Hizla
  moveDemo(inOffice(branches[4]).filter((x) => x.designation === 'Community Manager-1')[0], branches[3], 45); // Gournadi → Agailjhara

  const leaves: Leave[] = [];
  const leaveDemo = (who: Staff, fromDays: number, toDays: number, type: Leave['type'], category: Leave['category'], by: Staff, note = '') => {
    const o = offices.find((x) => x.id === who.officeId)!;
    leaves.push({
      id: uuid(), staffRef: who.id, staffId: who.staffId, name: who.name, designation: who.designation, program: who.program,
      officeId: o.id, officeName: o.name, areaId: o.areaId, regionId: o.regionId,
      from: ymd(fromDays), to: ymd(toDays), type, category, note, cancelled: false,
      createdAt: daysAgo(fromDays + 2), createdBy: `${by.name} (BM)`, updatedAt: daysAgo(fromDays + 2), updatedBy: `${by.name} (BM)`,
    });
  };
  const hz = inOffice(branches[1]);
  leaveDemo(hz.find((x) => x.designation.startsWith('Community') && FEMALE.includes(x.name.split(' ')[0])) ?? hz[5], 40, -80, 'Paid', 'Maternity leave', bmOf(branches[1]));
  leaveDemo(inOffice(bs).filter((x) => x.designation === 'Community Manager-2')[0], 5, -9, 'Paid', 'Accident', bmOf(bs), 'Motorcycle accident on duty');
  leaveDemo(inOffice(branches[4]).filter((x) => x.designation === 'Assistant Branch Manager (Loan)')[0], 120, 90, 'Unpaid', 'Others', bmOf(branches[4]), 'Family matter');

  const activity: Activity[] = [];
  return { regions: [region], areas, offices, staff, users, activity, transfers, leaves };
}
