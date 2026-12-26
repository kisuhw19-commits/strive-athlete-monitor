-- Strive Athlete Monitor — get_my_week_schedule RPC
-- 선수 앱의 "일정" 탭 — 일~토 주간 뷰.
-- 각 날짜 type 분류: match > training > rest.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- 보강 처방(workout_prescriptions)은 training_plan 에 복사하지 않고 여기서 읽어 더한다.
--   복사하면 처방을 고칠 때 어긋나고, RPE 를 안 넣은 날이 ACWR 결측으로 잡힌다(명세 D-08).
--   먼저 workout-prescriptions.sql, exercise-media.sql 이 적용돼 있어야 한다.
-- 이 파일이 get_my_week_schedule 의 기준 정의다 (선수 앱 일정 탭이 사용).
alter table public.training_plan add column if not exists session_time time;
alter table public.training_plan add column if not exists log_paths text[] not null default '{}'; -- 훈련일지 (training-log.sql)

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
  v_tz        text := public.app_timezone();
  v_today     date;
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

  -- 선수 활동 지역의 날짜 기준 (player_configs.config.timezone, 없거나 잘못된 값이면 앱 기본값)
  select z.name into v_tz
    from public.player_configs pc
    join pg_catalog.pg_timezone_names z on z.name = pc.config->>'timezone'
   where pc.player_id = v_player_id;
  v_tz    := coalesce(v_tz, public.app_timezone());
  v_today := (now() at time zone v_tz)::date;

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
             'notes',       notes,
             'timezone',    timezone
           ) as item
      from public.match_schedule
     where team_id = v_team_id
       and (owner_player_id is null or owner_player_id = v_player_id)  -- 다른 선수의 개인 경기 제외
       and match_date between v_start and v_end
  ),
  trainings as (
    select plan_date as d,
           jsonb_build_object(
             'kind',         case when session_type in ('rest') then 'rest'
                                  when session_type in ('match_prep','boost','training','gym','technical') then 'training'
                                  when session_type in ('recovery') then 'recovery'
                                  when session_type in ('travel') then 'rest'
                                  when session_type in ('other') then 'other'
                                  else 'training' end,
             'session_type', session_type,
             'title',        title,
             'time',         to_char(session_time, 'HH24:MI'),
             'duration_min', duration_min,
             'planned_rpe',  planned_rpe,
             'description',  description,
             'is_individual',player_id is not null,
             'log_paths',    to_jsonb(log_paths),
             'timezone',     timezone
           ) as item
      from public.training_plan
     where team_id = v_team_id
       and plan_date between v_start and v_end
       and (player_id is null or player_id = v_player_id)
  ),
  -- 보강 처방. 코치 메모(description)는 넣지 않는다
  --   exercises·player_note: 빌드 49부터 운동마다 나눠 보여준다. description: 그 전 앱이 쓰는 한 덩어리 글
  prescriptions as (
    select days.d, w.timing, w.created_at,
           jsonb_build_object(
             'kind',          'training',
             'session_type',  'boost',
             'title',         case w.timing when 'before'   then '팀 훈련 전 · '
                                            when 'after'    then '팀 훈련 후 · '
                                            when 'separate' then '따로 · '
                                            else '' end || w.title,
             'time',          null,
             'duration_min',  null,
             'planned_rpe',   null,
             'description',   nullif(concat_ws(E'\n', w.player_note, x.lines), ''),
             'player_note',   nullif(btrim(w.player_note), ''),
             'exercises',     coalesce(x.exercises, '[]'::jsonb),
             'is_individual', true,
             'timezone',      null
           ) as item
      from public.workout_prescriptions w
      join days on days.d >= w.from_date
               and (w.to_date is null or days.d <= w.to_date)
               and (w.weekdays is null or extract(isodow from days.d)::smallint = any (w.weekdays))
               and (w.status = 'active' or (w.status = 'completed' and days.d <= v_today))
      left join lateral (
        select string_agg(
                 concat_ws(' · ', concat_ws(' ', e.name, nullif(concat_ws(' × ', e.sets, e.amount), '')), e.side, e.load)
                 || coalesce(E'\n   ' || e.note, ''),
                 E'\n' order by e.n) as lines,
               jsonb_agg(jsonb_build_object('name', e.name, 'sets', e.sets, 'amount', e.amount,
                                            'side', e.side, 'load', e.load, 'note', e.note,
                                            'images', e.images, 'video_id', e.video_id, 'video_query', e.video_query) order by e.n) as exercises
          from (
            select n, i->>'name' as name,
                   nullif(i->>'sets', '') || '세트' as sets,
                   coalesce(nullif(i->>'reps', '') || '회', nullif(i->>'duration_s', '') || '초') as amount,
                   case i->>'sides' when 'left' then '왼쪽' when 'right' then '오른쪽' else '양쪽' end as side,
                   -- 강도를 적었으면 그대로, 비었을 때만 "맨몸" ("맨몸 · 맨몸", "맨몸 · 밴드" 방지)
                   coalesce(nullif(btrim(i->>'intensity'), ''), case i->>'load_type' when 'bodyweight' then '맨몸' end) as load,
                   nullif(btrim(i->>'notes'), '') as note,
                   -- 사진은 exercise_media 에서 확인해 둔 것만. 이름이 비슷하다고 붙이지 않는다
                   case when m.free_exercise_id is not null then jsonb_build_array(c.base || m.free_exercise_id || '/0.jpg', c.base || m.free_exercise_id || '/1.jpg')
                        when m.image_url like 'https://%' then jsonb_build_array(m.image_url)
                        else '[]'::jsonb end as images,
                   m.youtube_id as video_id,
                   coalesce(m.youtube_query, nullif(btrim(regexp_replace(i->>'name', '\s*\([^)]*\)', '', 'g')), '') || ' exercise') as video_query
              from jsonb_array_elements(case when jsonb_typeof(w.items) = 'array' then w.items else '[]'::jsonb end)
                   with ordinality as t(i, n)
              cross join (select 'https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@a304abf2afcf2d2e89db658431f2a1ae52b5ebf1/exercises/' as base) c
              left join public.exercise_media m on m.name_key = public.normalize_exercise_name(i->>'name')
          ) e
      ) x on true
     where w.player_id = v_player_id
  ),
  combined as (
    select d, item, false as rx, 1 as ord, null::timestamptz as at from matches
    union all
    select d, item, false, 1, null from trainings
    union all
    select d, item, true, case when timing = 'before' then 0 else 2 end, created_at from prescriptions
  ),
  per_day as (
    select days.d as date,
           case extract(dow from days.d)::int
             when 0 then 'sun' when 1 then 'mon' when 2 then 'tue'
             when 3 then 'wed' when 4 then 'thu' when 5 then 'fri'
             when 6 then 'sat' end as dow,
           coalesce(jsonb_agg(c.item order by c.ord, c.item->>'time' nulls last, c.at)
                    filter (where c.item is not null), '[]'::jsonb) as sessions,
           -- type 결정: match 있으면 match, training 있으면 training, 없으면 rest
           -- 처방은 일정으로 정한 종류를 바꾸지 않는다. 휴식일에만 training 으로 바꿔 선수가 열어 보게 한다
           case
             when bool_or(c.item->>'kind' = 'match'    and not c.rx) then 'match'
             when bool_or(c.item->>'kind' = 'training' and not c.rx) then 'training'
             when bool_or(c.item->>'kind' = 'recovery' and not c.rx) then 'recovery'
             when bool_or(c.rx)                                      then 'training'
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
