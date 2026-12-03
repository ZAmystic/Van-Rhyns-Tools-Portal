-- Permanently deletes ALL DEMO files, boxes, history and upload errors. Live data is not touched.
begin;
delete from public.metrofile_upload_errors where mode = 'demo';
delete from public.demo_storage_files_audit;
delete from public.demo_storage_bins_audit;
delete from public.demo_storage_files;
delete from public.demo_storage_bins;
select (select count(*) from public.demo_storage_files) as demo_files, (select count(*) from public.demo_storage_bins) as demo_boxes;
commit;
