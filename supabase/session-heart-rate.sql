-- Strive Athlete Monitor — 세션 후 심박 강도 (심박 구간별 시간)
-- 적용: Supabase SQL Editor → 전체 실행 (여러 번 실행해도 됨).
-- 순서: 이 파일 → whoop-daily-pull 배포 → supabase/morning-schedule.sql → 화면 푸시
-- 활동 1건 = 1줄. WHOOP 부터 쓰고, 나중에 apple / galaxy 를 같은 표에 넣는다.
-- ACWR·자동 처방에는 쓰지 않는다. 참고용 표시만.
create table if not exists public.session_heart_rates (
  player_id     text        not null references public.players(id) on delete cascade,
  source        text        not null check (source in ('whoop', 'apple', 'galaxy')),
  external_id   text        not null,
  date          date        not null,  -- 선수 현지 날짜
  period        text        not null check (period in ('morning', 'afternoon')), -- 현지 시작 시각 12시 기준
  local_start   time        not null,  -- 표시용 현지 시작 시각
  started_at    timestamptz not null,
  ended_at      timestamptz not null check (ended_at > started_at),
  sport         text,
  zone_sec      integer[]   not null check (cardinality(zone_sec) = 6 and 0 <= all (zone_sec)), -- 0~5구간 초
  avg_hr        integer,
  max_hr        integer,
  recorded_pct  numeric,               -- 심박이 잡힌 비율 0~100
  strain        numeric,
  updated_at    timestamptz not null default now(),
  primary key (player_id, source, external_id)
);
create index if not exists idx_session_heart_rates_day on public.session_heart_rates (player_id, date);

alter table public.session_heart_rates enable row level security;
revoke all on public.session_heart_rates from public, anon, authenticated;
grant select on public.session_heart_rates to authenticated;
grant all on public.session_heart_rates to service_role;
-- 읽기는 선수 본인(과 승인된 보호자·의료진), 그 팀의 코치만. 구단 관계자는 HRV·수면은 보지만 이 표는 못 본다 (2026-12-27, 소유자)
-- 그래서 구단 관계자가 들어 있는 current_user_can_read_player 를 쓰지 않는다. 저장은 서버(service_role)만
drop policy if exists session_heart_rates_read on public.session_heart_rates;
create policy session_heart_rates_read on public.session_heart_rates
  for select to authenticated using (
    public.current_user_is_player(session_heart_rates.player_id)
    or exists (select 1 from public.players p where p.id = session_heart_rates.player_id and public.current_user_is_coach_of(p.team_id))
    or exists (select 1 from public.team_members m where m.user_id = auth.uid() and m.player_id = session_heart_rates.player_id and m.role in ('parent', 'medical'))
  );

-- WHOOP 활동을 한 번에 저장한다. 선수가 WHOOP 에서 지운 활동은 여기서도 지운다.
--   p_since : 이 시각 이후 시작한 활동은 p_seen 에 모두 들어 있다
--   p_seen  : WHOOP 이 돌려준 모든 활동 id (채점 전 포함 — 지우지 않으려고)
--   p_rows  : 저장할 활동
create or replace function public.save_whoop_workouts(p_player_id text, p_since timestamptz, p_seen text[], p_rows jsonb)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare v_n integer;
begin
  delete from public.session_heart_rates s
   where s.player_id = p_player_id and s.source = 'whoop' and s.started_at >= p_since
     and not (s.external_id = any (coalesce(p_seen, '{}')));
  insert into public.session_heart_rates as s
    (player_id, source, external_id, date, period, local_start, started_at, ended_at, sport, zone_sec, avg_hr, max_hr, recorded_pct, strain)
  select p_player_id, 'whoop', r.external_id, r.date, r.period, r.local_start, r.started_at, r.ended_at, r.sport, r.zone_sec, r.avg_hr, r.max_hr, r.recorded_pct, r.strain
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(external_id text, date date, period text, local_start time,
         started_at timestamptz, ended_at timestamptz, sport text, zone_sec integer[], avg_hr integer, max_hr integer, recorded_pct numeric, strain numeric)
  on conflict (player_id, source, external_id) do update set
    date = excluded.date, period = excluded.period, local_start = excluded.local_start, started_at = excluded.started_at,
    ended_at = excluded.ended_at, sport = excluded.sport, zone_sec = excluded.zone_sec, avg_hr = excluded.avg_hr,
    max_hr = excluded.max_hr, recorded_pct = excluded.recorded_pct, strain = excluded.strain, updated_at = now();
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.save_whoop_workouts(text, timestamptz, text[], jsonb) from public, anon, authenticated;
grant execute on function public.save_whoop_workouts(text, timestamptz, text[], jsonb) to service_role;

select '적용 완료' as 결과, c.relrowsecurity as 읽기제한_켜짐,
       not has_table_privilege('anon', c.oid, 'select') as 비로그인_차단,
       not has_table_privilege('authenticated', c.oid, 'insert') as 직접저장_차단
  from pg_class c where c.oid = 'public.session_heart_rates'::regclass;
