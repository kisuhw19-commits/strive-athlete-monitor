-- 저장 공간 — 구단 엠블럼(team-logos), GPS 사진(gps-screenshots). 훈련일지는 training-log.sql 이 만든다.
-- 운영 DB 에는 화면에서 만들어 둔 것이 이미 있다. 새 DB 를 만들 때 필요하며, 다시 실행해도 안전하다.
-- gps-screenshots 의 권한 규칙은 player-gps-submit.sql 에 있다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('team-logos', 'team-logos', true, 2097152, array['image/png', 'image/svg+xml', 'image/jpeg', 'image/webp']),
  ('gps-screenshots', 'gps-screenshots', false, null, null)
on conflict (id) do nothing;

drop policy if exists team_logos_public_read on storage.objects;
create policy team_logos_public_read on storage.objects for select to anon, authenticated using (bucket_id = 'team-logos');
drop policy if exists team_logos_admin_insert on storage.objects;
create policy team_logos_admin_insert on storage.objects for insert to authenticated with check (bucket_id = 'team-logos' and public.is_admin());
drop policy if exists team_logos_admin_update on storage.objects;
create policy team_logos_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'team-logos' and public.is_admin()) with check (bucket_id = 'team-logos' and public.is_admin());
drop policy if exists team_logos_admin_delete on storage.objects;
create policy team_logos_admin_delete on storage.objects for delete to authenticated using (bucket_id = 'team-logos' and public.is_admin());
