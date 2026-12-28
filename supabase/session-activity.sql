-- Strive Athlete Monitor — 개인 운동 액티비티 (거리와 심박 구간). 워치 기록을 session_heart_rates 에 함께 넣는다
-- 적용: session-heart-rate.sql, consent.sql 뒤에 전체 실행 (여러 번 실행해도 됨). 기존 WHOOP 기록은 바뀌지 않는다.
-- 팀 GPS·ACWR·처방에는 쓰지 않는다. 참고용 표시만. 읽기 권한은 session-heart-rate.sql 그대로(구단 관계자는 못 본다).
alter table public.session_heart_rates
  add column if not exists distance_m    integer check (distance_m between 0 and 300000),
  add column if not exists moving_sec    integer check (moving_sec between 0 and 86400),
  add column if not exists hr_hist       integer[],  -- 191칸: 30~220 bpm 한 칸마다 머문 초. 최대 심박이 바뀌면 구간을 다시 계산한다
  add column if not exists hr_max_used   integer,    -- 구간 계산에 쓴 최대 심박 (WHOOP 은 비움)
  add column if not exists hr_max_guess  boolean,    -- 실측이 아니면 true
  add column if not exists app_name      text;
alter table public.session_heart_rates alter column zone_sec drop not null; -- 심박 없이 거리만 있는 운동

-- 구간 계산은 여기 한 곳 (명세 §5.5 D-04: 최대 심박의 50·60·70·80·90%). 0구간 = 50% 미만
create or replace function public.hr_zone_seconds(p_hist integer[], p_max integer)
returns integer[] language sql immutable set search_path = '' as $$
  select case when p_max > 0 and cardinality(p_hist) = 191 and (select sum(x) from unnest(p_hist) x) > 0 then array(
    select coalesce(sum(h.sec), 0)::integer
      from generate_series(0, 5) z
      left join unnest(p_hist) with ordinality h(sec, i)
        on (case when h.i + 29 >= p_max * 0.9 then 5 when h.i + 29 >= p_max * 0.8 then 4 when h.i + 29 >= p_max * 0.7 then 3
                 when h.i + 29 >= p_max * 0.6 then 2 when h.i + 29 >= p_max * 0.5 then 1 else 0 end) = z
     group by z order by z) end;
$$;

