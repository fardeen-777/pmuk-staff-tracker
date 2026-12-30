-- =====================================================================================================
-- PMUK Staff Tracker — database (Phase 2)
-- Run once in Supabase → SQL Editor → New query → paste everything → Run.
-- Safe to run again: it drops and recreates the app's own objects (ALL TRACKER DATA IS DELETED).
--
-- Design
--   * Tables live in schema "app", which the Supabase API does not expose. The browser can't read or write
--     them directly.
--   * The browser calls only the public "api_*" functions. Each one checks the caller's session and role
--     (same rules as src/data/scope.ts) before reading or changing anything.
--   * Passwords are stored as bcrypt hashes. A staff login with no hash uses the default password
--     (designation code @ date of birth as ddmmyy), worked out from the roster at sign-in.
--   * Plain Postgres + pgcrypto: IT can move it to their own Postgres server (with PostgREST) later.
-- =====================================================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- remove an earlier install (functions first: they live in "public")
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'api\_%' loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop schema if exists app cascade;
create schema app;
revoke all on schema app from public;

-- Give API calls more than Supabase's default 3 seconds (the roster import sends 1,000 rows per call).
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'alter role anon set statement_timeout = ''30s''';
  end if;
end $$;

-- ----------------------------------------------------------------------------------------------- tables
create table app.regions (id text primary key, name text not null, division text not null default '');  -- v2.4.7: division for the roster
create table app.areas (id text primary key, name text not null, region_id text not null references app.regions(id));
create table app.offices (
  id text primary key,
  name text not null,
  type text not null check (type in ('Region Office', 'Area Office', 'Branch')),
  region_id text not null references app.regions(id),
  area_id text references app.areas(id),
  last_updated_on timestamptz, last_updated_by text,
  last_reviewed_on timestamptz, last_reviewed_by text,
  is_active boolean not null default true,
  code text not null default '',  -- v2.4.7: branch code for the roster
  email text not null default '', phone text not null default ''  -- v2.4.17: branch contact (branch page)
);
create table app.staff (
  id uuid primary key default gen_random_uuid(),
  staff_id text not null,
  name text not null,
  designation text not null default '',
  program text not null default '' check (program in ('', 'PME', 'PMF', 'UNITED')),  -- v2.4: "Common" is gone; no tag = ''. v2.4.8: UNITED (counts with PMF)
  remarks text not null default '',
  office_id text not null references app.offices(id),
  dob date, joined_on date,
  status text not null default 'Active' check (status in ('Active', 'Removed')),
  -- v2.3: probation. probation_end = joining date + 3 or 6 months; confirmed_on set when HO HRM confirms.
  employment text not null default 'Permanent' check (employment in ('Permanent', 'Probation', 'Trainee', 'Contractual')),  -- v2.4.8: Trainee, Contractual
  probation_months int, probation_end date, confirmed_on date,
  -- v2.4.7: roster details
  gender text not null default '' check (gender in ('', 'Male', 'Female')), district text not null default '',
  trainee_id text not null default '', prev_staff_id text not null default '',
  -- v2.4.8: real training dates, contract end, samity tag (Admin / HO only)
  training_start date, training_end date, contract_end date,
  samity text not null default '' check (samity in ('', 'Yes', 'No')),
  removed_reason text, removed_note text, removed_on date, removed_by text,
  created_at timestamptz not null default now(), created_by text not null default '',
  updated_at timestamptz not null default now(), updated_by text not null default ''
);
create index on app.staff (office_id);
create index on app.staff (staff_id);

create table app.users (
  id text primary key,
  username text not null,
  password_hash text,                -- null = staff default password
  full_name text not null,
  staff_ref uuid references app.staff(id) on delete cascade,
  role text check (role in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA', 'Staff')),
  region_id text, area_id text, office_id text,
  is_active boolean not null default true,
  must_change boolean not null default false, -- set when Admin gives someone a temporary password
  failed_count int not null default 0,
  locked_until timestamptz,
  pw_copy bytea,                     -- the current password, encrypted, so HO HRM can look it up (login list)
  pw_changed_at timestamptz,         -- when the person last chose their own password
  ho_roles text[] not null default '{}'  -- v2.3, HO Users only: HIRING, TRANSFER, RESIGN, CONFIRM (admin categories)
);
create unique index users_username on app.users (lower(username));
create index on app.users (staff_ref);

create table app.sessions (
  token text primary key,
  user_id text not null references app.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table app.transfers (
  id uuid primary key default gen_random_uuid(),
  staff_ref uuid not null, staff_id text not null, name text not null, program text not null default '',
  from_office_id text not null, from_office_name text not null, from_area_id text, from_region_id text not null, from_designation text not null,
  to_office_id text not null, to_office_name text not null, to_area_id text, to_region_id text not null, to_designation text not null,
  effective_date date not null, order_ref text not null default '', note text not null default '',
  created_at timestamptz not null default now(), created_by text not null, created_by_role text not null,
  undone_at timestamptz, undone_by text
);
create table app.leaves (
  id uuid primary key default gen_random_uuid(),
  staff_ref uuid not null, staff_id text not null, name text not null, designation text not null, program text not null default '',
  office_id text not null, office_name text not null, area_id text, region_id text not null,
  date_from date not null, date_to date not null,
  -- v2.4.9: HR's roster lists. 'type' = Leave Type, 'category' = Leave Reason (column names kept)
  type text not null check (type in ('Maternity', 'Sick', 'Without Pay', 'With Pay', 'Earned (Annual)', 'Casual', 'Study', 'Other')),
  category text not null check (category in ('Sick', 'Family', 'Accidental', 'Personal', 'Study', 'Other')),
  note text not null default '', cancelled boolean not null default false,
  created_at timestamptz not null default now(), created_by text not null,
  updated_at timestamptz not null default now(), updated_by text not null
);
create index on app.leaves (staff_ref);

-- Requests (v2.2): new hires, transfers, resignations and removals wait here until HO HRM validates.
-- steps: who has to validate, e.g. [{role:'HRA', scope:<region id>, label, status:'Waiting'|'Approved'|'Rejected'|'Superseded', by, at, note}]
create table app.requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null constraint requests_kind_check check (kind in ('HIRE', 'TRANSFER', 'RESIGN', 'REMOVE', 'LEAVE', 'CONFIRM', 'STAFFID', 'REJOIN', 'POSTING', 'EXTEND', 'UNDO')),  -- v2.4.22: POSTING, EXTEND (trainees); v2.4.28: UNDO (restore asked by a General HO user)
  -- v2.4.3: Scheduled = validated, waits for its effective date (transfers and resignations dated in the future)
  status text not null default 'Pending' constraint requests_status_check check (status in ('Pending', 'Scheduled', 'Approved', 'Rejected', 'Cancelled', 'Undone')),
  staff_ref uuid, staff_id text not null, name text not null, designation text not null default '', program text not null default '',
  office_id text not null, to_office_id text,
  payload jsonb not null default '{}', steps jsonb not null default '[]',
  created_by_user text, created_by text not null, created_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, decision_note text not null default '',
  result_ref text, undone_by text, undone_at timestamptz
);
create index on app.requests (status);
create index on app.requests (staff_ref);

-- v2.3: files attached to a request (confirmation evaluation forms). BLANK = sent by the Confirmation admin, FILLED = sent back by the BM.
create table app.files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null, staff_ref uuid,
  kind text not null check (kind in ('BLANK', 'FILLED')),
  name text not null, mime text not null default '', size int not null default 0, data bytea not null,
  uploaded_by text not null, uploaded_by_user text, uploaded_at timestamptz not null default now()
);
create index on app.files (request_id);

-- v2.4: feature switches. One row per feature × role, region_id '' = every Region; a Region row overrides it. No row = on.
create table app.perms (
  feature text not null, role text not null, region_id text not null default '', enabled boolean not null,
  updated_by text, updated_at timestamptz not null default now(),
  primary key (feature, role, region_id)
);

-- v2.4: office comment box (running log per office) and who has seen what
create table app.office_comments (
  id uuid primary key default gen_random_uuid(),
  office_id text not null, body text not null,
  author_user text not null, author_label text not null, author_role text not null,
  created_at timestamptz not null default now(), edited_at timestamptz, deleted boolean not null default false
);
create index on app.office_comments (office_id);
create table app.comment_seen (user_id text not null, office_id text not null, seen_at timestamptz not null default now(), primary key (user_id, office_id));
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

-- Notifications ("bell"). Addressed to one login (user_id) or to whoever holds a role at a place
-- (role + scope_id: BM → office, AM → area, RM / HR&Admin → region), so they follow the job, not the person.
create table app.notices (
  id bigserial primary key, created_at timestamptz not null default now(),
  request_id uuid, text text not null,
  user_id text, role text, scope_id text
);
create index on app.notices (created_at desc);
create table app.notice_reads (user_id text not null, notice_id bigint not null, primary key (user_id, notice_id));

create table app.activity (
  id uuid primary key default gen_random_uuid(),
  seq bigserial unique,
  ts timestamptz not null default now(),
  user_id text, user_name text, role text, actor_office text, action text not null,
  office_id text, office_name text, region_id text, area_id text,
  to_office_id text, to_office_name text, to_region_id text, to_area_id text,
  staff_ref uuid, staff_name text, staff_id text, summary text,
  changes jsonb not null default '[]', note text, link_id text,
  read_by_admin boolean not null default false
);
create index on app.activity (ts desc);

create table app.meta (key text primary key, value jsonb not null);

-- data version: bumps on every change, so open pages know to reload
create function app._bump() returns trigger language plpgsql as $$
begin
  update app.meta set value = to_jsonb(coalesce(value::text::bigint, 0) + 1) where key = 'version';
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['regions', 'areas', 'offices', 'staff', 'users', 'transfers', 'leaves', 'requests', 'notices', 'files', 'perms', 'office_comments', 'deleted_records', 'candidates', 'meta'] loop
    if t <> 'meta' then
      execute format('create trigger bump after insert or update or delete on app.%I for each statement execute function app._bump()', t);
    end if;
  end loop;
end $$;

-- ===================================================================================== CODE (re-runnable)
-- Everything from here to "END CODE" is functions only. supabase/update-*.sql re-runs this part on a live
-- database (after dropping the old functions), so updates never touch the data.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname like 'api\_%') or (n.nspname = 'app' and p.proname <> '_bump') loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;
drop type if exists app.actor;

-- ----------------------------------------------------------------------------------------------- helpers
create type app.actor as (
  user_id text, username text, full_name text, role text,
  region_id text, area_id text, office_id text, staff_ref uuid, pw_default boolean, ho_roles text[]
);

create function app.fail(msg text) returns void language plpgsql as $$
begin raise exception using message = msg, errcode = 'P0001'; end $$;

create function app.iso(t timestamptz) returns text language sql immutable as $$
  select case when t is null then null else to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end $$;
create function app.ymd(d date) returns text language sql immutable as $$
  select case when d is null then null else to_char(d, 'YYYY-MM-DD') end $$;
create function app.norm(t text) returns text language sql immutable as $$
  select btrim(regexp_replace(coalesce(t, ''), '\s+', ' ', 'g')) $$;
create function app.slug(t text) returns text language sql immutable as $$
  select btrim(regexp_replace(replace(lower(t), '&', ' and '), '[^a-z0-9]+', '-', 'g'), '-') $$;
create function app.fmt_date(d date) returns text language sql immutable as $$
  select case when d is null then '' else to_char(d, 'FMDD FMMonth YYYY') end $$;

/** Role a staff login gets from the designation and office type (same as roleForStaff in scope.ts). */
create function app.role_for(designation text, office_type text) returns text language sql immutable as $$
  select case
    when office_type = 'Region Office' and lower(designation) like '%regional manager%' then 'RM'
    when office_type = 'Region Office' and lower(designation) like '%(hr&admin)%' then 'HRA'
    when office_type = 'Area Office' and lower(designation) like '%area manager%' then 'AM'
    when office_type = 'Branch' and lower(designation) = 'branch manager' then 'BM'
    else 'Staff' end $$;

create function app.role_short(r text) returns text language sql immutable as $$
  select case r when 'HRA' then 'HR&Admin' else r end $$;
create function app.role_label(r text) returns text language sql immutable as $$
  select case r when 'Admin' then 'Admin (HO HRM)' when 'HO' then 'HO User' when 'RM' then 'Regional Manager' when 'AM' then 'Area Manager'
    when 'BM' then 'Branch Manager' when 'HRA' then 'HR&Admin' when 'Staff' then 'No login' else coalesce(r, 'From designation') end $$;

/** Who a login acts as, or null when it can't sign in. */
create function app.actor_for(u app.users) returns app.actor language plpgsql stable as $$
declare s app.staff; o app.offices; r text;
begin
  if u.id is null or not u.is_active then return null; end if;
  if u.staff_ref is null then
    if u.role is null then return null; end if;
    return row(u.id, u.username, u.full_name, u.role, u.region_id, u.area_id, u.office_id, null, u.must_change,
      case when u.role = 'HO' then u.ho_roles else '{}'::text[] end)::app.actor;
  end if;
  select * into s from app.staff where id = u.staff_ref;
  if s.id is null or s.status <> 'Active' then return null; end if;
  select * into o from app.offices where id = s.office_id;
  r := coalesce(u.role, app.role_for(s.designation, o.type));
  if r = 'Staff' then return null; end if;
  return row(u.id, u.username, s.name, r,
    case when r in ('Admin', 'HO') then null else o.region_id end,
    case when r in ('Admin', 'HO', 'RM', 'HRA') then null else o.area_id end,
    case when r = 'BM' then o.id else null end,
    s.id, u.password_hash is null or u.must_change, '{}'::text[])::app.actor;
end $$;

/** The signed-in person for a session token; stops with "Please sign in again." otherwise. */
create function app.actor(p_token text) returns app.actor language plpgsql stable as $$
declare u app.users; a app.actor;
begin
  select u2.* into u from app.sessions se join app.users u2 on u2.id = se.user_id where se.token = p_token and se.expires_at > now();
  a := app.actor_for(u);
  if a.user_id is null then perform app.fail('Please sign in again.'); end if;
  return a;
end $$;

create function app.require_admin(p_token text) returns app.actor language plpgsql stable as $$
declare a app.actor := app.actor(p_token);
begin
  if a.role <> 'Admin' then perform app.fail('Admin only.'); end if;
  return a;
end $$;

/** Opening new Areas and branches: the Admin and HO Users. */
create function app.require_office_opener(p_token text) returns app.actor language plpgsql stable as $$
declare a app.actor := app.actor(p_token);
begin
  if a.role not in ('Admin', 'HO') then perform app.fail('Only HO HRM and HO Users can open offices.'); end if;
  return a;
end $$;

create function app.can_view(a app.actor, o app.offices) returns boolean language sql immutable as $$
  select case a.role
    when 'Admin' then true
    when 'HO' then true
    when 'HRA' then a.region_id is null or o.region_id = a.region_id
    when 'RM' then o.region_id = a.region_id
    when 'AM' then o.area_id is not null and o.area_id = a.area_id
    when 'BM' then o.id = a.office_id
    else false end $$;
-- ---- feature switches (v2.4) -----------------------------------------------------------------------------------------
-- Features: LEAVE, TRANSFER, RESIGN, HIRE, REMOVE, EDIT, REMARKS, REVIEW, FORM. Roles: BM, AM, RM, HRA, HO. HO HRM: always on.
/** Is this role switched on for this feature in this Region? (Region row, then the all-Regions row, then on.) */
create function app.role_on(p_role text, p_feature text, p_region text) returns boolean language sql stable as $$
  select case when p_role = 'Admin' then true else coalesce(
    (select enabled from app.perms where feature = p_feature and role = p_role and region_id = coalesce(p_region, '') and coalesce(p_region, '') <> ''),
    (select enabled from app.perms where feature = p_feature and role = p_role and region_id = ''),
    true) end $$;
create function app.perm(a app.actor, p_feature text, p_region text) returns boolean language sql stable as $$
  select a.role = 'Admin' or app.role_on(a.role, p_feature, p_region) $$;
create function app.feature_name(f text) returns text language sql immutable as $$
  select case f when 'LEAVE' then 'Leave' when 'TRANSFER' then 'Transfers' when 'RESIGN' then 'Resignations' when 'HIRE' then 'New hires'
    when 'REMOVE' then 'Delete' when 'EDIT' then 'Edit details' when 'REMARKS' then 'Edit remarks' when 'REVIEW' then 'Mark as reviewed'
    when 'FORM' then 'Upload filled confirmation form' else f end $$;
create function app.can_edit(a app.actor, o app.offices, p_feature text default 'EDIT') returns boolean language sql stable as $$
  select o.is_active and a.role in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA') and app.can_view(a, o) and app.perm(a, p_feature, o.region_id) $$;


create function app.can_transfer(a app.actor, f app.offices, t app.offices) returns boolean language sql immutable as $$
  select a.role in ('Admin', 'HO', 'HRA') and f.is_active and app.can_view(a, f) and t.is_active and app.can_view(a, t) $$;

create function app.actor_label(a app.actor) returns text language sql immutable as $$
  select a.full_name || ' (' || app.role_short(a.role) || ')' $$;

/** Office name, with the Region in brackets when the same name exists in another Region. */
create function app.label(o app.offices) returns text language sql stable as $$
  select case when exists (select 1 from app.offices x where lower(x.name) = lower(o.name) and x.region_id <> o.region_id)
    then o.name || ' (' || regexp_replace((select name from app.regions where id = o.region_id), '\s*Region$', '', 'i') || ')'
    else o.name end $$;

create function app.actor_office(a app.actor) returns text language sql stable as $$
  select case
    when a.role in ('Admin', 'HO') then 'Head Office'
    when a.office_id is not null then (select app.label(o) from app.offices o where o.id = a.office_id)
    when a.area_id is not null then (select name from app.areas where id = a.area_id)
    when a.region_id is not null then (select name from app.regions where id = a.region_id)
    else 'Head Office' end $$;

create function app.designations() returns jsonb language sql stable as $$
  select coalesce((select value from app.meta where key = 'designations'), '[]'::jsonb) $$;
create function app.settings() returns jsonb language sql stable as $$
  select '{"staleDays":30,"forcePasswordChange":false}'::jsonb || coalesce((select value from app.meta where key = 'settings'), '{}'::jsonb) $$;

create function app.level_of(t text) returns text language sql immutable as $$
  select case t when 'Region Office' then 'Region' when 'Area Office' then 'Area' else 'Branch' end $$;
create function app.allowed_designation(o app.offices, d text) returns boolean language sql stable as $$
  select exists (select 1 from jsonb_array_elements(app.designations()) x
    where x->>'level' = app.level_of(o.type) and x->>'name' = d and not coalesce((x->>'retired')::boolean, false)) $$;

/** v2.4: does this designation carry a PME / PMF tag? (Admin → Designations tick box; the defaults below until it is set.) */
create function app.needs_program(d text) returns boolean language sql stable as $$
  select coalesce(
    (select (x->>'needsProgram')::boolean from jsonb_array_elements(app.designations()) x where x->>'name' = d and x ? 'needsProgram' limit 1),
    d in ('Branch Manager', 'Senior Manager & Area Manager', 'Assistant Director & Regional Manager', 'Assistant Director (Recovery)',
      'Assistant Branch Manager (Loan)', 'Assistant Branch Manager (Loan) (Recovery)', 'Community Manager-1', 'Community Manager-1 (Recovery)',
      'Community Manager-2', 'Community Manager-2 (Recovery)', 'Recovery Officer (BM)')) $$;

create function app.abbr_for(d text) returns text language sql stable as $$
  select coalesce((select x->>'abbr' from jsonb_array_elements(app.designations()) x where x->>'name' = d and coalesce(x->>'abbr', '') <> '' limit 1), 'staff') $$;

/** <designation code>@<ddmmyy of date of birth>; joining date, then Staff ID, when there is no date of birth. */
create function app.default_pw(s app.staff) returns text language sql stable as $$
  select app.abbr_for(s.designation) || '@' || coalesce(
    to_char(s.dob, 'DDMMYY'), to_char(s.joined_on, 'DDMMYY'),
    lpad(right(regexp_replace(s.staff_id, '\D', '', 'g'), 6), 6, '0')) $$;
create function app.pw_source(s app.staff) returns text language sql immutable as $$
  select case when s.dob is not null then 'Date of birth' when s.joined_on is not null then 'Joining date (no date of birth)' else 'Staff ID (no dates)' end $$;

create function app.check_pw(u app.users, pw text) returns boolean language plpgsql stable as $$
declare s app.staff;
begin
  if u.password_hash is not null then
    return u.password_hash = extensions.crypt(pw, u.password_hash);
  end if;
  if u.staff_ref is null then return false; end if;
  select * into s from app.staff where id = u.staff_ref;
  return s.id is not null and app.default_pw(s) = pw;
end $$;

create function app.hash(pw text) returns text language sql volatile as $$
  select extensions.crypt(pw, extensions.gen_salt('bf', 8)) $$;

-- Readable copy of each chosen password, for HO HRM's login list. Encrypted with a key kept in app.meta,
-- so the plain passwords never sit in a table or a backup file.
create function app.pw_key() returns text language sql stable as $$
  select value #>> '{}' from app.meta where key = 'pwkey' $$;
create function app.pw_seal(pw text) returns bytea language sql volatile as $$
  select extensions.pgp_sym_encrypt(pw, app.pw_key()) $$;
create function app.pw_open(b bytea) returns text language sql stable as $$
  select case when b is null or app.pw_key() is null then null else extensions.pgp_sym_decrypt(b, app.pw_key()) end $$;
/** The password a login works with now ('' when it was chosen before passwords were recorded). */
create function app.current_pw(u app.users, s app.staff) returns text language sql stable as $$
  select case when u.password_hash is null and s.id is not null then app.default_pw(s) else coalesce(app.pw_open(u.pw_copy), '') end $$;
create function app.current_pw_source(u app.users, s app.staff) returns text language sql stable as $$
  select case
    when u.password_hash is null and s.id is not null then app.pw_source(s)
    when u.pw_changed_at is not null then 'Changed by the user'
    when u.pw_copy is not null then 'Set by Admin'
    else 'Not recorded (changed before v2.1)' end $$;

create function app.unique_username(base text) returns text language plpgsql stable as $$
declare n int := 2; u text := base;
begin
  while exists (select 1 from app.users where lower(username) = lower(u)) loop
    u := base || '-' || n; n := n + 1;
  end loop;
  return u;
end $$;

-- JSON shapes (camelCase, as in src/data/types.ts)
create function app.j_office(o app.offices) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', o.id, 'name', o.name, 'type', o.type, 'regionId', o.region_id, 'areaId', o.area_id,
    'lastUpdatedOn', app.iso(o.last_updated_on), 'lastUpdatedBy', o.last_updated_by,
    'lastReviewedOn', app.iso(o.last_reviewed_on), 'lastReviewedBy', o.last_reviewed_by, 'isActive', o.is_active, 'code', o.code, 'email', o.email, 'phone', o.phone) $$;
create function app.j_staff(s app.staff) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', s.id, 'staffId', s.staff_id, 'name', s.name, 'designation', s.designation, 'program', s.program,
    'remarks', s.remarks, 'officeId', s.office_id, 'dob', app.ymd(s.dob), 'joinedOn', app.ymd(s.joined_on), 'status', s.status,
    'removedReason', s.removed_reason, 'removedNote', s.removed_note, 'removedOn', app.ymd(s.removed_on), 'removedBy', s.removed_by,
    'createdAt', app.iso(s.created_at), 'createdBy', s.created_by, 'updatedAt', app.iso(s.updated_at), 'updatedBy', s.updated_by,
    'employment', s.employment, 'probationMonths', s.probation_months, 'probationEnd', app.ymd(s.probation_end), 'confirmedOn', app.ymd(s.confirmed_on),
    'gender', s.gender, 'district', s.district, 'traineeId', s.trainee_id, 'prevStaffId', s.prev_staff_id,
    'trainingStart', app.ymd(s.training_start), 'trainingEnd', app.ymd(s.training_end), 'contractEnd', app.ymd(s.contract_end), 'samity', s.samity) $$;
create function app.j_transfer(t app.transfers) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', t.id, 'staffRef', t.staff_ref, 'staffId', t.staff_id, 'name', t.name, 'program', t.program,
    'fromOfficeId', t.from_office_id, 'fromOfficeName', t.from_office_name, 'fromAreaId', t.from_area_id, 'fromRegionId', t.from_region_id, 'fromDesignation', t.from_designation,
    'toOfficeId', t.to_office_id, 'toOfficeName', t.to_office_name, 'toAreaId', t.to_area_id, 'toRegionId', t.to_region_id, 'toDesignation', t.to_designation,
    'effectiveDate', app.ymd(t.effective_date), 'orderRef', t.order_ref, 'note', t.note,
    'createdAt', app.iso(t.created_at), 'createdBy', t.created_by, 'createdByRole', t.created_by_role,
    'undoneAt', app.iso(t.undone_at), 'undoneBy', t.undone_by) $$;
create function app.j_leave(l app.leaves) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', l.id, 'staffRef', l.staff_ref, 'staffId', l.staff_id, 'name', l.name, 'designation', l.designation, 'program', l.program,
    'officeId', l.office_id, 'officeName', l.office_name, 'areaId', l.area_id, 'regionId', l.region_id,
    'from', app.ymd(l.date_from), 'to', app.ymd(l.date_to), 'type', l.type, 'category', l.category, 'note', l.note, 'cancelled', l.cancelled,
    'createdAt', app.iso(l.created_at), 'createdBy', l.created_by, 'updatedAt', app.iso(l.updated_at), 'updatedBy', l.updated_by) $$;
create function app.j_activity(x app.activity) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', x.id, 'seq', x.seq, 'timestamp', app.iso(x.ts), 'userId', x.user_id, 'userName', x.user_name, 'role', x.role,
    'actorOffice', x.actor_office, 'action', x.action, 'officeId', x.office_id, 'officeName', x.office_name, 'regionId', x.region_id, 'areaId', x.area_id,
    'toOfficeId', x.to_office_id, 'toOfficeName', x.to_office_name, 'toRegionId', x.to_region_id, 'toAreaId', x.to_area_id,
    'staffRef', x.staff_ref, 'staffName', x.staff_name, 'staffId', x.staff_id, 'summary', x.summary, 'changes', x.changes,
    'note', x.note, 'linkId', x.link_id, 'readByAdmin', x.read_by_admin) $$;
create function app.j_actor(a app.actor) returns jsonb language sql immutable as $$
  select jsonb_build_object('userId', a.user_id, 'username', a.username, 'fullName', a.full_name, 'role', a.role,
    'regionId', a.region_id, 'areaId', a.area_id, 'officeId', a.office_id, 'staffRef', a.staff_ref, 'passwordIsDefault', a.pw_default,
    'hoRoles', to_jsonb(coalesce(a.ho_roles, '{}'::text[]))) $$;

create function app.log(a app.actor, p_action text, o app.offices, p_staff app.staff, p_changes jsonb default '[]',
                        p_note text default null, p_link text default null, p_to app.offices default null, p_read boolean default null)
