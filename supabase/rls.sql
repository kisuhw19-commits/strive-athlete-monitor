-- Strive Athlete Monitor — Row-Level Security 정책
-- 적용 전제: supabase/schema.sql 적용 완료, auth.users 사용 (Supabase Auth)
--
-- 권한 모델 (명세 §6.4):
--   coach   — 자기 팀의 모든 선수 read + player_configs/reports 조회
--   player  — 본인 데이터만 read/write (daily_inputs 본인 insert, 다른 데이터 read-only)
--   parent  — 승인된 자녀만 read
--   medical — 특정 선수에 대한 injury_reported/의료 상담 배너 조회 (코치가 명시적 공유)
--
-- 모든 테이블 RLS 활성화. 정책 미매칭 = 접근 거부.

-- =========================================================================
-- Helper functions
-- =========================================================================
create or replace function public.current_user_is_coach_of(_team_id text)
returns boolean language sql security definer stable as $$
  select
    coalesce(auth.role() = 'service_role', false)
    -- 관리자 (kisuhw19@gmail.com) 는 전체 팀 coach 권한
    or exists(
      select 1 from auth.users u
      where u.id = auth.uid() and lower(u.email) = 'kisuhw19@gmail.com'
    )
    or exists(
      select 1 from public.team_members
      where user_id = auth.uid() and team_id = _team_id and role = 'coach'
    );
$$;

create or replace function public.current_user_is_player(_player_id text)
returns boolean language sql security definer stable as $$
  select
    coalesce(auth.role() = 'service_role', false)
    or exists(
      select 1 from public.team_members
      where user_id = auth.uid() and player_id = _player_id and role = 'player'
    );
$$;

create or replace function public.current_user_can_read_player(_player_id text)
returns boolean language sql security definer stable as $$
  select
    -- service_role key (서버사이드) 는 RLS bypass
    coalesce(auth.role() = 'service_role', false)
    or exists(
      select 1 from public.players p
      where p.id = _player_id and (
        -- 본인
        public.current_user_is_player(_player_id)
        -- 해당 팀의 코치
        or public.current_user_is_coach_of(p.team_id)
        -- 승인된 학부모·의료진
        or exists(
          select 1 from public.team_members
          where user_id = auth.uid() and player_id = _player_id
            and role in ('parent', 'medical')
        )
        -- 구단 관계자 (열람 전용). 이 함수로 저장·삭제를 허용하지 않는다. 의무 트레이너는 넣지 않는다
        or exists(
          select 1 from public.team_members
          where user_id = auth.uid() and team_id = p.team_id and role = 'official'
        )
      )
    );
$$;

-- 승인된 팀 구성원인지 — 가입 신청만 한 선수(pending_approval)는 제외. 팀 공용 정보(명단·일정) 조회용
create or replace function public.is_approved_team_member(_team_id text)
returns boolean language plpgsql security definer stable set search_path = public as $$
begin
  return exists(
    select 1 from public.team_members tm
      left join public.players p on p.id = tm.player_id
     where tm.user_id = auth.uid() and tm.team_id = _team_id
       and (tm.role <> 'player' or coalesce(p.pending_approval, false) = false)
       and not (tm.role = 'medical' and tm.player_id is null) -- 의무 트레이너는 MEDICAL 전용 함수로만 읽는다
  );
end;
$$;
revoke all on function public.is_approved_team_member(text) from public, anon;
grant execute on function public.is_approved_team_member(text) to authenticated, service_role;

-- =========================================================================
-- players
-- =========================================================================
alter table public.players enable row level security;

drop policy if exists "players read by team members" on public.players;
create policy "players read by team members" on public.players
  for select using (public.current_user_can_read_player(id));

drop policy if exists "players write by coach" on public.players;
create policy "players write by coach" on public.players
  for all using (public.current_user_is_coach_of(team_id))
  with check (public.current_user_is_coach_of(team_id));

-- =========================================================================
-- player_configs
-- =========================================================================
alter table public.player_configs enable row level security;

drop policy if exists "configs read by authorized" on public.player_configs;
create policy "configs read by authorized" on public.player_configs
  for select using (public.current_user_can_read_player(player_id));

drop policy if exists "configs write by coach" on public.player_configs;
create policy "configs write by coach" on public.player_configs
  for all using (
    exists(select 1 from public.players p
           where p.id = player_configs.player_id
             and public.current_user_is_coach_of(p.team_id))
  );

-- =========================================================================
-- daily_inputs — 선수가 본인 입력 + 코치 read
-- =========================================================================
alter table public.daily_inputs enable row level security;

drop policy if exists "daily_inputs read by authorized" on public.daily_inputs;
create policy "daily_inputs read by authorized" on public.daily_inputs
  for select using (public.current_user_can_read_player(player_id));

drop policy if exists "daily_inputs self insert" on public.daily_inputs;
create policy "daily_inputs self insert" on public.daily_inputs
  for insert with check (
    public.current_user_is_player(player_id)
    or exists(select 1 from public.players p
              where p.id = daily_inputs.player_id
                and public.current_user_is_coach_of(p.team_id))
  );

drop policy if exists "daily_inputs self update" on public.daily_inputs;
create policy "daily_inputs self update" on public.daily_inputs
  for update using (
    public.current_user_is_player(player_id)
    or exists(select 1 from public.players p
              where p.id = daily_inputs.player_id
                and public.current_user_is_coach_of(p.team_id))
  );

-- =========================================================================
-- daily_reports — 선수 read 가능하되 "코치용 민감 필드 (medical_consult)" 숨김은 app 레벨
-- RLS 는 read 만 통제, 민감 필드 마스킹은 뷰 또는 Edge Function 에서
-- =========================================================================
alter table public.daily_reports enable row level security;

drop policy if exists "daily_reports read by authorized" on public.daily_reports;
create policy "daily_reports read by authorized" on public.daily_reports
  for select using (public.current_user_can_read_player(player_id));

-- 쓰기는 서비스 롤 전용 (서버사이드 runDailyPipelineAsync 만 저장)
-- → RLS 정책을 insert/update 는 명시적으로 안 만들면 모두 거부.

-- =========================================================================
-- test_events
-- =========================================================================
alter table public.test_events enable row level security;

drop policy if exists "test_events read by authorized" on public.test_events;
create policy "test_events read by authorized" on public.test_events
  for select using (public.current_user_can_read_player(player_id));

drop policy if exists "test_events coach insert" on public.test_events;
create policy "test_events coach insert" on public.test_events
  for insert with check (
    exists(select 1 from public.players p
           where p.id = test_events.player_id
             and public.current_user_is_coach_of(p.team_id))
  );

-- =========================================================================
-- team_members — 본인만 읽기 가능
-- =========================================================================
alter table public.team_members enable row level security;

drop policy if exists "team_members self read" on public.team_members;
create policy "team_members self read" on public.team_members
  for select using (user_id = auth.uid());

-- Admin/coach 가 다른 멤버를 관리하는 정책은 별도 설계 필요 (v1.1).
