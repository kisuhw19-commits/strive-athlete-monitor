-- Strive Athlete Monitor — get_upcoming_schedule RPC
-- AI 어시스턴트가 "다음 일정 뭐야?", "다음 경기 며칠?" 등 질문 답변 시 사용.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).
--
-- 반환:
-- {
--   ok, player: {player_id, display_name, team_id},
--   today, days,
--   next_match: { date, opponent, home_away, venue, kickoff, competition, days_away } | null,
--   team_sessions:        [ {date, session_type, title, duration_min, planned_rpe, days_away}, ... ],
--   individual_sessions:  [ {date, session_type, title, days_away}, ... ],
--   active_prescriptions: [ {id, title, from_date, to_date, weekdays, timing, days_until_start, days_until_end}, ... ]
-- }

create or replace function public.get_upcoming_schedule(
  p_player text,
  p_days   integer default 14
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today   date := (now() at time zone public.app_timezone())::date;
  v_to      date := v_today + greatest(p_days, 1);
  v_player  record;
  v_result  jsonb;
begin
  if not public.current_user_can_read_player(p_player) then
    return jsonb_build_object('ok', false, 'error', 'forbidden_player');
  end if;

  select id, coalesce(display_name, id) as display_name, team_id
    into v_player
    from public.players where id = p_player;
  if v_player.id is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  with next_match as (
    select m.match_date as date,
           m.opponent,
           m.home_away,
           m.venue,
           to_char(m.kickoff_time, 'HH24:MI') as kickoff,
           m.competition,
           (m.match_date - v_today)::int as days_away
      from public.match_schedule m
     where m.team_id = v_player.team_id
       and m.match_date between v_today and v_to
     order by m.match_date asc
     limit 1
  ),
  team_sessions as (
    select to_char(t.plan_date, 'YYYY-MM-DD') as date,
           t.session_type,
           t.title,
           t.duration_min,
           t.planned_rpe,
           (t.plan_date - v_today)::int as days_away
      from public.training_plan t
     where t.team_id = v_player.team_id
       and t.player_id is null
       and t.plan_date between v_today and v_to
     order by t.plan_date asc
  ),
  individual_sessions as (
    select to_char(t.plan_date, 'YYYY-MM-DD') as date,
           t.session_type,
           t.title,
           (t.plan_date - v_today)::int as days_away
      from public.training_plan t
     where t.player_id = p_player
       and t.plan_date between v_today and v_to
     order by t.plan_date asc
  ),
  active_prescriptions as (
    select w.id,
           w.title,
           to_char(w.from_date, 'YYYY-MM-DD') as from_date,
           case when w.to_date is null then null else to_char(w.to_date, 'YYYY-MM-DD') end as to_date,
           w.weekdays,  -- 1=월 ~ 7=일. null = 기간 안의 매일
           w.timing,    -- 팀 훈련 before / after / separate
           greatest((w.from_date - v_today)::int, 0) as days_until_start,
           case when w.to_date is null then null else (w.to_date - v_today)::int end as days_until_end
      from public.workout_prescriptions w
     where w.player_id = p_player
       and w.status = 'active'
       and w.from_date <= v_to
       and (w.to_date is null or w.to_date >= v_today)
     order by w.from_date asc
  )
  select jsonb_build_object(
    'ok',     true,
    'player', jsonb_build_object(
                'player_id',    v_player.id,
                'display_name', v_player.display_name,
                'team_id',      v_player.team_id
              ),
    'today',  to_char(v_today, 'YYYY-MM-DD'),
    'days',   p_days,
    'next_match', (select to_jsonb(nm.*) from next_match nm),
    'team_sessions',        coalesce((select jsonb_agg(to_jsonb(ts.*)) from team_sessions ts), '[]'::jsonb),
    'individual_sessions',  coalesce((select jsonb_agg(to_jsonb(is_.*)) from individual_sessions is_), '[]'::jsonb),
    'active_prescriptions', coalesce((select jsonb_agg(to_jsonb(ap.*)) from active_prescriptions ap), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_upcoming_schedule(text, integer) from public, anon;
grant execute on function public.get_upcoming_schedule(text, integer) to authenticated, service_role;

-- 사용 예
--  select public.get_upcoming_schedule('A-Minjun', 14);
