-- Restrict callable helpers and ensure SECURITY DEFINER MetroFile RPCs enforce
-- the same per-tool authorization as the table policies and user interface.
begin;

create or replace function public.metrofile_dispatch_bin(
  p_mode text,
  p_bin_id uuid,
  p_expected_count bigint,
  p_reason text default null::text
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  b text;
  f text;
  loc text;
  n bigint;
  changed bigint;
  why text := nullif(regexp_replace(coalesce(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.is_active is true
      and public.has_portal_tool_access('metrofile')
  ) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;

  b := case p_mode when 'demo' then 'demo_storage_bins' when 'production' then 'storage_bins' end;
  if b is null or p_expected_count is null or p_expected_count < 0 or length(why) > 1000 then
    raise exception 'Invalid dispatch request.' using errcode = '22023';
  end if;
  f := replace(b, '_bins', '_files');
  perform pg_catalog.pg_advisory_xact_lock(81119, case p_mode when 'demo' then 1 else 2 end);
  execute format('select storage_location from public.%I where id = $1 for update', b) into loc using p_bin_id;
  if loc is distinct from 'van_rhyns' then
    raise exception 'This bin is not at Van Rhyns or has already been dispatched.' using errcode = '22023';
  end if;
  execute format('select count(*) from public.%I where bin_id = $1', f) into n using p_bin_id;
  if n <> p_expected_count then
    raise exception 'The bin contents changed. Reopen the bin and confirm again.' using errcode = '40001';
  end if;
  perform set_config('metrofile.dispatch_bin', p_bin_id::text, true);
  perform set_config('metrofile.movement_reason', coalesce(why, ''), true);
  execute format('update public.%I set storage_location = ''metrofile'' where id = $1', b) using p_bin_id;
  execute format('update public.%I set storage_location = ''metrofile'' where bin_id = $1', f) using p_bin_id;
  get diagnostics changed = row_count;
  if changed <> n then
    raise exception 'Bin contents changed during dispatch.' using errcode = '40001';
  end if;
  perform set_config('metrofile.dispatch_bin', '', true);
  perform set_config('metrofile.movement_reason', '', true);
  return jsonb_build_object('bin_id', p_bin_id, 'files_moved', changed);
end;
$function$;

create or replace function public.metrofile_move(
  p_mode text,
  p_file_id uuid,
  p_expected_location text,
  p_expected_bin_id uuid,
  p_target_location text,
  p_target_bin_id uuid,
  p_reason text default null::text
) returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  t text;
  f record;
  why text := nullif(regexp_replace(coalesce(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  result jsonb;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.is_active is true
      and public.has_portal_tool_access('metrofile')
  ) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;

  t := case p_mode when 'demo' then 'demo_storage_files' when 'production' then 'storage_files' end;
  if t is null or p_target_location is null or p_target_location not in ('van_rhyns', 'metrofile') then
    raise exception 'Invalid environment or location.' using errcode = '22023';
  end if;
  if length(why) > 1000 then
    raise exception 'Reason must be at most 1000 characters.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(81119, case p_mode when 'demo' then 1 else 2 end);
  execute format('select id, bin_id, storage_location from public.%I where id = $1 for update', t) into f using p_file_id;
  if f.id is null then raise exception 'File not found.' using errcode = '22023'; end if;
  if f.storage_location is distinct from p_expected_location or f.bin_id is distinct from p_expected_bin_id then
    raise exception 'This file was moved by another employee. Reopen it and try again.' using errcode = '40001';
  end if;
  if f.storage_location = p_target_location and f.bin_id is not distinct from p_target_bin_id then
    raise exception 'No storage change selected.' using errcode = '22023';
  end if;
  if f.storage_location = 'metrofile' and p_target_location = 'van_rhyns' then
    if why is null then raise exception 'A retrieval reason is required.' using errcode = '22023'; end if;
    if p_target_bin_id is not null then raise exception 'Retrieved files must be unassigned.' using errcode = '22023'; end if;
  elsif p_target_bin_id is null then
    raise exception 'Select a destination box.' using errcode = '22023';
  end if;

  perform set_config('metrofile.movement_reason', coalesce(why, ''), true);
  execute format('update public.%I f set storage_location = $1, bin_id = $2 where id = $3 returning to_jsonb(f)', t)
    into result using p_target_location, p_target_bin_id, p_file_id;
  perform set_config('metrofile.movement_reason', '', true);
  return result;
end;
$function$;

-- These two helpers are used in RLS policies by authenticated app users. They
-- reveal only the caller's own authorization result, so retain authenticated
-- execution while removing the default PUBLIC/anonymous grant.
revoke all on function public.can_manage_portal_users() from public, anon;
grant execute on function public.can_manage_portal_users() to authenticated;
revoke all on function public.has_portal_tool_access(text) from public, anon;
grant execute on function public.has_portal_tool_access(text) to authenticated;
alter function public.can_manage_portal_users() security invoker;
alter function public.has_portal_tool_access(text) security invoker;

-- The SECURITY DEFINER functions are callable RPCs, but only signed-in users
-- with MetroFile permission may reach them; their bodies enforce that rule.
revoke all on function public.metrofile_dispatch_bin(text, uuid, bigint, text) from public, anon;
grant execute on function public.metrofile_dispatch_bin(text, uuid, bigint, text) to authenticated;
revoke all on function public.metrofile_move(text, uuid, text, uuid, text, uuid, text) from public, anon;
grant execute on function public.metrofile_move(text, uuid, text, uuid, text, uuid, text) to authenticated;

-- This event-trigger routine is invoked by PostgreSQL's DDL event trigger,
-- never by the web application.
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

commit;
