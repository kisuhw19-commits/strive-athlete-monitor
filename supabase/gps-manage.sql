-- Strive Athlete Monitor — GPS 업로드 관리 RPC
-- 코치가 GPS 업로드 사후 수정 (선수 매칭 변경, 세션 삭제) 할 때 사용.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).

-- =========================================================================
-- 1) 날짜별 업로드 조회 — 선수별 세션 리스트
-- =========================================================================
drop function if exists public.get_gps_uploads_by_date(text, date);

create function public.get_gps_uploads_by_date(
  p_team_id text,
  p_date    date
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid() and tm.role = 'coach'
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with team_data as (
    select
      p.id as player_id,
      coalesce(p.display_name, p.id) as display_name,
      pc.config->>'jersey' as jersey,
      public.gps_sessions_from_payload(di.payload) as sessions
    from public.players p
    left join public.daily_inputs di
      on di.player_id = p.id and di.date = p_date
    left join public.player_configs pc
      on pc.player_id = p.id
    where p.team_id = p_team_id
      and coalesce(p.pending_approval, false) = false
  )
  select jsonb_build_object(
    'ok',      true,
    'team_id', p_team_id,
    'date',    to_char(p_date, 'YYYY-MM-DD'),
    'players', coalesce(jsonb_agg(
      jsonb_build_object(
        'player_id',    player_id,
        'display_name', display_name,
        'jersey',       jersey,
        'sessions',     sessions
      ) order by display_name
    ) filter (where jsonb_array_length(sessions) > 0), '[]'::jsonb),
    'empty_players', coalesce(jsonb_agg(display_name order by display_name)
      filter (where jsonb_array_length(sessions) = 0), '[]'::jsonb)
  ) into v_result
  from team_data;

  return v_result;
end;
$$;

revoke all on function public.get_gps_uploads_by_date(text, date) from public, anon;
grant execute on function public.get_gps_uploads_by_date(text, date) to authenticated, service_role;

-- =========================================================================
-- 2) 업로드 있는 날짜 리스트 (최근 N일)
-- =========================================================================
drop function if exists public.list_gps_upload_dates(text, integer);

create function public.list_gps_upload_dates(
  p_team_id text,
  p_days    integer default 30
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_result jsonb;
  v_from   date := (now() at time zone public.app_timezone())::date - greatest(p_days, 1) + 1;
  v_to     date := (now() at time zone public.app_timezone())::date;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid() and tm.role = 'coach'
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with dated as (
    select
      di.date,
      count(distinct di.player_id) filter (
        where jsonb_array_length(public.gps_sessions_from_payload(di.payload)) > 0
      ) as player_count,
      sum(jsonb_array_length(public.gps_sessions_from_payload(di.payload))) as session_count
    from public.daily_inputs di
    join public.players p on p.id = di.player_id
    where p.team_id = p_team_id
      and di.date between v_from and v_to
    group by di.date
    having sum(jsonb_array_length(public.gps_sessions_from_payload(di.payload))) > 0
  )
  select jsonb_build_object(
    'ok',    true,
    'dates', coalesce(jsonb_agg(
      jsonb_build_object(
        'date',          to_char(date, 'YYYY-MM-DD'),
        'player_count',  player_count,
        'session_count', session_count
      ) order by date desc
    ), '[]'::jsonb)
  ) into v_result
  from dated;

  return v_result;
end;
$$;

revoke all on function public.list_gps_upload_dates(text, integer) from public, anon;
grant execute on function public.list_gps_upload_dates(text, integer) to authenticated, service_role;

-- =========================================================================
-- 3) 세션 매칭 변경 (A 선수 → B 선수로 이동)
--    같은 date + period 조합. period null 세션도 이동 가능.
-- =========================================================================
drop function if exists public.coach_move_gps_session(text, text, date, text);

