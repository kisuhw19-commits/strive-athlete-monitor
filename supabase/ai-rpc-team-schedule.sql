-- Strive Athlete Monitor — get_team_upcoming_schedule RPC
-- AI 어시스턴트가 팀 컨텍스트에서 "다음 경기 언제?" 질문 답변 시 사용.
-- player 단위 get_upcoming_schedule 과 달리 team_id 입력, 팀-레벨 데이터만 반환.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).
--
-- 반환:
-- {
--   ok, team_id, today, days,
--   next_match: { date, opponent, home_away, venue, kickoff, competition, days_away } | null,
--   team_sessions: [ {date, session_type, title, duration_min, planned_rpe, days_away}, ... ]
-- }
-- 개인 세션/처방은 player 단위 tool 에서만 조회 (권한 범위 분리).

create or replace function public.get_team_upcoming_schedule(
  p_team_id text,
  p_days    integer default 14
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today    date := (now() at time zone public.app_timezone())::date;
  v_to       date := v_today + greatest(p_days, 1);
  v_can_read boolean;
  v_result   jsonb;
begin
  -- 접근 체크: 해당 팀의 member (coach / player / parent / medical) 이면 OK.
  -- team-level 데이터이므로 자기 선수 접근 권한만 있어도 팀 스케줄은 볼 수 있어야 함.
  select
    coalesce(auth.role() = 'service_role', false)
    or exists(
      select 1 from public.team_members
      where user_id = auth.uid() and team_id = p_team_id
    )
  into v_can_read;

  if not v_can_read then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team');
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
     where m.team_id = p_team_id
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
     where t.team_id = p_team_id
       and t.player_id is null
       and t.plan_date between v_today and v_to
     order by t.plan_date asc
  )
  select jsonb_build_object(
    'ok',      true,
    'team_id', p_team_id,
    'today',   to_char(v_today, 'YYYY-MM-DD'),
    'days',    p_days,
    'next_match',    (select to_jsonb(nm.*) from next_match nm),
    'team_sessions', coalesce((select jsonb_agg(to_jsonb(ts.*)) from team_sessions ts), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_team_upcoming_schedule(text, integer) from public, anon;
grant execute on function public.get_team_upcoming_schedule(text, integer) to authenticated, service_role;

-- 사용 예
--  select public.get_team_upcoming_schedule('FC Strive', 14);
