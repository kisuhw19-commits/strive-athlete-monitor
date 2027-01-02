-- Strive Athlete Monitor: 선수 앱의 "훈련 데이터" (GPS, RPE, sRPE)와 업로드 알림 (2027-01-02, 성환. 앱 빌드 63)
-- 구단용과 센터용이 같은 파일을 쓴다. 적용 전제: gps-submit.sql, session-loads.sql, workout-requests.sql
-- 계산은 모두 여기서 하고 앱은 보여주기만 한다. 기준은 명세 §5.5 D-11, 시험은 supabase/install/training-data-check.py

-- 1) 세션 하나의 값. 고속 = 19.8km/h 이상(스프린트 포함), 고강도 액션 = 고강도 가속 + 감속. 하나라도 없으면 null (0 으로 보지 않는다)
create or replace function public.training_sessions(p jsonb) returns jsonb language sql immutable set search_path = public as $$
  with g as (
    select nullif(s->>'period', '') as period, s->>'session_type' as type, n,
           nullif(s->>'total_distance_m', '')::numeric as td,
           coalesce(nullif(s->>'hsr_distance_m', '')::numeric + nullif(s->>'sprint_distance_m', '')::numeric, nullif(s->>'hsr_plus_sprint_m', '')::numeric) as hs,
           nullif(s->>'sprint_distance_m', '')::numeric as sp,
           nullif(s->>'accel_b3_efforts', '')::numeric as acc, nullif(s->>'decel_b3_efforts', '')::numeric as dec,
           nullif(s->>'accel_b3_efforts', '')::numeric + nullif(s->>'decel_b3_efforts', '')::numeric as act,
           nullif(s->>'max_velocity_kmh', '')::numeric as maxv, nullif(s->>'duration_min', '')::numeric as mins
      from jsonb_array_elements(gps_sessions_counted(p)) with ordinality t(s, n))
  select coalesce(jsonb_agg(to_jsonb(g) - 'n' order by case period when 'morning' then 1 when 'afternoon' then 2 when 'evening' then 3 else 4 end, n), '[]') from g $$;

-- 2) 하루 값. 어떤 세션에 값이 없으면 그 지표의 하루 값도 비운다. RPE 는 더하지 않고 세션마다 준다
create or replace function public.training_day(p jsonb) returns jsonb language sql immutable set search_path = public as $$
  with s as (select training_sessions(p) as gps, session_loads(p) as rpe),
       g as (select x.* from s, jsonb_to_recordset(s.gps) as x(period text, td numeric, hs numeric, sp numeric, acc numeric, dec numeric, act numeric, maxv numeric, mins numeric)),
       r as (select x->>'period' as period, (x->>'rpe')::numeric as rpe, (x->>'duration_min')::numeric as mins from s, jsonb_array_elements(s.rpe) x)
  select jsonb_build_object('gps', s.gps,
    'rpe', (select coalesce(jsonb_agg(jsonb_build_object('period', x->>'period', 'rpe', (x->>'rpe')::numeric, 'mins', (x->>'duration_min')::numeric, 'srpe', (x->>'rpe')::numeric * (x->>'duration_min')::numeric)), '[]') from jsonb_array_elements(s.rpe) x),
    -- GPS 는 있는데 RPE 를 쓰지 않은 훈련. 시간대를 모르는 기록은 RPE 가 하나라도 있으면 쓴 것으로 본다
    'no_rpe', (select coalesce(jsonb_agg(distinct g.period), '[]') from g where not exists (select 1 from r where r.period is null or g.period is null or r.period = g.period)),
    'td', (select case when count(*) = count(td) then sum(td) end from g), 'hs', (select case when count(*) = count(hs) then sum(hs) end from g),
    'sp', (select case when count(*) = count(sp) then sum(sp) end from g), 'act', (select case when count(*) = count(act) then sum(act) end from g),
    'acc', (select case when count(*) = count(acc) then sum(acc) end from g), 'dec', (select case when count(*) = count(dec) then sum(dec) end from g),
    'maxv', (select max(maxv) from g), 'mins', coalesce((select case when count(*) = count(mins) then sum(mins) end from g), (select case when count(*) = count(mins) then sum(mins) end from r)),
    'srpe', case when jsonb_array_length(s.rpe) = 1 and s.rpe->0->>'period' is null then (select d.srpe from payload_day_load(p) d) else (select d.srpe from session_day_load(s.rpe) d) end)
    from s $$;

