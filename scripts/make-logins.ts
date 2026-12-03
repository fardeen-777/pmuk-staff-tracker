// Builds the staff login list from the MF Field Staff Status file with the app's own rules, as JSON.
//   npx tsx scripts/make-logins.ts path/to/MF_Field_Staff_Status_Oct_26.xlsx > logins.json
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { buildImportPlan, readWorkbook } from '../src/data/importer';
import { defaultDesignations, abbrFor } from '../src/data/designations';
import { buildStaffUsers, defaultPassword, roleForStaff } from '../src/data/scope';
import type { Staff } from '../src/data/types';
import { ROLE_LABEL } from '../src/data/types';

const f = process.argv[2];
const buf = readFileSync(f);
const des = defaultDesignations();
const plan = buildImportPlan([readWorkbook(basename(f), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))], des);
const off = new Map(plan.offices.map((o) => [o.id, o]));
const area = new Map(plan.areas.map((a) => [a.id, a.name]));
const reg = new Map(plan.regions.map((r) => [r.id, r.name]));
const staff: Staff[] = plan.staff.map((p, i) => ({
  id: String(i), staffId: p.staffId, name: p.name, designation: p.designation, program: p.program, remarks: '', officeId: p.officeId,
  dob: p.dob, joinedOn: p.joinedOn, status: 'Active', removedReason: null, removedNote: null, removedOn: null, removedBy: null,
  createdAt: '', createdBy: '', updatedAt: '', updatedBy: '',
}));
const users = buildStaffUsers(staff, des, new Set(['admin']));
const dupIds = new Set(plan.duplicateIds.map((d) => d.staffId));
const rows = staff.map((s, i) => {
  const o = off.get(s.officeId)!;
  const role = roleForStaff(s.designation, o.type);
  return {
    region: reg.get(o.regionId), area: o.areaId ? area.get(o.areaId) : '', office: o.name, officeType: o.type,
    login: users[i].username, name: s.name, designation: s.designation, program: s.program, role: ROLE_LABEL[role], roleKey: role,
    code: abbrFor(s.designation, des), dob: s.dob, joinedOn: s.joinedOn,
    password: users[i].password, source: defaultPassword(s, des).source,
    note: dupIds.has(s.staffId) ? `Staff ID ${s.staffId} belongs to two people in the file; this person's login is ${users[i].username}` : '',
  };
});
const map = plan.offices.map((o) => {
  const st = staff.filter((s) => s.officeId === o.id);
  const head = (d: (x: string) => boolean) => st.filter((s) => d(s.designation)).map((s) => `${s.name} (${s.staffId})`).join('; ');
  return {
    region: reg.get(o.regionId), area: o.areaId ? area.get(o.areaId) : '', office: o.name, type: o.type, staff: st.length,
    pme: st.filter((s) => s.program === 'PME').length, pmf: st.filter((s) => s.program === 'PMF').length, common: st.filter((s) => s.program === 'Common').length,
    manager: o.type === 'Branch' ? head((d) => d === 'Branch Manager') : o.type === 'Area Office' ? head((d) => d.includes('Area Manager')) : head((d) => d.includes('Regional Manager')),
    hra: o.type === 'Region Office' ? head((d) => d.includes('(HR&Admin)')) : '',
  };
});
const codes = des.map((d) => ({ level: d.level, designation: d.name, code: d.abbr, role: ROLE_LABEL[roleForStaff(d.name, d.level === 'Region' ? 'Region Office' : d.level === 'Area' ? 'Area Office' : 'Branch')] }));
process.stdout.write(JSON.stringify({ rows, map, codes, notes: plan.hierarchyNotes }));
