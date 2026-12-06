-- Strive Athlete Monitor — PERSONAL DATA TEST 탭 RPC (v2 — 다중 metric)
-- 그룹 6개: aerobic / hip / hamstring / jump / imtp / speed
-- 각 테스트 타입은 다중 metric 을 raw_data (jsonb) 에 보관.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- test_meta: 그룹 · 이름 · 다중 metric 정의 (immutable)
-- =========================================================================
-- metrics: [{ key, label, unit, higher_better }, ...]

create or replace function public.test_meta(p_test_type text)
returns jsonb
language sql
immutable
as $$
  select case p_test_type
    -- 유산소 (Aerobic)
    when '30-15_IFT'   then jsonb_build_object(
      'group', 'aerobic', 'name', '30-15 IFT',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','vIFT_kmh','label','vIFT', 'unit','km/h','higher_better', true),
        jsonb_build_object('key','vIFT_ms', 'label','vIFT', 'unit','m/s', 'higher_better', true)
      )
    )
    when '5min_run'    then jsonb_build_object(
      'group', 'aerobic', 'name', '5분 달리기',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','distance_m','label','뛴 거리','unit','m',   'higher_better', true),
        jsonb_build_object('key','MAS_kmh',   'label','MAS',    'unit','km/h','higher_better', true)
      )
    )
    when 'YoYo_IR2'    then jsonb_build_object(
      'group', 'aerobic', 'name', 'YoYo IR2',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','distance_m','label','뛴 거리','unit','m',          'higher_better', true),
        jsonb_build_object('key','VO2max',    'label','VO2max', 'unit','ml/kg/min', 'higher_better', true)
      )
    )

    -- Hip (왼쪽/오른쪽/비대칭)
    when 'Hip_Abduction' then jsonb_build_object(
      'group', 'hip', 'name', 'Abduction',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','left_n',        'label','왼쪽',  'unit','N','higher_better', true),
        jsonb_build_object('key','right_n',       'label','오른쪽','unit','N','higher_better', true),
        jsonb_build_object('key','asymmetry_pct', 'label','비대칭','unit','%','higher_better', false)
      )
    )
    when 'Hip_Adduction' then jsonb_build_object(
      'group', 'hip', 'name', 'Adduction',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','left_n',        'label','왼쪽',  'unit','N','higher_better', true),
        jsonb_build_object('key','right_n',       'label','오른쪽','unit','N','higher_better', true),
        jsonb_build_object('key','asymmetry_pct', 'label','비대칭','unit','%','higher_better', false)
      )
    )

    -- Hamstring (왼쪽/오른쪽/비대칭)
    when 'Nordic' then jsonb_build_object(
      'group', 'hamstring', 'name', 'Nordic',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','left_n',        'label','왼쪽',  'unit','N','higher_better', true),
        jsonb_build_object('key','right_n',       'label','오른쪽','unit','N','higher_better', true),
        jsonb_build_object('key','asymmetry_pct', 'label','비대칭','unit','%','higher_better', false)
      )
    )
    when 'ISO_Prone' then jsonb_build_object(
      'group', 'hamstring', 'name', 'ISO Prone',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','left_n',        'label','왼쪽',  'unit','N','higher_better', true),
        jsonb_build_object('key','right_n',       'label','오른쪽','unit','N','higher_better', true),
        jsonb_build_object('key','asymmetry_pct', 'label','비대칭','unit','%','higher_better', false)
      )
    )

    -- Jump
    when 'CMJ' then jsonb_build_object(
      'group', 'jump', 'name', 'CMJ',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','jump_height_cm','label','Jump Height','unit','cm','higher_better', true),
        jsonb_build_object('key','peak_force_n',  'label','Peak Force', 'unit','N', 'higher_better', true),
        jsonb_build_object('key','eur_pct',       'label','EUR',        'unit','%', 'higher_better', true)
      )
    )
    when 'SJ' then jsonb_build_object(
      'group', 'jump', 'name', 'SJ',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','jump_height_cm','label','Jump Height','unit','cm','higher_better', true),
        jsonb_build_object('key','peak_force_n',  'label','Peak Force', 'unit','N', 'higher_better', true),
        jsonb_build_object('key','eur_pct',       'label','EUR',        'unit','%', 'higher_better', true)
      )
    )

    -- IMTP (단일 — 드롭다운 없음)
    when 'IMTP' then jsonb_build_object(
      'group', 'imtp', 'name', 'IMTP',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','peak_force_n','label','Peak Force','unit','N','higher_better', true),
        jsonb_build_object('key','rsimod',      'label','RSImod',    'unit','', 'higher_better', true),
        jsonb_build_object('key','dsi',         'label','DSI',       'unit','', 'higher_better', true)
      )
    )

    -- 스피드 (5m, 10m 도달 시간, 총 시간)
    when '30m_sprint' then jsonb_build_object(
      'group', 'speed', 'name', '30m 스프린트',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','t5m_s',  'label','5m 도달', 'unit','s','higher_better', false),
        jsonb_build_object('key','t10m_s', 'label','10m 도달','unit','s','higher_better', false),
        jsonb_build_object('key','total_s','label','총 시간', 'unit','s','higher_better', false)
      )
    )
    when '40m_sprint' then jsonb_build_object(
      'group', 'speed', 'name', '40m 스프린트',
      'metrics', jsonb_build_array(
        jsonb_build_object('key','t5m_s',  'label','5m 도달', 'unit','s','higher_better', false),
        jsonb_build_object('key','t10m_s', 'label','10m 도달','unit','s','higher_better', false),
        jsonb_build_object('key','total_s','label','총 시간', 'unit','s','higher_better', false)
      )
    )

    else jsonb_build_object('group','other','name', p_test_type, 'metrics', jsonb_build_array())
  end;
