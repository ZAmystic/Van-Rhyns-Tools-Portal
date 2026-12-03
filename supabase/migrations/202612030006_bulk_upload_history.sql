-- File history shows "Bulk file upload" for files added from Excel.
begin;
alter table public.storage_files_audit drop constraint storage_files_audit_event_type_check,
  add constraint storage_files_audit_event_type_check check (event_type in ('existing_record','created','bulk_uploaded','retrieved','returned','bin_changed','updated','bin_dispatched'));
alter table public.demo_storage_files_audit drop constraint demo_storage_files_audit_event_type_check,
  add constraint demo_storage_files_audit_event_type_check check (event_type in ('existing_record','created','bulk_uploaded','retrieved','returned','bin_changed','updated','bin_dispatched'));
do $fix$
declare d text; n text;
begin
  d := pg_get_functiondef('public.metrofile_write_audit()'::regprocedure);
  if d not like '%bulk_uploaded%' then
    n := replace(d, 'IF TG_OP = ''INSERT'' THEN event := ''created'';', 'IF TG_OP = ''INSERT'' THEN event := CASE WHEN current_setting(''metrofile.bulk_upload'',true)=''on'' THEN ''bulk_uploaded'' ELSE ''created'' END;');
    if n = d then raise exception 'History step not found. Nothing changed.'; end if;
    execute n;
  end if;
  d := replace(pg_get_functiondef('public.metrofile_bulk_upload(text,jsonb,boolean,text)'::regprocedure), E'\r\n', E'\n');
  if d not like '%metrofile.bulk_upload%' then
    n := replace(d, E'if not coalesce(p_preview, true) then\n', E'if not coalesce(p_preview, true) then\n    perform set_config(''metrofile.bulk_upload'', ''on'', true);\n');
    n := replace(n, 'select nullif(btrim(concat_ws('' '', p.first_name', E'perform set_config(''metrofile.bulk_upload'', '''', true);\n    select nullif(btrim(concat_ws('' '', p.first_name');
    if n not like '%''on'', true)%' or n not like '%'''', true)%' then raise exception 'Upload step not found. Nothing changed.'; end if;
    execute n;
  end if;
end $fix$;
commit;
