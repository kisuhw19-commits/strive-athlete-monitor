-- 훈련일지 이미지 (2026-12-26)
-- 코치가 TRAINING 에서 훈련을 등록할 때 사진을 붙이면 선수 앱 일정에 바로 보인다. 공개 시점·열람 확인은 만들지 않는다(소유자).
-- 사진은 비공개 버킷 training-logs 에 {team_id}/{uuid}.jpg 로 저장하고, 경로는 training_plan.log_paths 에 둔다.
--   여러 선수에게 함께 넣은 훈련은 줄마다 같은 경로를 쓴다.
-- 적용: Supabase SQL Editor 에서 전체 실행 (다시 실행해도 된다). 이어서 player-week-schedule.sql 을 실행한다.

alter table public.training_plan add column if not exists log_paths text[] not null default '{}';
alter table public.training_plan drop constraint if exists training_plan_log_paths_max;
alter table public.training_plan add constraint training_plan_log_paths_max check (cardinality(log_paths) <= 5);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('training-logs', 'training-logs', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 볼 수 있는 사람: 그 팀 코치·감독·피지컬 코치·구단 관계자, 그 훈련이 보이는 승인된 선수 본인
create or replace function public.can_read_training_log(p_path text)
returns boolean language sql security definer stable set search_path = public as $$
  select public.current_user_can_view_team(split_part(p_path, '/', 1))
      or exists (
        select 1 from public.team_members tm
          join public.players p        on p.id = tm.player_id and not coalesce(p.pending_approval, false)
          join public.training_plan t  on t.team_id = tm.team_id and p_path = any (t.log_paths)
         where tm.user_id = auth.uid() and tm.role = 'player'
           and tm.team_id = split_part(p_path, '/', 1)
           and (t.player_id is null or t.player_id = tm.player_id))
$$;
revoke all on function public.can_read_training_log(text) from public, anon;
grant execute on function public.can_read_training_log(text) to authenticated, service_role;

drop policy if exists training_logs_read on storage.objects;
create policy training_logs_read on storage.objects for select to authenticated
  using (bucket_id = 'training-logs' and public.can_read_training_log(name));
drop policy if exists training_logs_insert on storage.objects;
create policy training_logs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'training-logs' and public.current_user_is_coach_of(split_part(name, '/', 1)));
drop policy if exists training_logs_delete on storage.objects;
create policy training_logs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'training-logs' and public.current_user_is_coach_of(split_part(name, '/', 1)));

-- 선수는 자기 개인 일정을 직접 고칠 수 있다. 다른 사진의 경로를 넣어 열어 보지 못하게 막는다
create or replace function public.training_log_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if cardinality(new.log_paths) = 0 or (tg_op = 'UPDATE' and new.log_paths = old.log_paths and new.team_id = old.team_id) then
    return new;
  end if;
  if exists (select 1 from unnest(new.log_paths) x where split_part(x, '/', 1) is distinct from new.team_id) then
    raise exception '다른 팀의 훈련일지는 붙일 수 없습니다';
  end if;
  if auth.uid() is not null and not public.current_user_is_coach_of(new.team_id) then
    raise exception '훈련일지는 코칭스태프만 붙일 수 있습니다';
  end if;
  return new;
end;
$$;
revoke all on function public.training_log_guard() from public, anon, authenticated;
drop trigger if exists training_log_guard on public.training_plan;
create trigger training_log_guard before insert or update on public.training_plan
  for each row execute function public.training_log_guard();
