-- Strive Athlete Monitor — get_today_session_status RPC
-- 코치 HOME 상단 "오늘 세션 입력 현황" 카드용.
-- 팀 선수 전원의 오늘 session 블록 상태 반환.
-- 하루에 두 번 넣으면 선수마다 sessions 배열에 둘 다 담는다. rpe·note·session_period 는 옛 화면용으로 마지막 1건.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent). session-loads.sql 먼저.

create or replace function public.get_today_session_status(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid     uuid := auth.uid();
  v_coach   boolean;
  v_today   date := (now() at time zone public.app_timezone())::date;
  v_result  jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 코치 체크
  select exists(
    select 1 from public.team_members
     where user_id = v_uid and team_id = p_team_id and role in ('coach', 'official')
  ) or coalesce(auth.role() = 'service_role', false)
  into v_coach;

  if not v_coach then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with
  team_players as (
    select p.id, p.display_name,
           pc.config->>'origin_team' as origin_team,
           pc.config->>'jersey'      as jersey
      from public.players p
      left join public.player_configs pc on pc.player_id = p.id
     where p.team_id = p_team_id
       and coalesce(p.pending_approval, false) = false
  ),
  -- rpe_sessions 배열에서 가장 최근 submitted_at 세션 1건만 추출 (오전+오후 다건이면 최신)
  latest_session as (
    select
      public.session_loads(di.payload) as sessions,
      di.player_id,
      di.submitted_at,
      di.injury_reported,
      (
        select s
          from jsonb_array_elements(public.session_loads(di.payload)) s
         order by (s->>'submitted_at')::timestamptz desc nulls last
         limit 1
      ) as sess
    from public.daily_inputs di
    where di.date = v_today
      and di.player_id in (select id from team_players)
  ),
  today_inputs as (
    select
      ls.sessions,
      jsonb_array_length(ls.sessions) as n_sessions,
      exists (select 1 from jsonb_array_elements(ls.sessions) s where s->>'note' is not null) as has_note,
      ls.player_id,
      ls.sess->>'period' as session_period,
      case
        when (ls.sess->>'rpe') ~ '^[0-9.]+$'
          then (ls.sess->>'rpe')::numeric
        else null
      end as rpe,
      nullif(trim(ls.sess->>'note'), '') as note,
      ls.submitted_at,
      ls.injury_reported
    from latest_session ls
  ),
  -- 모든 세션 (선수 1명이 2줄일 수 있다)
  all_sessions as (
    select ti.player_id, s->>'period' as period, (s->>'rpe')::numeric as rpe
      from today_inputs ti, jsonb_array_elements(ti.sessions) s
  )
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'player_count',     (select count(*) from team_players),
    'submitted_count',  (select count(*) from today_inputs where n_sessions > 0),
    'two_session_count', (select count(*) from today_inputs where n_sessions > 1),
    'morning_count',    (select count(distinct player_id) from all_sessions where period = 'morning'),
    'afternoon_count',  (select count(distinct player_id) from all_sessions where period = 'afternoon'),
    'avg_rpe',          (select round(avg(rpe), 1) from all_sessions),
    'max_rpe',          (select max(rpe) from all_sessions),
    'min_rpe',          (select min(rpe) from all_sessions),
    'note_count',       (select count(*) from today_inputs where has_note),
    'injury_count',     (select count(*) from today_inputs where n_sessions > 0 and injury_reported = true),
    'players', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'player_id',        tp.id,
          'display_name',     tp.display_name,
          'origin_team',      tp.origin_team,
          'jersey',           tp.jersey,
          'has_input',        coalesce(ti.n_sessions, 0) > 0,
          'sessions',         coalesce(ti.sessions, '[]'::jsonb),
          'session_period',   ti.session_period,
          'rpe',              ti.rpe,
          'note',             ti.note,
          'injury_reported',  coalesce(ti.injury_reported, false),
          'submitted_at',     to_char(ti.submitted_at, 'YYYY-MM-DD"T"HH24:MI:SSOF')
        )
        order by
          -- 특이사항/부상 있는 선수 최상단 → 미입력 → 입력완료
          case
            when ti.injury_reported then 0
            when ti.has_note then 1
            when coalesce(ti.n_sessions, 0) = 0 then 2
            else 3
          end,
          tp.display_name
      ), '[]'::jsonb)
      from team_players tp
      left join today_inputs ti on ti.player_id = tp.id
    )
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_today_session_status(text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.get_today_session_status('fc-strive');
