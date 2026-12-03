-- PMUK Staff Tracker — fix 2.0.2 for the import ("DELETE requires a WHERE clause").
-- Paste into Supabase → SQL Editor → New query → Run. Changes one function only; no data or passwords are touched.

/** Step 1: offices and lists. Replace mode deletes all roster data first (HO logins and the activity log stay). */
create or replace function public.api_import_begin(p_token text, p_mode text, p_regions jsonb, p_areas jsonb, p_offices jsonb, p_designations jsonb default null) returns void
language plpgsql security definer set search_path = app, public as $$
declare a app.actor := app.require_admin(p_token);
begin
  if p_mode not in ('replace', 'merge') then perform app.fail('Unknown import mode.'); end if;
  if p_mode = 'replace' then
    -- "where true": Supabase refuses a DELETE with no WHERE clause (safeupdate)
    delete from app.leaves where true; delete from app.transfers where true;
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


notify pgrst, 'reload schema';
select 'Import fix applied' as result;
