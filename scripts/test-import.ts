// Runs the importer on real files from the command line.
//   npm run test:import -- path/to/*_Region_Staff_Tracker_*.xlsx
//   npm run test:import -- path/to/MF_Field_Staff_Status_Oct_26.xlsx
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { buildImportPlan, readWorkbook } from '../src/data/importer';
import { defaultDesignations } from '../src/data/designations';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Pass one or more .xlsx files');
  process.exit(1);
}
const inputs = files.map((f) => {
  const buf = readFileSync(f);
  return readWorkbook(basename(f), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
});
const plan = buildImportPlan(inputs, defaultDesignations());
const sum = (k: 'staff' | 'pme' | 'pmf' | 'common' | 'noProgram') => plan.perRegion.reduce((a, r) => a + r[k], 0);
console.log('Source:', plan.sourceKind);
console.log('Regions', plan.regions.length, 'Areas', plan.areas.length, 'Offices', plan.offices.length, plan.officeTypeCounts);
console.log('Staff', plan.staff.length, 'PME', sum('pme'), 'PMF', sum('pmf'), 'Common', sum('common'), 'No program', sum('noProgram'));
console.table(plan.perRegion);
console.log('Unknown designations', plan.unknownDesignations);
console.log('Duplicate IDs', plan.duplicateIds);
console.log('Padded IDs', plan.paddedIds.length, plan.paddedIds.slice(0, 3));
console.log('Legacy IDs', plan.legacyIds);
console.log('Missing designation', plan.missingDesignation, 'Skipped rows', plan.skippedRows);
console.log('Warnings', plan.warnings);
console.log('Missing DOB', plan.missingDob);
console.log('Hierarchy', plan.hierarchyNotes);
