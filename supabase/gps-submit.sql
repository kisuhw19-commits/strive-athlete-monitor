-- Strive Athlete Monitor — submit_gps_session RPC (오전/오후 분리 + 집계)
-- 2026-12-10: payload.gps_sessions 배열 지원, 동일 날짜 여러 세션 저장.
--
-- 저장 형식 (payload.gps_sessions):
--   [{ period: "morning"|"afternoon"|"evening"|null,
--      session_type: "training"|"match"|...,
--      source, total_distance_m, hsr_distance_m, sprint_distance_m,
--      hsr_plus_sprint_m, player_load, duration_min, distance_per_min_m,
--      accel_b3_efforts, decel_b3_efforts, rhie_bouts, max_velocity_kmh,
--      multi_session, note, uploaded_at
--   }, ...]
--
-- 하위호환: payload.gps (단일 레거시 블록) 는 그대로 유지하되,
--   읽기 쪽에서 agg_gps_day() 가 양쪽 다 흡수.
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.submit_gps_session(
  p_player_id      text,
  p_date           date,
  p_session_type   text,
  p_gps            jsonb,
  p_note           text default null,
  p_session_period text default null  -- 'morning' | 'afternoon' | 'evening' | null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid         uuid := auth.uid();
  v_player_team text;
  v_existing    jsonb;
  v_sessions    jsonb;
  v_new_session jsonb;
  v_period      text := nullif(trim(coalesce(p_session_period, '')), '');
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select p.team_id into v_player_team
    from public.players p
   where p.id = p_player_id
     and coalesce(p.pending_approval, false) = false;

  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  -- 해당 선수 팀의 coach 인지 확인 (여러 팀 코치 · 관리자 지원 — rls.sql)
  if not public.current_user_is_coach_of(v_player_team) then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
  end if;

  if p_session_type not in ('training', 'match', 'return_training', 'other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_type');
  end if;

  if v_period is not null and v_period not in ('morning', 'afternoon', 'evening') then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_period');
  end if;

  -- 새 세션 오브젝트
  v_new_session := p_gps
    || jsonb_build_object(
         'period',       v_period,
         'session_type', p_session_type,
         'note',         p_note,
         'uploaded_at',  now()
       );

  -- 기존 payload 조회
  select payload into v_existing
    from public.daily_inputs
   where player_id = p_player_id and date = p_date;

  if v_existing is null then
    insert into public.daily_inputs (player_id, date, payload)
    values (
      p_player_id, p_date,
      jsonb_build_object(
        'gps_sessions', jsonb_build_array(v_new_session),
        'gps', p_gps  -- 하위호환
      )
    );
  else
    -- 기존 gps_sessions 배열에서 같은 period 있으면 교체, 없으면 append
    v_sessions := coalesce(v_existing->'gps_sessions', '[]'::jsonb);

    -- 레거시 payload.gps 만 있고 gps_sessions 가 비어있으면 → 기존 gps 를 period:null 세션으로 시드 (손실 방지)
    if jsonb_array_length(v_sessions) = 0 and v_existing->'gps' is not null then
      v_sessions := jsonb_build_array(
        v_existing->'gps'
          || jsonb_build_object(
               'period', null,
               'session_type', coalesce(v_existing->'session'->>'session_type', 'training'),
               'note', v_existing->'session'->>'note',
               'uploaded_at', null,
               'legacy_migrated', true
             )
      );
    end if;

    if v_period is not null then
      -- 같은 period 세션 제거 후 append
      v_sessions := (
        select coalesce(jsonb_agg(s), '[]'::jsonb)
          from jsonb_array_elements(v_sessions) s
         where (s->>'period') is distinct from v_period
      );
    else
      -- 시간대를 비운 업로드: 수치가 똑같은 세션이 이미 있으면 같은 파일을 다시 올린 것으로 보고 교체
      v_sessions := (
        select coalesce(jsonb_agg(s), '[]'::jsonb)
          from jsonb_array_elements(v_sessions) s
         where not (
           nullif(s->>'period', '') is null
           and s->'total_distance_m' is not distinct from p_gps->'total_distance_m'
           and s->'duration_min'     is not distinct from p_gps->'duration_min'
           and s->'hsr_distance_m'   is not distinct from p_gps->'hsr_distance_m'
         )
      );
    end if;
    v_sessions := v_sessions || jsonb_build_array(v_new_session);

    update public.daily_inputs
       set payload = v_existing
         || jsonb_build_object('gps_sessions', v_sessions)
         || jsonb_build_object('gps', p_gps)
     where player_id = p_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok', true,
    'player_id', p_player_id,
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'session_type', p_session_type,
    'period', v_period
  );
end;
$$;

-- 기존 시그니처 drop (파라미터 추가됐으므로)
drop function if exists public.submit_gps_session(text, date, text, jsonb, text);

revoke all on function public.submit_gps_session(text, date, text, jsonb, text, text) from public, anon;
grant execute on function public.submit_gps_session(text, date, text, jsonb, text, text)
  to authenticated, service_role;

