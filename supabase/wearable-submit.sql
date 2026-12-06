-- Strive Athlete Monitor — Wearable 데이터 제출 RPC
-- Phase: Apple Health / 기타 wearable 통합 (2026-11-28)
-- 적용 전제: schema.sql + rls.sql + player-rpc.sql (team_members player 매핑) 적용 완료.
--
-- 모델:
--   • iPhone Apple Shortcut 이 매일 HealthKit 에서 HRV/RHR/Sleep 샘플 수집
--   • Supabase Auth JWT 로 이 RPC 호출
--   • daily_inputs.payload 안 { "apple_health": {...} } 블록으로 merge
--
-- 지원 source: 'apple_health', 'whoop', 'garmin', 'samsung_health', 'oura', 'manual'
-- 지원 필드 (apple_health 기준):
--   hrv_sdnn_ms          — SDNN HRV (ms)
--   resting_hr_bpm       — 안정시 심박
--   sleep_hours          — 수면 시간 (총 수면)
--   sleep_asleep_hours   — 깊은 수면만 (optional)
--   active_energy_kcal   — 활동 에너지
--   vo2_max_mlkgmin      — VO2max 추정 (optional)
--   workouts             — jsonb 배열 [{type, duration_min, avg_hr, ...}]
--   recorded_at          — 샘플 시각 (ISO 8601)

create or replace function public.submit_my_wearable_data(
  p_date date,
  p_source text,
  p_data jsonb
)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_player_id text;
  v_existing_payload jsonb;
begin
  -- 1) auth.uid() → player_id
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_a_player',
      'message', '로그인한 계정에 연결된 선수 ID가 없습니다.'
    );
  end if;

  -- 2) source 화이트리스트
  if p_source not in ('apple_health', 'whoop', 'garmin', 'samsung_health', 'oura', 'manual') then
    return jsonb_build_object(
      'ok', false,
      'error', 'unknown_source',
      'message', format('지원되지 않는 wearable source: %s', p_source)
    );
  end if;

  -- 3) 기존 payload 조회 (있으면 merge, 없으면 insert)
  select payload into v_existing_payload
  from public.daily_inputs
  where player_id = v_player_id and date = p_date;

  if v_existing_payload is null then
    -- 새 row 생성 — payload 안에 source 블록만
    insert into public.daily_inputs (player_id, date, payload, injury_reported, is_test_day)
    values (
      v_player_id, p_date,
      jsonb_build_object(p_source, p_data),
      false, false
    );
  else
    -- 기존 payload 에 source 블록 merge (존재하면 overwrite)
    update public.daily_inputs
    set payload = jsonb_set(coalesce(payload, '{}'::jsonb), array[p_source], p_data, true),
        submitted_at = now()
    where player_id = v_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', p_date,
    'source', p_source,
    'fields_received', array(select jsonb_object_keys(p_data))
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

revoke all on function public.submit_my_wearable_data(date, text, jsonb) from public;
grant execute on function public.submit_my_wearable_data(date, text, jsonb) to authenticated, service_role;

-- =========================================================================
-- 검증 (JWT 로 로그인 상태에서)
-- =========================================================================
--   select public.submit_my_wearable_data(
--     current_date, 'apple_health',
--     '{
--        "hrv_sdnn_ms": 48.3,
--        "resting_hr_bpm": 56,
--        "sleep_hours": 7.5,
--        "active_energy_kcal": 420,
--        "recorded_at": "2026-11-27T07:30:00Z"
--      }'::jsonb
--   );
