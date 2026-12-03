-- Bulk MetroFile upload (demo and live). Adds columns and functions only; deletes nothing.
begin;

alter table public.storage_files
  add column if not exists client text,
  add column if not exists file_created_by text,
  add column if not exists file_created_on date;
alter table public.demo_storage_files
  add column if not exists client text,
  add column if not exists file_created_by text,
  add column if not exists file_created_on date;

-- Keep any names saved in the older columns.
update public.storage_files set client = nullif(concat_ws(' ', nullif(btrim(client_first_name), ''), nullif(btrim(client_surname), '')), '')
 where client is null and (client_surname is not null or client_first_name is not null);
update public.demo_storage_files set client = nullif(concat_ws(' ', nullif(btrim(client_first_name), ''), nullif(btrim(client_surname), '')), '')
 where client is null and (client_surname is not null or client_first_name is not null);

grant insert (client, file_created_by, file_created_on) on public.storage_files, public.demo_storage_files to authenticated;
grant update (client, file_created_by, file_created_on) on public.storage_files, public.demo_storage_files to authenticated;

-- Search by the single client name. Older name columns are still returned.
create or replace function public.metrofile_search_files(p_mode text, p_search text, p_location text, p_bin uuid, p_page integer, p_page_size integer)
returns jsonb language plpgsql set search_path to '' as $function$
declare f text; b text; result jsonb; sz integer := greatest(1, least(coalesce(p_page_size, 25), 100));
begin
  f := case p_mode when 'demo' then 'demo_storage_files' when 'production' then 'storage_files' end;
  b := case p_mode when 'demo' then 'demo_storage_bins' when 'production' then 'storage_bins' end;
  if f is null then raise exception 'Invalid environment'; end if;
  execute format($q$with matches as (
    select f.id, f.van_rhyns_id, f.sars_id, f.client, f.client_surname, f.client_first_name, f.file_created_by, f.file_created_on,
      f.bin_id, f.storage_location, f.file_status, b.box_number, b.storage_location as box_location
    from public.%I f left join public.%I b on b.id = f.bin_id
    where ($2 = 'all' or f.storage_location = $2) and ($3 is null or f.bin_id = $3)
      and strpos(lower(concat_ws(' ', f.van_rhyns_id, f.sars_id, f.client, f.client_first_name, f.client_surname, b.box_number)), lower(btrim(coalesce($1, '')))) > 0
  ), page as (select * from matches order by van_rhyns_id, id limit $4 offset $5)
  select jsonb_build_object('total', (select count(*) from matches), 'rows', coalesce((select jsonb_agg(to_jsonb(page) order by van_rhyns_id, id) from page), '[]'::jsonb))$q$, f, b)
  into result using p_search, p_location, p_bin, sz, greatest(0, coalesce(p_page, 1) - 1)::bigint * sz;
  return result;
end; $function$;

-- Two narrow changes to the existing placement rules:
--  1. a bulk upload may add a file that has no box yet;
--  2. a file that never had a box can be given its first local box.
do $guard$
declare d text; n text;
begin
  d := replace(pg_get_functiondef('public.metrofile_guard_placement()'::regprocedure), E'\r\n', E'\n');
  if d not like '%metrofile.bulk_upload%' then
    n := replace(d, $a$IF NEW.storage_location<>'van_rhyns' OR NEW.bin_id IS NULL THEN$a$,
      $b$IF NEW.storage_location<>'van_rhyns' OR (NEW.bin_id IS NULL AND current_setting('metrofile.bulk_upload',true) IS DISTINCT FROM 'on') THEN$b$);
    if n = d then raise exception 'Placement rule 1 was not found. Nothing changed.'; end if;
    d := n;
    n := replace(d, $a$OR OLD.bin_id IS NULL OR NEW.bin_id IS NULL$a$, $b$OR NEW.bin_id IS NULL$b$);
    if n = d then raise exception 'Placement rule 2 was not found. Nothing changed.'; end if;
    d := n;
    n := replace(d, $a$IF prior_location IS DISTINCT FROM 'van_rhyns' THEN$a$, $b$IF OLD.bin_id IS NOT NULL AND prior_location IS DISTINCT FROM 'van_rhyns' THEN$b$);
    if n = d then raise exception 'Placement rule 3 was not found. Nothing changed.'; end if;
    execute n;
  end if;
end $guard$;