-- 3) 선수 본인의 하루, 내 경기 평균, 그 날이 든 한 주(월~일)와 4주
create or replace function public.get_my_training(p_date date default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text; t text; tz text; today date; q date; mon date; r jsonb;
begin
  select tm.player_id, p.team_id into v, t from team_members tm join players p on p.id = tm.player_id where tm.user_id = auth.uid() and tm.role = 'player' limit 1;
  if v is null then return jsonb_build_object('ok', false, 'error', 'no_player_mapping'); end if;
  select z.name into tz from player_configs pc join pg_catalog.pg_timezone_names z on z.name = pc.config->>'timezone' where pc.player_id = v;
  today := (now() at time zone coalesce(tz, app_timezone()))::date; q := coalesce(p_date, today);
  if q > today or q < today - 90 then return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '최근 90일의 기록만 볼 수 있습니다.'); end if;
  mon := date_trunc('week', q)::date;
  with d as materialized (select date, training_day(payload) as x from daily_inputs where player_id = v and date between q - 400 and least(mon + 6, today)),
  m as ( -- 60분 이상 뛴 최근 5경기. 보고 있는 날은 뺀다
    select (g->>'td')::numeric td, (g->>'hs')::numeric hs, (g->>'sp')::numeric sp, (g->>'act')::numeric act,
           (select (e->>'srpe')::numeric from jsonb_array_elements(d.x->'rpe') e where e->>'period' is not distinct from g->>'period' limit 1) as srpe
      from d, jsonb_array_elements(d.x->'gps') g where g->>'type' = 'match' and (g->>'mins')::numeric >= 60 and d.date < q order by d.date desc limit 5),
  a as (select count(*) n, case when count(td) >= 3 then avg(td) end td, case when count(hs) >= 3 then avg(hs) end hs, case when count(sp) >= 3 then avg(sp) end sp, case when count(act) >= 3 then avg(act) end act, case when count(srpe) >= 3 then avg(srpe) end srpe from m),
  w as ( -- 이번 주(0)와 지난 4주. 각 주의 월요일부터 같은 요일까지
    select k, count(d.date) filter (where d.x->'gps' <> '[]' or d.x->'rpe' <> '[]') as days, sum((x->>'td')::numeric) td, sum((x->>'hs')::numeric) hs, sum((x->>'sp')::numeric) sp, sum((x->>'act')::numeric) act, sum((x->>'srpe')::numeric) srpe
      from generate_series(0, 4) k left join d on d.date between mon - 7 * k and q - 7 * k group by k),
  b as (select case when count(td) >= 2 then avg(td) end td, case when count(hs) >= 2 then avg(hs) end hs, case when count(sp) >= 2 then avg(sp) end sp, case when count(act) >= 2 then avg(act) end act, case when count(srpe) >= 2 then avg(srpe) end srpe from w where k > 0 and days > 0),
  one as (select x from d where date = q),
  best as (select max((x->>'maxv')::numeric) v from d where date between q - 90 and q - 1),
  plan as (select g::date as date,
      exists (select 1 from training_plan p where p.team_id = t and (p.player_id is null or p.player_id = v) and p.plan_date = g::date and p.session_type not in ('rest', 'other', 'travel'))
        or exists (select 1 from match_schedule s where s.team_id = t and (s.owner_player_id is null or s.owner_player_id = v) and s.match_date = g::date) as work,
      exists (select 1 from training_plan p where p.team_id = t and (p.player_id is null or p.player_id = v) and p.plan_date = g::date and p.session_type = 'rest') as rest,
      -- 코치가 GPS 를 올릴 날인지. 선수 한 명의 일정은 세지 않는다
      exists (select 1 from training_plan p where p.team_id = t and p.player_id is null and p.plan_date = g::date and p.session_type not in ('rest', 'other', 'travel'))
        or exists (select 1 from match_schedule s where s.team_id = t and s.owner_player_id is null and s.match_date = g::date) as team
    from generate_series(mon::timestamp, mon + 6, interval '1 day') g)
  select jsonb_build_object('ok', true, 'date', q, 'today', today, 'first', today - 90,
    'day', (select x from one), 'plan', (select case when work then 'work' when rest then 'rest' end from plan where date = q), 'team_plan', (select team from plan where date = q),
    'matches', a.n, 'match_avg', to_jsonb(a) - 'n',
    'match_pct', (select jsonb_object_agg(k, round((one.x->>k)::numeric / nullif((to_jsonb(a)->>k)::numeric, 0) * 100)) from one, unnest(array['td', 'hs', 'sp', 'act', 'srpe']) k),
    'maxv_pct', (select round((one.x->>'maxv')::numeric / nullif(best.v, 0) * 100) from one, best), 'maxv_best', coalesce((select (one.x->>'maxv')::numeric > best.v from one, best), false),
    'week', (select jsonb_agg(jsonb_build_object('date', plan.date, 'plan', case when work then 'work' when rest then 'rest' end, 'day', d.x) order by plan.date) from plan left join d on d.date = plan.date),
    'weeks', (select jsonb_agg(z order by z->>'start') from (select jsonb_build_object('start', mon - 7 * k, 'td', sum((x->>'td')::numeric), 'hs', sum((x->>'hs')::numeric), 'sp', sum((x->>'sp')::numeric), 'act', sum((x->>'act')::numeric), 'srpe', sum((x->>'srpe')::numeric),
        'rpe', (select round(avg((e->>'rpe')::numeric), 1) from d d2, jsonb_array_elements(d2.x->'rpe') e where d2.date between mon - 7 * k and mon - 7 * k + 6)) as z
      from generate_series(0, 3) k left join d on d.date between mon - 7 * k and mon - 7 * k + 6 group by k) s),
    'total', (select to_jsonb(w) - 'k' - 'days' from w where k = 0), 'total_no_rpe', (select coalesce(sum(jsonb_array_length(x->'no_rpe')), 0) from d where date between mon and q),
    'vs', (select jsonb_object_agg(f, round(((to_jsonb(w)->>f)::numeric / nullif((to_jsonb(b)->>f)::numeric, 0) - 1) * 100)) from w, b, unnest(array['td', 'hs', 'sp', 'act', 'srpe']) f where w.k = 0)) into r
    from a;
  return r;
