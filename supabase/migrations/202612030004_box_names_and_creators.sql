-- Boxes show the creator and date of their files. File search understands "Box 1".
begin;
do $fix$
declare d text; n text;
begin
  d := pg_get_functiondef('public.metrofile_search_bins(text,text,text,integer,integer)'::regprocedure);
  if d not like '%file_created_by%' then
    n := replace(d, 'count(f.id) AS file_count,', 'count(f.id) AS file_count, string_agg(DISTINCT f.file_created_by, '', '') AS file_created_by, min(f.file_created_on) AS file_created_on,');
    if n = d then raise exception 'Box search step not found. Nothing changed.'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.metrofile_search_files(text,text,text,uuid,integer,integer)'::regprocedure);
  if d not like '%Box ''||b.box_number%' then
    n := replace(d, 'f.client_surname, b.box_number)), lower', 'f.client_surname, case when b.box_number ~ ''^[0-9]+$'' then ''Box ''||b.box_number else b.box_number end)), lower');
    if n = d then raise exception 'File search step not found. Nothing changed.'; end if;
    execute n;
  end if;
end $fix$;
notify pgrst, 'reload schema';
commit;
