-- Strive Athlete Monitor — 하루에 나눠 넣은 세션(오전·오후) 읽기
-- 적용: SQL Editor → 전체 실행 (idempotent). session-status-rpc.sql, personal-trend.sql 보다 먼저 실행한다.
-- 세션 시간·하루 값 규칙은 자동 분석(packages/analysis/src/db/raw-input-normalizer.ts normalizeLoad)과 같다.
-- 화면의 같은 규칙은 frontend/sessions.js. 한쪽을 고치면 셋을 함께 고친다.

-- RPE 를 넣은 세션 목록. 오전 → 오후 → 시간대 없음 순서. 시간은 같은 시간대의 GPS → 선수가 넣은 값
create or replace function public.session_loads(p_payload jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'period',       x.period,
           'rpe',          x.rpe,
           'duration_min', coalesce(x.gps_min, x.own_min),
           'session_type', x.s->>'session_type',
           'note',         nullif(btrim(x.s->>'note'), ''),
           'submitted_at', x.s->>'submitted_at'
         ) order by case x.period when 'morning' then 1 when 'afternoon' then 2 when 'evening' then 3 else 4 end,
                    x.s->>'submitted_at', x.n), '[]'::jsonb)
    from (
      select s, n,
             nullif(s->>'period', '') as period,
             (s->>'rpe')::numeric     as rpe,
             case when s->>'duration_min' ~ '^\d+(\.\d+)?$' then nullif((s->>'duration_min')::numeric, 0) end as own_min,
             (select nullif(sum((g->>'duration_min')::numeric), 0)
                from jsonb_array_elements(public.gps_sessions_counted(p_payload)) g
               where g->>'period' = nullif(s->>'period', '') and g->>'duration_min' ~ '^\d+(\.\d+)?$') as gps_min
        from jsonb_array_elements(case when jsonb_typeof(p_payload->'rpe_sessions') = 'array' then p_payload->'rpe_sessions' else '[]'::jsonb end)
             with ordinality as t(s, n)
       where s->>'rpe' ~ '^\d+(\.\d+)?$'
    ) x
$$;

-- 하루 값. 모든 세션의 시간을 알 때만 시간 비중 평균·합계·sRPE 를 내고, 하나라도 모르면 단순 평균만 낸다
create or replace function public.session_day_load(p_sessions jsonb)
returns table (sessions integer, rpe numeric, duration_min numeric, srpe numeric)
language sql
immutable
set search_path = public
as $$
  select count(*)::integer,
         round(case when count(*) = count(m) then sum(r * m) / nullif(sum(m), 0) else avg(r) end, 1),
         case when count(*) = count(m) then sum(m) end,
         case when count(*) = count(m) then sum(r * m) end
    from (select (s->>'rpe')::numeric as r, (s->>'duration_min')::numeric as m from jsonb_array_elements(p_sessions) s) x
$$;

revoke all on function public.session_loads(jsonb)     from public, anon;
revoke all on function public.session_day_load(jsonb)  from public, anon;
grant execute on function public.session_loads(jsonb)    to authenticated, service_role;
grant execute on function public.session_day_load(jsonb) to authenticated, service_role;

-- 하루 RPE·시간·sRPE. 세션별 RPE 가 있으면 session_day_load 를 쓰고, 시간대를 모르는 RPE 하나뿐이면 하루 GPS 시간을 쓴다
create or replace function public.payload_day_load(p jsonb) returns table (rpe numeric, duration_min numeric, srpe numeric)
language sql immutable set search_path = public as $f$
  with l as (select session_loads(p) as list), d as (select x.* from l, session_day_load(l.list) x),
       g as (select (agg_gps_day(p)->>'duration_min')::numeric as m),
       o as (select coalesce(nullif(p->'internal_load'->>'rpe',''), nullif(p->'session'->>'rpe',''))::numeric as r,
                    coalesce(nullif(p->'internal_load'->>'duration_min',''), nullif(p->'session'->>'duration_min',''))::numeric as m)
  select case when d.sessions > 0 then d.rpe else o.r end,
         coalesce(g.m, d.duration_min, o.m),
         case when d.sessions = 0 then o.r * coalesce(o.m, g.m)
              when d.sessions = 1 and d.srpe is null and l.list->0->>'period' is null then d.rpe * g.m
              else d.srpe end
    from l, d, g, o $f$;
revoke all on function public.payload_day_load(jsonb) from public, anon; grant execute on function public.payload_day_load(jsonb) to authenticated, service_role;
