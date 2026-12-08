-- Strive Athlete Monitor — MU16 국외 4차 소집훈련 (베트남) 일정 데이터
-- 2026-12-08 ~ 12-16, 베트남 현지
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent — 동일 날짜/타이틀 중복 insert 방지).

-- =========================================================================
-- Step 1 — training_plan 에 session_time 컬럼 추가 (아직 없으면)
-- =========================================================================
alter table public.training_plan
  add column if not exists session_time time;

-- =========================================================================
-- Step 2 — get_my_week_schedule RPC 업데이트 (session_time 포함)
-- =========================================================================
create or replace function public.get_my_week_schedule(
  p_week_start date default null
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_player_id text;
  v_team_id   text;
  v_today     date := (now() at time zone 'Asia/Seoul')::date;
  v_start     date;
  v_end       date;
  v_result    jsonb;
begin
  select tm.player_id, tm.team_id into v_player_id, v_team_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;

  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_player_mapping');
  end if;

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
                                  when session_type in ('travel') then 'rest'
                                  else 'training' end,
             'session_type', session_type,
             'title',        title,
             'time',         to_char(session_time, 'HH24:MI'),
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

grant execute on function public.get_my_week_schedule(date) to authenticated, service_role;

-- =========================================================================
-- Step 3 — 기존 mu16 4차 베트남 일정 삭제 (재실행 안전성)
-- =========================================================================
delete from public.training_plan
 where team_id = 'mu16'
   and plan_date between '2026-12-08' and '2026-12-16';

delete from public.match_schedule
 where team_id = 'mu16'
   and match_date between '2026-12-08' and '2026-12-16';

-- =========================================================================
-- Step 4 — training_plan INSERT (TR 세션 + REST + 이동)
-- =========================================================================
insert into public.training_plan
  (team_id, plan_date, session_time, session_type, title, description)
values
  -- 12-08 (화) — 인천 출국
  ('mu16', '2026-12-08', '18:30'::time, 'rest',     '인천 출국',  '운동장 이동 소요시간 DAY 1,2 15'' / DAY 3 ~ 20'''),

  -- 12-09 (수) — TR 1, TR 2
  ('mu16', '2026-12-09', '10:00'::time, 'training', 'TR 1', 'Pre-Gym Session · Aerobic with Ball'),
  ('mu16', '2026-12-09', '15:00'::time, 'training', 'TR 2', null),

  -- 12-10 (목) — TR 3, TR 4
  ('mu16', '2026-12-10', '10:00'::time, 'training', 'TR 3', 'Pre-Gym Session · Reaction · Set-Piece'),
  ('mu16', '2026-12-10', '15:00'::time, 'training', 'TR 4', null),

  -- 12-11 (금) — 오전 REST + 팀 미팅 (오후는 MATCH 로 별도)
  ('mu16', '2026-12-11', null,          'rest',     'REST', '팀 미팅'),

  -- 12-12 (토) — 오전 REST + 팀 미팅, 오후 TR 5
  ('mu16', '2026-12-12', null,          'rest',     'REST', '팀 미팅'),
  ('mu16', '2026-12-12', '15:00'::time, 'training', 'TR 5', null),

  -- 12-13 (일) — 오전 REST + 그룹 미팅 (오후 MATCH 별도)
  ('mu16', '2026-12-13', null,          'rest',     'REST', '그룹 미팅'),

  -- 12-14 (월) — 오전 REST + 그룹 미팅, 오후 TR 6
  ('mu16', '2026-12-14', null,          'rest',     'REST', '그룹 미팅'),
  ('mu16', '2026-12-14', '15:00'::time, 'training', 'TR 6', null),

  -- 12-15 (화) — 오전 REST + 팀 미팅 (오후 MATCH 별도)
  ('mu16', '2026-12-15', null,          'rest',     'REST', '팀 미팅'),

  -- 12-16 (수) — 인천 귀국
  ('mu16', '2026-12-16', null,          'rest',     '인천 귀국', null);

-- =========================================================================
-- Step 5 — match_schedule INSERT (3경기)
-- =========================================================================
insert into public.match_schedule
  (team_id, match_date, kickoff_time, opponent, home_away, competition, venue)
values
  ('mu16', '2026-12-11', '15:00'::time, 'Vietnam U16', 'away', '국외 4차 소집훈련 (베트남)', null),
  ('mu16', '2026-12-13', '15:00'::time, 'Vietnam U16', 'away', '국외 4차 소집훈련 (베트남)', null),
  ('mu16', '2026-12-15', '15:00'::time, '산하팀 U17',  'away', '국외 4차 소집훈련 (베트남)', null);

-- =========================================================================
-- Step 6 — 확인
-- =========================================================================
select plan_date, session_time, session_type, title, description
  from public.training_plan
 where team_id = 'mu16'
   and plan_date between '2026-12-08' and '2026-12-16'
 order by plan_date, session_time nulls first;

select match_date, kickoff_time, opponent, competition
  from public.match_schedule
 where team_id = 'mu16'
 order by match_date;