create function public.coach_move_gps_session(
  p_from_player_id text,
  p_to_player_id   text,
  p_date           date,
  p_period         text   -- 'morning'/'afternoon'/'evening' or '' (null period)
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid               uuid := auth.uid();
  v_coach_team        text;
  v_from_team         text;
  v_to_team           text;
  v_from_payload      jsonb;
  v_to_payload        jsonb;
  v_session_to_move   jsonb;
  v_from_sessions     jsonb;
  v_to_sessions       jsonb;
  v_period            text;
begin
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' limit 1;
  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select team_id into v_from_team from public.players where id = p_from_player_id;
  select team_id into v_to_team   from public.players where id = p_to_player_id;
  if v_from_team is null or v_to_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if v_from_team <> v_coach_team or v_to_team <> v_coach_team then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
  end if;

  v_period := nullif(trim(coalesce(p_period, '')), '');

  select payload into v_from_payload
    from public.daily_inputs
   where player_id = p_from_player_id and date = p_date;
  if v_from_payload is null then
    return jsonb_build_object('ok', false, 'error', 'from_no_data');
  end if;

  v_from_sessions := public.gps_sessions_from_payload(v_from_payload);
  if jsonb_array_length(v_from_sessions) = 0 then
    return jsonb_build_object('ok', false, 'error', 'no_gps_sessions');
  end if;

  -- period 로 세션 찾기
  select value into v_session_to_move
    from jsonb_array_elements(v_from_sessions) value
   where (value->>'period') is not distinct from v_period
   limit 1;

  if v_session_to_move is null then
    return jsonb_build_object('ok', false, 'error', 'session_not_found',
      'hint', format('period=%s 세션 없음', coalesce(v_period, '(null)')));
  end if;

  -- from: 해당 period 제거 (payload.gps 레거시도 제거)
  v_from_sessions := (
    select coalesce(jsonb_agg(s), '[]'::jsonb)
      from jsonb_array_elements(v_from_sessions) s
     where (s->>'period') is distinct from v_period
  );
  update public.daily_inputs
     set payload = (v_from_payload - 'gps')
                || jsonb_build_object('gps_sessions', v_from_sessions)
   where player_id = p_from_player_id and date = p_date;

  -- to: 같은 period 제거 후 append
  select payload into v_to_payload
    from public.daily_inputs
   where player_id = p_to_player_id and date = p_date;

  v_to_sessions := public.gps_sessions_from_payload(coalesce(v_to_payload, '{}'::jsonb));
  if v_period is not null then
    v_to_sessions := (
      select coalesce(jsonb_agg(s), '[]'::jsonb)
        from jsonb_array_elements(v_to_sessions) s
       where (s->>'period') is distinct from v_period
    );
  end if;
  v_to_sessions := v_to_sessions || jsonb_build_array(v_session_to_move);

  if v_to_payload is null then
    insert into public.daily_inputs (player_id, date, payload)
    values (p_to_player_id, p_date,
            jsonb_build_object('gps_sessions', v_to_sessions));
  else
    update public.daily_inputs
       set payload = v_to_payload || jsonb_build_object('gps_sessions', v_to_sessions)
     where player_id = p_to_player_id and date = p_date;
  end if;

  return jsonb_build_object(
    'ok',     true,
    'from',   p_from_player_id,
    'to',     p_to_player_id,
    'date',   to_char(p_date, 'YYYY-MM-DD'),
    'period', v_period
  );
end;
$$;

revoke all on function public.coach_move_gps_session(text, text, date, text) from public, anon;
grant execute on function public.coach_move_gps_session(text, text, date, text) to authenticated, service_role;

-- =========================================================================
-- 4) 세션 삭제 (실수 업로드 제거)
-- =========================================================================
drop function if exists public.coach_delete_gps_session(text, date, text);

create function public.coach_delete_gps_session(
  p_player_id text,
  p_date      date,
  p_period    text
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid         uuid := auth.uid();
  v_coach_team  text;
  v_player_team text;
  v_payload     jsonb;
  v_sessions    jsonb;
  v_period      text;
  v_before_n    int;
  v_after_n     int;
begin
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' limit 1;
  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select team_id into v_player_team from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if v_player_team <> v_coach_team then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
  end if;

  v_period := nullif(trim(coalesce(p_period, '')), '');

  select payload into v_payload
    from public.daily_inputs
   where player_id = p_player_id and date = p_date;
  if v_payload is null then
    return jsonb_build_object('ok', false, 'error', 'no_data');
  end if;

  v_sessions := public.gps_sessions_from_payload(v_payload);
  v_before_n := jsonb_array_length(v_sessions);

  v_sessions := (
    select coalesce(jsonb_agg(s), '[]'::jsonb)
      from jsonb_array_elements(v_sessions) s
     where (s->>'period') is distinct from v_period
  );
  v_after_n := jsonb_array_length(v_sessions);

  if v_after_n = v_before_n then
    return jsonb_build_object('ok', false, 'error', 'session_not_found');
  end if;

  update public.daily_inputs
     set payload = (v_payload - 'gps')
                || jsonb_build_object('gps_sessions', v_sessions)
   where player_id = p_player_id and date = p_date;

  return jsonb_build_object(
    'ok',      true,
    'player',  p_player_id,
    'date',    to_char(p_date, 'YYYY-MM-DD'),
    'period',  v_period,
    'deleted', v_before_n - v_after_n
  );
end;
$$;

revoke all on function public.coach_delete_gps_session(text, date, text) from public, anon;
grant execute on function public.coach_delete_gps_session(text, date, text) to authenticated, service_role;

-- 사용 예
--  select public.list_gps_upload_dates('mu16', 30);
--  select public.get_gps_uploads_by_date('mu16', '2026-12-11');
--  select public.coach_move_gps_session('MU16-A', 'MU16-B', '2026-12-11', 'morning');
--  select public.coach_delete_gps_session('MU16-A', '2026-12-11', 'afternoon');
