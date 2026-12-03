-- BOX-1, BOX1, BOX 1, Box 01 and 1 are all the same box.
begin;
create or replace function public.metrofile_box_key(p_value text) returns text
language sql immutable set search_path to '' as $k$
  select regexp_replace(upper(btrim(p_value)), '^(BOX[ _.#:-]*)?0*([0-9]+)$', '\2')
$k$;
revoke all on function public.metrofile_box_key(text) from public, anon;
grant execute on function public.metrofile_box_key(text) to authenticated;
do $fix$
declare d text; n text;
begin
  d := pg_get_functiondef('public.metrofile_guard_bin()'::regprocedure);
  if d not like '%metrofile_box_key%' then
    n := replace(d, 'NEW.box_number:=upper(btrim(NEW.box_number));', 'NEW.box_number:=CASE WHEN TG_OP=''UPDATE'' AND NEW.box_number IS NOT DISTINCT FROM OLD.box_number THEN NEW.box_number ELSE public.metrofile_box_key(NEW.box_number) END;');
    if n = d then raise exception 'Box rule not found. Nothing changed.'; end if;
    execute n;
  end if;
  d := pg_get_functiondef('public.metrofile_bulk_upload(text,jsonb,boolean,text)'::regprocedure);
  if d not like '%metrofile_box_key%' then
    n := replace(d, 'nullif(upper(btrim(r->>''box'')), '''') as box', 'nullif(public.metrofile_box_key(r->>''box''), '''') as box');
    if n = d then raise exception 'Upload rule not found. Nothing changed.'; end if;
    execute n;
  end if;
end $fix$;
-- Demo only: move files from the extra BOX1 into Box 1.
update public.demo_storage_files f set bin_id = k.id
from public.demo_storage_bins x join public.demo_storage_bins k on k.box_number = '1'
where x.box_number = 'BOX1' and f.bin_id = x.id;
commit;
