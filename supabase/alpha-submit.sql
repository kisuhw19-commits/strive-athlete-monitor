-- Strive Athlete Monitor — 선수 PWA 제출용 알파 RPC
-- 적용 전제: schema.sql + rls.sql 적용 완료.
-- 설계: Phase 8 (선수 PWA → Supabase 와이어업).
--
-- 알파 보안 모델 (베타 전환 시 교체):
--   anon key 로도 호출 가능 → 선수 PWA 가 Supabase Auth 없이도 제출 가능.
--   security definer 로 RLS bypass 하되, 함수 내부에서
--     • player_id 가 실존하는지 체크 (unknown player_id 에 대한 쓰기 차단)
--   정도의 최소 가드만. 베타는 Supabase Auth JWT + RLS 로 전환 필요 (이 함수는 폐기).

create or replace function public.alpha_submit_daily_input(
  p_player_id text,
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
security definer
as $$
declare
  v_player_exists boolean;
begin
  -- Guard: player_id 실존 확인
  select exists(select 1 from public.players where id = p_player_id)
    into v_player_exists;
  if not v_player_exists then
    return jsonb_build_object(
      'ok', false,
      'error', 'unknown_player',
      'player_id', p_player_id
    );
  end if;

  -- Upsert daily_inputs — 같은 날 재제출은 덮어쓰기
  insert into public.daily_inputs (
    player_id, date, payload,
    injury_reported, nordic_imbalance_pct, is_test_day,
    whoop_day_strain_load, wellness_score
  ) values (
    p_player_id, p_date, p_payload,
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
    'player_id', p_player_id,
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

-- 권한: 서버(service_role) 전용. 화면·앱은 로그인 기반 submit_my_daily_input 을 쓴다.
revoke all on function public.alpha_submit_daily_input(
  text, date, jsonb, boolean, numeric, boolean, numeric, numeric
) from public, anon, authenticated;
grant execute on function public.alpha_submit_daily_input(
  text, date, jsonb, boolean, numeric, boolean, numeric, numeric
) to service_role;

-- =========================================================================
-- 검증 쿼리
-- =========================================================================
-- 성공:
--   select public.alpha_submit_daily_input(
--     'A-Minjun', current_date,
--     '{"internal_load":{"rpe":6,"duration_min":60,"session_type":"field"},
--       "session":{"session_type":"field"},
--       "wellness_self_report":{"sleep_hours":7,"mood":4,"muscle_soreness":3,"stress":2}
--     }'::jsonb,
--     false, null, false, null, 72
--   );
-- unknown player:
--   select public.alpha_submit_daily_input('Z-Nobody', current_date, '{}'::jsonb);
--   → {"ok":false,"error":"unknown_player",...}