end $$;

-- 4) 업로드 알림. 코치 화면이 파일을 다 올린 뒤 한 번 부른다. 선수·날짜·시간대마다 한 번만, 오늘과 어제만
create table if not exists public.training_push_log (
  player_id text not null references public.players(id) on delete cascade, date date not null, period text not null, sent_at timestamptz not null default now(),
  primary key (player_id, date, period)
);
alter table public.training_push_log enable row level security;
revoke all on public.training_push_log from public, anon, authenticated; grant all on public.training_push_log to service_role;

create or replace function public.notify_gps_uploaded(p_team_id text, p_date date, p_period text, p_player_ids text[]) returns int language plpgsql security definer set search_path = public as $$
declare t date := (now() at time zone app_timezone())::date; x text; n int := 0;
begin
  if not coalesce(current_user_is_coach_of(p_team_id), false) then raise exception '이 팀의 코치만 알릴 수 있습니다.' using errcode = '42501'; end if;
  if p_date is null or p_date not between t - 1 and t or coalesce(array_length(p_player_ids, 1), 0) not between 1 and 200 then return 0; end if;
  for x in -- 그 날짜와 시간대에 코치가 올린 GPS 가 실제로 저장된 선수만
    select p.id from players p join daily_inputs i on i.player_id = p.id and i.date = p_date
     where p.team_id = p_team_id and p.id = any(p_player_ids)
       and exists (select 1 from jsonb_array_elements(gps_sessions_counted(i.payload)) g where coalesce(g->>'source', '') not like 'player\_%' and coalesce(g->>'period', '') = coalesce(p_period, '') and nullif(g->>'total_distance_m', '') is not null)
  loop
    insert into training_push_log(player_id, date, period) values (x, p_date, coalesce(p_period, '')) on conflict do nothing;
    if found then perform call_workout_push(jsonb_build_object('player_id', x, 'kind', 'training', 'date', p_date)); n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.training_sessions(jsonb), public.training_day(jsonb), public.get_my_training(date), public.notify_gps_uploaded(text, date, text, text[]) from public, anon, authenticated;
grant execute on function public.training_sessions(jsonb), public.training_day(jsonb), public.get_my_training(date), public.notify_gps_uploaded(text, date, text, text[]) to service_role;
grant execute on function public.get_my_training(date), public.notify_gps_uploaded(text, date, text, text[]) to authenticated;
