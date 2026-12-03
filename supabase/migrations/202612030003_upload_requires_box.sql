-- Every uploaded file needs a box. Rows that fail are recorded.
begin;
create table if not exists public.metrofile_upload_errors (
  id bigint generated always as identity primary key,
  mode text not null check (mode in ('demo', 'production')),
  batch_id uuid not null,
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid,
  uploaded_by_name text,
  file_name text,
  row_no integer,
  vr_ref text, std_ref text, client text, box text,
  problem text not null
);
create index if not exists metrofile_upload_errors_recent on public.metrofile_upload_errors (mode, id desc);
alter table public.metrofile_upload_errors enable row level security;
revoke all on public.metrofile_upload_errors from public, anon, authenticated;
grant select on public.metrofile_upload_errors to authenticated;
drop policy if exists "Management can read upload errors" on public.metrofile_upload_errors;
create policy "Management can read upload errors" on public.metrofile_upload_errors for select to authenticated
  using (public.has_portal_tool_access('metrofile') and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.is_active is true and p.role in ('admin', 'manager')));

do $guard$
declare d text; n text;
begin
  d := replace(pg_get_functiondef('public.metrofile_guard_placement()'::regprocedure), E'\r\n', E'\n');
  if d like '%metrofile.bulk_upload%' then
    n := replace(d, $b$IF NEW.storage_location<>'van_rhyns' OR (NEW.bin_id IS NULL AND current_setting('metrofile.bulk_upload',true) IS DISTINCT FROM 'on') THEN$b$, $a$IF NEW.storage_location<>'van_rhyns' OR NEW.bin_id IS NULL THEN$a$);
    n := replace(n, $b$OR NEW.bin_id IS NULL
         OR OLD.previous$b$, $a$OR OLD.bin_id IS NULL OR NEW.bin_id IS NULL
         OR OLD.previous$a$);
    n := replace(n, $b$IF OLD.bin_id IS NOT NULL AND prior_location IS DISTINCT FROM 'van_rhyns' THEN$b$, $a$IF prior_location IS DISTINCT FROM 'van_rhyns' THEN$a$);
    if n like '%metrofile.bulk_upload%' or n not like '%OR OLD.bin_id IS NULL OR NEW.bin_id IS NULL%' or n like '%IF OLD.bin_id IS NOT NULL AND prior%' then
      raise exception 'The box rule could not be restored. Nothing changed.';
    end if;
    execute n;
  end if;
end $guard$;

drop function if exists public.metrofile_bulk_upload(text, jsonb, boolean);
create or replace function public.metrofile_bulk_upload(p_mode text, p_rows jsonb, p_preview boolean default true, p_file_name text default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  f text; b text; n_total int; n_new int; n_boxes int; failed jsonb; batch uuid := gen_random_uuid(); person text;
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
    nullif(btrim(r->>'by'), '') as by_name, nullif(btrim(r->>'on'), '') as on_text, null::text as problem,
    count(*) over (partition by lower(btrim(r->>'vr'))) as copies
  from jsonb_array_elements(p_rows) r;
  execute format($q$update pg_temp.mf_rows r set problem = nullif(concat_ws('; ',
      case when r.vr is null then 'VR Ref is missing' end,
      case when r.client is null then 'Client is missing' end,
      case when r.box is null then 'Box is missing' end,
      case when length(r.vr) > 150 or length(r.std) > 150 or length(r.client) > 300 or length(r.box) > 80 or length(r.by_name) > 200 then 'A value is too long' end,
      case when r.on_text is not null and not pg_catalog.pg_input_is_valid(r.on_text, 'date') then 'Created On is not a valid date' end,
      case when r.vr is not null and r.copies > 1 then 'VR Ref appears more than once in this file' end,
      case when exists (select 1 from public.%1$I f where lower(f.van_rhyns_id) = lower(r.vr)) then 'VR Ref already exists' end,
      case when exists (select 1 from public.%2$I b where upper(b.box_number) = r.box and b.storage_location <> 'van_rhyns') then 'Box was already sent to MetroFile' end), '') where r.copies >= 0$q$, f, b);
  select coalesce(jsonb_agg(jsonb_build_object('row', row_no, 'vr', vr, 'std', std, 'client', client, 'box', box, 'problem', problem) order by row_no), '[]'::jsonb)
    into failed from pg_temp.mf_rows where problem is not null;
  select count(*) into n_new from pg_temp.mf_rows where problem is null;
  execute format('select count(distinct r.box) from pg_temp.mf_rows r where r.problem is null and not exists (select 1 from public.%I b where upper(b.box_number) = r.box)', b) into n_boxes;
  if not coalesce(p_preview, true) then
    execute format('insert into public.%1$I (box_number) select distinct r.box from pg_temp.mf_rows r where r.problem is null and not exists (select 1 from public.%1$I b where upper(b.box_number) = r.box)', b);
    execute format('insert into public.%I (van_rhyns_id, sars_id, client, storage_location, bin_id, file_created_by, file_created_on)
      select r.vr, r.std, r.client, ''van_rhyns'', b.id, r.by_name, r.on_text::date from pg_temp.mf_rows r join public.%I b on upper(b.box_number) = r.box where r.problem is null order by r.row_no', f, b);
    select nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), '') into person from public.profiles p where p.id = auth.uid();
    insert into public.metrofile_upload_errors (mode, batch_id, uploaded_by, uploaded_by_name, file_name, row_no, vr_ref, std_ref, client, box, problem)
    select p_mode, batch, auth.uid(), person, left(p_file_name, 255), row_no, left(vr, 300), left(std, 300), left(client, 500), left(box, 200), problem
    from pg_temp.mf_rows where problem is not null order by row_no;
  end if;
  return jsonb_build_object('total', n_total, 'new_files', n_new, 'new_boxes', n_boxes, 'failed', failed, 'saved', not coalesce(p_preview, true));
end; $function$;
revoke all on function public.metrofile_bulk_upload(text, jsonb, boolean, text) from public, anon;
grant execute on function public.metrofile_bulk_upload(text, jsonb, boolean, text) to authenticated;
notify pgrst, 'reload schema';
commit;
