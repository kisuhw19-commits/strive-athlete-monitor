-- Strive Athlete Monitor — GPS MATCH + PERIODISATION RPC
-- 1) get_team_matches — 경기별 선수 breakdown + 팀 평균
-- 2) get_team_periodisation — MD-4 ~ MD+2 선수×오프셋 평균
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- 1. get_team_matches(team_id, days)
-- =========================================================================
-- 반환:
-- {
--   ok, team_id, from_date, to_date,
--   matches: [
--     { id, date, opponent, home_away, competition, venue, result, kickoff_time, notes,
--       team_avg: { td_m, hsr_m, sprint_m, max_v_kph, acc_count, dec_count, duration_min, rpe, training_load },
--       team_total: { td_m, hsr_m, sprint_m },
--       players: [{ player_id, display_name, td_m, hsr_m, sprint_m, max_v_kph, acc_count, dec_count, duration_min, rpe, training_load }]
--     }
--   ]
-- }

create or replace function public.get_team_matches(
  p_team_id text,
  p_days    integer default 180
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_from  date := v_today - greatest(p_days, 30) + 1;
  v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid()
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team');
  end if;

  with matches as (
    select m.id, m.match_date, m.opponent, m.home_away, m.competition,
           m.venue, m.result, m.kickoff_time, m.notes
      from public.match_schedule m
     where m.team_id = p_team_id
       and m.match_date between v_from and v_today
  ),
  team_players as (
    select id as player_id, coalesce(display_name, id) as display_name, position
      from public.players
     where team_id = p_team_id
  ),
  match_sessions as (
    select m.id as match_id,
           m.match_date,
           di.player_id,
           tp.display_name,
           tp.position,
           coalesce((public.agg_gps_day(di.payload)->>'total_distance_m')::numeric, nullif(di.payload->'external_load'->>'total_distance_m','')::numeric) as td_m,
           coalesce((public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric, nullif(di.payload->'external_load'->>'hsr_distance_m','')::numeric) as hsr_m,
           coalesce((public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric, nullif(di.payload->'external_load'->>'sprint_distance_m','')::numeric) as sprint_m,
           coalesce((public.agg_gps_day(di.payload)->>'max_velocity_kmh')::numeric, nullif(di.payload->'external_load'->>'max_velocity_kph','')::numeric) as max_v_kph,
           coalesce((public.agg_gps_day(di.payload)->>'accel_b3_efforts')::numeric, nullif(di.payload->'external_load'->>'acc_count','')::numeric) as acc_count,
           coalesce((public.agg_gps_day(di.payload)->>'decel_b3_efforts')::numeric, nullif(di.payload->'external_load'->>'dec_count','')::numeric) as dec_count,
           (di.payload->'internal_load'->>'rpe')::numeric          as rpe,
           (di.payload->'internal_load'->>'duration_min')::numeric as duration_min,
           di.srpe_au as training_load
      from matches m
      join public.daily_inputs di on di.date = m.match_date
      join team_players tp         on tp.player_id = di.player_id
     where coalesce(
             nullif(di.payload->'internal_load'->>'session_type', ''),
             nullif(di.payload->'session'->>'session_type', '')
           ) = 'match'
  ),
  by_match as (
    select m.id as match_id, m.match_date, m.opponent, m.home_away, m.competition,
           m.venue, m.result, m.kickoff_time, m.notes,
           (select jsonb_build_object(
              'td_m',          round(avg(td_m)::numeric, 0),
              'hsr_m',         round(avg(hsr_m)::numeric, 0),
              'sprint_m',      round(avg(sprint_m)::numeric, 0),
              'max_v_kph',     round(avg(max_v_kph)::numeric, 1),
              'acc_count',     round(avg(acc_count)::numeric, 1),
              'dec_count',     round(avg(dec_count)::numeric, 1),
              'duration_min',  round(avg(duration_min)::numeric, 0),
              'rpe',           round(avg(rpe)::numeric, 1),
              'training_load', round(avg(training_load)::numeric, 0)
            ) from match_sessions ms where ms.match_id = m.id) as team_avg,
           (select jsonb_build_object(
              'td_m',     round(sum(td_m)::numeric, 0),
              'hsr_m',    round(sum(hsr_m)::numeric, 0),
              'sprint_m', round(sum(sprint_m)::numeric, 0)
            ) from match_sessions ms where ms.match_id = m.id) as team_total,
           (select coalesce(jsonb_agg(
              jsonb_build_object(
                'player_id',     player_id,
                'display_name',  display_name,
                'position',      position,
                'td_m',          td_m,
                'hsr_m',         hsr_m,
                'sprint_m',      sprint_m,
                'max_v_kph',     max_v_kph,
                'acc_count',     acc_count,
                'dec_count',     dec_count,
                'duration_min',  duration_min,
                'rpe',           rpe,
                'training_load', training_load
              )
              order by td_m desc nulls last
            ), '[]'::jsonb) from match_sessions ms where ms.match_id = m.id) as players,
           (select count(*)::int from match_sessions ms where ms.match_id = m.id) as n_players
      from matches m
  )
  select jsonb_build_object(
    'ok',        true,
    'team_id',   p_team_id,
    'from_date', to_char(v_from,  'YYYY-MM-DD'),
    'to_date',   to_char(v_today, 'YYYY-MM-DD'),
    'matches',   coalesce((select jsonb_agg(
                    jsonb_build_object(
                      'id',           match_id,
                      'date',         to_char(match_date, 'YYYY-MM-DD'),
                      'opponent',     opponent,
                      'home_away',    home_away,
                      'competition',  competition,
                      'venue',        venue,
                      'result',       result,
                      'kickoff_time', to_char(kickoff_time, 'HH24:MI'),
                      'notes',        notes,
                      'n_players',    n_players,
                      'team_avg',     team_avg,
                      'team_total',   team_total,
                      'players',      players
                    )
                    order by match_date desc
                  ) from by_match), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_team_matches(text, integer) from public, anon;
grant execute on function public.get_team_matches(text, integer) to authenticated, service_role;

-- =========================================================================
-- 2. get_team_periodisation(team_id, lookback_days)
-- =========================================================================
-- 반환:
-- {
--   ok, team_id, lookback_days,
--   md_offsets: [-4, -3, -2, -1, 0, 1, 2],
--   players: [
--     { player_id, display_name,
--       by_md: {
--         "-4": { td_m, hsr_m, sprint_m, duration_min, rpe, training_load, n },
--         ...
--       }
--     }
--   ],
--   team_avg_by_md: { "-4": {...}, ..., "+2": {...} }
-- }

create or replace function public.get_team_periodisation(
  p_team_id       text,
  p_lookback_days integer default 90
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_from  date := v_today - greatest(p_lookback_days, 30) + 1;
  v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid()
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team');
  end if;

  with team_players as (
    select id as player_id, coalesce(display_name, id) as display_name, position
      from public.players
     where team_id = p_team_id
  ),
  matches as (
    select match_date, result from public.match_schedule
     where team_id = p_team_id
       and match_date between v_from - interval '7 days' and v_today + interval '7 days'
  ),
  series as (
    select di.player_id,
           di.date,
           coalesce((public.agg_gps_day(di.payload)->>'total_distance_m')::numeric, nullif(di.payload->'external_load'->>'total_distance_m','')::numeric) as td_m,
           coalesce((public.agg_gps_day(di.payload)->>'hsr_distance_m')::numeric, nullif(di.payload->'external_load'->>'hsr_distance_m','')::numeric) as hsr_m,
           coalesce((public.agg_gps_day(di.payload)->>'sprint_distance_m')::numeric, nullif(di.payload->'external_load'->>'sprint_distance_m','')::numeric) as sprint_m,
           (di.payload->'internal_load'->>'rpe')::numeric          as rpe,
           (di.payload->'internal_load'->>'duration_min')::numeric as duration_min,
           di.srpe_au as training_load,
           -- 가장 가까운 경기 대비 상대일 (MD-N / MD / MD+N) + 그 경기 결과
           (
             select jsonb_build_object(
               'offset', (di.date - m.match_date)::int,
               'result', m.result
             )
               from matches m
              order by case when (di.date - m.match_date) >= 3 then (di.date - m.match_date) + 1.5 when (di.date - m.match_date) > 0 then (di.date - m.match_date) + 0.1 else -((di.date - m.match_date)) end asc  -- MD+3 이후는 다가오는 경기(MD-4 이내) 우선
              limit 1
           ) as md_info
      from public.daily_inputs di
     where di.player_id in (select player_id from team_players)
       and di.date between v_from and v_today
  ),
  series_ext as (
    select *,
           (md_info->>'offset')::int as md_offset,
           case
             when (md_info->>'result') ilike 'W%' then 'W'
             when (md_info->>'result') ilike 'L%' then 'L'
             when (md_info->>'result') ilike 'D%' then 'D'
             else null
           end as result_class
      from series
  ),
  filtered as (
    -- -4 ~ +2 범위만
    select * from series_ext
     where md_offset is not null and md_offset between -4 and 2
  ),
  agg_by_player_md as (
    select player_id,
           md_offset,
           count(*) as n,
           avg(td_m)         as avg_td_m,
           avg(hsr_m)        as avg_hsr_m,
           avg(sprint_m)     as avg_sprint_m,
           avg(duration_min) as avg_duration_min,
           avg(rpe)          as avg_rpe,
           avg(training_load) as avg_training_load
      from filtered
     group by player_id, md_offset
  ),
  per_player as (
    select tp.player_id, tp.display_name, tp.position,
           jsonb_object_agg(
             a.md_offset::text,
             jsonb_build_object(
               'n',              a.n,
               'td_m',           round(a.avg_td_m::numeric, 0),
               'hsr_m',          round(a.avg_hsr_m::numeric, 0),
               'sprint_m',       round(a.avg_sprint_m::numeric, 0),
               'duration_min',   round(a.avg_duration_min::numeric, 0),
               'rpe',            round(a.avg_rpe::numeric, 1),
               'training_load',  round(a.avg_training_load::numeric, 0)
             )
           ) filter (where a.md_offset is not null) as by_md
      from team_players tp
      left join agg_by_player_md a on a.player_id = tp.player_id
     group by tp.player_id, tp.display_name, tp.position
  ),
  agg_team_md as (
    select md_offset,
           round(avg(td_m)::numeric, 0) as td_m,
           round(avg(hsr_m)::numeric, 0) as hsr_m,
           round(avg(sprint_m)::numeric, 0) as sprint_m,
           round(avg(duration_min)::numeric, 0) as duration_min,
           round(avg(rpe)::numeric, 1) as rpe,
           round(avg(training_load)::numeric, 0) as training_load
      from filtered
     group by md_offset
  ),
  agg_by_result_md as (
    select result_class, md_offset,
           count(*)::int as n,
           round(avg(td_m)::numeric, 0) as td_m,
           round(avg(hsr_m)::numeric, 0) as hsr_m,
           round(avg(sprint_m)::numeric, 0) as sprint_m,
           round(avg(duration_min)::numeric, 0) as duration_min,
           round(avg(rpe)::numeric, 1) as rpe,
           round(avg(training_load)::numeric, 0) as training_load
      from filtered
     where result_class is not null
     group by result_class, md_offset
  )
  select jsonb_build_object(
    'ok',             true,
    'team_id',        p_team_id,
    'lookback_days',  p_lookback_days,
    'md_offsets',     jsonb_build_array(-4, -3, -2, -1, 0, 1, 2),
    'players',        coalesce((select jsonb_agg(
                        jsonb_build_object(
                          'player_id',    player_id,
                          'display_name', display_name,
                          'position',     position,
                          'by_md',        coalesce(by_md, '{}'::jsonb)
                        )
                        order by display_name
                      ) from per_player), '[]'::jsonb),
    'team_avg_by_md', coalesce((select jsonb_object_agg(
                        md_offset::text,
                        jsonb_build_object(
                          'td_m',          td_m,
                          'hsr_m',         hsr_m,
                          'sprint_m',      sprint_m,
                          'duration_min',  duration_min,
                          'rpe',           rpe,
                          'training_load', training_load
                        )
                      ) from agg_team_md), '{}'::jsonb),
    'by_result_md',   coalesce(
                        (select jsonb_object_agg(
                          result_class,
                          by_md
                        )
                        from (
                          select result_class,
                                 jsonb_object_agg(
                                   md_offset::text,
                                   jsonb_build_object(
                                     'n',             n,
                                     'td_m',          td_m,
                                     'hsr_m',         hsr_m,
                                     'sprint_m',      sprint_m,
                                     'duration_min',  duration_min,
                                     'rpe',           rpe,
                                     'training_load', training_load
                                   )
                                 ) as by_md
                            from agg_by_result_md
                           group by result_class
                        ) q),
                        '{}'::jsonb
                      )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_team_periodisation(text, integer) from public, anon;
grant execute on function public.get_team_periodisation(text, integer) to authenticated, service_role;

-- 사용 예
--  select public.get_team_matches('fc-strive', 180);
--  select public.get_team_periodisation('fc-strive', 90);
