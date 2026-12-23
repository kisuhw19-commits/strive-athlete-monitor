-- Strive Athlete Monitor — 선수 PWA/iOS 전용 RPC (v3 — 2026-12-12 clean rewrite)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
--
-- v3 변경:
--   - submit_my_daily_input: payload shallow-merge (gps_sessions 등 보존)
--   - payload.rpe_sessions 배열에 period별 세션 저장 (오전+오후 동시 보존)
--   - 같은 period 재입력 → 교체, 다른 period → append
--
-- 전제: schema.sql + rls.sql + auth-setup.sql 선행.

-- =========================================================================
-- 1) 내 player_id 조회
-- =========================================================================
drop function if exists public.get_my_player_id();

create function public.get_my_player_id()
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
-- 2) 내 하루 세션 입력 제출
--    auth.uid() → team_members 매핑으로 player_id 결정
--    매핑 없으면 not_a_player
--    payload.rpe_sessions 배열에 period별 세션 merge (오전+오후 분리 저장)
-- =========================================================================
drop function if exists public.submit_my_daily_input(date, jsonb, boolean, numeric, boolean, numeric, numeric);

create function public.submit_my_daily_input(
  p_date                  date,
  p_payload               jsonb,
  p_injury_reported       boolean default false,
  p_nordic_imbalance_pct  numeric default null,
  p_is_test_day           boolean default false,
  p_whoop_day_strain_load numeric default null,
  p_wellness_score        numeric default null
)
returns jsonb
language plpgsql
security invoker
as $$
declare
  v_player_id    text;
  v_existing     jsonb;
  v_period       text;
  v_new_sess     jsonb;
  v_rpe_sessions jsonb;
  v_old_injury   boolean;
  v_injury       boolean;
  v_rpe          numeric;
  v_today        date := (now() at time zone public.app_timezone())::date;
  v_merged       jsonb;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_a_player',
      'message', '로그인한 계정에 연결된 선수 ID가 없습니다. (team_members 매핑 필요)'
    );
  end if;

  -- 오타 방지: RPE 0~10, 날짜는 내일까지 (해외 선수 시차 고려)
  v_rpe := coalesce(nullif(p_payload->'internal_load'->>'rpe', ''), nullif(p_payload->'session'->>'rpe', ''))::numeric;
  if v_rpe is not null and (v_rpe < 0 or v_rpe > 10) then
    return jsonb_build_object('ok', false, 'error', 'rpe_out_of_range', 'message', 'RPE 는 0~10 사이여야 합니다.');
  end if;
  if p_date > v_today + 1 then
    return jsonb_build_object('ok', false, 'error', 'future_date', 'message', '미래 날짜에는 입력할 수 없습니다.');
  end if;

  -- 세션 period (iOS 가 payload.session.session_period 로 보냄)
  v_period := nullif(trim(p_payload->'session'->>'session_period'), '');

  -- 새 세션 오브젝트 (period/RPE/duration/type/note)
  v_new_sess := jsonb_build_object(
    'period',       v_period,
    'rpe',          nullif(p_payload->'internal_load'->>'rpe', '')::numeric,
    'duration_min', nullif(p_payload->'internal_load'->>'duration_min', '')::numeric,
    'session_type', nullif(p_payload->'internal_load'->>'session_type', ''),
    'note',         nullif(p_payload->'session'->>'note', ''),
    'submitted_at', now()
  );

  -- 기존 payload
  select payload, injury_reported into v_existing, v_old_injury
    from public.daily_inputs
   where player_id = v_player_id and date = p_date;

  -- rpe_sessions 배열 병합: 같은 period 는 제거 후 append, 다른 period 는 유지
  v_rpe_sessions := coalesce(v_existing->'rpe_sessions', '[]'::jsonb);
  if v_period is not null then
    v_rpe_sessions := (
      select coalesce(jsonb_agg(s), '[]'::jsonb)
        from jsonb_array_elements(v_rpe_sessions) s
       where (s->>'period') is distinct from v_period
    );
  else
    -- 시간대가 없는 입력(웹): 같은 종류의 세션을 다시 저장하면 교체 (두 배로 계산되는 것 방지)
    v_rpe_sessions := (
      select coalesce(jsonb_agg(s), '[]'::jsonb)
        from jsonb_array_elements(v_rpe_sessions) s
       where not (nullif(s->>'period', '') is null
                  and (s->>'session_type') is not distinct from (v_new_sess->>'session_type'))
    );
  end if;
  v_rpe_sessions := v_rpe_sessions || jsonb_build_array(v_new_sess);

  -- shallow merge: 기존 payload || 신규 p_payload || rpe_sessions
  -- gps_sessions / apple_health 등 상위 키는 각자 교체 (p_payload 에 있으면 덮어씀, 없으면 보존)
  v_merged := coalesce(v_existing, '{}'::jsonb)
           || p_payload
           || jsonb_build_object('rpe_sessions', v_rpe_sessions);

  -- 부상 신고는 선수의 다른 입력으로 꺼지지 않는다. 해제는 코치의 복귀 확인으로만 (injury-status.sql).
  v_injury := coalesce(p_injury_reported, false) or coalesce(v_old_injury, false);
  if coalesce(p_injury_reported, false) then
    v_merged := v_merged || jsonb_build_object(
      'injury_reported_at', now(),
      'injury_areas', coalesce(nullif(p_payload->'pain_areas', '[]'::jsonb), v_existing->'injury_areas', '[]'::jsonb));
  end if;

  insert into public.daily_inputs (
    player_id, date, payload,
    injury_reported, nordic_imbalance_pct, is_test_day,
    whoop_day_strain_load, wellness_score
  ) values (
    v_player_id, p_date, v_merged,
    v_injury, p_nordic_imbalance_pct, p_is_test_day,
    p_whoop_day_strain_load, p_wellness_score
  )
  on conflict (player_id, date) do update set
    payload              = v_merged,
    injury_reported      = v_injury,
    -- 이번에 보내지 않은 값은 기존 값을 유지한다 (아침 웰니스 점수가 RPE 입력으로 지워지지 않게)
    nordic_imbalance_pct = coalesce(excluded.nordic_imbalance_pct, public.daily_inputs.nordic_imbalance_pct),
    is_test_day          = excluded.is_test_day or public.daily_inputs.is_test_day,
    whoop_day_strain_load= coalesce(excluded.whoop_day_strain_load, public.daily_inputs.whoop_day_strain_load),
    wellness_score       = coalesce(excluded.wellness_score, public.daily_inputs.wellness_score),
    submitted_at         = now();

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', p_date,
    'current_period', v_period,
    'rpe_session_count', jsonb_array_length(v_rpe_sessions)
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
-- 검증 예 (JWT 로 로그인 상태에서)
-- =========================================================================
--   select public.get_my_player_id();
--
--   select public.submit_my_daily_input(
--     current_date,
--     '{"internal_load":{"rpe":6,"duration_min":90,"session_type":"training"},
--       "session":{"session_period":"morning","note":"가벼운 러닝"}}'::jsonb,
--     false, null, false, null, null
--   );
--
--   -- 오후 입력 추가 (오전 데이터 유지됨)
--   select public.submit_my_daily_input(
--     current_date,
--     '{"internal_load":{"rpe":7,"duration_min":90,"session_type":"training"},
--       "session":{"session_period":"afternoon"}}'::jsonb,
--     false, null, false, null, null
--   );
--
--   -- 확인
--   select payload->'rpe_sessions' from public.daily_inputs
--    where date = current_date order by player_id;
