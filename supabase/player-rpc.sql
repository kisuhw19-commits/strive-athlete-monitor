-- Strive Athlete Monitor — 선수 PWA 전용 RPC (Phase 7-2차-δ-3)
-- 적용 전제: schema.sql + rls.sql + auth-setup.sql (선수 team_members 매핑) 완료.
--
-- 모델: 선수가 Supabase Auth 로 로그인 → JWT 로 호출 → RLS 자동 (auth.uid())
-- alpha_submit_daily_input (anon 허용) 은 deprecated — 이 함수들이 정식 경로.

-- =========================================================================
-- 1) 내 player_id 조회
-- =========================================================================
create or replace function public.get_my_player_id()
returns text
language sql
stable
security invoker
as $$
  select player_id
  from public.team_members
  where user_id = auth.uid() and role = 'player'
  order by created_at asc
  limit 1;
$$;

revoke all on function public.get_my_player_id() from public;
grant execute on function public.get_my_player_id() to authenticated, service_role;

-- =========================================================================
-- 2) 내 하루 입력 제출 (선수 전용)
--    auth.uid() → team_members 매핑으로 player_id 결정
--    매핑 없으면 unauthorized
-- =========================================================================
create or replace function public.submit_my_daily_input(
  p_date date,
  p_payload jsonb,
  p_injury_reported boolean default false,
  p_nordic_imbalance_pct numeric default null,
  p_is_test_day boolean default false,
  p_whoop_day_strain_load numeric default null,
  p_wellness_score numeric default null
)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_player_id text;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_a_player',
      'message', '로그인한 계정에 연결된 선수 ID가 없습니다. (team_members 매핑 필요)'
    );
  end if;

  -- RLS: 'daily_inputs self insert' 정책이 current_user_is_player(player_id) 체크 → 통과
  insert into public.daily_inputs (
    player_id, date, payload,
    injury_reported, nordic_imbalance_pct, is_test_day,
    whoop_day_strain_load, wellness_score
  ) values (
    v_player_id, p_date, p_payload,
    p_injury_reported, p_nordic_imbalance_pct, p_is_test_day,
    p_whoop_day_strain_load, p_wellness_score
  )
  on conflict (player_id, date) do update set
    payload = excluded.payload,
    injury_reported = excluded.injury_reported,
    nordic_imbalance_pct = excluded.nordic_imbalance_pct,
    is_test_day = excluded.is_test_day,
    whoop_day_strain_load = excluded.whoop_day_strain_load,
    wellness_score = excluded.wellness_score,
    submitted_at = now();

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', p_date
  );
exception
  when others then
    return jsonb_build_object(
      'ok', false,
      'error', 'db_error',
      'message', SQLERRM,
      'sqlstate', SQLSTATE
    );
end;
$$;

revoke all on function public.submit_my_daily_input(date, jsonb, boolean, numeric, boolean, numeric, numeric) from public;
grant execute on function public.submit_my_daily_input(date, jsonb, boolean, numeric, boolean, numeric, numeric) to authenticated, service_role;

-- =========================================================================
-- 검증
-- =========================================================================
-- (JWT 로 로그인 상태에서)
--   select public.get_my_player_id();
--   select public.submit_my_daily_input(
--     current_date,
--     '{"internal_load":{"rpe":6,"duration_min":60,"session_type":"field"},
--       "session":{"session_type":"field"}}'::jsonb,
--     false, null, false, null, null
--   );
--
-- Deprecation 안내:
--   alpha_submit_daily_input 은 Phase 7-2차-δ-3 부터 폐기 경고.
--   베타 전환 완료 시 revoke execute from anon.
