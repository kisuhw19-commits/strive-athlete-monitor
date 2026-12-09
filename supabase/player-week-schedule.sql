-- Strive Athlete Monitor — get_my_week_schedule RPC
-- 선수 앱의 "일정" 탭 — 일~토 주간 뷰.
-- 각 날짜 type 분류: match > training > rest.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.get_my_week_schedule(
  p_week_start date default null  -- NULL 이면 이번 주 일요일 자동
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_player_id text;
  v_team_id   text;
  v_today     date := (now() at time zone public.app_timezone())::date;
  v_start     date;
  v_end       date;
  v_result    jsonb;
begin
  -- 현재 선수 player_id + team_id 결정
  select tm.player_id, tm.team_id into v_player_id, v_team_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;

  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_player_mapping');
  end if;

  -- 주 시작 = 일요일. 이번 주 일요일 = today - (dow(today))
  --   KST postgres extract(dow) : Sunday=0
  v_start := coalesce(p_week_start,
                     v_today - (extract(dow from v_today)::int));
  v_end   := v_start + 6;

  with
  days as (
    select generate_series(v_start, v_end, interval '1 day')::date as d
  ),
  matches as (
    select match_date as d,
           jsonb_build_object(
             'kind',        'match',
             'time',        to_char(kickoff_time, 'HH24:MI'),
             'opponent',    opponent,
             'home_away',   home_away,
             'competition', competition,
             'venue',       venue,
             'result',      result,
             'notes',       notes
           ) as item
      from public.match_schedule
     where team_id = v_team_id
       and match_date between v_start and v_end
  ),
  trainings as (
    select plan_date as d,
           jsonb_build_object(
             'kind',         case when session_type in ('rest') then 'rest'
                                  when session_type in ('match_prep','boost','training','gym','technical') then 'training'
                                  when session_type in ('recovery') then 'recovery'
                                  else 'training' end,
             'session_type', session_type,
             'title',        title,
             'duration_min', duration_min,
             'planned_rpe',  planned_rpe,
             'description',  description,
             'is_individual',player_id is not null
           ) as item
      from public.training_plan
     where team_id = v_team_id
       and plan_date between v_start and v_end
       and (player_id is null or player_id = v_player_id)
  ),
  combined as (
    select d, item from matches
    union all
    select d, item from trainings
  ),
  per_day as (
    select days.d as date,
           case extract(dow from days.d)::int
             when 0 then 'sun' when 1 then 'mon' when 2 then 'tue'
             when 3 then 'wed' when 4 then 'thu' when 5 then 'fri'
             when 6 then 'sat' end as dow,
           coalesce(jsonb_agg(c.item order by c.item->>'time' nulls last)
                    filter (where c.item is not null), '[]'::jsonb) as sessions,
           -- type 결정: match 있으면 match, training 있으면 training, 없으면 rest
           case
             when bool_or(c.item->>'kind' = 'match')    then 'match'
             when bool_or(c.item->>'kind' = 'training') then 'training'
             when bool_or(c.item->>'kind' = 'recovery') then 'recovery'
             when bool_or(c.item->>'kind' = 'rest')     then 'rest'
             else 'rest'
           end as day_type
      from days
      left join combined c on c.d = days.d
     group by days.d
     order by days.d
  )
  select jsonb_build_object(
    'ok', true,
    'week_start', to_char(v_start, 'YYYY-MM-DD'),
    'week_end',   to_char(v_end,   'YYYY-MM-DD'),
    'today',      to_char(v_today, 'YYYY-MM-DD'),
    'team_id',    v_team_id,
    'player_id',  v_player_id,
    'days', (select jsonb_agg(jsonb_build_object(
      'date',     to_char(date, 'YYYY-MM-DD'),
      'dow',      dow,
      'type',     day_type,
      'sessions', sessions
    )) from per_day)
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_my_week_schedule(date)
  to authenticated, service_role;

-- 사용 예 (선수 JWT 로):
--   select public.get_my_week_schedule();                    -- 이번 주
--   select public.get_my_week_schedule('2026-12-14'::date);  -- 다음 주 일요일부터
