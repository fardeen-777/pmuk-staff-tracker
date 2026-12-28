// Builds the two SQL files from supabase/schema.sql:
//   supabase/setup.sql       new database: everything + starting data (designation lists, settings, Admin and HO logins)
//   supabase/update-2.4.32.sql  existing database (v2.0 – v2.4.7): adds the new columns/tables, then reloads all functions. Data stays.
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

// v2.4: field managers start with Leave, Transfer, Resign, New hire and Delete switched off (HO HRM turns them on in Permissions)
const permSeed = `insert into app.perms (feature, role, region_id, enabled, updated_by)
select f, r, '', false, 'Setup' from unnest(array['LEAVE', 'TRANSFER', 'RESIGN', 'HIRE', 'REMOVE']) f, unnest(array['BM', 'AM', 'RM']) r
where not exists (select 1 from app.perms);`;
const trainee = (lv: string, n: number) => ({ name: 'Trainee', level: lv, order: n, retired: false, abbr: 'trainee', needsProgram: false });
const seed = `
-- ---------------------------------------------------------------------------------------- starting data
insert into app.meta values ('version', '0');
insert into app.meta values ('designations', ${q(JSON.stringify(defaultDesignations()))}::jsonb);
insert into app.meta values ('settings', '{"staleDays":30,"forcePasswordChange":false}'::jsonb);
${pwkey}
${permSeed}
-- HO Admin login. The app makes you choose a new password at the first sign-in.
insert into app.users (id, username, password_hash, full_name, role, must_change, pw_copy)
values ('u-admin', 'admin', app.hash('Admin@2026'), 'Fardeen Ahmed', 'Admin', true, app.pw_seal('Admin@2026'));

${reload}

select 'PMUK Staff Tracker database is ready. Sign in as admin, then import the roster file.' as result;
`;
writeFileSync('supabase/setup.sql', schema + seed);