-- =========================================================================
-- Helper — payload 에서 세션 배열 추출 (gps_sessions 우선, 없으면 gps 레거시)
-- =========================================================================
create or replace function public.gps_sessions_from_payload(p_payload jsonb)
returns jsonb
language sql
immutable
as $$
  select case
    when p_payload->'gps_sessions' is not null
         and jsonb_array_length(p_payload->'gps_sessions') > 0
      then p_payload->'gps_sessions'
    when p_payload->'gps' is not null
      then jsonb_build_array(p_payload->'gps')  -- 레거시 1건
    else '[]'::jsonb
  end
$$;

-- =========================================================================
-- Helper — 합계에 넣을 세션 (명세 §5.5 D-10). 같은 시간대에 코치 기록이 있으면 선수가 올린 기록을 뺀다.
--   시간대를 모르면 총거리가 둘 다 있고, 둘 다 있는 값이 모두 같을 때만(반올림 차이 0.5) 같은 기록으로 본다.
--   저장된 원본은 바꾸지 않는다. 수정·삭제하는 함수는 gps_sessions_from_payload(원본)를 쓴다.
--   같은 규칙: packages/analysis/src/gps-sessions.ts, frontend/sessions.js. 기준값 qa/fixtures/gps-overlap.json
-- =========================================================================
create or replace function public.gps_sessions_counted(p_payload jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  with x as (
    select s, n, coalesce(s->>'source', '') like 'player\_%' as own, nullif(s->>'period', '') as period
      from jsonb_array_elements(public.gps_sessions_from_payload(p_payload)) with ordinality t(s, n)
  )
  select coalesce(jsonb_agg(a.s order by a.n), '[]'::jsonb)
    from x a
   where not a.own or not exists (
     select 1 from x c
      where not c.own
        and case when a.period is not null and c.period is not null then a.period = c.period
            else nullif(a.s->>'total_distance_m', '') is not null and nullif(c.s->>'total_distance_m', '') is not null
             and not exists (
               select 1 from unnest(array['total_distance_m','hsr_distance_m','sprint_distance_m','accel_b3_efforts','decel_b3_efforts','max_velocity_kmh','duration_min']) k
                where abs(nullif(a.s->>k, '')::numeric - nullif(c.s->>k, '')::numeric) > 0.5)
            end)
$$;

grant execute on function public.gps_sessions_counted(jsonb) to authenticated, service_role, anon;

-- =========================================================================
-- Helper — 세션 배열 → 일일 집계
--   SUM: total_distance_m, hsr_distance_m, sprint_distance_m, hsr_plus_sprint_m,
--        player_load, duration_min, accel_b3_efforts, decel_b3_efforts, rhie_bouts
--   MAX: max_velocity_kmh
--   DERIVED: distance_per_min_m = sum(td) / sum(duration) (duration 가중)
-- =========================================================================
create or replace function public.agg_gps_day(p_payload jsonb)
returns jsonb
language sql
immutable
as $$
  with s as (
    select value as sess
      from jsonb_array_elements(public.gps_sessions_counted(p_payload))
  ),
  nums as (
    select
      sum(nullif(sess->>'total_distance_m','')::numeric)   as td_m,
      sum(nullif(sess->>'hsr_distance_m','')::numeric)     as hsr_m,
      sum(nullif(sess->>'sprint_distance_m','')::numeric)  as sprint_m,
      sum(nullif(sess->>'hsr_plus_sprint_m','')::numeric)  as hsr_sprint_m,
      sum(nullif(sess->>'player_load','')::numeric)        as player_load,
      sum(nullif(sess->>'duration_min','')::numeric)       as duration_min,
      sum(nullif(sess->>'accel_b3_efforts','')::numeric)   as acc_b3,
      sum(nullif(sess->>'decel_b3_efforts','')::numeric)   as dec_b3,
      sum(nullif(sess->>'rhie_bouts','')::numeric)         as rhie,
      max(nullif(sess->>'max_velocity_kmh','')::numeric)   as max_v,
      count(*)                                             as session_count
    from s
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'total_distance_m',   td_m,
    'hsr_distance_m',     hsr_m,
    'sprint_distance_m',  sprint_m,
    'hsr_plus_sprint_m',  hsr_sprint_m,
    'player_load',        player_load,
    'duration_min',       duration_min,
    'accel_b3_efforts',   acc_b3,
    'decel_b3_efforts',   dec_b3,
    'rhie_bouts',         rhie,
    'max_velocity_kmh',   max_v,
    'distance_per_min_m', case when duration_min > 0 then round(td_m / duration_min, 2) else null end,
    'session_count',      session_count
  ))
  from nums;
$$;

grant execute on function public.gps_sessions_from_payload(jsonb) to authenticated, service_role, anon;
grant execute on function public.agg_gps_day(jsonb)             to authenticated, service_role, anon;

-- 사용 예:
--   select public.agg_gps_day(payload) from daily_inputs where player_id = 'MU16-가상선수' and date = '2026-12-09';
--   select public.gps_sessions_from_payload(payload) from daily_inputs where ...;
