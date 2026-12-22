-- training_plan RLS: 선수가 본인 개인 일정 INSERT/UPDATE/DELETE 허용
--
-- 기존 policy 는 코치만 write 가능했는데, 선수 앱의 submit_my_schedule RPC 에서
-- 선수 본인이 자기 개인 세션 (player_id = 자기 id) 삽입할 수 있도록 확장.

-- RLS 활성화 확인 (이미 켜져 있을 가능성 큼)
alter table public.training_plan enable row level security;

-- 선수 본인 (player_id 가 자기 자신) INSERT/UPDATE/DELETE 허용
drop policy if exists "training_plan_player_insert_own" on public.training_plan;
create policy "training_plan_player_insert_own"
  on public.training_plan
  for insert to authenticated
  with check (
    player_id is not null
    and player_id = (
      select tm.player_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player'
       limit 1
    )
    -- 자기 팀 일정에만 넣을 수 있다
    and team_id in (
      select tm.team_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player' and tm.player_id = training_plan.player_id
    )
  );

drop policy if exists "training_plan_player_update_own" on public.training_plan;
create policy "training_plan_player_update_own"
  on public.training_plan
  for update to authenticated
  using (
    player_id is not null
    and player_id = (
      select tm.player_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player'
       limit 1
    )
  )
  with check (
    player_id is not null
    and team_id in (
      select tm.team_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player' and tm.player_id = training_plan.player_id
    )
  );

drop policy if exists "training_plan_player_delete_own" on public.training_plan;
create policy "training_plan_player_delete_own"
  on public.training_plan
  for delete to authenticated
  using (
    player_id is not null
    and player_id = (
      select tm.player_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player'
       limit 1
    )
  );

-- 선수 본인 SELECT (자기 일정 + 팀 공용 일정)
drop policy if exists "training_plan_player_select_own" on public.training_plan;
create policy "training_plan_player_select_own"
  on public.training_plan
  for select to authenticated
  using (
    -- 자기 개인 세션
    player_id = (
      select tm.player_id from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'player'
       limit 1
    )
    -- 또는 자기가 속한 팀의 공용 세션 (player_id null)
    or (
      player_id is null
      and public.is_approved_team_member(team_id)
    )
  );
