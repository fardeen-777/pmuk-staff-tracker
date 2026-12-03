// Builds supabase/setup.sql = schema.sql + starting data (designation lists, settings, the admin login).
//   npx tsx scripts/make-sql.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultDesignations } from '../src/data/designations';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const schema = readFileSync('supabase/schema.sql', 'utf8');
const seed = `
-- ---------------------------------------------------------------------------------------- starting data
insert into app.meta values ('version', '0');
insert into app.meta values ('designations', ${q(JSON.stringify(defaultDesignations()))}::jsonb);
insert into app.meta values ('settings', '{"staleDays":30,"forcePasswordChange":false}'::jsonb);
-- HO Admin login. The app makes you choose a new password at the first sign-in.
insert into app.users (id, username, password_hash, full_name, role, must_change) values ('u-admin', 'admin', app.hash('Admin@2026'), 'Fardeen Ahmed', 'Admin', true);

-- make the Supabase API see the new functions and settings straight away
notify pgrst, 'reload schema';
notify pgrst, 'reload config';

select 'PMUK Staff Tracker database is ready. Sign in as admin, then import the MF Field Staff Status file.' as result;
`;
writeFileSync('supabase/setup.sql', schema + seed);
console.log('supabase/setup.sql', (schema.length + seed.length) / 1024 | 0, 'KB');
