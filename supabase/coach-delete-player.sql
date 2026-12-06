-- Strive Athlete Monitor — coach_delete_player RPC
-- 코치가 자기 팀의 코치 생성 선수 (pending_approval=false + coach_created_by 기록) 안전 삭제.
-- 자가가입 선수 (team_members 에 player 역할 매핑 있음) 는 보호 — 실수로 삭제 방지.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.coach_delete_player(
  p_player_id text,
  p_confirm   boolean default false  -- true 면 자가가입 선수도 삭제 허용 (팀 멤버 매핑 포함)
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid           uuid := auth.uid();
  v_coach_team    text;
  v_player_team   text;
  v_has_user      boolean;
  v_input_count   int;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 선수 존재 + 팀 확인
  select team_id into v_player_team
    from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  -- 코치가 해당 팀의 코치인지
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = v_player_team
   limit 1;

  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach_of_team');
  end if;

  -- 자가가입 선수 보호 (team_members 에 player 매핑 있음)
  select exists(
    select 1 from public.team_members
    where player_id = p_player_id and role = 'player'
  ) into v_has_user;

  if v_has_user and not p_confirm then
    return jsonb_build_object(
      'ok', false,
      'error', 'has_user_account',
      'message', '이 선수는 로그인 계정이 매핑돼있습니다. 삭제하려면 p_confirm=true.'
    );
  end if;

  select count(*) into v_input_count
    from public.daily_inputs where player_id = p_player_id;

  -- cascade 삭제
  delete from public.daily_reports     where player_id = p_player_id;
  delete from public.daily_inputs      where player_id = p_player_id;
  delete from public.test_events       where player_id = p_player_id;
  delete from public.player_configs    where player_id = p_player_id;
  delete from public.team_members      where player_id = p_player_id;
  delete from public.players           where id        = p_player_id;

  return jsonb_build_object(
    'ok', true,
    'player_id', p_player_id,
    'had_user_account', v_has_user,
    'daily_inputs_deleted', v_input_count
  );
end;
$$;

revoke all on function public.coach_delete_player(text, boolean) from public, anon;
grant execute on function public.coach_delete_player(text, boolean)
  to authenticated, service_role;

-- =========================================================================
-- 편의 함수 — 코치가 자기 팀의 "코치 생성 선수" 일괄 삭제
-- (pending_approval=false + team_members.player 없는 선수들)
-- =========================================================================
create or replace function public.coach_delete_all_coach_created(
  p_team_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_coach_team text;
  v_deleted jsonb := '[]'::jsonb;
  v_pid text;
begin
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = p_team_id
   limit 1;

  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach_of_team');
  end if;

  for v_pid in
    select p.id from public.players p
    left join public.team_members tm on tm.player_id = p.id and tm.role = 'player'
    where p.team_id = p_team_id
      and tm.player_id is null  -- 로그인 계정 매핑 없는 선수만
  loop
    delete from public.daily_reports  where player_id = v_pid;
    delete from public.daily_inputs   where player_id = v_pid;
    delete from public.test_events    where player_id = v_pid;
    delete from public.player_configs where player_id = v_pid;
    delete from public.players        where id = v_pid;
    v_deleted := v_deleted || jsonb_build_array(v_pid);
  end loop;

  return jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'deleted_count', jsonb_array_length(v_deleted),
    'deleted', v_deleted
  );
end;
$$;

revoke all on function public.coach_delete_all_coach_created(text) from public, anon;
grant execute on function public.coach_delete_all_coach_created(text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.coach_delete_player('FCSTRIVE-이찬준');
--   select public.coach_delete_all_coach_created('fc-strive');
