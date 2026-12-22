-- Strive Athlete Monitor — SCHEDULE (일정 관리)
-- 적용: Supabase Dashboard → SQL Editor → 전체 실행 (idempotent).
-- 테이블 2개:
--   1. match_schedule — 경기 일정 (팀 or 개인)
--   2. training_plan  — 요일별 훈련/휴식 계획
-- RPC:
--   get_month_schedule(team_id, year_month) — 월별 날짜 배열로 반환

-- =========================================================================
-- 1. match_schedule — 경기 일정
-- =========================================================================
create table if not exists public.match_schedule (
  id           uuid primary key default gen_random_uuid(),
  team_id      text not null,
  match_date   date not null,
  kickoff_time time,
  opponent     text not null,
  home_away    text check (home_away in ('home','away','neutral')),
  competition  text,
  venue        text,
  result       text,                  -- 'W 2-1', 'D 0-0', null if upcoming
  notes        text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_match_schedule_team_date
  on public.match_schedule(team_id, match_date);

-- =========================================================================
-- 2. training_plan — 요일별 훈련 계획 (하루 1개 이상 가능 — 오전/오후)
-- =========================================================================
create table if not exists public.training_plan (
  id            uuid primary key default gen_random_uuid(),
  team_id       text not null,
  plan_date     date not null,
  session_type  text not null,       -- 'training' | 'match' | 'recovery' | 'rest' | 'gym' | 'technical' | 'match_prep' | 'boost'
  title         text,
  duration_min  integer,
  planned_rpe   integer,
  description   text,
  player_id     text,                -- NULL = 팀 전체 세션. SET = 특정 선수 개별 보강
  created_at    timestamptz not null default now()
);

alter table public.training_plan add column if not exists player_id text;

create index if not exists idx_training_plan_team_date
  on public.training_plan(team_id, plan_date);
create index if not exists idx_training_plan_player
  on public.training_plan(player_id, plan_date) where player_id is not null;

-- =========================================================================
-- 3. RLS — 팀 멤버 (코치/선수) 가 읽을 수 있음, 코치만 쓰기 가능
-- =========================================================================
alter table public.match_schedule enable row level security;
alter table public.training_plan  enable row level security;

drop policy if exists match_schedule_read on public.match_schedule;
create policy match_schedule_read on public.match_schedule
  for select using (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = match_schedule.team_id
         and tm.user_id = auth.uid()
    )
    or (select auth.role()) = 'service_role'
  );

drop policy if exists match_schedule_write_coach on public.match_schedule;
create policy match_schedule_write_coach on public.match_schedule
  for all using (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = match_schedule.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  )
  with check (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = match_schedule.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  );

drop policy if exists training_plan_read on public.training_plan;
create policy training_plan_read on public.training_plan
  for select using (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = training_plan.team_id
         and tm.user_id = auth.uid()
    )
    or (select auth.role()) = 'service_role'
  );

