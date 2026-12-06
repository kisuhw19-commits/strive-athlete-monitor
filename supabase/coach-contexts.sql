-- Strive Athlete Monitor — Coach Contexts (팀/개인 통합 드롭다운)
-- 적용: Supabase Dashboard → SQL Editor → 전체 실행 (idempotent — 여러 번 실행해도 안전)
-- 추가 내역 (2026-11-30):
--   1. public.teams 테이블 신규 (team_id, team_name, is_personal)
--   2. 기존 team_id (team_members · players 에 string 으로 흩어져 있던 것들) 자동 백필
--   3. get_coach_contexts() RPC — 코치가 관리하는 팀+개인 묶어서 반환

-- =========================================================================
-- 1. teams 테이블
-- =========================================================================
create table if not exists public.teams (
  team_id      text primary key,
  team_name    text not null,
  is_personal  boolean not null default false,
  created_at   timestamptz not null default now()
);

create index if not exists idx_teams_personal on public.teams(is_personal);

-- 기존 team_id 자동 등록 (team_members + players 양쪽 유니온)
insert into public.teams (team_id, team_name, is_personal)
select distinct t.team_id,
       t.team_id as team_name,
       false     as is_personal
  from (
    select team_id from public.team_members where team_id is not null
    union
    select team_id from public.players where team_id is not null
  ) t
 where not exists (select 1 from public.teams where team_id = t.team_id);

-- =========================================================================
-- 2. RLS — teams 조회는 team_members (코치/선수 모두) 에 속한 사람만
-- =========================================================================
alter table public.teams enable row level security;

drop policy if exists teams_select_member on public.teams;
create policy teams_select_member on public.teams
  for select using (
    exists (
      select 1
        from public.team_members tm
       where tm.team_id = teams.team_id
         and tm.user_id = auth.uid()
    )
    or (select auth.role()) = 'service_role'
  );

-- teams INSERT/UPDATE 는 service_role 또는 본인이 코치인 경우만
drop policy if exists teams_write_coach on public.teams;
create policy teams_write_coach on public.teams
  for all using (
    exists (
      select 1
        from public.team_members tm
       where tm.team_id = teams.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  )
  with check (
    exists (
      select 1
        from public.team_members tm
       where tm.team_id = teams.team_id
         and tm.user_id = auth.uid()
         and tm.role    = 'coach'
    )
    or (select auth.role()) = 'service_role'
  );

-- =========================================================================
-- 3. get_coach_contexts() RPC — 코치의 팀+개인 드롭다운 소스
-- =========================================================================
-- 반환 모양:
-- [
--   { team_id, team_name, is_personal, player_count,
--     players: [{ player_id, display_name, position }] }
-- ]
-- 정렬: 팀 먼저 (team_name asc), 그 다음 개인 (player display_name asc)

create or replace function public.get_coach_contexts()
returns jsonb
language sql
security invoker
stable
as $$
  with my_teams as (
    select distinct tm.team_id
      from public.team_members tm
     where tm.user_id = auth.uid()
       and tm.role    = 'coach'
  ),
  team_players as (
    select p.team_id,
           jsonb_agg(
             jsonb_build_object(
               'player_id',    p.id,
               'display_name', coalesce(p.display_name, p.id),
               'position',     p.position
             )
             order by coalesce(p.display_name, p.id)
           ) as players,
           count(*) as player_count
      from public.players p
     where p.team_id in (select team_id from my_teams)
     group by p.team_id
  ),
  context_rows as (
    select t.team_id,
           t.team_name,
           t.is_personal,
           coalesce(tp.player_count, 0) as player_count,
           coalesce(tp.players, '[]'::jsonb) as players
      from public.teams t
      join my_teams m on m.team_id = t.team_id
      left join team_players tp on tp.team_id = t.team_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'team_id',      team_id,
        'team_name',    team_name,
        'is_personal',  is_personal,
        'player_count', player_count,
        'players',      players
      )
      order by is_personal asc,  -- 팀 (false) 먼저, 개인 (true) 뒤
               team_name asc
    ),
    '[]'::jsonb
  )
    from context_rows;
$$;

revoke all on function public.get_coach_contexts() from public, anon;
grant execute on function public.get_coach_contexts() to authenticated, service_role;

-- =========================================================================
-- 4. 샘플 테스트 (주석 — 필요 시 수동 실행)
-- =========================================================================
--  select public.get_coach_contexts();
--
-- 기대 모양 (fc-strive 팀 + 가상 개인 1명 가정):
-- [
--   { "team_id": "fc-strive",         "team_name": "fc-strive",  "is_personal": false, "player_count": 5, "players": [...] },
--   { "team_id": "personal-SoloTest", "team_name": "홍길동",      "is_personal": true,  "player_count": 1, "players": [{...}] }
-- ]
