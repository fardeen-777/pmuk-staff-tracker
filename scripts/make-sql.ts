// Builds the two SQL files from supabase/schema.sql:
//   supabase/setup.sql       new database: everything + starting data (designation lists, settings, Admin and HO logins)
//   supabase/update-2.1.sql  existing database: adds the new columns/tables, then reloads all functions. Data stays.
//   npx tsx scripts/make-sql.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultDesignations } from '../src/data/designations';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const schema = readFileSync('supabase/schema.sql', 'utf8');
const start = schema.indexOf('-- ===================================================================================== CODE (re-runnable)');
const end = schema.indexOf('-- ===================================================================================== END CODE');
if (start < 0 || end < 0) throw new Error('CODE markers missing in schema.sql');
const code = schema.slice(start, end);

const pwkey = `insert into app.meta values ('pwkey', to_jsonb(encode(extensions.gen_random_bytes(24), 'hex'))) on conflict (key) do nothing;`;
const hoUser = `-- HO User (v2.1): Lamisha Noor
insert into app.users (id, username, password_hash, full_name, role, pw_copy)
select 'u-lamisha', 'lamisha', app.hash('LNR@2026'), 'Lamisha Noor', 'HO', app.pw_seal('LNR@2026')
where not exists (select 1 from app.users where lower(username) = 'lamisha');`;
const reload = `-- make the Supabase API see the new functions and settings straight away
notify pgrst, 'reload schema';
notify pgrst, 'reload config';`;

const seed = `
-- ---------------------------------------------------------------------------------------- starting data
insert into app.meta values ('version', '0');
insert into app.meta values ('designations', ${q(JSON.stringify(defaultDesignations()))}::jsonb);
insert into app.meta values ('settings', '{"staleDays":30,"forcePasswordChange":false}'::jsonb);
${pwkey}
-- HO Admin login. The app makes you choose a new password at the first sign-in.
insert into app.users (id, username, password_hash, full_name, role, must_change, pw_copy)
values ('u-admin', 'admin', app.hash('Admin@2026'), 'Fardeen Ahmed', 'Admin', true, app.pw_seal('Admin@2026'));
${hoUser}

${reload}

select 'PMUK Staff Tracker database is ready. Sign in as admin, then import the roster file.' as result;
`;
writeFileSync('supabase/setup.sql', schema + seed);

const update = `-- =====================================================================================================
-- PMUK Staff Tracker — database update to v2.1 (keeps all data).
-- Supabase → SQL Editor → New query → paste everything → Run. Safe to run more than once.
-- Adds: HO Users, resignations (apply → Admin validates), password records for the login list.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------- new columns & tables
alter table app.users drop constraint if exists users_role_check;
alter table app.users add constraint users_role_check check (role in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA', 'Staff'));
alter table app.users add column if not exists pw_copy bytea;
alter table app.users add column if not exists pw_changed_at timestamptz;

create table if not exists app.resignations (
  id uuid primary key default gen_random_uuid(),
  staff_ref uuid not null, staff_id text not null, name text not null, designation text not null, program text not null default '',
  office_id text not null, office_name text not null, area_id text, region_id text not null,
  reason text not null, applied_on date not null,
  status text not null default 'Pending' check (status in ('Pending', 'Validated', 'Withdrawn')),
  effective_on date, decided_by text, decided_at timestamptz, decision_note text not null default '',
  created_at timestamptz not null default now(), created_by text not null
);
create index if not exists resignations_staff_ref_idx on app.resignations (staff_ref);
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'bump' and tgrelid = 'app.resignations'::regclass) then
    create trigger bump after insert or update or delete on app.resignations for each statement execute function app._bump();
  end if;
end $$;
${pwkey}

${code}
${hoUser}

${reload}

select 'Update to v2.1 done' as result;
`;
writeFileSync('supabase/update-2.1.sql', update);
console.log('supabase/setup.sql', (schema.length + seed.length) / 1024 | 0, 'KB; supabase/update-2.1.sql', update.length / 1024 | 0, 'KB');