drop policy if exists training_plan_write_coach on public.training_plan;
create policy training_plan_write_coach on public.training_plan
  for all using (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = training_plan.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  )
  with check (
    exists (
      select 1 from public.team_members tm
       where tm.team_id = training_plan.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  );

-- =========================================================================
-- 4. get_month_schedule(team_id, year_month) RPC
-- =========================================================================
-- 입력:
--   p_team_id    예: 'fc-strive'
--   p_year_month 예: '2026-11'  (YYYY-MM)
-- 출력:
--   {
--     ok: true,
--     team_id, year, month,
--     days: [
--       { date: '2026-11-01', matches: [...], plans: [...] }
--       ...
--     ]
--   }

create or replace function public.get_month_schedule(
  p_team_id    text,
  p_year_month text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare
  v_first date;
  v_last  date;
  v_result jsonb;
begin
  -- YYYY-MM 파싱
  begin
    v_first := (p_year_month || '-01')::date;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'bad_year_month',
      'message', 'p_year_month 은 YYYY-MM 형식이어야 함');
  end;
  v_last := (v_first + interval '1 month' - interval '1 day')::date;

  -- personal_all 특수 처리: 코치가 관리하는 모든 personal team 선수의 일정 통합
  -- 그 외: 지정된 team 멤버만 조회 가능 (관리자 kisuhw19@gmail.com 은 모든 팀 bypass)
  if p_team_id != 'personal_all' then
    if not exists (
      select 1 from public.team_members tm
       where tm.team_id = p_team_id and tm.user_id = auth.uid()
    ) and (select auth.role()) != 'service_role'
      and not exists (
        select 1 from auth.users u
         where u.id = auth.uid() and lower(u.email) = 'kisuhw19@gmail.com'
      ) then
      return jsonb_build_object('ok', false, 'error', 'forbidden_team',
        'message', '팀 멤버만 조회 가능');
    end if;
  else
    -- personal_all 은 코치만 접근 가능 (관리자 bypass)
    if not exists (
      select 1 from public.team_members tm
       where tm.user_id = auth.uid() and tm.role = 'coach'
    ) and (select auth.role()) != 'service_role'
      and not exists (
        select 1 from auth.users u
         where u.id = auth.uid() and lower(u.email) = 'kisuhw19@gmail.com'
      ) then
      return jsonb_build_object('ok', false, 'error', 'forbidden_team',
        'message', '코치만 조회 가능');
    end if;
  end if;

  with d as (
    select generate_series(v_first, v_last, interval '1 day')::date as date
  ),
  matches_by_date as (
    select m.match_date,
           jsonb_agg(
             jsonb_build_object(
               'id',           m.id,
               'kickoff_time', to_char(m.kickoff_time, 'HH24:MI'),
               'opponent',     m.opponent,
               'home_away',    m.home_away,
               'competition',  m.competition,
               'venue',        m.venue,
               'result',       m.result,
               'notes',        m.notes
             )
             order by m.kickoff_time nulls last
           ) as matches
      from public.match_schedule m
     where (
             (p_team_id = 'personal_all' and m.team_id = 'personal')
             or (p_team_id != 'personal_all' and m.team_id = p_team_id)
           )
       and m.match_date between v_first and v_last
     group by m.match_date
  ),
  plans_by_date as (
    select p.plan_date,
           jsonb_agg(
             jsonb_build_object(
               'id',            p.id,
               'session_type',  p.session_type,
               'title',         p.title,
               'duration_min',  p.duration_min,
               'planned_rpe',   p.planned_rpe,
               'description',   p.description,
               'player_id',     p.player_id,
               'player_name',   pl.display_name
             )
             order by (p.player_id is not null), p.created_at
           ) as plans
      from public.training_plan p
      left join public.players pl on pl.id = p.player_id
     where (
             (p_team_id = 'personal_all' and p.team_id = 'personal')
             or (p_team_id != 'personal_all' and p.team_id = p_team_id)
           )
       and p.plan_date between v_first and v_last
     group by p.plan_date
  )
  select jsonb_build_object(
    'ok',         true,
    'team_id',    p_team_id,
    'year',       extract(year from v_first)::int,
    'month',      extract(month from v_first)::int,
    'from_date',  to_char(v_first, 'YYYY-MM-DD'),
    'to_date',    to_char(v_last,  'YYYY-MM-DD'),
    'days', jsonb_agg(
      jsonb_build_object(
        'date',    to_char(d.date, 'YYYY-MM-DD'),
        'dow',     extract(dow from d.date)::int,         -- 0 일요일 ~ 6 토요일
        'matches', coalesce(mb.matches, '[]'::jsonb),
        'plans',   coalesce(pb.plans,  '[]'::jsonb)
      )
      order by d.date
    )
  ) into v_result
  from d
  left join matches_by_date mb on mb.match_date = d.date
  left join plans_by_date  pb on pb.plan_date  = d.date;

  return v_result;
end;
$$;

revoke all on function public.get_month_schedule(text, text) from public, anon;
grant execute on function public.get_month_schedule(text, text) to authenticated, service_role;
alter function public.get_month_schedule(text, text) owner to postgres;

-- =========================================================================
-- 사용 예 (주석)
-- =========================================================================
--  select public.get_month_schedule('fc-strive', '2026-11');