returns bigint language plpgsql as $$
declare v_seq bigint;
begin
  insert into app.activity (user_id, user_name, role, actor_office, action, office_id, office_name, region_id, area_id,
    to_office_id, to_office_name, to_region_id, to_area_id, staff_ref, staff_name, staff_id, summary, changes, note, link_id, read_by_admin)
  values (a.user_id, a.full_name, a.role, app.actor_office(a), p_action,
    o.id, case when o.id is null then null else app.label(o) end, o.region_id, o.area_id,
    p_to.id, case when p_to.id is null then null else app.label(p_to) end, p_to.region_id, p_to.area_id,
    p_staff.id, p_staff.name, p_staff.staff_id,
    case when p_staff.id is null then null else nullif(concat_ws(', ', nullif(p_staff.designation, ''), nullif(p_staff.program, '')), '') end,
    coalesce(p_changes, '[]'), p_note, p_link, coalesce(p_read, a.role = 'Admin'))
  returning seq into v_seq;
  return v_seq;
end $$;

create function app.stamp(p_office text, a app.actor) returns void language sql as $$
  update app.offices set last_updated_on = now(), last_updated_by = app.actor_label(a) where id = p_office $$;

create function app.editable_office(p_office text, a app.actor) returns app.offices language plpgsql as $$
declare o app.offices;
begin
  select * into o from app.offices where id = p_office;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if not app.can_edit(a, o) then
    perform app.fail(case when not o.is_active then 'This office is deactivated.'
      when not app.perm(a, 'EDIT', o.region_id) then 'Edit details is switched off for you. Ask HO HRM.' else 'You cannot edit this office.' end);
  end if;
  return o;
end $$;

-- ================================================================================================= API
-- Every api_* function is "security definer": it runs with the owner's rights, so it can use the app
-- tables, and it does its own permission checks.

create function public.api_login(p_username text, p_password text, p_remember boolean default false)
returns jsonb language plpgsql security definer set search_path = app, public, extensions as $$
declare u app.users; a app.actor; s app.staff; tok text; ok boolean;
begin
  select * into u from app.users where lower(username) = lower(btrim(p_username));
  if u.id is null then perform app.fail('This Staff ID has no login. Check the number (with the leading zero), or ask HO HRM.'); end if;
  if u.locked_until is not null and u.locked_until > now() then
    return jsonb_build_object('error', 'Too many wrong passwords. Try again in 10 minutes, or ask HO HRM to reset your password.');
  end if;
  ok := app.check_pw(u, p_password) or app.check_pw(u, btrim(p_password));
  if not ok then
    -- returned, not raised, so the failed-attempt count is saved (5 wrong = locked for 10 minutes)
    update app.users set failed_count = failed_count + 1,
      locked_until = case when failed_count + 1 >= 5 then now() + interval '10 minutes' else null end
    where id = u.id;
    return jsonb_build_object('error', 'Wrong password. Forgot it? Ask HO HRM to reset it.');
  end if;
  if not u.is_active then perform app.fail('This login is deactivated. Contact HO HRM.'); end if;
  a := app.actor_for(u);
  if a.user_id is null then
    select * into s from app.staff where id = u.staff_ref;
    perform app.fail(case when s.id is not null and s.status = 'Active'
      then 'Only Branch Managers, Area Managers, Regional Managers and HR&Admin can sign in. Contact HO HRM if you need access.'
      else 'This login is not active because the staff member is no longer on the roster. Contact HO HRM.' end);
  end if;
  update app.users set failed_count = 0, locked_until = null where id = u.id;
  delete from app.sessions where expires_at < now();
  tok := encode(extensions.gen_random_bytes(24), 'hex');
  insert into app.sessions (token, user_id, expires_at)
    values (tok, u.id, now() + case when p_remember then interval '30 days' else interval '12 hours' end);
  perform app.log(a, 'LOGIN', null, null, '[]', null, null, null, true);
  return jsonb_build_object('token', tok, 'me', app.j_actor(a));
end $$;

create function public.api_logout(p_token text) returns void
language sql security definer set search_path = app, public as $$
  delete from app.sessions where token = p_token $$;

create function public.api_me(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare u app.users; a app.actor;
begin
  select u2.* into u from app.sessions se join app.users u2 on u2.id = se.user_id where se.token = p_token and se.expires_at > now();
  a := app.actor_for(u);
  if a.user_id is null then return null; end if;
  return app.j_actor(a);
end $$;

create function public.api_change_password(p_token text, p_current text, p_next text) returns void
language plpgsql security definer set search_path = app, public, extensions as $$
declare a app.actor := app.actor(p_token); u app.users;
begin
  select * into u from app.users where id = a.user_id;
  if not app.check_pw(u, p_current) then perform app.fail('Your current password is wrong.'); end if;
  p_next := btrim(p_next);
  if length(p_next) < 6 then perform app.fail('The new password needs at least 6 characters.'); end if;
  if p_next = p_current then perform app.fail('Choose a password different from the current one.'); end if;
  update app.users set password_hash = app.hash(p_next), must_change = false, pw_copy = app.pw_seal(p_next), pw_changed_at = now() where id = u.id;
  -- tells HO HRM (unread notification) so the login list stays complete
  perform app.log(a, 'PASSWORD', null, null, '[]', u.username || ' changed their password');
  perform app.notify(null, a.full_name || ' (' || u.username || ') changed their password. Admin → Users shows the new one.', 'Admin', null);
end $$;

/** Everything the signed-in person may see, in one call. */
/** v2.4.24: who may delete (hide) and restore records: Admin, and HO users with the DELETE role. */
create function app.can_delete_records(a app.actor) returns boolean language sql immutable as $$
  select a.role = 'Admin' or (a.role = 'HO' and 'DELETE' = any(coalesce(a.ho_roles, '{}'::text[]))) $$;
create function app.is_deleted(p_kind text, p_ref text) returns boolean language sql stable as $$
  select exists (select 1 from app.deleted_records d where d.kind = p_kind and d.ref = p_ref) $$;

create function public.api_load(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); adm boolean; wide boolean; del boolean;
begin
  adm := a.role = 'Admin';
  del := app.can_delete_records(a);  -- v2.4.24: deleted records reach only those who can restore them
  wide := a.role in ('Admin', 'HO');
  create temp table if not exists _scope_offices (id text primary key) on commit drop;
  create temp table if not exists _scope_staff (id uuid primary key) on commit drop;
  truncate _scope_offices, _scope_staff;
  insert into _scope_offices select o.id from app.offices o where app.can_view(a, o) and (o.is_active or adm);
  insert into _scope_staff select s.id from app.staff s join _scope_offices so on so.id = s.office_id;
  perform app.sweep_probations();
  perform app.apply_scheduled();
  return jsonb_build_object(
    'me', app.j_actor(a),
    'version', (select value from app.meta where key = 'version'),
    'lastSeq', coalesce((select max(seq) from app.activity where action <> 'LOGIN'), 0),
    'regions', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'division', r.division) order by r.name) from app.regions r), '[]'),
    'areas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'regionId', x.region_id) order by x.name) from app.areas x), '[]'),
    'allOffices', coalesce((select jsonb_agg(app.j_office(o)) from app.offices o), '[]'),
    'scopeOfficeIds', coalesce((select jsonb_agg(id) from _scope_offices), '[]'),
    'staff', coalesce((select jsonb_agg(app.j_staff(s)) from app.staff s join _scope_staff ss on ss.id = s.id), '[]'),
    'transfers', coalesce((select jsonb_agg(app.j_transfer(t) order by t.effective_date desc, t.created_at desc) from app.transfers t
      where (t.staff_ref in (select id from _scope_staff) or (wide or t.from_office_id in (select id from _scope_offices)) or t.to_office_id in (select id from _scope_offices))
        and (del or not app.is_deleted('TRANSFER', t.id::text))), '[]'),
    'leaves', coalesce((select jsonb_agg(app.j_leave(l) order by l.date_from desc) from app.leaves l
      where (l.staff_ref in (select id from _scope_staff) or wide or l.office_id in (select id from _scope_offices))
        and (del or not app.is_deleted('LEAVE', l.id::text))), '[]'),
    'requests', coalesce((select jsonb_agg(app.j_request(r) order by r.created_at desc) from app.requests r
      where (wide or r.created_by_user = a.user_id
        or (r.status not in ('Rejected', 'Cancelled') and (r.office_id in (select id from _scope_offices) or r.to_office_id in (select id from _scope_offices)
          or exists (select 1 from jsonb_array_elements(r.steps) st where app.matches(a, st->>'role', st->>'scope')))))
        and (del or not app.is_deleted('REQUEST', r.id::text))), '[]'),
    'deleted', coalesce((select jsonb_agg(jsonb_build_object('kind', d.kind, 'ref', d.ref, 'at', app.iso(d.deleted_at), 'by', d.deleted_by, 'note', d.note)
        order by d.deleted_at desc) from app.deleted_records d where del or d.kind = 'LEAVER'), '[]'),
    'perms', coalesce((select jsonb_agg(jsonb_build_object('feature', x.feature, 'role', x.role, 'regionId', x.region_id, 'enabled', x.enabled)) from app.perms x), '[]'),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'officeId', c.office_id, 'body', c.body, 'authorUser', c.author_user,
        'author', c.author_label, 'authorRole', c.author_role, 'createdAt', app.iso(c.created_at), 'editedAt', app.iso(c.edited_at)) order by c.created_at desc)
      from app.office_comments c where not c.deleted and c.office_id in (select id from _scope_offices)), '[]'),
    'commentSeen', coalesce((select jsonb_object_agg(cs.office_id, app.iso(cs.seen_at)) from app.comment_seen cs where cs.user_id = a.user_id), '{}'),
    'tempResignTotals', coalesce((select jsonb_object_agg(x.name, x.n) from (select g.name, count(*) n from app.staff s join app.offices o on o.id = s.office_id
      join app.regions g on g.id = o.region_id where s.status = 'Removed' and s.removed_reason in ('Temporarily resigned', 'Suspended') group by g.name) x), '{}'),
    'traineeTotals', coalesce((select jsonb_object_agg(x.name, x.n) from (select g.name, count(*) n from app.staff s join app.offices o on o.id = s.office_id
      join app.regions g on g.id = o.region_id where s.status = 'Active' and s.designation = 'Trainee' group by g.name) x), '{}'),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'createdAt', app.iso(n.created_at), 'requestId', n.request_id, 'text', n.text,
        'read', exists (select 1 from app.notice_reads nr where nr.user_id = a.user_id and nr.notice_id = n.id)) order by n.id desc)
      from app.my_notices(a) n), '[]'),
    'files', coalesce((select jsonb_agg(app.j_file(f) order by f.uploaded_at) from app.files f join app.requests r on r.id = f.request_id
      where app.can_see_files(a, r)), '[]'),
    'designations', app.designations(),
    'settings', app.settings(),
    'unread', case when adm then (select count(*) from app.activity where not read_by_admin) else 0 end
  );
end $$;

create function app.can_see_activity(a app.actor, x app.activity) returns boolean language plpgsql stable as $$
declare o app.offices;
begin
  if a.role in ('Admin', 'HO') then return true; end if;
  if x.office_id is not null then
    select * into o from app.offices where id = x.office_id;
    if o.id is not null and app.can_view(a, o) then return true; end if;
    if o.id is null and a.role in ('RM', 'HRA') and (a.region_id is null or x.region_id = a.region_id) then return true; end if;
    if o.id is null and a.role = 'AM' and x.area_id = a.area_id then return true; end if;
  end if;
  if x.to_office_id is not null then
    select * into o from app.offices where id = x.to_office_id;
    if o.id is not null and app.can_view(a, o) then return true; end if;
  end if;
  return false;
end $$;

/** New activity since a sequence number, plus the data version, for the live updates (called every ~15 s). */
create function public.api_poll(p_token text, p_after bigint) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  return jsonb_build_object(
    'version', (select value from app.meta where key = 'version'),
    'lastSeq', coalesce((select max(seq) from app.activity where action <> 'LOGIN'), 0),
    'unread', case when a.role = 'Admin' then (select count(*) from app.activity where not read_by_admin) else 0 end,
    'activity', coalesce((select jsonb_agg(app.j_activity(x) order by x.seq desc) from (
      select * from app.activity x where x.seq > p_after and x.action <> 'LOGIN' order by x.seq desc limit 50) x
      where app.can_see_activity(a, x)), '[]'));
end $$;

create function public.api_activity(p_token text, p_filter jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); f jsonb := coalesce(p_filter, '{}');
begin
  return coalesce((select jsonb_agg(app.j_activity(x) order by x.ts desc) from (
    select * from app.activity x
    where (x.action <> 'LOGIN' or coalesce((f->>'includeLogins')::boolean, false) or f->>'action' = 'LOGIN')
      and (coalesce(f->>'action', '') = '' or x.action = f->>'action')
      and (not coalesce((f->>'unreadOnly')::boolean, false) or not x.read_by_admin)
      and (coalesce(f->>'regionId', '') = '' or x.region_id = f->>'regionId' or x.to_region_id = f->>'regionId')
      and (coalesce(f->>'areaId', '') = '' or x.area_id = f->>'areaId' or x.to_area_id = f->>'areaId')
      and (coalesce(f->>'officeId', '') = '' or x.office_id = f->>'officeId' or x.to_office_id = f->>'officeId')
      and (coalesce(f->>'userId', '') = '' or x.user_id = f->>'userId')
      and (coalesce(f->>'from', '') = '' or (x.ts at time zone 'Asia/Dhaka')::date >= (f->>'from')::date)
      and (coalesce(f->>'to', '') = '' or (x.ts at time zone 'Asia/Dhaka')::date <= (f->>'to')::date)
      and app.can_see_activity(a, x)
    order by x.ts desc
    limit coalesce((f->>'limit')::int, 3000)) x), '[]');
end $$;

create function public.api_mark_read(p_token text, p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  update app.activity set read_by_admin = true where not read_by_admin and (p_ids is null or id = any(p_ids));
end $$;

create function public.api_find_staff_id(p_token text, p_staff_id text, p_exclude uuid default null) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('office', app.label(o), 'name', s.name, 'designation', s.designation))
    from app.staff s join app.offices o on o.id = s.office_id
    where s.status = 'Active' and s.staff_id = btrim(p_staff_id) and (p_exclude is null or s.id <> p_exclude)), '[]');
end $$;

-- ---------------------------------------------------------------------------------------- staff changes
create function app.validate_staff(o app.offices, i jsonb, existing app.staff) returns jsonb language plpgsql stable as $$
declare v jsonb; d date;
begin
  v := jsonb_build_object('staffId', btrim(coalesce(i->>'staffId', '')), 'name', app.norm(i->>'name'),
    'designation', coalesce(i->>'designation', ''), 'program', coalesce(i->>'program', ''),
    'remarks', btrim(coalesce(i->>'remarks', '')), 'dob', coalesce(i->>'dob', ''),
    'joinedOn', coalesce(i->>'joinedOn', app.ymd(existing.joined_on), ''),
    'employment', coalesce(nullif(i->>'employment', ''), existing.employment, 'Permanent'),
    'probationMonths', coalesce(nullif(i->>'probationMonths', '')::int, existing.probation_months),
    'gender', coalesce(i->>'gender', existing.gender, ''), 'district', app.norm(coalesce(i->>'district', existing.district, '')),
    'traineeId', btrim(coalesce(i->>'traineeId', existing.trainee_id, '')),
    'trainingStart', coalesce(i->>'trainingStart', app.ymd(existing.training_start), ''), 'trainingEnd', coalesce(i->>'trainingEnd', app.ymd(existing.training_end), ''),
    'contractEnd', coalesce(i->>'contractEnd', app.ymd(existing.contract_end), ''), 'confirmedOn', coalesce(i->>'confirmedOn', app.ymd(existing.confirmed_on), ''));
  if v->>'gender' not in ('', 'Male', 'Female') then perform app.fail('Choose Male or Female.'); end if;
  if v->>'staffId' = '' then perform app.fail('Staff ID is required.'); end if;
  if v->>'name' = '' then perform app.fail('Name is required.'); end if;
  if v->>'designation' = '' then perform app.fail('Designation is required.'); end if;
  -- v2.4.18: PME / PMF / UNITED can be set for anyone (trainees too); required only for the designations that carry it
  if v->>'designation' = 'Trainee' then
    v := v || jsonb_build_object('employment', 'Trainee');
  elsif v->>'employment' = 'Trainee' then
    perform app.fail('Only a Trainee can be in training. Choose Permanent, Probation or Contractual.');
  end if;
  if v->>'program' not in ('', 'PME', 'PMF', 'UNITED') then v := v || jsonb_build_object('program', ''); end if;
  if v->>'program' = '' and app.needs_program(v->>'designation') then perform app.fail('Choose PME or PMF for a ' || (v->>'designation') || '.'); end if;
  -- only people who sign in (BM, AM, RM, HR&Admin) need a date of birth: when added, or when they become one
  if v->>'dob' = '' and app.role_for(v->>'designation', o.type) <> 'Staff' and (existing.id is null or existing.designation <> v->>'designation') then
    perform app.fail('Date of birth is required for a Branch Manager, Area Manager, Regional Manager or HR&Admin.');
  end if;
  if v->>'dob' <> '' then
    d := (v->>'dob')::date;
    if d < date '1940-01-01' or d > (now() at time zone 'Asia/Dhaka')::date then perform app.fail('Check the date of birth.'); end if;
  end if;
  if v->>'joinedOn' <> '' then
    d := (v->>'joinedOn')::date;
    if d < date '1970-01-01' or d > (now() at time zone 'Asia/Dhaka')::date + 60 then perform app.fail('Check the joining date.'); end if;
  end if;
  if v->>'employment' not in ('Permanent', 'Probation', 'Trainee', 'Contractual') then perform app.fail('Choose Permanent, Probation or Contractual.'); end if;
  -- v2.4.8: a trainee has real training dates (3 months unless set); a contract has an end date; Permanent Date is optional
  if v->>'employment' = 'Trainee' then
    if v->>'trainingStart' = '' then v := v || jsonb_build_object('trainingStart', v->>'joinedOn'); end if;
    if v->>'trainingStart' = '' then perform app.fail('The training start date is needed.'); end if;
    if v->>'trainingEnd' = '' then v := v || jsonb_build_object('trainingEnd', app.ymd(((v->>'trainingStart')::date + interval '3 months')::date)); end if;
    if (v->>'trainingEnd')::date <= (v->>'trainingStart')::date then perform app.fail('The training must end after it starts.'); end if;
  else
    v := v || jsonb_build_object('trainingStart', '', 'trainingEnd', '');
  end if;
  if v->>'employment' = 'Contractual' then
    if v->>'contractEnd' = '' then perform app.fail('The contract end date is needed.'); end if;
    if v->>'joinedOn' <> '' and (v->>'contractEnd')::date < (v->>'joinedOn')::date then perform app.fail('The contract cannot end before the joining date.'); end if;
  else
    v := v || jsonb_build_object('contractEnd', '');
  end if;
  if v->>'employment' <> 'Permanent' then v := v || jsonb_build_object('confirmedOn', ''); end if;
  if v->>'employment' = 'Probation' then
    if coalesce((v->>'probationMonths')::int, 0) not between 1 and 24 then perform app.fail('The probation period is 1 to 24 months.'); end if;
    if v->>'joinedOn' = '' then perform app.fail('The joining date is needed to count the probation period.'); end if;
  else
    v := v || jsonb_build_object('probationMonths', null);
  end if;
  if not (existing.id is not null and existing.designation = v->>'designation') and not app.allowed_designation(o, v->>'designation') then
    perform app.fail('"' || (v->>'designation') || '" is not on the ' || o.type || ' designation list.');
  end if;
  return v;
end $$;

create function public.api_update_staff(p_token text, p_ref uuid, p_input jsonb) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; nxt app.staff; o app.offices; v jsonb; ch jsonb := '[]'; r app.requests;
begin
  select * into cur from app.staff where id = p_ref for update;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  if cur.status <> 'Active' then perform app.fail('Restore this person before editing.'); end if;
  o := app.editable_office(cur.office_id, a);
  v := app.validate_staff(o, p_input, cur);
  -- v2.4.3: only HO HRM changes a Staff ID directly (it is also the login); anyone else's change waits for validation
  if cur.staff_id <> v->>'staffId' then
    perform app.check_staff_id(v->>'staffId', cur.id);
    if a.role <> 'Admin' then
      if exists (select 1 from app.requests where kind = 'STAFFID' and status = 'Pending' and staff_ref = cur.id) then
        perform app.fail('A Staff ID change for ' || cur.name || ' is already waiting for HO HRM.');
      end if;
      r := app.new_request(a, 'STAFFID', cur, o, null, jsonb_build_object('from', cur.staff_id, 'to', v->>'staffId'), app.chain('STAFFID', o));
      perform app.notify_all(r, app.actor_label(a) || ' asks to change the Staff ID of ' || cur.name || ' from ' || cur.staff_id || ' to ' || (v->>'staffId')
        || ' (' || app.label(o) || '). Waiting for your validation.', a);
      perform app.log(a, 'REQUEST', o, cur, '[]', 'Staff ID change requested: ' || cur.staff_id || ' → ' || (v->>'staffId') || '.', r.id::text);
      v := v || jsonb_build_object('staffId', cur.staff_id);
    else
      ch := ch || jsonb_build_object('field', 'Staff ID', 'from', cur.staff_id, 'to', v->>'staffId');
    end if;
  end if;
  if cur.name <> v->>'name' then ch := ch || jsonb_build_object('field', 'Name', 'from', cur.name, 'to', v->>'name'); end if;
  if cur.designation <> v->>'designation' then ch := ch || jsonb_build_object('field', 'Designation', 'from', cur.designation, 'to', v->>'designation'); end if;
  if cur.program <> v->>'program' then ch := ch || jsonb_build_object('field', 'PME / PMF', 'from', cur.program, 'to', v->>'program'); end if;
  if cur.remarks <> v->>'remarks' then ch := ch || jsonb_build_object('field', 'Remarks', 'from', cur.remarks, 'to', v->>'remarks'); end if;
  if cur.gender <> v->>'gender' then ch := ch || jsonb_build_object('field', 'Gender', 'from', cur.gender, 'to', v->>'gender'); end if;
  if cur.district <> v->>'district' then ch := ch || jsonb_build_object('field', 'Home district', 'from', cur.district, 'to', v->>'district'); end if;
  if cur.trainee_id <> v->>'traineeId' then ch := ch || jsonb_build_object('field', 'Trainee ID', 'from', cur.trainee_id, 'to', v->>'traineeId'); end if;
  if coalesce(app.ymd(cur.dob), '') <> v->>'dob' then
    ch := ch || jsonb_build_object('field', 'Date of birth', 'from', app.fmt_date(cur.dob), 'to', app.fmt_date(nullif(v->>'dob', '')::date));
  end if;
  if coalesce(app.ymd(cur.joined_on), '') <> v->>'joinedOn' then
    ch := ch || jsonb_build_object('field', 'Joining date', 'from', app.fmt_date(cur.joined_on), 'to', app.fmt_date(nullif(v->>'joinedOn', '')::date));
  end if;
  -- probation can only be set or changed by HO HRM (or by the confirmation itself)
  if a.role <> 'Admin' then
    v := v || jsonb_build_object('employment', cur.employment, 'probationMonths', cur.probation_months,
      'trainingStart', coalesce(app.ymd(cur.training_start), ''), 'trainingEnd', coalesce(app.ymd(cur.training_end), ''),
      'contractEnd', coalesce(app.ymd(cur.contract_end), ''), 'confirmedOn', coalesce(app.ymd(cur.confirmed_on), ''));
  else
    if cur.employment <> v->>'employment' or cur.probation_months is distinct from (v->>'probationMonths')::int then
      ch := ch || jsonb_build_object('field', 'Employment',
        'from', cur.employment || coalesce(' (' || cur.probation_months || ' months)', ''),
        'to', (v->>'employment') || coalesce(' (' || (v->>'probationMonths') || ' months)', ''));
    end if;
    if coalesce(app.ymd(cur.training_start), '') <> v->>'trainingStart' then
      ch := ch || jsonb_build_object('field', 'Training start', 'from', app.fmt_date(cur.training_start), 'to', app.fmt_date(nullif(v->>'trainingStart', '')::date)); end if;
    if coalesce(app.ymd(cur.training_end), '') <> v->>'trainingEnd' then
      ch := ch || jsonb_build_object('field', 'Training end', 'from', app.fmt_date(cur.training_end), 'to', app.fmt_date(nullif(v->>'trainingEnd', '')::date)); end if;
    if coalesce(app.ymd(cur.contract_end), '') <> v->>'contractEnd' then
      ch := ch || jsonb_build_object('field', 'Contract end', 'from', app.fmt_date(cur.contract_end), 'to', app.fmt_date(nullif(v->>'contractEnd', '')::date)); end if;
    if coalesce(app.ymd(cur.confirmed_on), '') <> v->>'confirmedOn' and v->>'employment' = 'Permanent' then
      ch := ch || jsonb_build_object('field', 'Permanent date', 'from', app.fmt_date(cur.confirmed_on), 'to', app.fmt_date(nullif(v->>'confirmedOn', '')::date)); end if;
  end if;
  if jsonb_array_length(ch) = 0 then return; end if;
  -- v2.4: HO HRM hears about changes to personal details (name, Staff ID, date of birth, joining date, designation)
  if a.role <> 'Admin' and exists (select 1 from jsonb_array_elements(ch) c where c->>'field' in ('Name', 'Staff ID', 'Date of birth', 'Joining date', 'Designation')) then
    perform app.notify(null, app.actor_label(a) || ' changed ' || cur.name || ' (' || cur.staff_id || '), ' || app.label(o) || ': '
      || (select string_agg((c->>'field') || ' ' || coalesce(nullif(c->>'from', ''), '—') || ' → ' || coalesce(nullif(c->>'to', ''), '—'), '; ')
          from jsonb_array_elements(ch) c where c->>'field' in ('Name', 'Staff ID', 'Date of birth', 'Joining date', 'Designation')) || '.', 'Admin', null);
  end if;
  update app.staff set staff_id = v->>'staffId', name = v->>'name', designation = v->>'designation', program = v->>'program',
    remarks = v->>'remarks', dob = nullif(v->>'dob', '')::date, joined_on = nullif(v->>'joinedOn', '')::date,
    gender = v->>'gender', district = v->>'district', trainee_id = v->>'traineeId',
    prev_staff_id = case when cur.staff_id <> v->>'staffId' then cur.staff_id else cur.prev_staff_id end,
    employment = v->>'employment', probation_months = (v->>'probationMonths')::int,
    probation_end = case when v->>'employment' = 'Probation' then (nullif(v->>'joinedOn', '')::date + ((v->>'probationMonths')::int * interval '1 month'))::date end,
    confirmed_on = case when v->>'employment' = 'Permanent' then nullif(v->>'confirmedOn', '')::date end,
    training_start = nullif(v->>'trainingStart', '')::date, training_end = nullif(v->>'trainingEnd', '')::date,
    contract_end = nullif(v->>'contractEnd', '')::date,
    updated_at = now(), updated_by = app.actor_label(a)
  where id = cur.id returning * into nxt;
  -- v2.4.8: a new training / probation end (an extension) replaces the open confirmation; the next one opens on time
  update app.requests set status = 'Cancelled', decided_by = app.actor_label(a), decided_at = now(),
      decision_note = case when nxt.employment = 'Trainee' then 'Training end date changed' else 'No longer due' end
    where kind = 'CONFIRM' and status = 'Pending' and staff_ref = nxt.id
      and (nxt.employment not in ('Probation', 'Trainee')
        or payload->>'probationEnd' is distinct from app.ymd(case when nxt.employment = 'Trainee' then nxt.training_end else nxt.probation_end end));
  if cur.staff_id <> nxt.staff_id then
    update app.users set username = app.unique_username(nxt.staff_id) where staff_ref = cur.id;
  end if;
  perform app.stamp(o.id, a);
  perform app.log(a, 'EDIT', o, nxt, ch);