$$;

-- =========================================================================
-- get_personal_tests(player, days) RPC
-- =========================================================================
-- 반환: { ok, player, from_date, to_date, tests: [ { test_type, meta, history: [{date, raw_data}] } ] }
-- UI 가 raw_data → metric key 로 뽑고 delta 계산.

create or replace function public.get_personal_tests(
  p_player text,
  p_days   integer default 365
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_from  date := v_today - greatest(p_days, 30) + 1;
  v_player_row record;
  v_result jsonb;
begin
  if not public.current_user_can_read_player(p_player) then
    return jsonb_build_object('ok', false, 'error', 'forbidden_player',
      'message', '권한 없음 (팀 코치 또는 본인만 조회 가능)');
  end if;

  select id, display_name, team_id, position into v_player_row
    from public.players where id = p_player;
  if v_player_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  with events as (
    select te.date, te.test_type, te.raw_data, te.created_at
      from public.test_events te
     where te.player_id = p_player
       and te.date between v_from and v_today
  ),
  by_type as (
    select test_type,
           public.test_meta(test_type) as meta,
           jsonb_agg(
             jsonb_build_object('date', to_char(date, 'YYYY-MM-DD'), 'raw_data', raw_data)
             order by date desc, created_at desc
           ) as history,
           count(*)::int as n_count
      from events
     group by test_type
  )
  select jsonb_build_object(
    'ok',        true,
    'player',    jsonb_build_object(
                   'player_id',    v_player_row.id,
                   'display_name', coalesce(v_player_row.display_name, v_player_row.id),
                   'team_id',      v_player_row.team_id,
                   'position',     v_player_row.position
                 ),
    'from_date', to_char(v_from,  'YYYY-MM-DD'),
    'to_date',   to_char(v_today, 'YYYY-MM-DD'),
    'tests',     coalesce((select jsonb_agg(
                    jsonb_build_object(
                      'test_type', test_type,
                      'meta',      meta,
                      'n_count',   n_count,
                      'history',   history
                    )
                    order by (meta->>'group'), test_type
                  ) from by_type), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_personal_tests(text, integer) from public, anon;
grant execute on function public.get_personal_tests(text, integer) to authenticated, service_role;

-- 사용 예
--  select public.get_personal_tests('A-Minjun', 365);
