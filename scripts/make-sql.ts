// Builds the two SQL files from supabase/schema.sql:
//   supabase/setup.sql       new database: everything + starting data (designation lists, settings, Admin and HO logins)
//   supabase/update-2.3.sql  existing database (v2.0 – v2.2): adds the new columns/tables, then reloads all functions. Data stays.
// No real passwords go in these files (the repository is public): HO logins are added with a separate script given to HO HRM.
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

${reload}

select 'PMUK Staff Tracker database is ready. Sign in as admin, then import the roster file.' as result;
`;
writeFileSync('supabase/setup.sql', schema + seed);

const update = `-- =====================================================================================================
-- PMUK Staff Tracker — database update to v2.3 (keeps all data). Works on a v2.0, v2.1 or v2.2 database.
-- Supabase → SQL Editor → New query → paste everything → Run. Safe to run more than once.
-- v2.1: HO Users, password records for the login list.
-- v2.2: requests with validation (new hires, transfers, resignations, removals), notifications, undo.
-- v2.2.1: restoring someone whose resignation/removal went through a request marks that request Undone.
-- v2.3: HO admin roles (hiring / transfer / resign / confirmation), new validation chains, probation and confirmations,
--       confirmation forms (Excel upload), leave validation, read/unread notifications.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------- new columns & tables
alter table app.users drop constraint if exists users_role_check;
alter table app.users add constraint users_role_check check (role in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA', 'Staff'));
alter table app.users add column if not exists pw_copy bytea;
alter table app.users add column if not exists pw_changed_at timestamptz;
alter table app.users add column if not exists ho_roles text[] not null default '{}';
alter table app.staff add column if not exists employment text not null default 'Permanent';
alter table app.staff add column if not exists probation_months int;
alter table app.staff add column if not exists probation_end date;
alter table app.staff add column if not exists confirmed_on date;
alter table app.staff drop constraint if exists staff_employment_check;
alter table app.staff add constraint staff_employment_check check (employment in ('Permanent', 'Probation'));

alter table app.transfers add column if not exists undone_at timestamptz;
alter table app.transfers add column if not exists undone_by text;
create table if not exists app.requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('HIRE', 'TRANSFER', 'RESIGN', 'REMOVE')),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled', 'Undone')),
  staff_ref uuid, staff_id text not null, name text not null, designation text not null default '', program text not null default '',
  office_id text not null, to_office_id text,
  payload jsonb not null default '{}', steps jsonb not null default '[]',
  created_by_user text, created_by text not null, created_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, decision_note text not null default '',
  result_ref text, undone_by text, undone_at timestamptz
);
create index if not exists requests_status_idx on app.requests (status);
create index if not exists requests_staff_ref_idx on app.requests (staff_ref);
alter table app.requests drop constraint if exists requests_kind_check;
alter table app.requests add constraint requests_kind_check check (kind in ('HIRE', 'TRANSFER', 'RESIGN', 'REMOVE', 'LEAVE', 'CONFIRM'));
create table if not exists app.files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null, staff_ref uuid,
  kind text not null check (kind in ('BLANK', 'FILLED')),
  name text not null, mime text not null default '', size int not null default 0, data bytea not null,
  uploaded_by text not null, uploaded_by_user text, uploaded_at timestamptz not null default now()
);
create index if not exists files_request_idx on app.files (request_id);
create table if not exists app.notices (
  id bigserial primary key, created_at timestamptz not null default now(),
  request_id uuid, text text not null,
  user_id text, role text, scope_id text
);
create index if not exists notices_created_idx on app.notices (created_at desc);
create table if not exists app.notice_reads (user_id text not null, notice_id bigint not null, primary key (user_id, notice_id));
do $$
declare t text;
begin
  foreach t in array array['requests', 'notices', 'files'] loop
    if not exists (select 1 from pg_trigger where tgname = 'bump' and tgrelid = ('app.' || t)::regclass) then
      execute format('create trigger bump after insert or update or delete on app.%I for each statement execute function app._bump()', t);
    end if;
  end loop;
end $$;
-- resignations recorded with v2.1 become requests (kept as they were: only HO HRM validates the waiting ones)
do $$ begin
  if to_regclass('app.resignations') is not null then
    execute $m$
      insert into app.requests (id, kind, status, staff_ref, staff_id, name, designation, program, office_id, payload, steps,
        created_by, created_at, decided_by, decided_at, decision_note, result_ref)
      select r.id, 'RESIGN', case r.status when 'Pending' then 'Pending' when 'Validated' then 'Approved' else 'Cancelled' end,
        r.staff_ref, r.staff_id, r.name, r.designation, r.program, r.office_id,
        jsonb_build_object('reason', r.reason, 'appliedOn', r.applied_on, 'effectiveOn', r.effective_on),
        jsonb_build_array(jsonb_build_object('role', 'Admin', 'scope', null, 'label', 'HO HRM', 'missing', false,
          'status', case r.status when 'Pending' then 'Waiting' when 'Validated' then 'Approved' else 'Superseded' end,
          'by', r.decided_by, 'at', r.decided_at, 'note', r.decision_note)),
        r.created_by, r.created_at, r.decided_by, r.decided_at, r.decision_note,
        case when r.status = 'Validated' then r.staff_ref::text end
      from app.resignations r where not exists (select 1 from app.requests q where q.id = r.id)
    $m$;
  end if;
end $$;
${pwkey}

${code}

${reload}

select 'Update to v2.3 done' as result;
`;
writeFileSync('supabase/update-2.3.sql', update);
console.log('supabase/setup.sql', (schema.length + seed.length) / 1024 | 0, 'KB; supabase/update-2.3.sql', update.length / 1024 | 0, 'KB');