end $$;

/** v2.4: change only the remark (Edit remarks switch). */
create function public.api_update_remarks(p_token text, p_ref uuid, p_remarks text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; o app.offices; nr text := btrim(coalesce(p_remarks, '')); old text;
begin
  select * into cur from app.staff where id = p_ref for update;
  if cur.id is null or cur.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  select * into o from app.offices where id = cur.office_id;
  if not app.can_edit(a, o, 'REMARKS') then perform app.fail('You cannot edit remarks here.'); end if;
  if length(nr) > 500 then perform app.fail('Keep the remark under 500 characters.'); end if;
  if nr = cur.remarks then return; end if;
  old := cur.remarks;
  update app.staff set remarks = nr, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  perform app.stamp(o.id, a);
  perform app.log(a, 'EDIT', o, cur, jsonb_build_array(jsonb_build_object('field', 'Remarks', 'from', old, 'to', nr)), 'Remark changed');
end $$;

create function public.api_restore_staff(p_token text, p_ref uuid) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; o app.offices; was text; rid uuid;
begin
  if a.role not in ('Admin', 'RM') then perform app.fail('Only the Admin or the Regional Manager can restore staff.'); end if;
  -- a finished resignation / removal request: HO HRM undoes it properly (marks it Undone, tells everyone)
  if a.role = 'Admin' then
    select r.id into rid from app.requests r where r.kind in ('RESIGN', 'REMOVE') and r.status = 'Approved' and r.result_ref = p_ref::text
      order by r.created_at desc limit 1;
    if rid is not null then perform public.api_request_undo(p_token, rid); return; end if;
  end if;
  select * into cur from app.staff where id = p_ref for update;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  if cur.status <> 'Removed' then perform app.fail('This person is already active.'); end if;
  perform app.check_staff_id(cur.staff_id, cur.id);  -- v2.4.35: the ID may have been given to someone else
  o := app.editable_office(cur.office_id, a);
  was := cur.removed_reason;
  update app.staff set status = 'Active', removed_reason = null, removed_note = null, removed_on = null, removed_by = null,
    updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  perform app.stamp(o.id, a);
  perform app.log(a, 'RESTORE', o, cur, '[]', 'Was removed: ' || coalesce(was, '') || '. Login works again.');
  update app.requests set status = 'Undone', undone_by = app.actor_label(a), undone_at = now()
    where kind in ('RESIGN', 'REMOVE') and status = 'Approved' and result_ref = cur.id::text;
end $$;

create function public.api_mark_reviewed(p_token text, p_office_id text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); o app.offices;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if not app.can_edit(a, o, 'REVIEW') then perform app.fail('You cannot mark this office as reviewed.'); end if;
  update app.offices set last_reviewed_on = now(), last_reviewed_by = app.actor_label(a) where id = o.id returning * into o;
  perform app.log(a, 'REVIEWED', o, null, '[]', 'Roster reviewed — no changes');
end $$;

-- ---------------------------------------------------------------------------------------- leave
-- v2.3: leave started by a BM (AM / RM for Area / Region Office staff) waits for HR&Admin or HO HRM (either one is enough).
-- HR&Admin's and HO HRM's own entries go straight through. Ending a leave early or cancelling it goes straight through.

create function app.leave_snapshot(l app.leaves) returns jsonb language sql immutable as $$
  select jsonb_build_object('from', app.ymd(l.date_from), 'to', app.ymd(l.date_to), 'type', l.type, 'category', l.category, 'note', l.note,
    'cancelled', l.cancelled) $$;

/** Checks a leave entry; returns it cleaned up. */
create function app.check_leave(st app.staff, i jsonb, lid uuid, p_req uuid default null) returns jsonb language plpgsql stable as $$
declare df date; dt date; ty text := coalesce(i->>'type', ''); ca text := coalesce(i->>'category', ''); nt text := btrim(coalesce(i->>'note', ''));
  clash app.leaves;
begin
  if coalesce(i->>'from', '') = '' or coalesce(i->>'to', '') = '' then perform app.fail('Choose the first and last day of leave.'); end if;
  df := (i->>'from')::date; dt := (i->>'to')::date;
  if dt < df then perform app.fail('The last day is before the first day.'); end if;
  if ty not in ('Maternity', 'Sick', 'Without Pay', 'With Pay', 'Earned (Annual)', 'Casual', 'Study', 'Other') then perform app.fail('Choose the leave type.'); end if;
  if ca not in ('Sick', 'Family', 'Accidental', 'Personal', 'Study', 'Other') then perform app.fail('Choose the leave reason.'); end if;
  if (ca = 'Other' or ty = 'Other') and nt = '' then perform app.fail('Write a short note for "Other".'); end if;
  select * into clash from app.leaves l where l.staff_ref = st.id and not l.cancelled and (lid is null or l.id <> lid)
    and l.date_from <= dt and df <= l.date_to limit 1;
  if clash.id is not null then
    perform app.fail('This overlaps another leave (' || app.fmt_date(clash.date_from) || ' to ' || app.fmt_date(clash.date_to) || '). Change that one instead.');
  end if;
  if exists (select 1 from app.requests q where q.kind = 'LEAVE' and q.status = 'Pending' and q.staff_ref = st.id and q.id is distinct from p_req) then
    perform app.fail('A leave request for ' || st.name || ' is already waiting for HR&Admin. Wait for it, or cancel it first.');
  end if;
  return jsonb_build_object('id', lid, 'from', df, 'to', dt, 'type', ty, 'category', ca, 'note', nt);
end $$;

/** Writes a (checked) leave entry. p_direct: recorded straight away (tell the AM), not through a request. */
create function app.do_leave(a app.actor, st app.staff, o app.offices, p jsonb, p_direct boolean) returns app.leaves language plpgsql as $$
declare prev app.leaves; rec app.leaves; ch jsonb := '[]'; lid uuid := nullif(p->>'id', '')::uuid;
  df date := (p->>'from')::date; dt date := (p->>'to')::date; ty text := p->>'type'; ca text := p->>'category'; nt text := coalesce(p->>'note', '');
begin
  if lid is not null then
    select * into prev from app.leaves where id = lid and staff_ref = st.id;
    if prev.id is null then perform app.fail('Leave record not found.'); end if;
    if prev.date_from <> df then ch := ch || jsonb_build_object('field', 'From', 'from', app.fmt_date(prev.date_from), 'to', app.fmt_date(df)); end if;
    if prev.date_to <> dt then ch := ch || jsonb_build_object('field', 'To', 'from', app.fmt_date(prev.date_to), 'to', app.fmt_date(dt)); end if;
    if prev.type <> ty then ch := ch || jsonb_build_object('field', 'Type', 'from', prev.type, 'to', ty); end if;
    if prev.category <> ca then ch := ch || jsonb_build_object('field', 'Category', 'from', prev.category, 'to', ca); end if;
    if prev.note <> nt then ch := ch || jsonb_build_object('field', 'Note', 'from', prev.note, 'to', nt); end if;
    if jsonb_array_length(ch) = 0 then return prev; end if;
    update app.leaves set date_from = df, date_to = dt, type = ty, category = ca, note = nt, updated_at = now(), updated_by = app.actor_label(a)
      where id = lid returning * into rec;
  else
    insert into app.leaves (staff_ref, staff_id, name, designation, program, office_id, office_name, area_id, region_id,
      date_from, date_to, type, category, note, created_by, updated_by)
    values (st.id, st.staff_id, st.name, st.designation, st.program, o.id, app.label(o), o.area_id, o.region_id,
      df, dt, ty, ca, nt, coalesce(p->>'requestedBy', app.actor_label(a)), app.actor_label(a))
    returning * into rec;
  end if;
  perform app.stamp(o.id, a);
  -- the Area Manager hears about new leave in their Area
  if p_direct and prev.id is null and o.area_id is not null and not app.matches(a, 'AM', o.area_id) then
    perform app.notify(null, app.actor_label(a) || ' recorded ' || lower(ca) || ' (' || ty || ') for ' || st.name || ' (' || st.staff_id || '), '
      || app.label(o) || ': ' || app.fmt_date(df) || ' to ' || app.fmt_date(dt) || '.', 'AM', o.area_id);
  end if;
  perform app.log(a, 'LEAVE', o, st, ch,
    case when prev.id is null then 'Leave recorded: ' else 'Leave changed: ' end || ca || ', ' || ty || '. On leave from ' || app.fmt_date(df) || ' to ' || app.fmt_date(dt)
      || case when nt <> '' then ' · ' || nt else '' end, rec.id::text);
  return rec;
end $$;

create function public.api_save_leave(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); st app.staff; o app.offices; p jsonb; r app.requests; lid uuid := nullif(p_input->>'id', '')::uuid;
  prevl app.leaves; lv app.leaves;
begin
  select * into st from app.staff where id = (p_input->>'staffRef')::uuid;
  if st.id is null then perform app.fail('Staff record not found.'); end if;
  if st.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  select * into o from app.offices where id = st.office_id;
  if not app.can_start(a, o, 'LEAVE') then
    perform app.fail(case when not o.is_active then 'This office is deactivated.' else app.start_rule('LEAVE') end);
  end if;
  p := app.check_leave(st, p_input, lid);
  if a.role in ('Admin', 'HRA') then
    if lid is not null then
      select * into prevl from app.leaves where id = lid;
      p := p || jsonb_build_object('prev', app.leave_snapshot(prevl));
    end if;
    lv := app.do_leave(a, st, o, p, true);
    -- v2.4: kept as a finished request too, so it shows in the Leave records and HO HRM can undo it
    r := app.new_request(a, 'LEAVE', st, o, null, p || jsonb_build_object('requestedBy', app.actor_label(a), 'direct', true), '[]'::jsonb);
    update app.requests set status = 'Approved', decided_by = app.actor_label(a), decided_at = now(), result_ref = lv.id::text where id = r.id;
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  p := p || jsonb_build_object('requestedBy', app.actor_label(a));
  r := app.new_request(a, 'LEAVE', st, o, null, p, app.leave_steps(o));
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || '. Waiting for HR&Admin.', a);
  perform app.log(a, 'REQUEST', o, st, '[]', case when lid is null then 'Leave requested: ' else 'Leave change requested: ' end || (p->>'type') || ', ' || (p->>'category')
    || ', ' || app.fmt_date((p->>'from')::date) || ' to ' || app.fmt_date((p->>'to')::date) || '. Waiting for HR&Admin.', r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** End a leave early (p_end_on = last day) or cancel it (p_end_on null). */
create function public.api_close_leave(p_token text, p_id uuid, p_end_on date default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); l app.leaves; st app.staff; o app.offices; n text;
begin
  select * into l from app.leaves where id = p_id for update;
  if l.id is null then perform app.fail('Leave record not found.'); end if;
  if l.cancelled then perform app.fail('This leave is already cancelled.'); end if;
  select * into st from app.staff where id = l.staff_ref;
  select * into o from app.offices where id = st.office_id;
  if not app.can_start(a, o, 'LEAVE') then perform app.fail('You cannot change leave for this office.'); end if;
  if p_end_on is null then
    update app.leaves set cancelled = true, updated_at = now(), updated_by = app.actor_label(a) where id = l.id;
    n := 'Leave cancelled (was ' || app.fmt_date(l.date_from) || ' to ' || app.fmt_date(l.date_to) || ')';
  else
    if p_end_on < l.date_from then perform app.fail('The last day cannot be before the leave started. Cancel the leave instead.'); end if;
    if p_end_on >= l.date_to then perform app.fail('Pick a day before the planned last day.'); end if;
    update app.leaves set date_to = p_end_on, updated_at = now(), updated_by = app.actor_label(a) where id = l.id;
    n := 'Leave ended early: last day ' || app.fmt_date(p_end_on) || ' (planned ' || app.fmt_date(l.date_to) || ')';
  end if;
  perform app.stamp(o.id, a);
  perform app.log(a, 'LEAVE', o, st, '[]', n, l.id::text);
end $$;

-- ---------------------------------------------------------------------------------------- requests (v2.3)
-- Who validates what (every validation is needed, in any order; HO HRM can validate at any time and that finishes it):
--   Transfer     → HR&Admin of the person's Region, the Transfer admin (HO User), HO HRM
--   Resignation  → HR&Admin of the person's Region, the Resign admin (HO User), HO HRM
--   New hire     → HR&Admin of the Region, the Hiring admin (HO User), HO HRM
--   Leave        → HR&Admin of the Region, or HO HRM (either one)
--   Confirmation → the Confirmation admin (HO User), HO HRM. Opens by itself 30 days before probation ends.
--   Removal      → HO HRM only
-- The starter's own step counts as approved. HO HRM's own actions apply at once (recorded, so they can be undone).
-- Who starts: the BM (own branch), AM (own Area Office's staff), RM (own Region Office's staff), HR&Admin (own Region), HO HRM.
-- A BM's, AM's or RM's resignation: HR&Admin, the Resign admin or HO HRM.

/** The place a role covers for an office: BM → office, AM → area, RM / HR&Admin → region; HO admins and HO HRM: everywhere (null). */
create function app.scope_of(p_role text, o app.offices) returns text language sql immutable as $$
  select case p_role when 'BM' then o.id when 'AM' then o.area_id when 'RM' then o.region_id when 'HRA' then o.region_id else null end $$;
/** HO admin categories are steps named HO_HIRING, HO_TRANSFER, HO_RESIGN, HO_CONFIRM. */
create function app.matches(a app.actor, p_role text, p_scope text) returns boolean language sql immutable as $$
  select case
    when p_role like 'HO\_%' then a.role = 'HO' and substr(p_role, 4) = any(coalesce(a.ho_roles, '{}'::text[]))
    else a.role = p_role and case p_role
      when 'BM' then a.office_id = p_scope
      when 'AM' then a.area_id = p_scope
      when 'RM' then a.region_id = p_scope
      when 'HRA' then a.region_id is null or a.region_id = p_scope
      else true end end $$;
/** Is there anyone who can sign in with this role at this place? (No BM in a branch = nobody to validate.) */
create function app.holder_exists(p_role text, p_scope text) returns boolean language sql stable as $$
  select case when p_role like 'HO\_%' then
      exists (select 1 from app.users u where u.is_active and u.role = 'HO' and substr(p_role, 4) = any(u.ho_roles))
    else exists (select 1 from app.users u join app.staff s on s.id = u.staff_ref join app.offices o on o.id = s.office_id
      where u.is_active and s.status = 'Active' and coalesce(u.role, app.role_for(s.designation, o.type)) = p_role
        and app.scope_of(p_role, o) is not distinct from p_scope)
    or exists (select 1 from app.users u where u.staff_ref is null and u.is_active and u.role = p_role
        and (p_role <> 'HRA' or u.region_id is null or u.region_id = p_scope)) end $$;
create function app.staff_role(s app.staff) returns text language sql stable as $$
  select coalesce((select u.role from app.users u where u.staff_ref = s.id), app.role_for(s.designation, (select type from app.offices where id = s.office_id))) $$;
create function app.step_label(p_role text, o app.offices) returns text language sql stable as $$
  select case p_role
    when 'BM' then 'BM, ' || app.label(o)
    when 'AM' then 'AM, ' || coalesce((select name from app.areas where id = o.area_id), '')
    when 'RM' then 'RM, ' || (select name from app.regions where id = o.region_id)
    when 'HRA' then 'HR&Admin, ' || (select name from app.regions where id = o.region_id)
    when 'HO_HIRING' then 'Hiring admin'
    when 'HO_TRANSFER' then 'Transfer admin'
    when 'HO_RESIGN' then 'Resign admin'
    when 'HO_CONFIRM' then 'Confirmation admin'
    else 'HO HRM' end $$;
create function app.mk_step(p_role text, o app.offices) returns jsonb language sql stable as $$
  select jsonb_build_object('role', p_role, 'scope', app.scope_of(p_role, o), 'label', app.step_label(p_role, o), 'status', 'Waiting',
    'missing', case when p_role = 'Admin' then false else not app.holder_exists(p_role, app.scope_of(p_role, o)) end) $$;
/** The head of an office: BM of a branch, AM of an Area Office, RM of a Region Office. */
create function app.head_role(o app.offices) returns text language sql immutable as $$
  select case o.type when 'Branch' then 'BM' when 'Area Office' then 'AM' else 'RM' end $$;

/** Chains. Transfers are validated on the person's (source) side; the destination is told. */
/** Chains. Transfers are validated on the person's (source) side; the destination is told.
    v2.4: a validator whose feature switch is off drops out; if nobody is left, HO HRM validates. */
create function app.chain(p_kind text, o app.offices) returns jsonb language sql stable as $$
  with want as (
    select x.role, x.n from (values
      ('TRANSFER', 'HRA', 1), ('TRANSFER', 'HO_TRANSFER', 2), ('TRANSFER', 'Admin', 3),
      ('RESIGN', 'HRA', 1), ('RESIGN', 'HO_RESIGN', 2), ('RESIGN', 'Admin', 3),
      ('HIRE', 'HRA', 1), ('HIRE', 'HO_HIRING', 2), ('HIRE', 'Admin', 3),
      ('LEAVE', 'HRA', 1),
      ('CONFIRM', 'HO_CONFIRM', 1), ('CONFIRM', 'Admin', 2),
      ('POSTING', 'HO_CONFIRM', 1), ('POSTING', 'Admin', 2), ('EXTEND', 'HO_CONFIRM', 1), ('EXTEND', 'Admin', 2),
      ('REMOVE', 'Admin', 1), ('STAFFID', 'Admin', 1), ('REJOIN', 'Admin', 1), ('UNDO', 'Admin', 1)) x(kind, role, n)
    where x.kind = p_kind
      and (p_kind in ('CONFIRM', 'POSTING', 'EXTEND', 'UNDO') or app.role_on(case when x.role like 'HO\_%' then 'HO' else x.role end, p_kind, o.region_id))
  )
  select coalesce((select jsonb_agg(app.mk_step(w.role, o) order by w.n) from want w), jsonb_build_array(app.mk_step('Admin', o))) $$;
create function app.leave_steps(o app.offices) returns jsonb language sql stable as $$ select app.chain('LEAVE', o) $$;

/** May this person start a transfer / resignation / new hire / leave for staff of this office?
    v2.4: HO Users can start them too (new hires: the Hiring admin only), and every non-Admin needs the feature switched on. */
create function app.can_start(a app.actor, o app.offices, p_kind text, p_target text default 'Staff') returns boolean language sql stable as $$
  select coalesce(o.is_active, false) and (a.role = 'Admin' or app.perm(a, p_kind, o.region_id)) and case
    when a.role = 'Admin' then true
    when a.role = 'HO' then p_kind <> 'HIRE' or app.matches(a, 'HO_HIRING', null)
    when p_kind = 'RESIGN' and p_target in ('BM', 'AM', 'RM') then a.role = 'HRA' and app.can_view(a, o)
    when a.role = 'HRA' then app.can_view(a, o)
    when a.role = 'BM' then o.type = 'Branch' and o.id = a.office_id
    when a.role = 'AM' then o.type = 'Area Office' and o.area_id = a.area_id
    when a.role = 'RM' then o.type = 'Region Office' and o.region_id = a.region_id
    else false end $$;
create function app.start_rule(p_kind text) returns text language sql immutable as $$
  select case p_kind
    when 'RESIGN_MGR' then 'A Branch, Area or Regional Manager''s resignation is started by HR&Admin, an HO User or HO HRM.'
    else 'You cannot start this here: it is switched off for you, or it belongs to another office. HR&Admin of the Region, an HO User or HO HRM can do it.' end $$;

/** Steps the starter covers themselves count as approved. */
create function app.pre_approve(p_steps jsonb, a app.actor) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(case when st->>'role' <> 'Admin' and app.matches(a, st->>'role', st->>'scope')
      then st || jsonb_build_object('status', 'Approved', 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'note', 'Started this request', 'auto', true)
      else st end order by i), '[]')
  from jsonb_array_elements(p_steps) with ordinality as e(st, i) $$;

/** Who hears about a request: everyone on its steps (HO HRM included), plus the people around it. */
create function app.audience(r app.requests) returns table (role text, scope text) language sql stable as $$
  select distinct x.role, x.scope from (
    select st->>'role' as role, st->>'scope' as scope from jsonb_array_elements(r.steps) st
    union all select 'AM', o.area_id from app.offices o where o.id = r.office_id and o.area_id is not null
    union all select app.head_role(o), app.scope_of(app.head_role(o), o) from app.offices o where o.id = r.office_id
    union all select 'HRA', o.region_id from app.offices o where o.id = r.office_id and r.kind in ('RESIGN', 'CONFIRM', 'REMOVE', 'POSTING', 'EXTEND', 'UNDO')
    union all select 'HO_HIRING', null where r.kind = 'CONFIRM'
    union all select 'AM', t.area_id from app.offices t where t.id = r.to_office_id and t.area_id is not null
    union all select 'HRA', t.region_id from app.offices t where t.id = r.to_office_id
    union all select app.head_role(t), app.scope_of(app.head_role(t), t) from app.offices t where t.id = r.to_office_id
  ) x where x.scope is not null or x.role = 'Admin' or x.role like 'HO\_%' $$;

create function app.notify(p_req uuid, p_text text, p_role text, p_scope text) returns void language sql as $$
  insert into app.notices (request_id, text, role, scope_id) values (p_req, p_text, p_role, p_scope) $$;
create function app.notify_user(p_req uuid, p_text text, p_user text) returns void language sql as $$
  insert into app.notices (request_id, text, user_id) select p_req, p_text, p_user where p_user is not null $$;
/** Tell the request's audience (not the person who acted), and the starter when someone else acted. */
create function app.notify_all(r app.requests, p_text text, a app.actor) returns void language plpgsql as $$
declare x record;
begin
  for x in select * from app.audience(r) loop
    if not app.matches(a, x.role, x.scope) then perform app.notify(r.id, p_text, x.role, x.scope); end if;
  end loop;
  if r.created_by_user is distinct from a.user_id then perform app.notify_user(r.id, p_text, r.created_by_user); end if;
end $$;

create function app.req_text(r app.requests) returns text language sql stable as $$
  select case r.kind
    when 'HIRE' then 'new hire ' || r.name || ' (' || r.staff_id || '), ' || r.designation || ' at ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
    when 'TRANSFER' then 'transfer of ' || r.name || ' (' || r.staff_id || ') from ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
      || ' to ' || coalesce((select app.label(o) from app.offices o where o.id = r.to_office_id), '')
    when 'RESIGN' then case when r.payload->>'resignType' = 'Temporary' then 'temporary ' else '' end || 'resignation of ' || r.name || ' (' || r.staff_id || '), ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
    when 'LEAVE' then coalesce(r.payload->>'type', 'leave') || ' leave (' || lower(coalesce(r.payload->>'category', '')) || ') for ' || r.name || ' (' || r.staff_id || '), '
      || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '') || ': ' || app.fmt_date((r.payload->>'from')::date) || ' to ' || app.fmt_date((r.payload->>'to')::date)
    when 'CONFIRM' then 'confirmation of ' || r.name || ' (' || r.staff_id || '), ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
      || case when r.payload->>'training' = 'true' then ' — training ends ' else ' — probation ends ' end || app.fmt_date((r.payload->>'probationEnd')::date)
    when 'REJOIN' then 'rejoining of ' || r.name || ' (' || r.staff_id || ') at ' || coalesce((select app.label(o) from app.offices o where o.id = coalesce(r.to_office_id, r.office_id)), '')
      || ' from ' || app.fmt_date((r.payload->>'date')::date)
    when 'POSTING' then 'final posting of trainee ' || r.name || ' (' || r.staff_id || ') from ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
      || ' to ' || coalesce((select app.label(o) from app.offices o where o.id = r.to_office_id), '') || ' as ' || coalesce(r.payload->>'toDesignation', '')
    when 'EXTEND' then 'training extension for ' || r.name || ' (' || r.staff_id || '), ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
      || ': ' || coalesce(r.payload->>'months', '?') || ' month(s), training now ends ' || app.fmt_date((r.payload->>'newEnd')::date)
    when 'UNDO' then 'restore (undo) of the ' || coalesce(r.payload->>'targetText', 'request') || ' — ' || r.name || ' (' || r.staff_id || ') goes back to how they were'
    when 'STAFFID' then 'Staff ID change for ' || r.name || ': ' || coalesce(r.payload->>'from', '') || ' → ' || coalesce(r.payload->>'to', '')
      || ', ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
    else 'removal of ' || r.name || ' (' || r.staff_id || '), ' || coalesce((select app.label(o) from app.offices o where o.id = r.office_id), '')
      || ' — ' || coalesce(r.payload->>'reason', '') end $$;

create function app.j_request(r app.requests) returns jsonb language sql stable as $$
  select jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'staffRef', r.staff_ref, 'staffId', r.staff_id, 'name', r.name,
    'designation', r.designation, 'program', r.program, 'officeId', r.office_id,
    'officeName', coalesce((select app.label(o) from app.offices o where o.id = r.office_id), r.office_id),
    'toOfficeId', r.to_office_id, 'toOfficeName', (select app.label(o) from app.offices o where o.id = r.to_office_id),
    'payload', r.payload, 'steps', r.steps, 'createdBy', r.created_by, 'createdByUser', r.created_by_user, 'createdAt', app.iso(r.created_at),
    'decidedBy', r.decided_by, 'decidedAt', app.iso(r.decided_at), 'decisionNote', r.decision_note, 'resultRef', r.result_ref,
    'undoneBy', r.undone_by, 'undoneAt', app.iso(r.undone_at)) $$;