const update = `-- =====================================================================================================
-- PMUK Staff Tracker — database update to v2.4.32 (keeps all data). Works on a v2.0 – v2.4.31 database.
-- Supabase → SQL Editor → New query → paste everything → Run. Safe to run more than once.
-- v2.1: HO Users, password records for the login list.
-- v2.2: requests with validation (new hires, transfers, resignations, removals), notifications, undo.
-- v2.2.1: restoring someone whose resignation/removal went through a request marks that request Undone.
-- v2.3: HO admin roles (hiring / transfer / resign / confirmation), new validation chains, probation and confirmations,
--       confirmation forms (Excel upload), leave validation, read/unread notifications.
-- v2.4: Permissions switches, Trainee, no more "Common" tag, PME/PMF per designation, office comment box,
--       application date / effective date on transfers and resignations, undo for leave, records with status.
-- v2.4.3: transfers and resignations dated in the future wait as "Scheduled" and take effect on their date;
--         a Staff ID change by anyone but HO HRM waits for HO HRM's validation.
-- v2.4.6: resignation type (normal / temporary) and reason (personal / financial irregularities / others);
--         temporarily resigned staff can rejoin (same or another office).
-- v2.4.7: roster details (gender, home district, trainee ID, previous Staff ID, Region division, branch code)
--         for the monthly roster download.
-- v2.4.22: trainees — Confirm Posting and Extend training (request kinds POSTING, EXTEND).
-- v2.4.18: trainees can keep a program.
-- v2.4.17: branch email and phone (branch page).
-- v2.4.11: resignation reasons = HR's Inactive Types (On Hold / Suspended are temporary).
-- v2.4.9: leave type / reason use HR's roster lists; removal reasons = HR's Inactive Types (Deceased → Death); Suspended can rejoin.
-- v2.4.8: employment Trainee (real training dates; confirmation opens 15 days before the end) and Contractual (contract end);
--         Permanent date editable; samity tag; program UNITED.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------- new columns & tables
-- drop the old functions first: some use the table row types, which blocks adding columns
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname like 'api\\_%') or (n.nspname = 'app' and p.proname <> '_bump') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;

alter table app.users drop constraint if exists users_role_check;
alter table app.users add constraint users_role_check check (role in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA', 'Staff'));
alter table app.users add column if not exists pw_copy bytea;
alter table app.users add column if not exists pw_changed_at timestamptz;
alter table app.users add column if not exists ho_roles text[] not null default '{}';
alter table app.staff add column if not exists employment text not null default 'Permanent';
alter table app.staff add column if not exists probation_months int;
alter table app.staff add column if not exists probation_end date;
alter table app.staff add column if not exists confirmed_on date;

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
alter table app.requests add constraint requests_kind_check check (kind in ('HIRE', 'TRANSFER', 'RESIGN', 'REMOVE', 'LEAVE', 'CONFIRM', 'STAFFID', 'REJOIN', 'POSTING', 'EXTEND', 'UNDO'));
-- resignations recorded before v2.4.6 had a free-text reason only: they become "Others" with that text as the note
update app.requests set payload = payload || '{"reasonType":"Others","resignType":"Normal"}'::jsonb where kind = 'RESIGN' and not payload ? 'reasonType';
alter table app.requests drop constraint if exists requests_status_check;
alter table app.requests add constraint requests_status_check check (status in ('Pending', 'Scheduled', 'Approved', 'Rejected', 'Cancelled', 'Undone'));
create table if not exists app.files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null, staff_ref uuid,
  kind text not null check (kind in ('BLANK', 'FILLED')),
  name text not null, mime text not null default '', size int not null default 0, data bytea not null,
  uploaded_by text not null, uploaded_by_user text, uploaded_at timestamptz not null default now()
);
create index if not exists files_request_idx on app.files (request_id);
-- v2.4
alter table app.regions add column if not exists division text not null default '';
alter table app.offices add column if not exists code text not null default '';
alter table app.offices add column if not exists email text not null default '';
alter table app.offices add column if not exists phone text not null default '';
alter table app.staff add column if not exists gender text not null default '';
alter table app.staff add column if not exists district text not null default '';
alter table app.staff add column if not exists trainee_id text not null default '';
alter table app.staff add column if not exists prev_staff_id text not null default '';
alter table app.staff add column if not exists training_start date;
alter table app.staff add column if not exists training_end date;
alter table app.staff add column if not exists contract_end date;
alter table app.staff add column if not exists samity text not null default '';
alter table app.staff drop constraint if exists staff_samity_check;
alter table app.staff add constraint staff_samity_check check (samity in ('', 'Yes', 'No'));
alter table app.staff drop constraint if exists staff_employment_check;
alter table app.staff add constraint staff_employment_check check (employment in ('Permanent', 'Probation', 'Trainee', 'Contractual'));
-- v2.4.9: leave type / reason become HR's roster lists (Paid → With Pay, Unpaid → Without Pay; Maternity leave → Maternity; reasons
--         Accident → Accidental, Others → Other, Maternity → Family). Pending / past leave requests are converted the same way.
alter table app.leaves drop constraint if exists leaves_type_check;
alter table app.leaves drop constraint if exists leaves_category_check;
create function app._lv_type(t text, c text) returns text language sql immutable as $$
  select case when c = 'Maternity leave' then 'Maternity' when t = 'Paid' then 'With Pay' when t = 'Unpaid' then 'Without Pay' else t end $$;
create function app._lv_reason(c text) returns text language sql immutable as $$
  select case c when 'Maternity leave' then 'Family' when 'Accident' then 'Accidental' when 'Others' then 'Other' else c end $$;
update app.leaves set type = app._lv_type(type, category), category = app._lv_reason(category) where type in ('Paid', 'Unpaid');
update app.requests set payload = payload || jsonb_build_object('type', app._lv_type(payload->>'type', payload->>'category'), 'category', app._lv_reason(payload->>'category'))
  where kind = 'LEAVE' and payload->>'type' in ('Paid', 'Unpaid');
update app.requests set payload = jsonb_set(payload, '{prev}', (payload->'prev') || jsonb_build_object('type', app._lv_type(payload->'prev'->>'type', payload->'prev'->>'category'),
    'category', app._lv_reason(payload->'prev'->>'category')))
  where kind = 'LEAVE' and payload->'prev'->>'type' in ('Paid', 'Unpaid');
drop function app._lv_type(text, text);
drop function app._lv_reason(text);
alter table app.leaves add constraint leaves_type_check check (type in ('Maternity', 'Sick', 'Without Pay', 'With Pay', 'Earned (Annual)', 'Casual', 'Study', 'Other'));
alter table app.leaves add constraint leaves_category_check check (category in ('Sick', 'Family', 'Accidental', 'Personal', 'Study', 'Other'));
update app.staff set removed_reason = 'Death' where removed_reason = 'Deceased';

-- v2.4.8: trainees were kept on "probation"; their probation end becomes the training end
update app.staff set employment = 'Trainee', training_start = coalesce(training_start, joined_on), training_end = coalesce(training_end, probation_end),
  probation_months = null, probation_end = null where designation = 'Trainee' and employment = 'Probation';
update app.requests set payload = payload || '{"training": true}'::jsonb where kind = 'CONFIRM' and designation = 'Trainee' and not payload ? 'training';
alter table app.staff drop constraint if exists staff_gender_check;
alter table app.staff add constraint staff_gender_check check (gender in ('', 'Male', 'Female'));
alter table app.staff drop constraint if exists staff_program_check;
update app.staff set program = '' where program not in ('', 'PME', 'PMF', 'UNITED');
alter table app.staff add constraint staff_program_check check (program in ('', 'PME', 'PMF', 'UNITED'));
create table if not exists app.perms (
  feature text not null, role text not null, region_id text not null default '', enabled boolean not null,
  updated_by text, updated_at timestamptz not null default now(),
  primary key (feature, role, region_id)
);
${permSeed}
create table if not exists app.office_comments (
  id uuid primary key default gen_random_uuid(),
  office_id text not null, body text not null,
  author_user text not null, author_label text not null, author_role text not null,
  created_at timestamptz not null default now(), edited_at timestamptz, deleted boolean not null default false
);
create index if not exists office_comments_office_idx on app.office_comments (office_id);
create table if not exists app.comment_seen (user_id text not null, office_id text not null, seen_at timestamptz not null default now(), primary key (user_id, office_id));
-- v2.4.31: Recruitment — candidate profiles (phase 1: profiles only; phase 2 will add actions and appointment letters)
create table if not exists app.candidates (
  id uuid primary key default gen_random_uuid(),
  region_id text not null,
  post text not null default 'Community Manager-1',
  exam_venue text not null default '', exam_date date, exam_serial text not null default '',
  name text not null, father_name text not null default '',
  education text not null default '',
  dob date, age_text text not null default '',
  home_district text not null default '', home_upazila text not null default '',
  exp_current text not null default '', exp_previous text not null default '', cm_tenure text not null default '',
  mobile text not null default '', exam_fee numeric,
  marks_written numeric check (marks_written between 0 and 50), marks_viva numeric check (marks_viva between 0 and 40),
  marks_physical numeric check (marks_physical between 0 and 10),
  remarks text not null default '', note text not null default '',
  status text not null default 'Profile',
  created_at timestamptz not null default now(), created_by text not null default '', created_by_user text,
  updated_at timestamptz not null default now(), updated_by text not null default ''
);
create index if not exists candidates_region on app.candidates (region_id);
-- v2.4.24: records hidden by Admin / HO users with the DELETE role (recoverable). kind: REQUEST, TRANSFER, LEAVE, LEAVER (a person on the Resignations / Removed list)
create table if not exists app.deleted_records (
  kind text not null check (kind in ('REQUEST', 'TRANSFER', 'LEAVE', 'LEAVER')), ref text not null,
  deleted_at timestamptz not null default now(), deleted_by text not null, deleted_by_user text, note text not null default '',
  primary key (kind, ref)
);
-- Trainee on every designation list, and the PME / PMF tick per designation
update app.meta set value = value || coalesce((select jsonb_agg(t) from jsonb_array_elements(${q(JSON.stringify(['Region', 'Area', 'Branch'].map((l) => trainee(l, 99))))}::jsonb) t
    where not exists (select 1 from jsonb_array_elements(app.meta.value) x where x->>'name' = 'Trainee' and x->>'level' = t->>'level')), '[]'::jsonb)
  where key = 'designations';
update app.meta set value = (select jsonb_agg(case when x ? 'needsProgram' then x else x || jsonb_build_object('needsProgram',
    x->>'name' in ('Branch Manager', 'Senior Manager & Area Manager', 'Assistant Director & Regional Manager', 'Assistant Director (Recovery)',
      'Assistant Branch Manager (Loan)', 'Assistant Branch Manager (Loan) (Recovery)', 'Community Manager-1', 'Community Manager-1 (Recovery)',
      'Community Manager-2', 'Community Manager-2 (Recovery)', 'Recovery Officer (BM)')) end) from jsonb_array_elements(value) x)
  where key = 'designations';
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
  foreach t in array array['requests', 'notices', 'files', 'perms', 'office_comments', 'deleted_records', 'candidates'] loop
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

select 'Update to v2.4.22 done' as result;
`;
writeFileSync('supabase/update-2.4.32.sql', update);
console.log('supabase/setup.sql', (schema.length + seed.length) / 1024 | 0, 'KB; supabase/update-2.4.32.sql', update.length / 1024 | 0, 'KB');