-- 최대 심박: 실측(player_configs.config.hr_max) → 기기 최고값 → 208 − 0.7 × 나이.
-- 기기 최고값은 나이로 구한 값보다 클 때만, 10★ 넘게 크면 튀는 값일 수 있어 쓰지 않는다 (★ 가정값)
create or replace function public.player_hr_max(p_player_id text, out hr_max integer, out guess boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_age integer; v_est integer; v_dev integer;
begin
  select case when c.config->>'hr_max' ~ '^\d{3}$' and (c.config->>'hr_max')::int between 120 and 230 then (c.config->>'hr_max')::int end
    into hr_max from public.player_configs c where c.player_id = p_player_id;
  guess := hr_max is null;
  if not guess then return; end if;
  select extract(year from age(p.birthdate))::int into v_age from public.players p where p.id = p_player_id;
  v_est := case when v_age between 8 and 90 then round(208 - 0.7 * v_age) end;
  select max(s.max_hr) into v_dev from public.session_heart_rates s where s.player_id = p_player_id;
  hr_max := case when v_dev > v_est and v_dev <= v_est + 10 then v_dev else v_est end;
end;
$$;
revoke all on function public.player_hr_max(text) from public, anon, authenticated;

-- 선수 앱이 워치 운동을 저장한다. 로그인한 본인 것만, WHOOP 줄은 건드리지 않는다.
--   p_source   : apple / galaxy
--   p_from     : 이 시각 이후 시작한 운동을 모두 읽었다
--   p_complete : 오류 없이 끝까지 읽었는가. 참이고 읽은 운동이 1건 이상일 때만, 워치에서 지운 운동을 여기서도 지운다
create or replace function public.save_my_activities(p_source text, p_from timestamptz, p_complete boolean, p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_player text := public.get_my_player_id(); v_max integer; v_guess boolean; v_n integer; v_bad integer;
begin
  if auth.uid() is null or v_player is null then return jsonb_build_object('ok', false, 'error', 'not_a_player'); end if;
  if p_source is null or p_source not in ('apple', 'galaxy') then return jsonb_build_object('ok', false, 'error', 'invalid_source'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 200 or p_from is null or p_from < now() - interval '31 days'
    then return jsonb_build_object('ok', false, 'error', 'invalid_rows'); end if;
  if cardinality(public.consent_blocked_players(array[v_player])) > 0 then return jsonb_build_object('ok', false, 'error', 'consent_required'); end if;

  create temp table if not exists pg_temp.my_acts (external_id text, started_at timestamptz, ended_at timestamptz, timezone text, sport text,
    distance_m integer, moving_sec integer, avg_hr integer, max_hr integer, recorded_pct numeric, hr_hist integer[], app_name text) on commit drop;
  truncate pg_temp.my_acts;
  begin
    insert into pg_temp.my_acts select r.* from jsonb_to_recordset(p_rows) as r(external_id text, started_at timestamptz, ended_at timestamptz, timezone text, sport text,
      distance_m integer, moving_sec integer, avg_hr integer, max_hr integer, recorded_pct numeric, hr_hist integer[], app_name text);
  exception when others then return jsonb_build_object('ok', false, 'error', 'invalid_rows'); end;
  select count(*) into v_bad from pg_temp.my_acts r where not coalesce(
    length(r.external_id) between 1 and 100 and r.started_at >= p_from and r.ended_at > r.started_at and r.ended_at - r.started_at <= interval '24 hours'
    and r.ended_at <= now() + interval '5 minutes' and exists (select 1 from pg_catalog.pg_timezone_names t where t.name = r.timezone), false)
    or r.distance_m not between 0 and 300000 or r.moving_sec not between 0 and 86400 or r.avg_hr not between 25 and 250 or r.max_hr not between 25 and 250
    or r.recorded_pct not between 0 and 100
    or (r.hr_hist is not null and (cardinality(r.hr_hist) <> 191 or not coalesce(0 <= all (r.hr_hist), false) or (select sum(x) from unnest(r.hr_hist) x) > 86400));
  if v_bad > 0 or (select count(distinct r.external_id) <> count(*) from pg_temp.my_acts r) then return jsonb_build_object('ok', false, 'error', 'invalid_rows'); end if;

  if p_complete and jsonb_array_length(p_rows) > 0 then
    delete from public.session_heart_rates s where s.player_id = v_player and s.source = p_source and s.started_at >= p_from
      and not exists (select 1 from pg_temp.my_acts r where r.external_id = s.external_id);
  end if;
  select m.hr_max, m.guess into v_max, v_guess from public.player_hr_max(v_player) m;
  insert into public.session_heart_rates as s
    (player_id, source, external_id, date, period, local_start, started_at, ended_at, sport, zone_sec, avg_hr, max_hr, recorded_pct, distance_m, moving_sec, hr_hist, hr_max_used, hr_max_guess, app_name)
  select v_player, p_source, r.external_id, l.t::date, case when l.t::time < '12:00' then 'morning' else 'afternoon' end, l.t::time, r.started_at, r.ended_at,
         left(r.sport, 60), z.sec, r.avg_hr, r.max_hr, r.recorded_pct, r.distance_m, r.moving_sec, r.hr_hist,
         case when z.sec is not null then v_max end, case when z.sec is not null then v_guess end, left(r.app_name, 60)
    from pg_temp.my_acts r cross join lateral (select r.started_at at time zone r.timezone as t) l
    cross join lateral (select public.hr_zone_seconds(r.hr_hist, v_max) as sec) z
  on conflict (player_id, source, external_id) do update set
    date = excluded.date, period = excluded.period, local_start = excluded.local_start, started_at = excluded.started_at, ended_at = excluded.ended_at,
    sport = excluded.sport, zone_sec = excluded.zone_sec, avg_hr = excluded.avg_hr, max_hr = excluded.max_hr, recorded_pct = excluded.recorded_pct,
    distance_m = excluded.distance_m, moving_sec = excluded.moving_sec, hr_hist = excluded.hr_hist, hr_max_used = excluded.hr_max_used,
    hr_max_guess = excluded.hr_max_guess, app_name = excluded.app_name, updated_at = now();
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'saved', v_n);
end;
$$;
revoke all on function public.save_my_activities(text, timestamptz, boolean, jsonb) from public, anon;
grant execute on function public.save_my_activities(text, timestamptz, boolean, jsonb) to authenticated;

select '적용 완료' as 결과, not has_function_privilege('anon', 'public.save_my_activities(text, timestamptz, boolean, jsonb)', 'execute') as 비로그인_차단;