/** One open transfer / resignation / removal per person at a time. */
create function app.check_open(p_staff uuid) returns void language plpgsql stable as $$
declare k text;
begin
  select kind into k from app.requests where staff_ref = p_staff and status = 'Pending' and kind in ('TRANSFER', 'RESIGN', 'REMOVE', 'POSTING', 'UNDO') limit 1;
  if k is not null then
    perform app.fail('This person already has a ' || lower(case k when 'TRANSFER' then 'transfer' when 'RESIGN' then 'resignation' when 'POSTING' then 'final posting' when 'UNDO' then 'restore' else 'removal' end)
      || ' request waiting. Finish or cancel that one first.');
  end if;
  select kind into k from app.requests where staff_ref = p_staff and status = 'Scheduled' limit 1;
  if k is not null then
    perform app.fail('This person already has a ' || case k when 'TRANSFER' then 'transfer' when 'POSTING' then 'final posting' else 'resignation' end
      || ' scheduled. HO HRM can undo it on the ' || case k when 'TRANSFER' then 'Transfers' else 'Resignations' end || ' page.');
  end if;
end $$;

/** Offices where a request can be started: Admin, HO, RM, AM, BM, HR&Admin within what they can see. */
create function app.request_office(p_office text, a app.actor) returns app.offices language plpgsql as $$
declare o app.offices;
begin
  select * into o from app.offices where id = p_office;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if not o.is_active then perform app.fail('This office is deactivated.'); end if;
  if a.role not in ('Admin', 'HO', 'RM', 'AM', 'BM', 'HRA') or not app.can_view(a, o) then perform app.fail('You cannot act on this office.'); end if;
  if not app.perm(a, 'REMOVE', o.region_id) then perform app.fail('Delete is switched off for you. Ask HR&Admin or HO HRM.'); end if;
  return o;
end $$;

create function app.new_request(a app.actor, p_kind text, p_staff app.staff, p_office app.offices, p_to app.offices, p_payload jsonb, p_steps jsonb,
                                p_name text default null, p_staff_id text default null, p_designation text default null, p_program text default null)
returns app.requests language plpgsql as $$
declare r app.requests;
begin
  insert into app.requests (kind, staff_ref, staff_id, name, designation, program, office_id, to_office_id, payload, steps, created_by_user, created_by)
  values (p_kind, p_staff.id, coalesce(p_staff_id, p_staff.staff_id), coalesce(p_name, p_staff.name), coalesce(p_designation, p_staff.designation, ''),
    coalesce(p_program, p_staff.program, ''), p_office.id, p_to.id, p_payload, app.pre_approve(p_steps, a), a.user_id, app.actor_label(a))
  returning * into r;
  return r;
end $$;

/** HO HRM's direct action: recorded as an approved request (so it can be undone), everyone concerned is told. */
create function app.record_direct(a app.actor, r app.requests, p_result text) returns app.requests language plpgsql as $$
begin
  update app.requests set status = 'Approved', decided_by = app.actor_label(a), decided_at = now(), result_ref = p_result,
    steps = (select coalesce(jsonb_agg(case when st->>'role' = 'Admin'
        then st || jsonb_build_object('status', 'Approved', 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()))
        else st || jsonb_build_object('status', 'Superseded', 'note', 'Done directly by HO HRM') end order by i), '[]')
      from jsonb_array_elements(r.steps) with ordinality e(st, i))
  where id = r.id returning * into r;
  perform app.notify_all(r, 'HO HRM did this directly: ' || app.req_text(r) || '.', a);
  return r;
end $$;

/** v2.4.6: resignation type and reason. Temporary resignations leave the roster as "Temporarily resigned" and can rejoin. */
create function app.resign_reason(p jsonb) returns text language sql immutable as $$
  select case when p->>'resignType' = 'Temporary' then 'Temporarily resigned' else 'Resigned' end $$;
create function app.resign_note(p jsonb) returns text language sql immutable as $$
  select coalesce(nullif(p->>'reasonType', ''), 'Others') || coalesce(' — ' || nullif(btrim(p->>'reason'), ''), '') $$;

/** v2.4.6: bring a temporarily resigned person back (same office or another, same or another designation). */
create function app.do_rejoin(a app.actor, cur app.staff, t app.offices, d text, dt date) returns jsonb language plpgsql as $$
declare f app.offices; tr app.transfers; out jsonb;
begin
  select * into f from app.offices where id = cur.office_id;
  out := jsonb_build_object('prevReason', cur.removed_reason, 'prevNote', cur.removed_note, 'prevDate', cur.removed_on, 'prevDesignation', cur.designation, 'fromOfficeId', f.id);
  update app.staff set status = 'Active', removed_reason = null, removed_note = null, removed_on = null, removed_by = null,
    updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  perform app.stamp(f.id, a);
  perform app.log(a, 'RESTORE', f, cur, '[]', 'Rejoined on ' || app.fmt_date(dt) || ' after ' || case when out->>'prevReason' = 'Suspended' then 'a suspension' else 'a temporary resignation' end || '. Login works again.');
  if t.id <> f.id then
    tr := app.do_transfer(a, cur, f, t, jsonb_build_object('toDesignation', d, 'fromDesignation', cur.designation, 'effectiveDate', dt, 'note', 'On rejoining'));
    out := out || jsonb_build_object('transferId', tr.id);
  elsif d <> cur.designation then
    update app.staff set designation = d, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
    perform app.log(a, 'EDIT', f, cur, jsonb_build_array(jsonb_build_object('field', 'Designation', 'from', out->>'prevDesignation', 'to', d)), 'On rejoining.');
  end if;
  return out;
end $$;

/** v2.4.3: a Staff ID may belong to one active person only. */
create function app.check_staff_id(p_id text, p_except uuid) returns void language plpgsql stable as $$
declare d app.staff; dofc text;
begin
  if btrim(coalesce(p_id, '')) = '' then perform app.fail('Staff ID is required.'); end if;
  if lower(btrim(p_id)) = 'missing id' then return; end if;  -- v2.4.30: trainees without an ID yet
  select * into d from app.staff where staff_id = p_id and status = 'Active' and id <> p_except limit 1;
  if d.id is not null then
    select app.label(x) into dofc from app.offices x where x.id = d.office_id;
    perform app.fail('Staff ID ' || p_id || ' already belongs to ' || d.name || ' (' || dofc || '). Check the number.');
  end if;
end $$;

/** Change a Staff ID (and the login username that follows it). */
create function app.set_staff_id(a app.actor, cur app.staff, p_new text) returns app.staff language plpgsql as $$
declare o app.offices; old text := cur.staff_id;
begin
  select * into o from app.offices where id = cur.office_id;
  update app.staff set staff_id = p_new, prev_staff_id = old, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  update app.users set username = app.unique_username(p_new) where staff_ref = cur.id;
  perform app.stamp(o.id, a);
  perform app.log(a, 'EDIT', o, cur, jsonb_build_array(jsonb_build_object('field', 'Staff ID', 'from', old, 'to', p_new)));
  return cur;
end $$;

/** v2.4.3: a validated transfer / resignation dated after today waits as "Scheduled" and takes effect on its date. */
create function app.today() returns date language sql stable as $$ select (now() at time zone 'Asia/Dhaka')::date $$;

create function app.schedule(a app.actor, r app.requests, n text, p_eff date) returns app.requests language plpgsql as $$
declare adm boolean := a.role = 'Admin';
begin
  update app.requests set status = 'Scheduled', decided_by = app.actor_label(a), decided_at = now(), decision_note = coalesce(n, ''),
    payload = payload || jsonb_build_object(case when kind in ('TRANSFER', 'POSTING') then 'effectiveDate' else 'effectiveOn' end, p_eff, 'scheduledBy', a.user_id),
    steps = (select coalesce(jsonb_agg(case
        when adm and st->>'role' = 'Admin' then st || jsonb_build_object('status', 'Approved', 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'note', n)
        when adm and st->>'status' = 'Waiting' then st || jsonb_build_object('status', 'Superseded', 'note', 'HO HRM validated before this step')
        else st end order by i), '[]')
      from jsonb_array_elements(r.steps) with ordinality e(st, i))
  where id = r.id returning * into r;
  perform app.notify_all(r, 'HO HRM validated the ' || app.req_text(r) || '. Takes effect on ' || app.fmt_date(p_eff) || '.', a);
  perform app.log(a, 'REQUEST', (select o from app.offices o where o.id = r.office_id), null, '[]',
    'Scheduled for ' || app.fmt_date(p_eff) || ': ' || app.req_text(r) || '.', r.id::text);
  return r;
end $$;

/** Carry out every scheduled transfer / resignation whose date has come. Runs on every page load and on the keep-alive. */
create function app.apply_scheduled() returns int language plpgsql as $$
declare x app.requests; a app.actor; cur app.staff; f app.offices; t app.offices; tr app.transfers; res text; n int := 0; eff date; msg text;
begin
  if not exists (select 1 from app.requests where status = 'Scheduled'
      and coalesce(payload->>'effectiveDate', payload->>'effectiveOn')::date <= app.today()) then
    return 0;
  end if;
  perform pg_advisory_xact_lock(424243);
  for x in select * from app.requests where status = 'Scheduled'
      and coalesce(payload->>'effectiveDate', payload->>'effectiveOn')::date <= app.today() order by created_at for update loop
    a := app.actor_for((select u from app.users u where u.id = x.payload->>'scheduledBy'));
    if a.user_id is null then a := app.actor_for((select u from app.users u where u.role = 'Admin' and u.is_active order by u.id limit 1)); end if;
    begin
      select * into cur from app.staff where id = x.staff_ref for update;
      if cur.id is null or cur.status <> 'Active' then perform app.fail(x.name || ' is no longer on the active roster.'); end if;
      if cur.office_id <> x.office_id then perform app.fail(x.name || ' has moved since this was validated.'); end if;
      select * into f from app.offices where id = x.office_id;
      if x.kind = 'TRANSFER' then
        select * into t from app.offices where id = x.to_office_id;
        if t.id is null or not t.is_active then perform app.fail('The destination office is closed.'); end if;
        tr := app.do_transfer(a, cur, f, t, x.payload);
        res := tr.id::text;
      elsif x.kind = 'POSTING' then
        select * into t from app.offices where id = x.to_office_id;
        if t.id is null or not t.is_active then perform app.fail('The destination office is closed.'); end if;
        update app.requests set payload = payload || app.do_posting(a, cur, f, t, x.payload, x.id) where id = x.id;
        res := cur.id::text;
      else
        eff := (x.payload->>'effectiveOn')::date;
        cur := app.do_remove(a, cur, app.resign_reason(x.payload), app.resign_note(x.payload), eff);
        res := cur.id::text;
      end if;
      update app.requests set status = 'Approved', result_ref = res where id = x.id returning * into x;
      perform app.notify_all(x, 'Took effect today: ' || app.req_text(x) || '.', a);
      n := n + 1;
    exception when others then
      msg := sqlerrm;
      update app.requests set status = 'Cancelled', decision_note = 'Could not take effect: ' || msg where id = x.id returning * into x;
      perform app.notify(x.id, 'The scheduled ' || app.req_text(x) || ' could not take effect: ' || msg || ' Start it again if still needed.', 'Admin', null);
    end;
  end loop;
  return n;
end $$;

-- the actual changes (used directly by HO HRM, or when a request is validated)
create function app.do_hire(a app.actor, o app.offices, v jsonb) returns app.staff language plpgsql as $$
declare s app.staff; r text;
begin
  insert into app.staff (staff_id, name, designation, program, remarks, office_id, dob, joined_on, employment, probation_months, probation_end,
    gender, district, trainee_id, training_start, training_end, contract_end, confirmed_on, created_by, updated_by)
  values (v->>'staffId', v->>'name', v->>'designation', v->>'program', coalesce(v->>'remarks', ''), o.id, nullif(coalesce(v->>'dob', ''), '')::date,
    nullif(coalesce(v->>'joinedOn', ''), '')::date, coalesce(v->>'employment', 'Permanent'), (v->>'probationMonths')::int,
    case when v->>'employment' = 'Probation' then (nullif(v->>'joinedOn', '')::date + ((v->>'probationMonths')::int * interval '1 month'))::date end,
    coalesce(v->>'gender', ''), coalesce(v->>'district', ''), coalesce(v->>'traineeId', ''),
    nullif(coalesce(v->>'trainingStart', ''), '')::date, nullif(coalesce(v->>'trainingEnd', ''), '')::date,
    nullif(coalesce(v->>'contractEnd', ''), '')::date, nullif(coalesce(v->>'confirmedOn', ''), '')::date, app.actor_label(a), app.actor_label(a))
  returning * into s;
  insert into app.users (id, username, full_name, staff_ref) values ('u-' || s.id, app.unique_username(s.staff_id), s.name, s.id);
  perform app.stamp(o.id, a);
  r := app.role_for(s.designation, o.type);
  perform app.log(a, 'ADD', o, s, '[]', case when r <> 'Staff' then 'Can sign in as ' || app.role_label(r) || ' with Staff ID ' || s.staff_id end);
  return s;
end $$;

create function app.do_remove(a app.actor, cur app.staff, p_reason text, p_note text, p_date date) returns app.staff language plpgsql as $$
declare o app.offices;
begin
  select * into o from app.offices where id = cur.office_id;
  update app.staff set status = 'Removed', removed_reason = p_reason, removed_note = nullif(p_note, ''), removed_on = p_date,
    removed_by = app.actor_label(a), updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  perform app.stamp(o.id, a);
  perform app.log(a, case when p_reason in ('Resigned', 'Temporarily resigned') then 'RESIGN' else 'REMOVE' end, o, cur, '[]',
    p_reason || case when coalesce(p_note, '') <> '' then ' — ' || p_note else '' end || ', effective ' || app.fmt_date(p_date) || '. Login stopped.');
  return cur;
end $$;

create function app.do_transfer(a app.actor, cur app.staff, f app.offices, t app.offices, p jsonb) returns app.transfers language plpgsql as $$
declare tr app.transfers; d text := p->>'toDesignation'; eff date := (p->>'effectiveDate')::date;
  ord text := coalesce(p->>'orderRef', ''); nt text := coalesce(p->>'note', ''); ch jsonb;
begin
  insert into app.transfers (staff_ref, staff_id, name, program, from_office_id, from_office_name, from_area_id, from_region_id, from_designation,
    to_office_id, to_office_name, to_area_id, to_region_id, to_designation, effective_date, order_ref, note, created_by, created_by_role)
  values (cur.id, cur.staff_id, cur.name, cur.program, f.id, app.label(f), f.area_id, f.region_id, cur.designation,
    t.id, app.label(t), t.area_id, t.region_id, d, eff, ord, nt, coalesce(p->>'requestedBy', app.actor_label(a)), a.role)
  returning * into tr;
  update app.staff set office_id = t.id, designation = d, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id;
  update app.requests set office_id = t.id where kind = 'CONFIRM' and status = 'Pending' and staff_ref = cur.id;  -- the confirmation follows the person
  perform app.stamp(f.id, a);
  perform app.stamp(t.id, a);
  ch := jsonb_build_array(jsonb_build_object('field', 'Office', 'from', tr.from_office_name, 'to', tr.to_office_name));
  if cur.designation <> d then ch := ch || jsonb_build_object('field', 'Designation', 'from', cur.designation, 'to', d); end if;
  perform app.log(a, 'TRANSFER', f, cur, ch,
    'Effective ' || app.fmt_date(eff) || case when ord <> '' then ' · Order ' || ord else '' end || case when nt <> '' then ' · ' || nt else '' end,
    tr.id::text, t);
  return tr;
end $$;

/** Put a transfer back: the person returns to the old office and designation. */
create function app.undo_transfer(a app.actor, p_id uuid) returns void language plpgsql as $$
declare tr app.transfers; cur app.staff; f app.offices; t app.offices;
begin
  select * into tr from app.transfers where id = p_id for update;
  if tr.id is null then perform app.fail('Transfer not found.'); end if;
  if tr.undone_at is not null then perform app.fail('This transfer is already undone.'); end if;
  select * into cur from app.staff where id = tr.staff_ref for update;
  if cur.id is null or cur.status <> 'Active' or cur.office_id <> tr.to_office_id then
    perform app.fail('Cannot undo: ' || tr.name || ' is no longer active at ' || tr.to_office_name || '.');
  end if;
  if exists (select 1 from app.transfers x where x.staff_ref = tr.staff_ref and x.undone_at is null and x.created_at > tr.created_at) then
    perform app.fail('Cannot undo: ' || tr.name || ' has a later transfer. Undo that one first.');
  end if;
  select * into f from app.offices where id = tr.from_office_id;
  select * into t from app.offices where id = tr.to_office_id;
  if f.id is null or not f.is_active then perform app.fail('Cannot undo: the old office is closed.'); end if;
  update app.staff set office_id = f.id, designation = tr.from_designation, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id;
  update app.transfers set undone_at = now(), undone_by = app.actor_label(a) where id = tr.id;
  perform app.stamp(f.id, a);
  perform app.stamp(t.id, a);
  perform app.log(a, 'TRANSFER', t, cur, jsonb_build_array(jsonb_build_object('field', 'Office', 'from', tr.to_office_name, 'to', tr.from_office_name)),
    'Transfer undone by HO HRM (was effective ' || app.fmt_date(tr.effective_date) || '). Back at ' || tr.from_office_name || '.', tr.id::text, f);
end $$;

-- ---- starting requests ---------------------------------------------------------------------------------------------
/** New hire. HO HRM: added at once. Others: validated by HR&Admin, the Hiring admin and HO HRM (not counted until then).
    The Staff ID must be new: a number already on the roster (or waiting as a hire) is refused. */