create or replace function public.metrofile_bulk_upload(p_mode text, p_rows jsonb, p_preview boolean default true)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  f text; b text; n_total int; n_new int; n_boxes int; n_nobox int; problems jsonb; skipped jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active is true
      and p.role in ('admin', 'manager') and public.has_portal_tool_access('metrofile')) then
    raise exception 'Only managers and administrators can upload files.' using errcode = '42501';
  end if;
  f := case p_mode when 'demo' then 'demo_storage_files' when 'production' then 'storage_files' end;
  b := case p_mode when 'demo' then 'demo_storage_bins' when 'production' then 'storage_bins' end;
  if f is null then raise exception 'Invalid environment.' using errcode = '22023'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'No rows were received.' using errcode = '22023'; end if;
  n_total := jsonb_array_length(p_rows);
  if n_total = 0 or n_total > 2000 then raise exception 'Upload between 1 and 2000 rows at a time.' using errcode = '22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(81119, case p_mode when 'demo' then 1 else 2 end);

  drop table if exists pg_temp.mf_rows;
  create temporary table mf_rows on commit drop as
  select (r->>'row')::int as row_no, nullif(btrim(r->>'vr'), '') as vr, nullif(btrim(r->>'std'), '') as std,
    nullif(btrim(r->>'client'), '') as client, nullif(upper(btrim(r->>'box')), '') as box,
    nullif(btrim(r->>'by'), '') as by_name, nullif(btrim(r->>'on'), '') as on_text
  from jsonb_array_elements(p_rows) r;

  execute format($q$
    select coalesce(jsonb_agg(jsonb_build_object('row', row_no, 'problem', problem) order by row_no), '[]'::jsonb) from (
      select row_no, 'VR Ref is missing' problem from pg_temp.mf_rows where vr is null
      union all select row_no, 'Client is missing' from pg_temp.mf_rows where client is null
      union all select row_no, 'A value is too long' from pg_temp.mf_rows where length(vr) > 150 or length(std) > 150 or length(client) > 300 or length(box) > 80 or length(by_name) > 200
      union all select row_no, 'Created On is not a valid date' from pg_temp.mf_rows where on_text is not null and not pg_catalog.pg_input_is_valid(on_text, 'date')
      union all select row_no, 'VR Ref appears more than once in this file' from (select row_no, count(*) over (partition by lower(vr)) c from pg_temp.mf_rows where vr is not null) d where c > 1
      union all select r.row_no, 'Box ' || r.box || ' was already sent to MetroFile' from pg_temp.mf_rows r join public.%1$I b on upper(b.box_number) = r.box
        where b.storage_location <> 'van_rhyns' and not exists (select 1 from public.%2$I f where lower(f.van_rhyns_id) = lower(r.vr))
    ) x$q$, b, f) into problems;
  execute format('select coalesce(jsonb_agg(r.vr order by r.row_no), ''[]''::jsonb) from pg_temp.mf_rows r where exists (select 1 from public.%I f where lower(f.van_rhyns_id) = lower(r.vr))', f) into skipped;
  execute format('delete from pg_temp.mf_rows r where exists (select 1 from public.%I f where lower(f.van_rhyns_id) = lower(r.vr))', f);
  select count(*), count(*) filter (where box is null) into n_new, n_nobox from pg_temp.mf_rows;
  execute format('select count(distinct r.box) from pg_temp.mf_rows r where r.box is not null and not exists (select 1 from public.%I b where upper(b.box_number) = r.box)', b) into n_boxes;

  if not coalesce(p_preview, true) then
    if jsonb_array_length(problems) > 0 then raise exception 'Fix the problems in the file before uploading.' using errcode = '22023'; end if;
    perform set_config('metrofile.bulk_upload', 'on', true);
    execute format('insert into public.%1$I (box_number) select distinct r.box from pg_temp.mf_rows r where r.box is not null and not exists (select 1 from public.%1$I b where upper(b.box_number) = r.box)', b);
    execute format('insert into public.%I (van_rhyns_id, sars_id, client, storage_location, bin_id, file_created_by, file_created_on)
      select r.vr, r.std, r.client, ''van_rhyns'', b.id, r.by_name, r.on_text::date from pg_temp.mf_rows r left join public.%I b on upper(b.box_number) = r.box order by r.row_no', f, b);
    perform set_config('metrofile.bulk_upload', '', true);
  end if;
  return jsonb_build_object('total', n_total, 'new_files', n_new, 'new_boxes', n_boxes, 'without_box', n_nobox,
    'skipped', skipped, 'problems', problems, 'saved', not coalesce(p_preview, true));
end; $function$;
revoke all on function public.metrofile_bulk_upload(text, jsonb, boolean) from public, anon;
grant execute on function public.metrofile_bulk_upload(text, jsonb, boolean) to authenticated;

notify pgrst, 'reload schema';
commit;