create function public.api_add_staff(p_token text, p_office_id text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); o app.offices; v jsonb; s app.staff; r app.requests; nos app.staff; d app.staff; dofc text;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if not app.can_start(a, o, 'HIRE') then perform app.fail(case when not o.is_active then 'This office is deactivated.' else app.start_rule('HIRE') end); end if;
  v := app.validate_staff(o, p_input, null);
  if v->>'joinedOn' = '' then perform app.fail('The joining date is required for a new hire.'); end if;
  select * into d from app.staff where staff_id = v->>'staffId' and lower(v->>'staffId') <> 'missing id'
    and not (status = 'Removed' and removed_reason = 'Added by mistake') order by (status = 'Active') desc limit 1;  -- v2.4.35: a wrong entry frees its ID
  if d.id is not null then
    select app.label(x) into dofc from app.offices x where x.id = d.office_id;
    perform app.fail('Staff ID ' || (v->>'staffId') || ' already belongs to ' || d.name || ' (' || d.designation || ', ' || dofc || ')'
      || case when d.status <> 'Active' then ', who left on ' || app.fmt_date(d.removed_on) else '' end || '. Enter the correct Staff ID.');
  end if;
  if lower(v->>'staffId') <> 'missing id' and exists (select 1 from app.requests q where q.kind = 'HIRE' and q.status = 'Pending' and q.staff_id = v->>'staffId') then
    perform app.fail('Staff ID ' || (v->>'staffId') || ' is already waiting as a new hire. Enter the correct Staff ID.');
  end if;
  if a.role = 'Admin' then
    s := app.do_hire(a, o, v);
    r := app.new_request(a, 'HIRE', s, o, null, v, app.chain('HIRE', o));
    perform app.record_direct(a, r, s.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  r := app.new_request(a, 'HIRE', nos, o, null, v, app.chain('HIRE', o), v->>'name', v->>'staffId', v->>'designation', v->>'program');
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || '.', a);
  perform app.log(a, 'REQUEST', o, null, '[]', 'New hire requested: ' || (v->>'name') || ' (' || (v->>'staffId') || '), ' || (v->>'designation')
    || case when v->>'employment' = 'Probation' then ', on probation (' || (v->>'probationMonths') || ' months)' else ', permanent' end, r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** Remove (mostly "Added by mistake"). HO HRM: at once. Everyone else: waits for HO HRM. */
create function public.api_remove_staff(p_token text, p_ref uuid, p_reason text, p_note text, p_date date) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; o app.offices; n text := btrim(coalesce(p_note, '')); r app.requests; p jsonb;
begin
  if p_reason = 'Resigned' then perform app.fail('Use the Resign button for resignations.'); end if;
  if coalesce(p_reason, '') not in ('Added by mistake', 'Terminated', 'Dismissed', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other') then  -- v2.4.9: HR's Inactive Types
    perform app.fail('Choose a reason.'); end if;
  if p_reason = 'Other' and n = '' then perform app.fail('Write a note for "Other".'); end if;
  if p_date is null then perform app.fail('Choose the effective date.'); end if;
  select * into cur from app.staff where id = p_ref for update;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  if cur.status <> 'Active' then perform app.fail('This person is already removed.'); end if;
  if cur.id = a.staff_ref then perform app.fail('You cannot remove yourself.'); end if;
  o := app.request_office(cur.office_id, a);
  perform app.check_open(cur.id);
  p := jsonb_build_object('reason', p_reason, 'note', n, 'date', p_date);
  r := app.new_request(a, 'REMOVE', cur, o, null, p, jsonb_build_array(app.mk_step('Admin', o)));
  if a.role = 'Admin' then
    cur := app.do_remove(a, cur, p_reason, n, p_date);
    perform app.record_direct(a, r, cur.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || '. Waiting for HO HRM.', a);
  perform app.log(a, 'REQUEST', o, cur, '[]', 'Removal requested (' || p_reason || case when n <> '' then ' — ' || n else '' end || '). Waiting for HO HRM.', r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** Transfer. HO HRM: at once. Others (BM / AM / RM for their own office's staff, HR&Admin for their Region): validated by the
    person's HR&Admin, the Transfer admin and HO HRM. The destination is told. */
create function public.api_transfer(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; f app.offices; t app.offices; r app.requests; tr app.transfers; p jsonb;
  d text := coalesce(p_input->>'toDesignation', '');
begin
  if coalesce(p_input->>'toOfficeId', '') = '' then perform app.fail('Choose the destination office.'); end if;
  if d = '' then perform app.fail('Choose the designation at the new office.'); end if;
  -- v2.4: the starter gives the application date (and may suggest an effective date); HO HRM sets the effective date when validating
  if a.role = 'Admin' and coalesce(p_input->>'effectiveDate', '') = '' then perform app.fail('Choose the effective date.'); end if;
  if a.role <> 'Admin' and coalesce(p_input->>'appliedOn', '') = '' then perform app.fail('Choose the application date.'); end if;
  if coalesce(p_input->>'appliedOn', '') <> '' and (p_input->>'appliedOn')::date > (now() at time zone 'Asia/Dhaka')::date then
    perform app.fail('The application date cannot be in the future.');
  end if;
  select * into cur from app.staff where id = (p_input->>'staffRef')::uuid for update;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  if cur.status <> 'Active' then perform app.fail('Only active staff can be transferred.'); end if;
  if cur.id = a.staff_ref then perform app.fail('You cannot start your own transfer.'); end if;
  select * into f from app.offices where id = cur.office_id;
  select * into t from app.offices where id = p_input->>'toOfficeId';
  if t.id is null then perform app.fail('Office not found.'); end if;
  if not t.is_active or not f.is_active then perform app.fail('This office is deactivated.'); end if;
  if not app.can_start(a, f, 'TRANSFER') then perform app.fail(app.start_rule('TRANSFER')); end if;
  if f.id = t.id then perform app.fail('Choose a different office.'); end if;
  if not app.allowed_designation(t, d) then perform app.fail('"' || d || '" is not on the ' || t.type || ' designation list.'); end if;
  perform app.check_open(cur.id);
  p := jsonb_build_object('toDesignation', d, 'fromDesignation', cur.designation, 'effectiveDate', nullif(p_input->>'effectiveDate', ''),
    'appliedOn', nullif(p_input->>'appliedOn', ''),
    'orderRef', app.norm(p_input->>'orderRef'), 'note', btrim(coalesce(p_input->>'note', '')), 'requestedBy', app.actor_label(a));
  r := app.new_request(a, 'TRANSFER', cur, f, t, p, app.chain('TRANSFER', f));
  if a.role = 'Admin' then
    if (p->>'effectiveDate')::date > app.today() then
      r := app.schedule(a, r, '', (p->>'effectiveDate')::date);
      return jsonb_build_object('applied', false, 'scheduled', true, 'requestId', r.id);
    end if;
    tr := app.do_transfer(a, cur, f, t, p);
    perform app.record_direct(a, r, tr.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || ' (applied ' || app.fmt_date((p->>'appliedOn')::date) || ').', a);
  perform app.log(a, 'REQUEST', f, cur, '[]', 'Transfer requested to ' || app.label(t) || ' as ' || d || ', applied ' || app.fmt_date((p->>'appliedOn')::date)
    || coalesce(', suggested effective ' || app.fmt_date(nullif(p->>'effectiveDate', '')::date), '') || '.', r.id::text, t);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** Resignation. HO HRM: at once (needs the leaving date). Others: validated by HR&Admin, the Resign admin and HO HRM. */
create function public.api_apply_resignation(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); st app.staff; o app.offices; r app.requests; tr text; p jsonb;
  rs text := btrim(coalesce(p_input->>'reason', '')); ap date; eff date;
  rt text := coalesce(nullif(p_input->>'reasonType', ''), case when btrim(coalesce(p_input->>'reason', '')) <> '' then 'Other' end);
  ty text := coalesce(nullif(p_input->>'resignType', ''), 'Normal');
begin
  -- v2.4.6: type (normal / temporary) and reason (personal / financial irregularities / others, with a note)
  if ty not in ('Normal', 'Temporary') then perform app.fail('Choose normal or temporary resignation.'); end if;
  -- v2.4.11: the reason is HR's Inactive Type list; On Hold / Suspended are temporary (they can rejoin)
  if rt is null or rt not in ('Resigned', 'Terminated', 'Dismissed', 'On Hold', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other') then perform app.fail('Choose the reason.'); end if;
  if rt = 'Other' and rs = '' then perform app.fail('Write the reason (needed for "Other").'); end if;
  if rt in ('On Hold', 'Suspended') then ty := 'Temporary'; end if;
  if a.role <> 'Admin' and coalesce(p_input->>'appliedOn', '') = '' then perform app.fail('Choose the application date.'); end if;
  ap := nullif(p_input->>'appliedOn', '')::date;
  if ap > (now() at time zone 'Asia/Dhaka')::date then perform app.fail('The application date cannot be in the future.'); end if;
  select * into st from app.staff where id = (p_input->>'staffRef')::uuid for update;
  if st.id is null then perform app.fail('Staff record not found.'); end if;
  if st.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  if st.id = a.staff_ref then perform app.fail('You cannot start your own resignation.'); end if;
  select * into o from app.offices where id = st.office_id;
  if not o.is_active then perform app.fail('This office is deactivated.'); end if;
  tr := app.staff_role(st);
  if not app.can_start(a, o, 'RESIGN', tr) then
    perform app.fail(app.start_rule(case when tr in ('BM', 'AM', 'RM') then 'RESIGN_MGR' else 'RESIGN' end));
  end if;
  perform app.check_open(st.id);
  p := jsonb_build_object('reason', rs, 'reasonType', rt, 'resignType', ty, 'appliedOn', ap, 'suggestedOn', nullif(p_input->>'suggestedOn', ''));
  if nullif(p_input->>'suggestedOn', '')::date < ap then perform app.fail('The effective date cannot be before the application date.'); end if;
  r := app.new_request(a, 'RESIGN', st, o, null, p, app.chain('RESIGN', o));
  if a.role = 'Admin' then
    if coalesce(p_input->>'effectiveOn', '') = '' then perform app.fail('Choose the date the person leaves (last working day).'); end if;
    eff := (p_input->>'effectiveOn')::date;
    if eff < ap then perform app.fail('The leaving date cannot be before the application date.'); end if;
    update app.requests set payload = payload || jsonb_build_object('effectiveOn', eff) where id = r.id returning * into r;
    if eff > app.today() then
      r := app.schedule(a, r, '', eff);
      return jsonb_build_object('applied', false, 'scheduled', true, 'requestId', r.id);
    end if;
    st := app.do_remove(a, st, app.resign_reason(r.payload), app.resign_note(r.payload), eff);
    perform app.record_direct(a, r, st.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || ' (applied ' || app.fmt_date(ap) || ').', a);
  perform app.log(a, 'REQUEST', o, st, '[]', case when ty = 'Temporary' then 'Temporary resignation' else 'Resignation' end || ' applied on ' || app.fmt_date(ap) || ' · ' || app.resign_note(p) || '.', r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** v2.4.6: rejoin after a temporary resignation. HO HRM: at once. HR&Admin (own Region) and HO Users: request → HO HRM. */
create function public.api_rejoin(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; f app.offices; t app.offices; r app.requests; d text; dt date; x jsonb;
begin
  select * into cur from app.staff where id = (p_input->>'staffRef')::uuid for update;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  if cur.status <> 'Removed' or cur.removed_reason not in ('Temporarily resigned', 'Suspended') then perform app.fail(cur.name || ' is not temporarily resigned or suspended.'); end if;
  select * into f from app.offices where id = cur.office_id;
  select * into t from app.offices where id = coalesce(nullif(p_input->>'toOfficeId', ''), cur.office_id);
  if t.id is null then perform app.fail('Office not found.'); end if;
  if not t.is_active then perform app.fail('That office is closed.'); end if;
  d := coalesce(nullif(p_input->>'designation', ''), cur.designation);
  if not app.allowed_designation(t, d) then perform app.fail('"' || d || '" is not on the ' || t.type || ' designation list. Choose the designation.'); end if;
  dt := coalesce(nullif(p_input->>'date', '')::date, app.today());
  if dt > app.today() then perform app.fail('The rejoining date cannot be in the future.'); end if;
  if dt < cur.removed_on then perform app.fail('The rejoining date cannot be before the resignation (' || app.fmt_date(cur.removed_on) || ').'); end if;
  if a.role not in ('Admin', 'HO') and not (a.role = 'HRA' and (app.can_view(a, f) or app.can_view(a, t))) then
    perform app.fail('Only HO HRM, HO Users and HR&Admin can rejoin someone.');
  end if;
  if exists (select 1 from app.requests where kind = 'REJOIN' and status = 'Pending' and staff_ref = cur.id) then
    perform app.fail('A rejoining request for ' || cur.name || ' is already waiting.');
  end if;
  r := app.new_request(a, 'REJOIN', cur, f, case when t.id <> f.id then t end, jsonb_build_object('designation', d, 'date', dt), app.chain('REJOIN', f));
  if a.role = 'Admin' then
    x := app.do_rejoin(a, cur, t, d, dt);
    update app.requests set payload = payload || x where id = r.id returning * into r;
    perform app.record_direct(a, r, cur.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || '.', a);
  perform app.log(a, 'REQUEST', f, cur, '[]', 'Rejoining requested: ' || app.req_text(r) || '.', r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

-- ---- acting on requests --------------------------------------------------------------------------------------------
/** Carry out a request: HO HRM validated it, or (leave) every step is done. */
create function app.finish_request(a app.actor, r app.requests, n text, p_effective_on date, p_new jsonb default null) returns app.requests language plpgsql as $$
declare o app.offices; t app.offices; cur app.staff; s app.staff; tr app.transfers; lv app.leaves; res text; d app.staff; dofc text; adm boolean := a.role = 'Admin';
  eff date; nd text; np text; prev app.leaves;
begin
  select * into o from app.offices where id = r.office_id;
  if r.kind = 'HIRE' then
    select * into d from app.staff where staff_id = r.staff_id and lower(r.staff_id) <> 'missing id'
      and not (status = 'Removed' and removed_reason = 'Added by mistake') order by (status = 'Active') desc limit 1;
    if d.id is not null then
      select app.label(x) into dofc from app.offices x where x.id = d.office_id;
      perform app.fail('Staff ID ' || r.staff_id || ' now belongs to ' || d.name || ' (' || dofc || '). Reject this request and ask for the correct Staff ID.');
    end if;
    if not o.is_active then perform app.fail('This office is deactivated.'); end if;
    s := app.do_hire(a, o, r.payload);
    res := s.id::text;
    update app.requests set staff_ref = s.id where id = r.id;
  else
    select * into cur from app.staff where id = r.staff_ref for update;
    if cur.id is null or (cur.status <> 'Active' and r.kind <> 'REJOIN') then perform app.fail(r.name || ' is no longer on the active roster. Reject or cancel this request.'); end if;
    if cur.office_id <> r.office_id and r.kind not in ('CONFIRM', 'STAFFID', 'REJOIN') then perform app.fail(r.name || ' has moved since this request. Reject or cancel it.'); end if;
    if r.kind = 'STAFFID' then
      if cur.staff_id <> r.payload->>'from' then perform app.fail('The Staff ID of ' || r.name || ' has changed since this request (now ' || cur.staff_id || '). Reject it.'); end if;
      perform app.check_staff_id(r.payload->>'to', cur.id);
      cur := app.set_staff_id(a, cur, r.payload->>'to');
      res := cur.id::text;
    elsif r.kind = 'TRANSFER' then
      select * into t from app.offices where id = r.to_office_id;
      if not t.is_active then perform app.fail('The destination office is deactivated.'); end if;
      eff := coalesce(p_effective_on, nullif(r.payload->>'effectiveDate', '')::date);
      if eff is null then perform app.fail('Choose the effective date of the transfer.'); end if;
      if eff < nullif(r.payload->>'appliedOn', '')::date then perform app.fail('The effective date cannot be before the application date.'); end if;
      update app.requests set payload = payload || jsonb_build_object('effectiveDate', eff) where id = r.id returning * into r;
      if eff > app.today() then return app.schedule(a, r, n, eff); end if;
      tr := app.do_transfer(a, cur, o, t, r.payload);
      res := tr.id::text;
    elsif r.kind = 'POSTING' then
      select * into t from app.offices where id = r.to_office_id;
      if not t.is_active then perform app.fail('The destination office is deactivated.'); end if;
      eff := coalesce(p_effective_on, nullif(r.payload->>'effectiveDate', '')::date);
      if eff is null then perform app.fail('Choose the effective date of the posting.'); end if;
      update app.requests set payload = payload || jsonb_build_object('effectiveDate', eff) where id = r.id returning * into r;
      if eff > app.today() then return app.schedule(a, r, n, eff); end if;
      update app.requests set payload = payload || app.do_posting(a, cur, o, t, r.payload, r.id) where id = r.id returning * into r;
      res := cur.id::text;
    elsif r.kind = 'UNDO' then
      -- v2.4.28: HO HRM approved a restore — run the undo of the target request
      perform app.undo_request(a, (r.payload->>'targetId')::uuid);
      res := cur.id::text;
    elsif r.kind = 'EXTEND' then
      perform app.do_extend(a, cur, o, r);
      res := cur.id::text;
    elsif r.kind = 'RESIGN' then
      if p_effective_on is null then perform app.fail('Choose the date the person leaves (last working day).'); end if;
      if p_effective_on < nullif(r.payload->>'appliedOn', '')::date then perform app.fail('The leaving date cannot be before the application date.'); end if;
      update app.requests set payload = payload || jsonb_build_object('effectiveOn', p_effective_on) where id = r.id returning * into r;
      if p_effective_on > app.today() then return app.schedule(a, r, n, p_effective_on); end if;
      cur := app.do_remove(a, cur, app.resign_reason(r.payload), app.resign_note(r.payload), p_effective_on);
      res := cur.id::text;
    elsif r.kind = 'REJOIN' then
      if cur.status <> 'Removed' or cur.removed_reason not in ('Temporarily resigned', 'Suspended') then perform app.fail(r.name || ' is not temporarily resigned or suspended any more. Reject this request.'); end if;
      select * into t from app.offices where id = coalesce(r.to_office_id, r.office_id);
      if not t.is_active then perform app.fail('The office is closed.'); end if;
      update app.requests set payload = payload || app.do_rejoin(a, cur, t, r.payload->>'designation', (r.payload->>'date')::date) where id = r.id returning * into r;
      res := cur.id::text;
    elsif r.kind = 'LEAVE' then
      perform app.check_leave(cur, r.payload, nullif(r.payload->>'id', '')::uuid, r.id);
      select * into prev from app.leaves where id = nullif(r.payload->>'id', '')::uuid;
      if prev.id is not null then
        update app.requests set payload = payload || jsonb_build_object('prev', app.leave_snapshot(prev)) where id = r.id returning * into r;
      end if;
      lv := app.do_leave(a, cur, o, r.payload, false);
      res := lv.id::text;
    elsif r.kind = 'CONFIRM' then
      if cur.employment not in ('Probation', 'Trainee') then perform app.fail(r.name || ' is already permanent.'); end if;
      -- a trainee gets their new designation (and PME / PMF where it applies) when HO HRM confirms
      nd := cur.designation; np := cur.program;
      if cur.designation = 'Trainee' and adm then
        nd := coalesce(nullif(p_new->>'designation', ''), '');
        np := coalesce(p_new->>'program', '');
        if nd = '' or nd = 'Trainee' then perform app.fail('Choose the designation ' || cur.name || ' gets on confirmation.'); end if;
        if not app.allowed_designation(o, nd) then perform app.fail('"' || nd || '" is not on the ' || o.type || ' designation list.'); end if;
        if np not in ('', 'PME', 'PMF', 'UNITED') then np := ''; end if;
        if np = '' and app.needs_program(nd) then perform app.fail('Choose PME or PMF for a ' || nd || '.'); end if;
        if not app.needs_program(nd) then np := ''; end if;
        update app.requests set payload = payload || jsonb_build_object('newDesignation', nd, 'newProgram', np, 'oldDesignation', cur.designation) where id = r.id returning * into r;
      end if;
      update app.staff set employment = 'Permanent', confirmed_on = (now() at time zone 'Asia/Dhaka')::date, designation = nd, program = np,
        updated_at = now(), updated_by = app.actor_label(a)
        where id = cur.id returning * into cur;
      perform app.stamp(o.id, a);
      perform app.log(a, 'CONFIRM', o, cur, jsonb_build_array(jsonb_build_object('field', 'Employment',
          'from', case when r.payload->>'training' = 'true' then 'Trainee' else 'Probation' end, 'to', 'Permanent')),
        case when r.payload->>'training' = 'true' then 'Confirmed after training (ended ' || app.fmt_date(cur.training_end) || ').'
          else 'Confirmed. Probation was ' || coalesce(cur.probation_months::text, '?') || ' months (ended ' || app.fmt_date(cur.probation_end) || ').' end, r.id::text);
      res := cur.id::text;
    else
      cur := app.do_remove(a, cur, r.payload->>'reason', r.payload->>'note', (r.payload->>'date')::date);
      res := cur.id::text;
    end if;
  end if;
  update app.requests set status = 'Approved', decided_by = app.actor_label(a), decided_at = now(), decision_note = n, result_ref = res,
    steps = (select jsonb_agg(case
        when adm and st->>'role' = 'Admin' then st || jsonb_build_object('status', 'Approved', 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'note', n)
        when adm and st->>'status' = 'Waiting' then st || jsonb_build_object('status', 'Superseded', 'note', 'HO HRM validated before this step')
        else st end order by i)
      from jsonb_array_elements(r.steps) with ordinality e(st, i))
  where id = r.id returning * into r;
  perform app.notify_all(r, case when adm then 'HO HRM' else app.actor_label(a) end || ' validated the ' || app.req_text(r) || '. Done.', a);
  return r;
end $$;

/** Approve or reject. HR&Admin and the HO admins give their validation; HO HRM's approval carries it out (overruling any step
    still waiting or rejected). A rejection waits for HO HRM's final call — except a confirmation, where either "no" ends it
    (the person simply stays on probation). Leave has no HO HRM step: HR&Admin's approval carries it out. */
create function public.api_request_act(p_token text, p_id uuid, p_approve boolean, p_note text default '',
                                       p_effective_on date default null, p_force boolean default false, p_new jsonb default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r app.requests; n text := btrim(coalesce(p_note, '')); hit int; o app.offices; word text;
begin
  select * into r from app.requests where id = p_id for update;
  if r.id is null then perform app.fail('Request not found.'); end if;
  if r.status <> 'Pending' then perform app.fail('This request is already ' || lower(r.status) || '.'); end if;
  word := case when p_approve then 'approved' else 'rejected' end;
  select * into o from app.offices where id = r.office_id;
  if a.role <> 'Admin' then
    select count(*) into hit from jsonb_array_elements(r.steps) st
      where st->>'role' <> 'Admin' and st->>'status' = 'Waiting' and app.matches(a, st->>'role', st->>'scope');
    if hit = 0 then perform app.fail('Nothing here is waiting for your validation.'); end if;
    if not p_approve and n = '' then perform app.fail('Write why you reject it.'); end if;
    update app.requests set steps = (select jsonb_agg(case when st->>'role' <> 'Admin' and st->>'status' = 'Waiting' and app.matches(a, st->>'role', st->>'scope')
        then st || jsonb_build_object('status', case when p_approve then 'Approved' else 'Rejected' end, 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'note', n)
        else st end order by i) from jsonb_array_elements(r.steps) with ordinality e(st, i))
    where id = r.id returning * into r;
    perform app.log(a, 'REQUEST', o, null, '[]', initcap(word) || ': ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, r.id::text);
    if not p_approve and r.kind = 'CONFIRM' then
      update app.requests set status = 'Rejected', decided_by = app.actor_label(a), decided_at = now(), decision_note = n,
        steps = (select jsonb_agg(case when st->>'status' = 'Waiting' then st || jsonb_build_object('status', 'Superseded') else st end order by i)
          from jsonb_array_elements(r.steps) with ordinality e(st, i))
      where id = r.id returning * into r;
      perform app.notify_all(r, app.actor_label(a) || ' did not confirm ' || r.name || ' (' || r.staff_id || '). Stays ' || case when r.payload->>'training' = 'true' then 'in training' else 'on probation' end || ' · ' || n, a);
      return;
    end if;
    if not p_approve then
      perform app.notify_user(r.id, app.actor_label(a) || ' rejected the ' || app.req_text(r) || ' · ' || n, r.created_by_user);
      perform app.notify(r.id, app.actor_label(a) || ' rejected the ' || app.req_text(r) || ' · ' || n || '. Waiting for your final call.', 'Admin', null);
      return;
    end if;
    if not exists (select 1 from jsonb_array_elements(r.steps) st where st->>'status' in ('Waiting', 'Rejected') or st->>'role' = 'Admin') then
      perform app.finish_request(a, r, n, null);
      return;
    end if;
    perform app.notify_user(r.id, app.actor_label(a) || ' approved the ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, r.created_by_user);
    if not exists (select 1 from jsonb_array_elements(r.steps) st where st->>'role' <> 'Admin' and st->>'status' in ('Waiting', 'Rejected')) then
      perform app.notify(r.id, 'Ready for your validation: ' || app.req_text(r) || '.', 'Admin', null);
    end if;
    return;
  end if;
  -- HO HRM
  if not p_approve then
    update app.requests set status = 'Rejected', decided_by = app.actor_label(a), decided_at = now(), decision_note = n,
      steps = (select jsonb_agg(case when st->>'role' = 'Admin' then st || jsonb_build_object('status', 'Rejected', 'by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'note', n)
        when st->>'status' = 'Waiting' then st || jsonb_build_object('status', 'Superseded') else st end order by i) from jsonb_array_elements(r.steps) with ordinality e(st, i))
    where id = r.id returning * into r;
    perform app.notify_all(r, 'HO HRM rejected the ' || app.req_text(r) || case when r.kind = 'CONFIRM' then '. Stays ' || case when r.payload->>'training' = 'true' then 'in training' else 'on probation' end else '' end
      || case when n <> '' then ' · ' || n else '' end, a);
    perform app.log(a, 'REQUEST', o, null, '[]', 'Rejected: ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, r.id::text);
    return;
  end if;
  perform app.finish_request(a, r, n, p_effective_on, p_new);
end $$;

/** Cancel a waiting request: HO HRM always; the person who started it only while nobody else has acted on it. */
create function public.api_request_cancel(p_token text, p_id uuid, p_note text default '') returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r app.requests; n text := btrim(coalesce(p_note, '')); o app.offices;
begin
  select * into r from app.requests where id = p_id for update;
  if r.id is null then perform app.fail('Request not found.'); end if;
  if r.status <> 'Pending' then perform app.fail('This request is already ' || lower(r.status) || '.'); end if;
  if a.role <> 'Admin' then
    if r.created_by_user is distinct from a.user_id then perform app.fail('Only the person who started this request (or HO HRM) can cancel it.'); end if;
    if exists (select 1 from jsonb_array_elements(r.steps) st where st->>'status' in ('Approved', 'Rejected') and st->>'byUser' is distinct from a.user_id) then
      perform app.fail('Someone has already acted on this request, so only HO HRM can stop it now.');
    end if;
  end if;
  update app.requests set status = 'Cancelled', decided_by = app.actor_label(a), decided_at = now(), decision_note = n,
    steps = (select jsonb_agg(case when st->>'status' = 'Waiting' then st || jsonb_build_object('status', 'Superseded') else st end order by i)
      from jsonb_array_elements(r.steps) with ordinality e(st, i))
  where id = r.id returning * into r;
  perform app.notify_all(r, app.actor_label(a) || ' cancelled the ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, a);
  select * into o from app.offices where id = r.office_id;
  perform app.log(a, 'REQUEST', o, null, '[]', 'Cancelled: ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, r.id::text);
end $$;

-- ---- v2.4.36: edit a waiting or scheduled request ------------------------------------------------------------------
/** Who may edit: HO HRM, whoever started it, and anyone with a step in its chain (HR&Admin of the Region, the HO admin for that kind). */
create function app.can_edit_request(a app.actor, r app.requests) returns boolean language sql stable as $$
  select a.role = 'Admin' or r.created_by_user = a.user_id
    or exists (select 1 from jsonb_array_elements(r.steps) st where st->>'role' <> 'Admin' and app.matches(a, st->>'role', st->>'scope')) $$;

create function app.req_field(p_kind text, k text) returns text language sql immutable as $$
  select case k
    when 'toDesignation' then 'Designation at new office' when 'toProgram' then 'Program' when 'effectiveDate' then 'Effective date'
    when 'appliedOn' then 'Application date' when 'orderRef' then 'Office order no.' when 'note' then 'Note'
    when 'reasonType' then 'Reason' when 'reason' then case when p_kind = 'EXTEND' then 'Why extended' else 'Reason details' end
    when 'resignType' then 'Type' when 'suggestedOn' then 'Suggested effective date' when 'effectiveOn' then 'Effective date (last working day)'
    when 'from' then case when p_kind = 'STAFFID' then 'Old Staff ID' else 'First day' end
    when 'to' then case when p_kind = 'STAFFID' then 'New Staff ID' else 'Last day' end
    when 'type' then 'Leave type' when 'category' then 'Leave reason' when 'date' then case when p_kind = 'REJOIN' then 'Rejoining date' else 'Effective date' end
    when 'designation' then 'Designation' when 'months' then 'Months' when 'newEnd' then 'Training ends'
    when 'staffId' then 'Staff ID' when 'name' then 'Name' when 'program' then 'Program' when 'joinedOn' then 'Joining date'
    when 'employment' then 'Employment' when 'probationMonths' then 'Probation months' when 'gender' then 'Gender' when 'district' then 'Home district'
    when 'traineeId' then 'Trainee ID' when 'trainingStart' then 'Training from' when 'trainingEnd' then 'Training to' when 'contractEnd' then 'Contract ends'
    when 'dob' then 'Date of birth' when 'remarks' then 'Remarks' when 'confirmedOn' then 'Confirmed on'
    else k end $$;

/** What changed between two payloads, as [{field, from, to}] (empty and missing count as the same). */
create function app.payload_changes(p_kind text, o jsonb, n jsonb) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('field', app.req_field(p_kind, x.k), 'from', coalesce(o->>x.k, ''), 'to', coalesce(n->>x.k, ''))), '[]')
  from (select jsonb_object_keys(o) k union select jsonb_object_keys(n)) x
  where x.k not in ('requestedBy', 'scheduledBy', 'edits', 'direct', 'prev', 'fromDesignation', 'oldEnd', 'id', 'training', 'probationEnd')
    and coalesce(o->>x.k, '') is distinct from coalesce(n->>x.k, '') $$;

/** v2.4.36: change the details of a waiting (or scheduled) request. Approvals already given stay; everyone concerned is told what changed. */
create function public.api_request_edit(p_token text, p_id uuid, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r app.requests; i jsonb := coalesce(p_input, '{}'); o app.offices; t app.offices; cur app.staff;
  p jsonb; ch jsonb; tid text; d text; np text; rt text; rs text; ty text; ap date; eff date; m int; v jsonb; dd app.staff; dofc text; txt text;
  sched boolean; td date := app.today();
begin
  select * into r from app.requests where id = p_id for update;
  if r.id is null then perform app.fail('Request not found.'); end if;
  if r.status not in ('Pending', 'Scheduled') then perform app.fail('This request is already ' || lower(r.status) || '. Only waiting or scheduled requests can be edited.'); end if;
  if r.kind in ('CONFIRM', 'UNDO') then perform app.fail('There is nothing to edit on this request.'); end if;
  if not app.can_edit_request(a, r) then perform app.fail('Only the person who started this request, the people who validate it and HO HRM can edit it.'); end if;
  sched := r.status = 'Scheduled';
  select * into o from app.offices where id = r.office_id;
  if r.staff_ref is not null then select * into cur from app.staff where id = r.staff_ref; end if;
  if r.kind <> 'HIRE' and (cur.id is null or (cur.status <> 'Active' and r.kind <> 'REJOIN')) then
    perform app.fail(r.name || ' is no longer on the active roster. Cancel this request instead.');
  end if;
  p := r.payload; tid := r.to_office_id;

  if r.kind in ('TRANSFER', 'POSTING') then
    select * into t from app.offices where id = coalesce(nullif(i->>'toOfficeId', ''), r.to_office_id);
    if t.id is null then perform app.fail('Choose the ' || case when r.kind = 'POSTING' then 'branch of the posting.' else 'destination office.' end); end if;
    if not t.is_active then perform app.fail('That office is closed.'); end if;
    if r.kind = 'TRANSFER' and t.id = r.office_id then perform app.fail('Choose a different office.'); end if;
    d := btrim(coalesce(i->>'toDesignation', ''));
    if d = '' or (r.kind = 'POSTING' and d = 'Trainee') then perform app.fail('Choose the designation.'); end if;
    if not app.allowed_designation(t, d) then perform app.fail('"' || d || '" is not on the ' || t.type || ' designation list.'); end if;
    eff := nullif(i->>'effectiveDate', '')::date;
    if (sched or r.kind = 'POSTING') and eff is null then perform app.fail('Choose the effective date.'); end if;
    if r.kind = 'TRANSFER' then
      ap := nullif(i->>'appliedOn', '')::date;
      if ap is null and coalesce(r.payload->>'appliedOn', '') <> '' then perform app.fail('Choose the application date.'); end if;
      if ap > td then perform app.fail('The application date cannot be in the future.'); end if;
      if eff < ap then perform app.fail('The effective date cannot be before the application date.'); end if;
      p := p || jsonb_build_object('toDesignation', d, 'appliedOn', ap, 'effectiveDate', eff,
        'orderRef', app.norm(coalesce(i->>'orderRef', '')), 'note', btrim(coalesce(i->>'note', '')));
    else
      np := coalesce(i->>'toProgram', '');
      if np not in ('', 'PME', 'PMF', 'UNITED') then np := ''; end if;
      if np = '' and app.needs_program(d) then perform app.fail('Choose PME, PMF or UNITED for a ' || d || '.'); end if;
      if not app.needs_program(d) then np := ''; end if;
      p := p || jsonb_build_object('toDesignation', d, 'toProgram', np, 'effectiveDate', eff, 'note', btrim(coalesce(i->>'note', '')));
    end if;
    tid := t.id;

  elsif r.kind = 'RESIGN' then
    rt := coalesce(i->>'reasonType', ''); rs := btrim(coalesce(i->>'reason', ''));
    if rt not in ('Resigned', 'Terminated', 'Dismissed', 'On Hold', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other') then perform app.fail('Choose the reason.'); end if;
    if rt = 'Other' and rs = '' then perform app.fail('Write the reason (needed for "Other").'); end if;
    ty := case when rt in ('On Hold', 'Suspended') then 'Temporary' else 'Normal' end;
    ap := nullif(i->>'appliedOn', '')::date;
    if ap is null and coalesce(r.payload->>'appliedOn', '') <> '' then perform app.fail('Choose the application date.'); end if;
    if ap > td then perform app.fail('The application date cannot be in the future.'); end if;
    p := p || jsonb_build_object('reasonType', rt, 'reason', rs, 'resignType', ty, 'appliedOn', ap);
    if sched then
      eff := nullif(i->>'effectiveOn', '')::date;
      if eff is null then perform app.fail('Choose the effective date (last working day).'); end if;
      if eff < ap then perform app.fail('The effective date cannot be before the application date.'); end if;
      p := p || jsonb_build_object('effectiveOn', eff);
    else
      eff := nullif(i->>'suggestedOn', '')::date;
      if eff < ap then perform app.fail('The effective date cannot be before the application date.'); end if;
      p := p || jsonb_build_object('suggestedOn', eff);
    end if;

  elsif r.kind = 'LEAVE' then
    p := p || app.check_leave(cur, jsonb_build_object('from', i->>'from', 'to', i->>'to', 'type', i->>'type', 'category', i->>'category', 'note', i->>'note'),
      nullif(r.payload->>'id', '')::uuid, r.id);

  elsif r.kind = 'REMOVE' then
    rt := coalesce(i->>'reason', ''); rs := btrim(coalesce(i->>'note', ''));
    if rt not in ('Added by mistake', 'Terminated', 'Dismissed', 'Suspended', 'Retired', 'Contract Ended', 'Death', 'Absconded', 'Other') then perform app.fail('Choose a reason.'); end if;
    if rt = 'Other' and rs = '' then perform app.fail('Write a note for "Other".'); end if;
    if coalesce(i->>'date', '') = '' then perform app.fail('Choose the effective date.'); end if;
    p := p || jsonb_build_object('reason', rt, 'note', rs, 'date', (i->>'date')::date);

  elsif r.kind = 'REJOIN' then
    select * into t from app.offices where id = coalesce(nullif(i->>'toOfficeId', ''), r.to_office_id, r.office_id);
    if t.id is null then perform app.fail('Office not found.'); end if;
    if not t.is_active then perform app.fail('That office is closed.'); end if;
    d := btrim(coalesce(i->>'designation', ''));
    if not app.allowed_designation(t, d) then perform app.fail('"' || d || '" is not on the ' || t.type || ' designation list. Choose the designation.'); end if;
    eff := coalesce(nullif(i->>'date', '')::date, td);
    if eff > td then perform app.fail('The rejoining date cannot be in the future.'); end if;
    if eff < cur.removed_on then perform app.fail('The rejoining date cannot be before the resignation (' || app.fmt_date(cur.removed_on) || ').'); end if;
    p := p || jsonb_build_object('designation', d, 'date', eff);
    tid := case when t.id <> r.office_id then t.id end;

  elsif r.kind = 'EXTEND' then
    m := coalesce(nullif(i->>'months', '')::int, 0); rs := btrim(coalesce(i->>'reason', ''));
    if m < 1 or m > 6 then perform app.fail('Extend by 1 to 6 months.'); end if;
    if rs = '' then perform app.fail('Write why the training is extended.'); end if;
    p := p || jsonb_build_object('months', m, 'reason', rs, 'newEnd', ((r.payload->>'oldEnd')::date + (m * interval '1 month'))::date);

  elsif r.kind = 'STAFFID' then
    d := btrim(coalesce(i->>'to', ''));
    if d = '' then perform app.fail('Write the new Staff ID.'); end if;
    if d = r.payload->>'from' then perform app.fail('The new Staff ID is the same as the old one.'); end if;
    perform app.check_staff_id(d, cur.id);
    p := p || jsonb_build_object('to', d);

  elsif r.kind = 'HIRE' then
    v := app.validate_staff(o, r.payload || i, null);
    if v->>'joinedOn' = '' then perform app.fail('The joining date is required for a new hire.'); end if;
    select * into dd from app.staff where staff_id = v->>'staffId' and lower(v->>'staffId') <> 'missing id'
      and not (status = 'Removed' and removed_reason = 'Added by mistake') order by (status = 'Active') desc limit 1;
    if dd.id is not null then
      select app.label(x) into dofc from app.offices x where x.id = dd.office_id;
      perform app.fail('Staff ID ' || (v->>'staffId') || ' already belongs to ' || dd.name || ' (' || dd.designation || ', ' || dofc || '). Enter the correct Staff ID.');
    end if;
    if lower(v->>'staffId') <> 'missing id' and exists (select 1 from app.requests q where q.kind = 'HIRE' and q.status = 'Pending' and q.staff_id = v->>'staffId' and q.id <> r.id) then
      perform app.fail('Staff ID ' || (v->>'staffId') || ' is already waiting as another new hire. Enter the correct Staff ID.');
    end if;
    p := (r.payload - array(select jsonb_object_keys(v))) || v;
  end if;

  ch := app.payload_changes(r.kind, r.payload, p);
  if tid is distinct from r.to_office_id then
    ch := jsonb_build_array(jsonb_build_object('field', case when r.kind = 'REJOIN' then 'Rejoins at' when r.kind = 'POSTING' then 'Posted to' else 'To office' end,
      'from', coalesce((select app.label(x) from app.offices x where x.id = coalesce(r.to_office_id, r.office_id)), ''),
      'to', coalesce((select app.label(x) from app.offices x where x.id = coalesce(tid, r.office_id)), ''))) || ch;
  end if;
  if jsonb_array_length(ch) = 0 then perform app.fail('Nothing changed.'); end if;
  p := p || jsonb_build_object('edits', coalesce(r.payload->'edits', '[]') || jsonb_build_array(jsonb_build_object('by', app.actor_label(a), 'byUser', a.user_id, 'at', app.iso(now()), 'changes', ch)));
  update app.requests set payload = p, to_office_id = tid,
    staff_id = case when r.kind = 'HIRE' then v->>'staffId' else staff_id end, name = case when r.kind = 'HIRE' then v->>'name' else name end,
    designation = case when r.kind = 'HIRE' then v->>'designation' else designation end, program = case when r.kind = 'HIRE' then v->>'program' else program end
  where id = r.id returning * into r;
  select string_agg((c->>'field') || ': ' || coalesce(nullif(c->>'from', ''), '—') || ' → ' || coalesce(nullif(c->>'to', ''), '—'), '; ') into txt from jsonb_array_elements(ch) c;
  perform app.notify_all(r, app.actor_label(a) || ' edited the ' || app.req_text(r) || ' · ' || txt, a);
  perform app.log(a, 'REQUEST', o, cur, ch, 'Request edited: ' || app.req_text(r) || '.', r.id::text, case when tid is not null then (select x from app.offices x where x.id = tid) end);
  return app.j_request(r);
end $$;

/** HO HRM: reverse a finished request (the Thanos snap, backwards). */
/** v2.4.28: the undo itself, also run when HO HRM approves an UNDO request (p_token is only needed to undo new leave). */
create function app.undo_request(a app.actor, p_id uuid, p_token text default null) returns void language plpgsql as $$
declare r app.requests; cur app.staff; o app.offices;
begin
  select * into r from app.requests where id = p_id for update;
  if r.id is null then perform app.fail('Request not found.'); end if;
  if r.kind = 'UNDO' then perform app.fail('A restore cannot be undone. Post the person again with Confirm Posting.'); end if;
  if r.status not in ('Approved', 'Scheduled') then perform app.fail('Only finished (approved) or scheduled requests can be undone.'); end if;
  if r.status = 'Scheduled' then
    -- nothing has happened yet: just drop it
    update app.requests set status = 'Undone', undone_by = app.actor_label(a), undone_at = now() where id = r.id returning * into r;
    perform app.notify_all(r, 'HO HRM cancelled the scheduled ' || app.req_text(r) || '. Nothing changes.', a);
    return;
  end if;
  if r.kind = 'STAFFID' then
    select * into cur from app.staff where id = r.staff_ref for update;
    if cur.id is null then perform app.fail('Staff record not found.'); end if;
    if cur.staff_id <> r.payload->>'to' then perform app.fail('The Staff ID has changed again since (now ' || cur.staff_id || '); change it by editing.'); end if;
    perform app.check_staff_id(r.payload->>'from', cur.id);
    cur := app.set_staff_id(a, cur, r.payload->>'from');
  elsif r.kind = 'TRANSFER' then
    perform app.undo_transfer(a, r.result_ref::uuid);
  elsif r.kind = 'POSTING' then
    -- v2.4.22: back to trainee at the training branch, remarks as before
    if r.payload ? 'transferId' then perform app.undo_transfer(a, (r.payload->>'transferId')::uuid); end if;
    select * into cur from app.staff where id = r.staff_ref for update;
    if cur.id is null or cur.status <> 'Active' then perform app.fail('Cannot undo: ' || r.name || ' is no longer active.'); end if;
    select * into o from app.offices where id = cur.office_id;
    update app.staff set designation = coalesce(r.payload->>'oldDesignation', 'Trainee'), program = coalesce(r.payload->>'oldProgram', ''),
      employment = coalesce(r.payload->>'oldEmployment', 'Trainee'), confirmed_on = nullif(r.payload->>'oldConfirmedOn', '')::date,
      remarks = coalesce(r.payload->>'oldRemarks', remarks), updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
    perform app.stamp(o.id, a);
    perform app.log(a, 'CONFIRM', o, cur, jsonb_build_array(jsonb_build_object('field', 'Employment', 'from', 'Permanent', 'to', 'Trainee')),
      'Final posting undone by HO HRM. Back in training.', r.id::text);
  elsif r.kind = 'EXTEND' then
    select * into cur from app.staff where id = r.staff_ref for update;
    if cur.id is null then perform app.fail('Staff record not found.'); end if;
    if cur.training_end is distinct from (r.payload->>'newEnd')::date then perform app.fail('The training end date has changed since; change it by editing.'); end if;
    select * into o from app.offices where id = cur.office_id;
    update app.staff set training_end = (r.payload->>'oldEnd')::date, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
    update app.requests set status = 'Cancelled', decision_note = 'Training extension undone' where kind = 'CONFIRM' and status = 'Pending' and staff_ref = cur.id;
    perform app.stamp(o.id, a);
    perform app.log(a, 'EDIT', o, cur, jsonb_build_array(jsonb_build_object('field', 'Training ends', 'from', app.ymd((r.payload->>'newEnd')::date), 'to', app.ymd((r.payload->>'oldEnd')::date))),
      'Training extension undone by HO HRM.', r.id::text);
  elsif r.kind = 'REJOIN' then
    if r.payload ? 'transferId' then perform app.undo_transfer(a, (r.payload->>'transferId')::uuid); end if;
    select * into cur from app.staff where id = r.staff_ref for update;
    if cur.id is null or cur.status <> 'Active' then perform app.fail('Cannot undo: ' || r.name || ' is no longer active.'); end if;
    if cur.designation <> coalesce(r.payload->>'prevDesignation', cur.designation) then
      update app.staff set designation = r.payload->>'prevDesignation' where id = cur.id returning * into cur;
    end if;
    cur := app.do_remove(a, cur, coalesce(r.payload->>'prevReason', 'Temporarily resigned'), r.payload->>'prevNote', (r.payload->>'prevDate')::date);
  elsif r.kind = 'LEAVE' then
    if r.payload ? 'prev' then
      -- a change to an existing leave: put the old dates and details back
      update app.leaves set date_from = (r.payload->'prev'->>'from')::date, date_to = (r.payload->'prev'->>'to')::date,
        type = r.payload->'prev'->>'type', category = r.payload->'prev'->>'category', note = coalesce(r.payload->'prev'->>'note', ''),
        cancelled = coalesce((r.payload->'prev'->>'cancelled')::boolean, false), updated_at = now(), updated_by = app.actor_label(a)
      where id = r.result_ref::uuid;
    else
      perform public.api_close_leave(p_token, r.result_ref::uuid, null);
    end if;
  else
    select * into cur from app.staff where id = r.result_ref::uuid for update;
    if cur.id is null then perform app.fail('Staff record not found.'); end if;
    select * into o from app.offices where id = cur.office_id;
    if r.kind = 'HIRE' then
      if cur.status <> 'Active' then perform app.fail(cur.name || ' is no longer active; nothing to undo.'); end if;
      cur := app.do_remove(a, cur, 'Added by mistake', 'New hire undone by HO HRM', (now() at time zone 'Asia/Dhaka')::date);
    elsif r.kind = 'CONFIRM' then
      update app.staff set employment = case when r.payload->>'training' = 'true' then 'Trainee' else 'Probation' end, confirmed_on = null,
        designation = coalesce(nullif(r.payload->>'oldDesignation', ''), designation),
        program = case when r.payload ? 'oldDesignation' then '' else program end,
        updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
      perform app.log(a, 'CONFIRM', o, cur, jsonb_build_array(jsonb_build_object('field', 'Employment', 'from', 'Permanent', 'to', 'Probation')),
        case when r.payload->>'training' = 'true' then 'Confirmation undone by HO HRM. Back in training.' else 'Confirmation undone by HO HRM. Back on probation.' end, r.id::text);
    else
      if cur.status <> 'Removed' then perform app.fail(cur.name || ' is already back on the roster.'); end if;
      if not o.is_active then perform app.fail('The office is closed; reopen it first.'); end if;
      perform app.check_staff_id(cur.staff_id, cur.id);  -- v2.4.35
      update app.staff set status = 'Active', removed_reason = null, removed_note = null, removed_on = null, removed_by = null,
        updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
      perform app.stamp(o.id, a);
      perform app.log(a, 'RESTORE', o, cur, '[]', 'Undone by HO HRM: ' || app.req_text(r) || '. Back on the roster; login works again.');
    end if;
  end if;
  update app.requests set status = 'Undone', undone_by = app.actor_label(a), undone_at = now() where id = r.id returning * into r;
  perform app.notify_all(r, 'HO HRM undid the ' || app.req_text(r) || '.', a);
end $$;

create function public.api_request_undo(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = app, public as $$
begin
  perform app.undo_request(app.require_admin(p_token), p_id, p_token);
end $$;

/** v2.4.28: ask HO HRM to undo (restore) — General HO users, for a trainee's final posting. HO HRM: done at once.
    The UNDO request carries targetId; HO HRM's approval runs the undo. */
create function public.api_request_undo_ask(p_token text, p_id uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); t app.requests; cur app.staff; o app.offices; r app.requests; n text := btrim(coalesce(p_note, ''));
begin
  select * into t from app.requests where id = p_id;
  if t.id is null then perform app.fail('Record not found.'); end if;
  if t.kind <> 'POSTING' then perform app.fail('Only a trainee''s final posting can be restored this way.'); end if;
  if not app.can_trainee_act(a) then perform app.fail('Only HO HRM and General HO users can restore a posting.'); end if;
  if t.status not in ('Approved', 'Scheduled') then perform app.fail('This posting is already ' || lower(t.status) || '.'); end if;
  if a.role = 'Admin' then
    perform app.undo_request(a, t.id, p_token);
    return jsonb_build_object('applied', true);
  end if;
  if exists (select 1 from app.requests q where q.kind = 'UNDO' and q.status = 'Pending' and q.payload->>'targetId' = t.id::text) then
    perform app.fail('A restore of this posting is already waiting for HO HRM.');
  end if;
  select * into cur from app.staff where id = t.staff_ref;
  if cur.id is null then perform app.fail('Staff record not found.'); end if;
  select * into o from app.offices where id = cur.office_id;
  r := app.new_request(a, 'UNDO', cur, o, null, jsonb_build_object('targetId', t.id, 'targetKind', t.kind, 'targetText', app.req_text(t),
    'targetOfficeId', t.office_id, 'note', n, 'requestedBy', app.actor_label(a)), app.chain('UNDO', o));
  perform app.notify_all(r, app.actor_label(a) || ' asks: ' || app.req_text(r) || case when n <> '' then ' · ' || n else '' end, a);
  perform app.log(a, 'REQUEST', o, cur, '[]', 'Restore requested: ' || app.req_text(t) || case when n <> '' then ' · ' || n else '' end, r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

/** HO HRM: undo a transfer from the Transfers page (also those made before v2.2). */
create function public.api_undo_transfer(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); r app.requests;
begin
  select * into r from app.requests where kind = 'TRANSFER' and result_ref = p_id::text and status = 'Approved' limit 1;
  if r.id is not null then perform public.api_request_undo(p_token, r.id); return; end if;
  perform app.undo_transfer(a, p_id);
end $$;

-- ---- feature switches (HO HRM) ----------------------------------------------------------------------------------------
/** Set a switch. p_region '' = every Region; for a Region, p_enabled null removes its own setting (back to the all-Regions one). */
create function public.api_perm_set(p_token text, p_feature text, p_role text, p_region text, p_enabled boolean) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); reg text := coalesce(p_region, '');
begin
  if p_feature not in ('LEAVE', 'TRANSFER', 'RESIGN', 'HIRE', 'REMOVE', 'EDIT', 'REMARKS', 'REVIEW', 'FORM') then perform app.fail('Unknown feature.'); end if;
  if p_role not in ('BM', 'AM', 'RM', 'HRA', 'HO') then perform app.fail('Unknown user type.'); end if;
  if p_enabled is null then
    if reg = '' then perform app.fail('Choose on or off.'); end if;
    delete from app.perms where feature = p_feature and role = p_role and region_id = reg;
  else
    insert into app.perms (feature, role, region_id, enabled, updated_by) values (p_feature, p_role, reg, p_enabled, app.actor_label(a))
      on conflict (feature, role, region_id) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
  end if;
  perform app.log(a, 'SETTINGS', null, null, '[]', app.feature_name(p_feature) || ' for ' || app.role_label(p_role)
    || case when reg = '' then ' (all Regions)' else ' (' || coalesce((select name from app.regions where id = reg), reg) || ')' end || ': '
    || case when p_enabled is null then 'back to the all-Regions setting' when p_enabled then 'on' else 'off' end);
end $$;

-- ---- office comment box (v2.4) ---------------------------------------------------------------------------------------
/** Who may write: HO HRM, the office's head (BM / AM / RM) and HR&Admin of the Region. */
create function app.can_comment(a app.actor, o app.offices) returns boolean language sql stable as $$
  select a.role = 'Admin' or app.matches(a, app.head_role(o), app.scope_of(app.head_role(o), o)) or app.matches(a, 'HRA', o.region_id) $$;

create function public.api_comment_save(p_token text, p_office_id text, p_body text, p_id uuid default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); o app.offices; c app.office_comments; b text := btrim(coalesce(p_body, ''));
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if b = '' then perform app.fail('Write something first.'); end if;
  if length(b) > 2000 then perform app.fail('Keep it under 2,000 characters.'); end if;
  if p_id is null then
    if not app.can_comment(a, o) then perform app.fail('Only the office manager, HR&Admin of the Region and HO HRM can write here.'); end if;
    insert into app.office_comments (office_id, body, author_user, author_label, author_role)
      values (o.id, b, a.user_id, a.full_name, app.role_label(a.role));
  else
    select * into c from app.office_comments where id = p_id and office_id = o.id and not deleted;
    if c.id is null then perform app.fail('Comment not found.'); end if;
    if c.author_user <> a.user_id then perform app.fail('You can only change your own comments.'); end if;
    update app.office_comments set body = b, edited_at = now() where id = c.id;
  end if;
  insert into app.comment_seen (user_id, office_id) values (a.user_id, o.id) on conflict (user_id, office_id) do update set seen_at = now();
end $$;

create function public.api_comment_delete(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); c app.office_comments;
begin
  select * into c from app.office_comments where id = p_id and not deleted;
  if c.id is null then perform app.fail('Comment not found.'); end if;
  if c.author_user <> a.user_id then perform app.fail('You can only delete your own comments.'); end if;
  update app.office_comments set deleted = true, edited_at = now() where id = c.id;
end $$;

create function public.api_comment_seen(p_token text, p_office_id text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  insert into app.comment_seen (user_id, office_id) values (a.user_id, p_office_id) on conflict (user_id, office_id) do update set seen_at = now();
end $$;

-- ---- notifications ---------------------------------------------------------------------------------------------------
/** My notifications, newest first. The same message can reach me twice (as the starter and as, say, the branch's BM): shown once. */
create function app.my_notices(a app.actor) returns setof app.notices language sql stable as $$
  select x.* from (
    select distinct on (n.request_id, n.text) n.* from app.notices n
    where n.created_at > now() - interval '60 days'
      and (n.user_id = a.user_id or (n.role is not null and app.matches(a, n.role, n.scope_id)))
    order by n.request_id, n.text, n.id desc) x
  order by x.id desc limit 80 $$;

/** Mark notifications read: the ones given (opened one by one), or all of mine (p_ids null). */
create function public.api_notices_read(p_token text, p_ids bigint[] default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  insert into app.notice_reads (user_id, notice_id) select a.user_id, n.id from app.my_notices(a) n
    where p_ids is null or n.id = any(p_ids) on conflict do nothing;
end $$;

-- ---- probation and confirmation (v2.3) -------------------------------------------------------------------------------
/** Opens the confirmation request for everyone whose probation ends within 30 days (once per probation period).
    Runs when anyone loads the site, and from the keep-alive job. */
create function app.sweep_probations() returns int language plpgsql as $$
declare x record; o app.offices; r app.requests; sys app.actor; n int := 0; tr boolean; due date;
begin
  -- v2.4.8: trainees too — their confirmation opens 15 days before the training ends (probation: 30 days)
  if not exists (select 1 from app.staff where status = 'Active' and ((employment = 'Probation' and probation_end <= (now() at time zone 'Asia/Dhaka')::date + 30)
      or (employment = 'Trainee' and training_end <= (now() at time zone 'Asia/Dhaka')::date + 15))) then
    return 0;
  end if;
  perform pg_advisory_xact_lock(424242);
  sys := row('system', 'system', 'System', 'System', null, null, null, null, false, '{}'::text[])::app.actor;
  for x in select s.* from app.staff s
      where s.status = 'Active'
        and ((s.employment = 'Probation' and s.probation_end <= (now() at time zone 'Asia/Dhaka')::date + 30) or (s.employment = 'Trainee' and s.training_end <= (now() at time zone 'Asia/Dhaka')::date + 15))
        and not exists (select 1 from app.requests q where q.kind = 'CONFIRM' and q.staff_ref = s.id and q.status not in ('Undone', 'Cancelled')
          and q.payload->>'probationEnd' = app.ymd(case when s.employment = 'Trainee' then s.training_end else s.probation_end end)) loop
    tr := x.employment = 'Trainee';
    due := case when tr then x.training_end else x.probation_end end;
    select * into o from app.offices where id = x.office_id;
    insert into app.requests (kind, staff_ref, staff_id, name, designation, program, office_id, payload, steps, created_by)
    values ('CONFIRM', x.id, x.staff_id, x.name, x.designation, x.program, o.id,
      jsonb_build_object('probationEnd', app.ymd(due), 'joinedOn', app.ymd(x.joined_on), 'months', case when tr then null else x.probation_months end,
        'training', tr, 'trainingStart', app.ymd(x.training_start), 'formDue', app.ymd(due - 7)),
      app.chain('CONFIRM', o), 'System (' || case when tr then 'training' else 'probation' end || ' ends ' || app.fmt_date(due) || ')')
    returning * into r;
    perform app.notify_all(r, case when tr then 'Training ends in 15 days: ' else 'Confirmation due: ' end || app.req_text(r) || '.', sys);
    n := n + 1;
  end loop;
  return n;
end $$;

/** Confirmation admin / HO HRM: open a confirmation request now (e.g. again after a "no"). */
create function public.api_confirm_start(p_token text, p_ref uuid) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); st app.staff; o app.offices; r app.requests;
begin
  if not (a.role = 'Admin' or app.matches(a, 'HO_CONFIRM', null)) then perform app.fail('Only the Confirmation admin or HO HRM can do this.'); end if;
  select * into st from app.staff where id = p_ref;
  if st.id is null or st.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  if st.employment not in ('Probation', 'Trainee') then perform app.fail(st.name || ' is not on probation or in training.'); end if;
  if exists (select 1 from app.requests q where q.kind = 'CONFIRM' and q.status = 'Pending' and q.staff_ref = st.id) then
    perform app.fail('A confirmation for ' || st.name || ' is already open.');
  end if;
  select * into o from app.offices where id = st.office_id;
  r := app.new_request(a, 'CONFIRM', st, o, null,
    jsonb_build_object('probationEnd', app.ymd(case when st.employment = 'Trainee' then st.training_end else st.probation_end end),
      'joinedOn', app.ymd(st.joined_on), 'months', case when st.employment = 'Trainee' then null else st.probation_months end,
      'training', st.employment = 'Trainee', 'trainingStart', app.ymd(st.training_start),
      'formDue', app.ymd(greatest(case when st.employment = 'Trainee' then st.training_end else st.probation_end end - 7, (now() at time zone 'Asia/Dhaka')::date + 7))),
    app.chain('CONFIRM', o));
  perform app.notify_all(r, 'Confirmation opened by ' || app.actor_label(a) || ': ' || app.req_text(r) || '.', a);
  perform app.log(a, 'REQUEST', o, st, '[]', 'Confirmation opened: ' || app.req_text(r), r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;


-- ---- v2.4.22: trainees — Confirm Posting (final branch + designation, ends training) and Extend training ----------------------
/** Admins and General HO users (all four HO admin roles) start trainee postings and extensions. */
create function app.can_trainee_act(a app.actor) returns boolean language sql immutable as $$
  select a.role = 'Admin' or (a.role = 'HO' and coalesce(a.ho_roles, '{}') @> array['HIRING', 'TRANSFER', 'RESIGN', 'CONFIRM']::text[]) $$;
create function app.is_trainee(s app.staff) returns boolean language sql immutable as $$
  select s.designation = 'Trainee' or s.employment = 'Trainee' $$;

/** Final posting: move to the posting office (if different), new designation / program, permanent from the effective date.
    "Final posting …" remarks are replaced by "Posted to <office>". Returns what undo needs. */
create function app.do_posting(a app.actor, cur app.staff, f app.offices, t app.offices, p jsonb, p_req uuid) returns jsonb language plpgsql as $$
declare tr app.transfers; d text := p->>'toDesignation'; np text := coalesce(p->>'toProgram', ''); eff date := (p->>'effectiveDate')::date;
  out jsonb; rm text; ch jsonb := '[]';
begin
  out := jsonb_build_object('oldDesignation', cur.designation, 'oldProgram', cur.program, 'oldEmployment', cur.employment,
    'oldConfirmedOn', cur.confirmed_on, 'oldRemarks', cur.remarks);
  if t.id <> f.id then
    tr := app.do_transfer(a, cur, f, t, p || jsonb_build_object('note', btrim('Final posting after training. ' || coalesce(p->>'note', ''))));
    out := out || jsonb_build_object('transferId', tr.id);
    select * into cur from app.staff where id = cur.id;
  end if;
  rm := btrim(regexp_replace(coalesce(cur.remarks, ''), '\s*(·\s*)?Final posting[^·]*', '', 'gi'));
  rm := btrim(regexp_replace(rm, '^·\s*', ''));
  rm := case when rm = '' then '' else rm || ' · ' end || 'Posted to ' || t.name;
  if cur.designation <> d then ch := ch || jsonb_build_object('field', 'Designation', 'from', cur.designation, 'to', d); end if;
  ch := ch || jsonb_build_object('field', 'Employment', 'from', 'Trainee', 'to', 'Permanent');
  update app.staff set designation = d, program = np, employment = 'Permanent', confirmed_on = eff, remarks = rm,
    updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  update app.requests set status = 'Cancelled', decision_note = 'Replaced by the final posting'
    where kind in ('CONFIRM', 'EXTEND') and status = 'Pending' and staff_ref = cur.id;
  perform app.stamp(t.id, a);
  perform app.log(a, 'CONFIRM', t, cur, ch, 'Final posting after training: ' || app.label(t) || ' as ' || d
    || case when np <> '' then ' (' || np || ')' else '' end || ', effective ' || app.fmt_date(eff) || '.', p_req::text);
  return out;
end $$;

create function app.do_extend(a app.actor, cur app.staff, o app.offices, r app.requests) returns void language plpgsql as $$
begin
  if not app.is_trainee(cur) then perform app.fail(cur.name || ' is no longer a trainee.'); end if;
  if cur.training_end is distinct from (r.payload->>'oldEnd')::date then
    perform app.fail('The training end date of ' || cur.name || ' has changed since this request (now ' || coalesce(app.fmt_date(cur.training_end), 'not set') || '). Reject it.');
  end if;
  update app.staff set training_end = (r.payload->>'newEnd')::date, updated_at = now(), updated_by = app.actor_label(a) where id = cur.id returning * into cur;
  -- the confirmation for the old end date is no longer due; a new one opens 15 days before the new end
  update app.requests set status = 'Cancelled', decision_note = 'Training extended to ' || app.fmt_date(cur.training_end)
    where kind = 'CONFIRM' and status = 'Pending' and staff_ref = cur.id;
  perform app.stamp(o.id, a);
  perform app.log(a, 'EDIT', o, cur, jsonb_build_array(jsonb_build_object('field', 'Training ends', 'from', r.payload->>'oldEnd', 'to', r.payload->>'newEnd')),
    'Training extended by ' || (r.payload->>'months') || ' month(s)' || coalesce(' · ' || nullif(r.payload->>'reason', ''), '') || '.', r.id::text);
end $$;

create function public.api_trainee_posting(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; f app.offices; t app.offices; r app.requests; p jsonb;
  d text := btrim(coalesce(p_input->>'designation', '')); np text := coalesce(p_input->>'program', ''); eff date; out jsonb;
begin
  if not app.can_trainee_act(a) then perform app.fail('Only HO HRM and General HO users can confirm a trainee''s posting.'); end if;
  select * into cur from app.staff where id = (p_input->>'staffRef')::uuid for update;
  if cur.id is null or cur.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  if not app.is_trainee(cur) then perform app.fail(cur.name || ' is not a trainee.'); end if;
  select * into f from app.offices where id = cur.office_id;
  select * into t from app.offices where id = p_input->>'toOfficeId';
  if t.id is null then perform app.fail('Choose the branch of the posting.'); end if;
  if not t.is_active then perform app.fail('That office is closed.'); end if;
  if d = '' or d = 'Trainee' then perform app.fail('Choose the designation at the posting.'); end if;
  if not app.allowed_designation(t, d) then perform app.fail('"' || d || '" is not on the ' || t.type || ' designation list.'); end if;
  if np not in ('', 'PME', 'PMF', 'UNITED') then np := ''; end if;
  if np = '' and app.needs_program(d) then perform app.fail('Choose PME, PMF or UNITED for a ' || d || '.'); end if;
  if coalesce(p_input->>'effectiveDate', '') = '' then perform app.fail('Choose the effective date.'); end if;
  eff := (p_input->>'effectiveDate')::date;
  perform app.check_open(cur.id);
  if exists (select 1 from app.requests q where q.staff_ref = cur.id and q.status = 'Pending' and q.kind = 'EXTEND') then
    perform app.fail('A training extension for ' || cur.name || ' is waiting. Finish or cancel it first.');
  end if;
  p := jsonb_build_object('toDesignation', d, 'toProgram', np, 'fromDesignation', cur.designation, 'effectiveDate', eff,
    'note', btrim(coalesce(p_input->>'note', '')), 'requestedBy', app.actor_label(a));
  r := app.new_request(a, 'POSTING', cur, f, t, p, app.chain('POSTING', f));
  if a.role = 'Admin' then
    if eff > app.today() then
      r := app.schedule(a, r, '', eff);
      return jsonb_build_object('applied', false, 'scheduled', true, 'requestId', r.id);
    end if;
    out := app.do_posting(a, cur, f, t, p, r.id);
    update app.requests set payload = payload || out where id = r.id returning * into r;
    perform app.record_direct(a, r, cur.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || ', effective ' || app.fmt_date(eff) || '.', a);
  perform app.log(a, 'REQUEST', f, cur, '[]', 'Final posting requested: ' || app.label(t) || ' as ' || d || ', effective ' || app.fmt_date(eff) || '.', r.id::text, t);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

create function public.api_trainee_extend(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); cur app.staff; o app.offices; r app.requests; p jsonb;
  m int := coalesce(nullif(p_input->>'months', '')::int, 0); rs text := btrim(coalesce(p_input->>'reason', '')); ne date;
begin
  if not app.can_trainee_act(a) then perform app.fail('Only HO HRM and General HO users can extend training.'); end if;
  select * into cur from app.staff where id = (p_input->>'staffRef')::uuid for update;
  if cur.id is null or cur.status <> 'Active' then perform app.fail('This person is not on the active roster.'); end if;
  if not app.is_trainee(cur) then perform app.fail(cur.name || ' is not a trainee.'); end if;
  if cur.training_end is null then perform app.fail('Set the training end date of ' || cur.name || ' first (Edit).'); end if;
  if m < 1 or m > 6 then perform app.fail('Extend by 1 to 6 months.'); end if;
  if rs = '' then perform app.fail('Write why the training is extended.'); end if;
  if exists (select 1 from app.requests q where q.staff_ref = cur.id and q.status in ('Pending', 'Scheduled') and q.kind in ('EXTEND', 'POSTING')) then
    perform app.fail('A posting or extension for ' || cur.name || ' is already waiting. Finish or cancel it first.');
  end if;
  ne := (cur.training_end + (m * interval '1 month'))::date;
  select * into o from app.offices where id = cur.office_id;
  p := jsonb_build_object('months', m, 'reason', rs, 'oldEnd', cur.training_end, 'newEnd', ne, 'requestedBy', app.actor_label(a));
  r := app.new_request(a, 'EXTEND', cur, o, null, p, app.chain('EXTEND', o));
  if a.role = 'Admin' then
    perform app.do_extend(a, cur, o, r);
    perform app.record_direct(a, r, cur.id::text);
    return jsonb_build_object('applied', true, 'requestId', r.id);
  end if;
  perform app.notify_all(r, app.actor_label(a) || ' requested: ' || app.req_text(r) || ' · ' || rs, a);
  perform app.log(a, 'REQUEST', o, cur, '[]', 'Training extension requested: ' || m || ' month(s), to ' || app.fmt_date(ne) || ' · ' || rs, r.id::text);
  return jsonb_build_object('applied', false, 'requestId', r.id);
end $$;

-- ---- v2.4.24 delete (hide) / restore records ----------------------------------------------------------------------------
/** Hide a record from every list (staff stay as they are). REQUEST: not while Waiting or Scheduled. LEAVER: a person who left. */
create function public.api_record_delete(p_token text, p_kind text, p_ref text, p_note text default '') returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r app.requests; t app.transfers; l app.leaves; s app.staff; o app.offices; what text;
begin
  if not app.can_delete_records(a) then perform app.fail('Only HO HRM and users allowed to delete records can do this.'); end if;
  if p_kind = 'REQUEST' then
    select * into r from app.requests where id = p_ref::uuid;
    if r.id is null then perform app.fail('Record not found.'); end if;
    if r.status in ('Pending', 'Scheduled') then perform app.fail('This is still ' || case when r.status = 'Pending' then 'waiting' else 'scheduled' end || '. Cancel or undo it first.'); end if;
    select * into s from app.staff where id = r.staff_ref; select * into o from app.offices where id = r.office_id;
    what := lower(r.kind) || ' record (' || lower(r.status) || ')';
  elsif p_kind = 'TRANSFER' then
    select * into t from app.transfers where id = p_ref::uuid;
    if t.id is null then perform app.fail('Record not found.'); end if;
    select * into s from app.staff where id = t.staff_ref; select * into o from app.offices where id = t.from_office_id;
    what := 'transfer record ' || t.from_office_name || ' → ' || t.to_office_name || ' (' || app.fmt_date(t.effective_date) || ')';
  elsif p_kind = 'LEAVE' then
    select * into l from app.leaves where id = p_ref::uuid;
    if l.id is null then perform app.fail('Record not found.'); end if;
    select * into s from app.staff where id = l.staff_ref; select * into o from app.offices where id = l.office_id;
    what := 'leave record ' || app.fmt_date(l.date_from) || ' – ' || app.fmt_date(l.date_to);
  elsif p_kind = 'LEAVER' then
    select * into s from app.staff where id = p_ref::uuid;
    if s.id is null or s.status <> 'Removed' then perform app.fail('Only people who have left can be deleted from this list.'); end if;
    select * into o from app.offices where id = s.office_id;
    what := 'leaver record (' || coalesce(s.removed_reason, 'removed') || ')';
  else perform app.fail('Unknown record.'); end if;
  insert into app.deleted_records (kind, ref, deleted_by, deleted_by_user, note)
  values (p_kind, p_ref, app.actor_label(a), a.user_id, btrim(coalesce(p_note, ''))) on conflict (kind, ref) do nothing;
  perform app.log(a, 'EDIT', o, s, '[]', 'Deleted ' || what || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
end $$;

create function public.api_record_restore(p_token text, p_kind text, p_ref text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); n int;
begin
  if not app.can_delete_records(a) then perform app.fail('Only HO HRM and users allowed to delete records can do this.'); end if;
  delete from app.deleted_records where kind = p_kind and ref = p_ref;
  get diagnostics n = row_count;
  if n = 0 then perform app.fail('This record is not deleted.'); end if;
  perform app.log(a, 'EDIT', null, null, '[]', 'Restored a deleted ' || lower(p_kind) || ' record.');
end $$;

-- ---- v2.4.31 Recruitment: candidate profiles ---------------------------------------------------------------------------
/** Who works on Recruitment: HO HRM, the Hiring admin, and HR&Admin (own Region only). */
create function app.can_recruit(a app.actor) returns boolean language sql immutable as $$
  select a.role in ('Admin', 'HRA') or (a.role = 'HO' and 'HIRING' = any(coalesce(a.ho_roles, '{}'::text[]))) $$;
create function app.recruit_region_ok(a app.actor, p_region text) returns boolean language sql immutable as $$
  select a.role <> 'HRA' or a.region_id is null or a.region_id = p_region $$;

create function app.j_candidate(c app.candidates) returns jsonb language sql stable as $$
  select jsonb_build_object('id', c.id, 'regionId', c.region_id, 'post', c.post, 'examVenue', c.exam_venue, 'examDate', app.ymd(c.exam_date),
    'examSerial', c.exam_serial, 'name', c.name, 'fatherName', c.father_name, 'education', c.education, 'dob', app.ymd(c.dob), 'ageText', c.age_text,
    'homeDistrict', c.home_district, 'homeUpazila', c.home_upazila, 'expCurrent', c.exp_current, 'expPrevious', c.exp_previous, 'cmTenure', c.cm_tenure,
    'mobile', c.mobile, 'examFee', c.exam_fee, 'marksWritten', c.marks_written, 'marksViva', c.marks_viva, 'marksPhysical', c.marks_physical,
    'remarks', c.remarks, 'note', c.note, 'status', c.status,
    'createdAt', app.iso(c.created_at), 'createdBy', c.created_by, 'updatedAt', app.iso(c.updated_at), 'updatedBy', c.updated_by) $$;

create function public.api_recruit_list(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  if not app.can_recruit(a) then perform app.fail('Recruitment is for HO HRM, the Hiring admin and HR&Admin.'); end if;
  return coalesce((select jsonb_agg(app.j_candidate(c) order by c.exam_date desc nulls last, nullif(regexp_replace(c.exam_serial, '\D', '', 'g'), '')::numeric nulls last, c.created_at)
    from app.candidates c where app.recruit_region_ok(a, c.region_id)), '[]');
end $$;

/** Create (no id) or update (id) a candidate profile — the shared checks for one profile. */
create function app.recruit_upsert(a app.actor, p_input jsonb) returns app.candidates language plpgsql as $$
declare c app.candidates; i jsonb := coalesce(p_input, '{}'); rid text := coalesce(i->>'regionId', ''); mob text; k text;
begin
  if a.role = 'HRA' and a.region_id is not null then rid := a.region_id; end if;
  if not exists (select 1 from app.regions where id = rid) then perform app.fail('Choose the Region.'); end if;
  if btrim(coalesce(i->>'name', '')) = '' then perform app.fail('Write the candidate''s name.'); end if;
  mob := regexp_replace(coalesce(i->>'mobile', ''), '\D', '', 'g');
  if mob <> '' then
    if length(mob) = 13 and mob like '880%' then mob := substr(mob, 3); end if;
    if length(mob) = 10 then mob := '0' || mob; end if;
    if length(mob) <> 11 then perform app.fail('The mobile number must have 11 digits.'); end if;
  end if;
  foreach k in array array['marksWritten', 'marksViva', 'marksPhysical', 'examFee'] loop
    if coalesce(i->>k, '') <> '' and (i->>k) !~ '^\d+(\.\d+)?$' then perform app.fail('Marks and fee must be numbers.'); end if;
  end loop;
  if nullif(i->>'marksWritten', '')::numeric > 50 or nullif(i->>'marksViva', '')::numeric > 40 or nullif(i->>'marksPhysical', '')::numeric > 10 then
    perform app.fail('Marks are out of 50 (written), 40 (viva) and 10 (physical appearance).');
  end if;
  if nullif(i->>'id', '') is not null then
    select * into c from app.candidates where id = (i->>'id')::uuid for update;
    if c.id is null then perform app.fail('Profile not found.'); end if;
    if not app.recruit_region_ok(a, c.region_id) then perform app.fail('This profile belongs to another Region.'); end if;
    update app.candidates set region_id = rid, post = coalesce(nullif(btrim(i->>'post'), ''), post), exam_venue = btrim(coalesce(i->>'examVenue', '')),
      exam_date = nullif(i->>'examDate', '')::date, exam_serial = btrim(coalesce(i->>'examSerial', '')), name = app.norm(i->>'name'),
      father_name = app.norm(coalesce(i->>'fatherName', '')), education = btrim(coalesce(i->>'education', '')),
      dob = nullif(i->>'dob', '')::date, age_text = btrim(coalesce(i->>'ageText', '')),
      home_district = app.norm(coalesce(i->>'homeDistrict', '')), home_upazila = app.norm(coalesce(i->>'homeUpazila', '')),
      exp_current = btrim(coalesce(i->>'expCurrent', '')), exp_previous = btrim(coalesce(i->>'expPrevious', '')), cm_tenure = btrim(coalesce(i->>'cmTenure', '')),
      mobile = mob, exam_fee = nullif(i->>'examFee', '')::numeric,
      marks_written = nullif(i->>'marksWritten', '')::numeric, marks_viva = nullif(i->>'marksViva', '')::numeric, marks_physical = nullif(i->>'marksPhysical', '')::numeric,
      remarks = btrim(coalesce(i->>'remarks', '')), note = btrim(coalesce(i->>'note', '')),
      updated_at = now(), updated_by = app.actor_label(a)
     where id = c.id returning * into c;
  else
    insert into app.candidates (region_id, post, exam_venue, exam_date, exam_serial, name, father_name, education, dob, age_text, home_district, home_upazila,
      exp_current, exp_previous, cm_tenure, mobile, exam_fee, marks_written, marks_viva, marks_physical, remarks, note, created_by, created_by_user, updated_by)
    values (rid, coalesce(nullif(btrim(i->>'post'), ''), 'Community Manager-1'), btrim(coalesce(i->>'examVenue', '')), nullif(i->>'examDate', '')::date,
      btrim(coalesce(i->>'examSerial', '')), app.norm(i->>'name'), app.norm(coalesce(i->>'fatherName', '')), btrim(coalesce(i->>'education', '')),
      nullif(i->>'dob', '')::date, btrim(coalesce(i->>'ageText', '')), app.norm(coalesce(i->>'homeDistrict', '')), app.norm(coalesce(i->>'homeUpazila', '')),
      btrim(coalesce(i->>'expCurrent', '')), btrim(coalesce(i->>'expPrevious', '')), btrim(coalesce(i->>'cmTenure', '')), mob, nullif(i->>'examFee', '')::numeric,
      nullif(i->>'marksWritten', '')::numeric, nullif(i->>'marksViva', '')::numeric, nullif(i->>'marksPhysical', '')::numeric,
      btrim(coalesce(i->>'remarks', '')), btrim(coalesce(i->>'note', '')), app.actor_label(a), a.user_id, app.actor_label(a))
    returning * into c;
  end if;
  return c;
end $$;

create function public.api_recruit_save(p_token text, p_input jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token);
begin
  if not app.can_recruit(a) then perform app.fail('Recruitment is for HO HRM, the Hiring admin and HR&Admin.'); end if;
  return app.j_candidate(app.recruit_upsert(a, p_input));
end $$;

/** v2.4.32: bulk add from an uploaded file. Each row is checked on its own; a bad row is reported, the rest are added.
    A row already on the site (same Region and name, and the same exam date + serial or the same mobile) is skipped. */
create function public.api_recruit_import(p_token text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r jsonb; n int := 0; added int := 0; skipped int := 0; failed jsonb := '[]'; rid text; nm text; mob text;
begin
  if not app.can_recruit(a) then perform app.fail('Recruitment is for HO HRM, the Hiring admin and HR&Admin.'); end if;
  if jsonb_typeof(p_rows) <> 'array' then perform app.fail('Nothing to add.'); end if;
  if jsonb_array_length(p_rows) > 3000 then perform app.fail('At most 3,000 profiles in one file.'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    r := r - 'id';
    rid := case when a.role = 'HRA' and a.region_id is not null then a.region_id else coalesce(r->>'regionId', '') end;
    nm := app.norm(coalesce(r->>'name', ''));
    mob := regexp_replace(coalesce(r->>'mobile', ''), '\D', '', 'g');
    if nm <> '' and exists (select 1 from app.candidates c where c.region_id = rid and lower(c.name) = lower(nm)
         and ((c.exam_date is not distinct from nullif(r->>'examDate', '')::date and c.exam_serial = btrim(coalesce(r->>'examSerial', '')))
              or (mob <> '' and right(c.mobile, 10) = right(mob, 10)))) then
      skipped := skipped + 1; continue;
    end if;
    begin
      perform app.recruit_upsert(a, r);
      added := added + 1;
    exception when others then
      failed := failed || jsonb_build_object('row', n, 'name', nm, 'error', sqlerrm);
    end;
  end loop;
  if added > 0 then perform app.log(a, 'EDIT', null, null, '[]', 'Recruitment: ' || added || ' profile(s) added from a file' || case when skipped > 0 then ', ' || skipped || ' already there' else '' end || '.'); end if;
  return jsonb_build_object('added', added, 'skipped', skipped, 'failed', failed);
end $$;

create function public.api_recruit_delete(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); c app.candidates;
begin
  if not app.can_recruit(a) then perform app.fail('Recruitment is for HO HRM, the Hiring admin and HR&Admin.'); end if;
  select * into c from app.candidates where id = p_id;
  if c.id is null then perform app.fail('Profile not found.'); end if;
  if not app.recruit_region_ok(a, c.region_id) then perform app.fail('This profile belongs to another Region.'); end if;
  delete from app.candidates where id = p_id;
end $$;

-- ---- files (confirmation evaluation forms) ---------------------------------------------------------------------------
create function app.j_file(f app.files) returns jsonb language sql immutable as $$
  select jsonb_build_object('id', f.id, 'requestId', f.request_id, 'staffRef', f.staff_ref, 'kind', f.kind, 'name', f.name,
    'size', f.size, 'uploadedBy', f.uploaded_by, 'uploadedByUser', f.uploaded_by_user, 'uploadedAt', app.iso(f.uploaded_at)) $$;
/** Who may see a request's files: HO HRM, the Confirmation and Hiring admins, and anyone who can see the office. */
create function app.can_see_files(a app.actor, r app.requests) returns boolean language sql stable as $$
  select a.role = 'Admin' or app.matches(a, 'HO_CONFIRM', null) or app.matches(a, 'HO_HIRING', null)
    or exists (select 1 from app.offices o where o.id = r.office_id and app.can_view(a, o)) $$;

/** Upload an Excel form to a confirmation. BLANK: the Confirmation admin (or HO HRM). FILLED: the head of the person's office
    (BM / AM / RM), the Confirmation admin or HO HRM. Up to 5 MB. */
create function public.api_file_upload(p_token text, p_request_id uuid, p_kind text, p_name text, p_b64 text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); r app.requests; o app.offices; bin bytea; nm text := btrim(coalesce(p_name, '')); f app.files; mime text;
begin
  select * into r from app.requests where id = p_request_id;
  if r.id is null or r.kind <> 'CONFIRM' then perform app.fail('Confirmation not found.'); end if;
  if r.status <> 'Pending' then perform app.fail('This confirmation is already ' || lower(r.status) || '.'); end if;
  select * into o from app.offices where id = r.office_id;
  if p_kind = 'BLANK' then
    if not (a.role = 'Admin' or app.matches(a, 'HO_CONFIRM', null)) then perform app.fail('Only the Confirmation admin sends the blank form.'); end if;
  elsif p_kind = 'FILLED' then
    if not (a.role = 'Admin' or app.matches(a, 'HO_CONFIRM', null) or app.matches(a, 'HRA', o.region_id)
        or (app.matches(a, app.head_role(o), app.scope_of(app.head_role(o), o)) and app.perm(a, 'FORM', o.region_id))) then
      perform app.fail('The filled form is sent back by the ' || case app.head_role(o) when 'BM' then 'Branch Manager' when 'AM' then 'Area Manager' else 'Regional Manager' end || '.');
    end if;
  else perform app.fail('Unknown file type.'); end if;
  if lower(nm) !~ '\.(xlsx|xls|xlsm)$' then perform app.fail('Only Excel files (.xlsx, .xls, .xlsm) can be uploaded.'); end if;
  bin := decode(coalesce(p_b64, ''), 'base64');
  if length(bin) = 0 then perform app.fail('The file is empty.'); end if;
  if length(bin) > 5 * 1024 * 1024 then perform app.fail('The file is larger than 5 MB.'); end if;
  mime := case when lower(nm) like '%.xls' then 'application/vnd.ms-excel'
    when lower(nm) like '%.xlsm' then 'application/vnd.ms-excel.sheet.macroEnabled.12'
    else 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' end;
  insert into app.files (request_id, staff_ref, kind, name, mime, size, data, uploaded_by, uploaded_by_user)
  values (r.id, r.staff_ref, p_kind, nm, mime, length(bin), bin, app.actor_label(a), a.user_id) returning * into f;
  if p_kind = 'BLANK' then
    perform app.notify(r.id, 'Confirmation form for ' || r.name || ' (' || r.staff_id || ') is ready: download it, have it filled and upload it back'
      || coalesce(' by ' || app.fmt_date((r.payload->>'formDue')::date), '') || '.', app.head_role(o), app.scope_of(app.head_role(o), o));
  else
    perform app.notify(r.id, app.actor_label(a) || ' sent back the filled confirmation form for ' || r.name || ' (' || r.staff_id || ').', 'HO_CONFIRM', null);
  end if;
  perform app.log(a, 'FILE', o, null, '[]', case p_kind when 'BLANK' then 'Confirmation form sent: ' else 'Filled confirmation form sent back: ' end
    || nm || ' (' || r.name || ', ' || r.staff_id || ')', r.id::text);
  return app.j_file(f);
end $$;

create function public.api_file_get(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); f app.files; r app.requests;
begin
  select * into f from app.files where id = p_id;
  if f.id is null then perform app.fail('File not found.'); end if;
  select * into r from app.requests where id = f.request_id;
  if not app.can_see_files(a, r) then perform app.fail('You cannot open this file.'); end if;
  return jsonb_build_object('name', f.name, 'mime', f.mime, 'b64', encode(f.data, 'base64'));
end $$;

create function public.api_file_delete(p_token text, p_id uuid) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); f app.files; r app.requests;
begin
  select * into f from app.files where id = p_id;
  if f.id is null then perform app.fail('File not found.'); end if;
  select * into r from app.requests where id = f.request_id;
  if r.status <> 'Pending' then perform app.fail('The confirmation is finished; its files stay.'); end if;
  if not (a.role = 'Admin' or f.uploaded_by_user = a.user_id) then perform app.fail('Only the person who uploaded it (or HO HRM) can delete it.'); end if;
  delete from app.files where id = f.id;
end $$;

-- ---------------------------------------------------------------------------------------- admin: logins
create function public.api_list_users(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  return coalesce((select jsonb_agg(row_json order by has_staff, uname) from (
    select (u.staff_ref is not null) as has_staff, lower(u.username) as uname,
      jsonb_build_object(
        'user', jsonb_build_object('id', u.id, 'username', u.username, 'password', case when coalesce(u.role, app.role_for(s.designation, o.type)) <> 'Staff' then app.current_pw(u, s) else '' end, 'passwordIsDefault', u.password_hash is null,
          'fullName', coalesce(s.name, u.full_name), 'staffRef', u.staff_ref, 'role', u.role, 'regionId', u.region_id, 'areaId', u.area_id,
          'officeId', u.office_id, 'isActive', u.is_active, 'hoRoles', to_jsonb(u.ho_roles)),
        'passwordChangedAt', app.iso(u.pw_changed_at),
        'staff', case when s.id is null then null else app.j_staff(s) end,
        'office', case when o.id is null then null else app.j_office(o) end,
        'role', coalesce((app.actor_for(u)).role, u.role, app.role_for(s.designation, o.type)),
        'derivedRole', case when s.id is null then null else app.role_for(s.designation, o.type) end,
        'scope', case
          when coalesce(u.role, app.role_for(s.designation, o.type)) = 'Admin' then 'Everything'
          when coalesce(u.role, app.role_for(s.designation, o.type)) = 'HO' then 'All offices'
          when s.id is not null and coalesce(u.role, app.role_for(s.designation, o.type)) in ('RM', 'HRA') then (select name from app.regions where id = o.region_id)
          when s.id is not null and coalesce(u.role, app.role_for(s.designation, o.type)) = 'AM' then (select name from app.areas where id = o.area_id)
          when s.id is not null then app.label(o)
          when u.role = 'HRA' and u.region_id is null then 'All Regions'
          when u.office_id is not null then (select app.label(x) from app.offices x where x.id = u.office_id)
          when u.area_id is not null then (select name from app.areas where id = u.area_id)
          else coalesce((select name from app.regions where id = u.region_id), '') end,
        'status', case when not u.is_active then 'Deactivated' when s.id is not null and s.status <> 'Active' then 'Staff removed' else 'Active' end
      ) as row_json
    from app.users u left join app.staff s on s.id = u.staff_ref left join app.offices o on o.id = s.office_id) q), '[]');
end $$;

create function public.api_save_manual_user(p_token text, p_input jsonb) returns void
language plpgsql security definer set search_path = app, public, extensions as $$
declare a app.actor := app.require_admin(p_token); prev app.users; uname text := lower(btrim(coalesce(p_input->>'username', '')));
  r text := p_input->>'role'; reg text; ar text; off text; o app.offices; pw text := btrim(coalesce(p_input->>'password', ''));
  act boolean := coalesce((p_input->>'isActive')::boolean, true); uid text;
  hr text[] := coalesce((select array_agg(x order by x) from jsonb_array_elements_text(coalesce(p_input->'hoRoles', '[]')) x
    where x in ('HIRING', 'TRANSFER', 'RESIGN', 'CONFIRM', 'DELETE')), '{}');
begin
  if uname !~ '^[a-z0-9._-]{3,40}$' then perform app.fail('Username: 3–40 characters, letters, digits, dot, dash or underscore.'); end if;
  if app.norm(p_input->>'fullName') = '' then perform app.fail('Full name is required.'); end if;
  if nullif(p_input->>'id', '') is not null then select * into prev from app.users where id = p_input->>'id'; end if;
  if exists (select 1 from app.users where lower(username) = uname and id <> coalesce(prev.id, '')) then perform app.fail('Username "' || uname || '" is already taken.'); end if;
  if r = 'RM' then reg := nullif(p_input->>'regionId', ''); if reg is null then perform app.fail('Choose the Region.'); end if;
  elsif r = 'HRA' then reg := nullif(p_input->>'regionId', '');
  elsif r = 'AM' then select region_id, id into reg, ar from app.areas where id = p_input->>'areaId'; if ar is null then perform app.fail('Choose the Area.'); end if;
  elsif r = 'BM' then select * into o from app.offices where id = p_input->>'officeId' and type = 'Branch'; if o.id is null then perform app.fail('Choose the Branch.'); end if;
    off := o.id; ar := o.area_id; reg := o.region_id;
  elsif r in ('Admin', 'HO') then null;
  else perform app.fail('Choose a role.'); end if;
  if prev.staff_ref is not null then perform app.fail('This is a staff login; change the person on the roster instead.'); end if;
  if prev.id is null and pw = '' then perform app.fail('Set a password for the new user.'); end if;
  if pw <> '' and length(pw) < 6 then perform app.fail('Password: at least 6 characters.'); end if;
  if prev.id = a.user_id and (not act or r <> 'Admin') then perform app.fail('You cannot deactivate or demote your own account.'); end if;
  uid := coalesce(prev.id, 'u-' || gen_random_uuid());
  if r <> 'HO' then hr := '{}'; end if;
  insert into app.users (id, username, password_hash, full_name, role, region_id, area_id, office_id, is_active, must_change, pw_copy, pw_changed_at, ho_roles)
  values (uid, uname, case when pw <> '' then app.hash(pw) else prev.password_hash end, app.norm(p_input->>'fullName'), r, reg, ar, off, act,
    false, case when pw <> '' then app.pw_seal(pw) else prev.pw_copy end, case when pw <> '' then null else prev.pw_changed_at end, hr)
  on conflict (id) do update set username = excluded.username, password_hash = excluded.password_hash, must_change = excluded.must_change,
    pw_copy = excluded.pw_copy, pw_changed_at = excluded.pw_changed_at, full_name = excluded.full_name,
    role = excluded.role, region_id = excluded.region_id, area_id = excluded.area_id, office_id = excluded.office_id, is_active = excluded.is_active,
    ho_roles = excluded.ho_roles;
  perform app.log(a, 'USER_ADMIN', null, null,
    case when prev.id is not null and prev.role <> r then jsonb_build_array(jsonb_build_object('field', 'Role', 'from', app.role_label(prev.role), 'to', app.role_label(r)))
      when prev.id is not null and prev.ho_roles is distinct from hr then jsonb_build_array(jsonb_build_object('field', 'HO admin roles',
        'from', coalesce(nullif(array_to_string(prev.ho_roles, ', '), ''), 'none'), 'to', coalesce(nullif(array_to_string(hr, ', '), ''), 'none')))
      else '[]' end,
    case when prev.id is null then 'Created' else 'Updated' end || ' login ' || uname || ' — ' || app.role_label(r));
end $$;

/** Admin actions on any login. p_change keys: isActive, password (null = back to the default), roleOverride. */
create function public.api_update_login(p_token text, p_user_id text, p_change jsonb) returns text
language plpgsql security definer set search_path = app, public, extensions as $$
declare a app.actor := app.require_admin(p_token); u app.users; s app.staff; ch jsonb := '[]'; shown text; pw text;
begin
  select * into u from app.users where id = p_user_id;
  if u.id is null then perform app.fail('Login not found.'); end if;
  if p_change ? 'isActive' and (p_change->>'isActive')::boolean <> u.is_active then
    if u.id = a.user_id then perform app.fail('You cannot deactivate your own account.'); end if;
    update app.users set is_active = (p_change->>'isActive')::boolean where id = u.id;
    ch := ch || jsonb_build_object('field', 'Status', 'from', case when u.is_active then 'Active' else 'Deactivated' end,
      'to', case when (p_change->>'isActive')::boolean then 'Active' else 'Deactivated' end);
  end if;
  if p_change ? 'password' then
    if jsonb_typeof(p_change->'password') = 'null' then
      if u.staff_ref is null then perform app.fail('Only staff logins have a default password. Type a new one instead.'); end if;
      select * into s from app.staff where id = u.staff_ref;
      update app.users set password_hash = null, must_change = false, failed_count = 0, locked_until = null, pw_copy = null, pw_changed_at = null where id = u.id;
      shown := app.default_pw(s);
      ch := ch || jsonb_build_object('field', 'Password', 'from', '', 'to', 'reset to default');
    else
      pw := btrim(p_change->>'password');
      if length(pw) < 6 then perform app.fail('Password: at least 6 characters.'); end if;
      update app.users set password_hash = app.hash(pw), must_change = false, failed_count = 0, locked_until = null, pw_copy = app.pw_seal(pw), pw_changed_at = null where id = u.id;
      shown := pw;
      ch := ch || jsonb_build_object('field', 'Password', 'from', '', 'to', 'reset');
    end if;
  end if;
  if p_change ? 'roleOverride' then
    if u.staff_ref is null then perform app.fail('Use Edit for this login.'); end if;
    if u.id = a.user_id then perform app.fail('You cannot change your own role.'); end if;
    update app.users set role = nullif(p_change->>'roleOverride', '') where id = u.id;
    ch := ch || jsonb_build_object('field', 'Role', 'from', app.role_label(u.role), 'to', app.role_label(nullif(p_change->>'roleOverride', '')));
  end if;
  if jsonb_array_length(ch) = 0 then return null; end if;
  perform app.log(a, 'USER_ADMIN', null, null, ch, 'Login ' || u.username || ' (' || u.full_name || ')');
  return shown;
end $$;

/** Every login that can be used, with its current password: HO logins first, then the field logins. */
create function public.api_login_list(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public, extensions as $$
declare a app.actor := app.require_admin(p_token); nos app.staff;
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'username', u.username, 'name', u.full_name, 'designation', '', 'program', '', 'office', 'Head Office', 'officeType', 'Head Office',
      'area', '', 'region', '', 'role', u.role, 'password', app.current_pw(u, nos), 'passwordSource', app.current_pw_source(u, nos),
      'passwordChangedAt', app.iso(u.pw_changed_at),
      'note', coalesce(nullif(array_to_string(array(select case x when 'HIRING' then 'Hiring admin' when 'TRANSFER' then 'Transfer admin'
        when 'RESIGN' then 'Resign admin' when 'CONFIRM' then 'Confirmation admin' end from unnest(u.ho_roles) x), ', '), ''), '')) order by u.role, u.username)
    from app.users u where u.staff_ref is null and u.role is not null and u.is_active), '[]')
  || coalesce((select jsonb_agg(jsonb_build_object(
      'username', u.username, 'name', s.name, 'designation', s.designation, 'program', s.program, 'office', app.label(o), 'officeType', o.type,
      'area', coalesce((select name from app.areas where id = o.area_id), ''), 'region', (select name from app.regions where id = o.region_id),
      'role', coalesce(u.role, app.role_for(s.designation, o.type)),
      'password', app.current_pw(u, s), 'passwordSource', app.current_pw_source(u, s), 'passwordChangedAt', app.iso(u.pw_changed_at),
      'note', case when (select count(*) from app.staff s2 where s2.staff_id = s.staff_id and s2.status = 'Active') > 1
        then 'Staff ID ' || s.staff_id || ' is used by two people; this login is ' || u.username else '' end)
    order by o.region_id, o.area_id nulls first, o.name, s.name)
    from app.users u join app.staff s on s.id = u.staff_ref join app.offices o on o.id = s.office_id
    where u.is_active and s.status = 'Active' and coalesce(u.role, app.role_for(s.designation, o.type)) <> 'Staff'), '[]');
end $$;

-- ---------------------------------------------------------------------------------------- admin: offices
create function app.office_log(a app.actor, o app.offices, ch jsonb, n text) returns void language sql as $$
  select app.log(a, 'OFFICE_ADMIN', o, null, ch, n) $$;

create function public.api_add_area(p_token text, p_region_id text, p_name text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_office_opener(p_token); r app.regions; n text := app.norm(p_name); aid text; o app.offices;
begin
  select * into r from app.regions where id = p_region_id;
  if r.id is null then perform app.fail('Choose the Region.'); end if;
  if n = '' then perform app.fail('Area name is required.'); end if;
  if n !~* 'area$' then n := n || ' Area'; end if;
  aid := 'a-' || substr(r.id, 3) || '-' || app.slug(regexp_replace(n, '\s*Area$', '', 'i'));
  if exists (select 1 from app.areas where id = aid) then perform app.fail(n || ' already exists in ' || r.name || '.'); end if;
  insert into app.areas values (aid, n, r.id);
  insert into app.offices (id, name, type, region_id, area_id) values ('ao-' || substr(aid, 3), n || ' Office', 'Area Office', r.id, aid) returning * into o;
  perform app.office_log(a, o, '[]', 'Added ' || n || ' and its Area Office to ' || r.name);
end $$;

create function public.api_add_branch(p_token text, p_area_id text, p_name text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_office_opener(p_token); ar app.areas; n text := app.norm(p_name); oid text; o app.offices;
begin
  select * into ar from app.areas where id = p_area_id;
  if ar.id is null then perform app.fail('Choose the Area.'); end if;
  if n = '' then perform app.fail('Branch name is required.'); end if;
  if n !~* 'branch' then n := n || ' Branch'; end if;
  oid := 'b-' || substr(ar.region_id, 3) || '-' || app.slug(n);
  if exists (select 1 from app.offices where id = oid) then perform app.fail(n || ' already exists in this Region.'); end if;
  insert into app.offices (id, name, type, region_id, area_id) values (oid, n, 'Branch', ar.region_id, ar.id) returning * into o;
  perform app.office_log(a, o, '[]', 'Added ' || n || ' to ' || ar.name);
end $$;

create function public.api_rename_office(p_token text, p_office_id text, p_name text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); o app.offices; n text := app.norm(p_name); old text;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if n = '' then perform app.fail('Name is required.'); end if;
  if n = o.name then return; end if;
  old := o.name;
  update app.offices set name = n where id = o.id returning * into o;
  perform app.office_log(a, o, jsonb_build_array(jsonb_build_object('field', 'Name', 'from', old, 'to', n)), 'Renamed office');
end $$;

-- v2.4.8: samity tag (Yes / No / not set) — Admin and HO users only; one or many people at once
create function public.api_set_samity(p_token text, p_refs uuid[], p_value text) returns int
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.actor(p_token); v text := coalesce(p_value, ''); st app.staff; o app.offices; n int := 0;
begin
  if a.role not in ('Admin', 'HO') then perform app.fail('Only Admin and Head Office users can set the samity tag.'); end if;
  if v not in ('', 'Yes', 'No') then perform app.fail('Choose Yes, No or not set.'); end if;
  for st in select * from app.staff where id = any(p_refs) and samity <> v loop
    update app.staff set samity = v, updated_at = now(), updated_by = app.actor_label(a) where id = st.id;
    select * into o from app.offices where id = st.office_id;
    perform app.log(a, 'EDIT', o, st, jsonb_build_array(jsonb_build_object('field', 'Samity assigned', 'from', st.samity, 'to', v)));
    n := n + 1;
  end loop;
  return n;
end $$;

-- v2.4.7: branch code (for the monthly roster download)
create function public.api_set_office_code(p_token text, p_office_id text, p_code text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); o app.offices; n text := btrim(coalesce(p_code, '')); old text;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if n = o.code then return; end if;
  old := o.code;
  update app.offices set code = n where id = o.id returning * into o;
  perform app.office_log(a, o, jsonb_build_array(jsonb_build_object('field', 'Branch code', 'from', old, 'to', n)), 'Changed branch code');
end $$;

-- v2.4.17: branch email and phone (shown on the branch page). Phone: 11 digits starting with 0.
create function public.api_set_office_contact(p_token text, p_office_id text, p_email text, p_phone text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); o app.offices; em text := lower(btrim(coalesce(p_email, '')));
  ph text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); ch jsonb := '[]';
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if ph <> '' and left(ph, 1) <> '0' then ph := '0' || ph; end if;
  if ph <> '' and length(ph) <> 11 then perform app.fail('Phone number must be 11 digits, like 01730793034.'); end if;
  if em <> '' and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform app.fail('That email address does not look right.'); end if;
  if em <> o.email then ch := ch || jsonb_build_object('field', 'Email', 'from', o.email, 'to', em); end if;
  if ph <> o.phone then ch := ch || jsonb_build_object('field', 'Phone', 'from', o.phone, 'to', ph); end if;
  if ch = '[]' then return; end if;
  update app.offices set email = em, phone = ph where id = o.id returning * into o;
  perform app.office_log(a, o, ch, 'Changed contact details');
end $$;

create function public.api_set_office_active(p_token text, p_office_id text, p_active boolean) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); o app.offices;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if o.is_active = p_active then return; end if;
  if not p_active and exists (select 1 from app.staff where office_id = o.id and status = 'Active') then
    perform app.fail('Transfer or remove the active staff of this office first.');
  end if;
  update app.offices set is_active = p_active where id = o.id;
  perform app.office_log(a, o, jsonb_build_array(jsonb_build_object('field', 'Status',
    'from', case when o.is_active then 'Active' else 'Deactivated' end, 'to', case when p_active then 'Active' else 'Deactivated' end)),
    case when p_active then 'Reactivated office' else 'Deactivated office' end);
end $$;

create function public.api_move_branch(p_token text, p_office_id text, p_area_id text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); o app.offices; ar app.areas; old text;
begin
  select * into o from app.offices where id = p_office_id;
  if o.id is null then perform app.fail('Office not found.'); end if;
  if o.type <> 'Branch' then perform app.fail('Only branches can be moved.'); end if;
  select * into ar from app.areas where id = p_area_id;
  if ar.id is null then perform app.fail('Choose the Area.'); end if;
  if o.area_id = ar.id then return; end if;
  old := (select name from app.areas where id = o.area_id);
  update app.offices set area_id = ar.id, region_id = ar.region_id where id = o.id returning * into o;
  perform app.office_log(a, o, jsonb_build_array(jsonb_build_object('field', 'Area', 'from', old, 'to', ar.name)), 'Moved branch');
end $$;

-- ---------------------------------------------------------------------------------------- admin: lists & settings
create function public.api_save_designations(p_token text, p_list jsonb) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); x jsonb;
begin
  for x in select * from jsonb_array_elements(p_list) loop
    if app.norm(x->>'name') = '' then perform app.fail('A designation name is empty.'); end if;
    if coalesce(x->>'abbr', '') !~ '^[a-z0-9]{1,12}$' then perform app.fail('Password code for "' || (x->>'name') || '": 1–12 lower-case letters or digits.'); end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_list)) <> (select count(distinct (x->>'level') || '|' || lower(app.norm(x->>'name'))) from jsonb_array_elements(p_list) x) then
    perform app.fail('A designation appears twice in the same list.');
  end if;
  insert into app.meta values ('designations', p_list) on conflict (key) do update set value = excluded.value;
  perform app.log(a, 'SETTINGS', null, null, '[]', 'Updated designation lists');
end $$;

create function public.api_rename_designation(p_token text, p_level text, p_from text, p_to text) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); n text := app.norm(p_to); cnt int;
begin
  if n = '' then perform app.fail('Name is required.'); end if;
  if exists (select 1 from jsonb_array_elements(app.designations()) x where x->>'level' = p_level and x->>'name' = n) then
    perform app.fail('"' || n || '" already exists in the ' || p_level || ' list.');
  end if;
  update app.meta set value = (select jsonb_agg(case when x->>'level' = p_level and x->>'name' = p_from then jsonb_set(x, '{name}', to_jsonb(n)) else x end)
    from jsonb_array_elements(app.designations()) x) where key = 'designations';
  update app.staff s set designation = n from app.offices o
    where o.id = s.office_id and app.level_of(o.type) = p_level and s.designation = p_from;
  get diagnostics cnt = row_count;
  perform app.log(a, 'SETTINGS', null, null, jsonb_build_array(jsonb_build_object('field', p_level || ' designation', 'from', p_from, 'to', n)),
    'Renamed on ' || cnt || ' staff records');
end $$;

create function public.api_save_settings(p_token text, p_settings jsonb) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); old jsonb := app.settings(); ch jsonb := '[]';
begin
  if (old->>'staleDays') <> (p_settings->>'staleDays') then
    ch := ch || jsonb_build_object('field', 'Stale after (days)', 'from', old->>'staleDays', 'to', p_settings->>'staleDays');
  end if;
  if (old->>'forcePasswordChange') <> (p_settings->>'forcePasswordChange') then
    ch := ch || jsonb_build_object('field', 'Ask to change default password', 'from', old->>'forcePasswordChange', 'to', p_settings->>'forcePasswordChange');
  end if;
  if jsonb_array_length(ch) = 0 then return; end if;
  insert into app.meta values ('settings', p_settings) on conflict (key) do update set value = excluded.value;
  perform app.log(a, 'SETTINGS', null, null, ch);
end $$;

-- ---------------------------------------------------------------------------------------- admin: import
/** Step 1: offices and lists. Replace mode deletes all roster data first (HO logins and the activity log stay). */
create function public.api_import_begin(p_token text, p_mode text, p_regions jsonb, p_areas jsonb, p_offices jsonb, p_designations jsonb default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  if p_mode not in ('replace', 'merge') then perform app.fail('Unknown import mode.'); end if;
  if p_mode = 'replace' then
    -- "where true": Supabase refuses a DELETE with no WHERE clause (safeupdate)
    delete from app.leaves where true; delete from app.transfers where true;
    delete from app.requests where true; delete from app.notices where true; delete from app.notice_reads where true; delete from app.files where true;
    delete from app.office_comments where true; delete from app.comment_seen where true;
    delete from app.users where staff_ref is not null;
    delete from app.staff where true; delete from app.offices where true; delete from app.areas where true; delete from app.regions where true;
  end if;
  insert into app.regions select x->>'id', x->>'name' from jsonb_array_elements(p_regions) x on conflict (id) do nothing;
  insert into app.areas select x->>'id', x->>'name', x->>'regionId' from jsonb_array_elements(p_areas) x on conflict (id) do nothing;
  insert into app.offices (id, name, type, region_id, area_id, last_updated_on, last_updated_by)
    select x->>'id', x->>'name', x->>'type', x->>'regionId', nullif(x->>'areaId', ''), (x->>'lastUpdatedOn')::timestamptz, x->>'lastUpdatedBy'
    from jsonb_array_elements(p_offices) x
    on conflict (id) do update set is_active = true;
  if p_designations is not null then
    insert into app.meta values ('designations', p_designations) on conflict (key) do update set value = excluded.value;
  end if;
end $$;

/** Step 2 (repeat per batch of up to 1,000): staff rows, each with its login record. */
create function public.api_import_staff(p_token text, p_mode text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token); x jsonb; s app.staff; added int := 0; skipped int := 0; v_by text;
begin
  v_by := app.actor_label(a) || ' — import';
  for x in select * from jsonb_array_elements(p_rows) loop
    if p_mode = 'merge' and exists (select 1 from app.staff where staff_id = x->>'staffId' and status = 'Active') then
      skipped := skipped + 1; continue;
    end if;
    insert into app.staff (staff_id, name, designation, program, remarks, office_id, dob, joined_on, created_by, updated_by)
    values (x->>'staffId', x->>'name', coalesce(x->>'designation', ''), coalesce(x->>'program', ''), coalesce(x->>'remarks', ''), x->>'officeId',
      nullif(x->>'dob', '')::date, nullif(x->>'joinedOn', '')::date, v_by, v_by)
    returning * into s;
    insert into app.users (id, username, full_name, staff_ref) values ('u-' || s.id, app.unique_username(s.staff_id), s.name, s.id);
    added := added + 1;
  end loop;
  return jsonb_build_object('added', added, 'skipped', skipped);
end $$;

/** Step 3: log it. */
create function public.api_import_finish(p_token text, p_note text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  perform app.log(a, 'IMPORT', null, null, '[]', p_note, null, null, true);
  return jsonb_build_object('logins', (select count(*) from app.users u join app.staff s on s.id = u.staff_ref join app.offices o on o.id = s.office_id
    where s.status = 'Active' and coalesce(u.role, app.role_for(s.designation, o.type)) <> 'Staff'));
end $$;

create function public.api_backup(p_token text) returns jsonb
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  return jsonb_build_object('app', 'pmuk-staff-tracker', 'source', 'database', 'exportedAt', app.iso(now()),
    'regions', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.regions x),
    'areas', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.areas x),
    'offices', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.offices x),
    'staff', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.staff x),
    'users', (select coalesce(jsonb_agg(to_jsonb(x) - 'password_hash' - 'pw_copy'), '[]') from app.users x),
    'transfers', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.transfers x),
    'leaves', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.leaves x),
    'requests', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.requests x),
    'files', (select coalesce(jsonb_agg(to_jsonb(x) - 'data'), '[]') from app.files x),
    'perms', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.perms x),
    'officeComments', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.office_comments x),
    'activity', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.activity x),
    'meta', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from app.meta x where x.key <> 'pwkey'));
end $$;

-- Keep-alive: a free Supabase project pauses after about a week with no use. The GitHub "keep-alive"
-- workflow calls this every 3 days. It reads one value and returns; no login, no data shown.
create function public.api_ping() returns text language plpgsql security definer set search_path = app, public as $$
begin
  perform app.sweep_probations();  -- opens confirmations that fell due, even if nobody signed in
  perform app.apply_scheduled();   -- v2.4.3: transfers / resignations whose date has come
  return 'ok ' || coalesce((select value::text from app.meta where key = 'version'), '0');
end $$;

-- ---------------------------------------------------------------------------------------- permissions
revoke all on all tables in schema app from public;
revoke execute on all functions in schema app from public;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'api\_%' loop
    execute format('revoke all on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon, authenticated', f.sig); end if;
  end loop;
end $$;
-- ===================================================================================== END CODE

-- ---------------------------------------------------------------------------------------- starting data
insert into app.meta values ('version', '0');
insert into app.meta values ('designations', '[{"name":"Assistant Director & Regional Manager","level":"Region","order":0,"retired":false,"abbr":"rm","needsProgram":true},{"name":"Assistant Director (Recovery)","level":"Region","order":1,"retired":false,"abbr":"adr","needsProgram":true},{"name":"Senior Manager (Finance & Accounts)","level":"Region","order":2,"retired":false,"abbr":"smfa","needsProgram":false},{"name":"Manager (Finance & Accounts)","level":"Region","order":3,"retired":false,"abbr":"mfa","needsProgram":false},{"name":"Senior Manager (HR&Admin)","level":"Region","order":4,"retired":false,"abbr":"smhra","needsProgram":false},{"name":"Manager (HR&Admin)","level":"Region","order":5,"retired":false,"abbr":"mhra","needsProgram":false},{"name":"Assistant Manager (HR&Admin)","level":"Region","order":6,"retired":false,"abbr":"amhra","needsProgram":false},{"name":"Senior Manager (Audit)","level":"Region","order":7,"retired":false,"abbr":"smaudit","needsProgram":false},{"name":"Manager (Audit)","level":"Region","order":8,"retired":false,"abbr":"maudit","needsProgram":false},{"name":"Senior Manager (Monitoring)","level":"Region","order":9,"retired":false,"abbr":"smmon","needsProgram":false},{"name":"Manager (Monitoring) (BSRM)","level":"Region","order":10,"retired":false,"abbr":"bsrm","needsProgram":false},{"name":"Manager (Legal)","level":"Region","order":11,"retired":false,"abbr":"legal","needsProgram":false},{"name":"Branch Manager","level":"Region","order":12,"retired":false,"abbr":"bm","needsProgram":true},{"name":"Driver","level":"Region","order":13,"retired":false,"abbr":"driver","needsProgram":false},{"name":"Speed boat Driver","level":"Region","order":14,"retired":false,"abbr":"driver","needsProgram":false},{"name":"Office Assistant","level":"Region","order":15,"retired":false,"abbr":"oa","needsProgram":false},{"name":"Security Guard","level":"Region","order":16,"retired":false,"abbr":"sg","needsProgram":false},{"name":"Trainee","level":"Region","order":17,"retired":false,"abbr":"trainee","needsProgram":false},{"name":"Senior Manager & Area Manager","level":"Area","order":0,"retired":false,"abbr":"am","needsProgram":true},{"name":"Office Assistant","level":"Area","order":1,"retired":false,"abbr":"oa","needsProgram":false},{"name":"Trainee","level":"Area","order":2,"retired":false,"abbr":"trainee","needsProgram":false},{"name":"Branch Manager","level":"Branch","order":0,"retired":false,"abbr":"bm","needsProgram":true},{"name":"Assistant Branch Manager (Accounts)","level":"Branch","order":1,"retired":false,"abbr":"abma","needsProgram":false},{"name":"Assistant Branch Manager (Acc) Inc. CM-1","level":"Branch","order":2,"retired":false,"abbr":"abma","needsProgram":false},{"name":"Assistant Branch Manager (Loan)","level":"Branch","order":3,"retired":false,"abbr":"abml","needsProgram":true},{"name":"Assistant Branch Manager (Loan) (Recovery)","level":"Branch","order":4,"retired":false,"abbr":"abml","needsProgram":true},{"name":"Community Manager-1","level":"Branch","order":5,"retired":false,"abbr":"cm","needsProgram":true},{"name":"Community Manager-1 (Recovery)","level":"Branch","order":6,"retired":false,"abbr":"cm","needsProgram":true},{"name":"Community Manager-2","level":"Branch","order":7,"retired":false,"abbr":"cm","needsProgram":true},{"name":"Community Manager-2 (Recovery)","level":"Branch","order":8,"retired":false,"abbr":"cm","needsProgram":true},{"name":"Recovery Officer (BM)","level":"Branch","order":9,"retired":false,"abbr":"ro","needsProgram":true},{"name":"Technical Assistant-2","level":"Branch","order":10,"retired":false,"abbr":"ta","needsProgram":false},{"name":"Office Assistant","level":"Branch","order":11,"retired":false,"abbr":"oa","needsProgram":false},{"name":"Trainee","level":"Branch","order":12,"retired":false,"abbr":"trainee","needsProgram":false}]'::jsonb);
insert into app.meta values ('settings', '{"staleDays":30,"forcePasswordChange":false}'::jsonb);
insert into app.meta values ('pwkey', to_jsonb(encode(extensions.gen_random_bytes(24), 'hex'))) on conflict (key) do nothing;
insert into app.perms (feature, role, region_id, enabled, updated_by)
select f, r, '', false, 'Setup' from unnest(array['LEAVE', 'TRANSFER', 'RESIGN', 'HIRE', 'REMOVE']) f, unnest(array['BM', 'AM', 'RM']) r
where not exists (select 1 from app.perms);
-- HO Admin login. The app makes you choose a new password at the first sign-in.
insert into app.users (id, username, password_hash, full_name, role, must_change, pw_copy)
values ('u-admin', 'admin', app.hash('Admin@2026'), 'Fardeen Ahmed', 'Admin', true, app.pw_seal('Admin@2026'));

-- make the Supabase API see the new functions and settings straight away
notify pgrst, 'reload schema';
notify pgrst, 'reload config';

select 'PMUK Staff Tracker database is ready. Sign in as admin, then import the roster file.' as result;
