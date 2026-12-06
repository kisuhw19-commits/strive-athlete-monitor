-- Strive Athlete Monitor — Supabase schema
-- 적용 방법: Supabase Dashboard → SQL Editor → 아래 전체 실행
-- 또는: supabase CLI 로 `supabase db push`
-- 버전: 2026-11-24

-- =========================================================================
-- 1. Players — 선수 식별 (별도 테이블. 코치/학부모 관계·권한 연결 포인트)
-- =========================================================================
create table if not exists public.players (
  id text primary key,                          -- 예: 'A-Minjun'
  display_name text,
  team_id text,                                 -- RLS 에서 코치 권한 체크용
  birthdate date,
  position text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_players_team on public.players(team_id);

-- =========================================================================
-- 2. Player Configs — Tier cap, wearable_source, periodization 등
-- =========================================================================
create table if not exists public.player_configs (
  player_id text primary key references public.players(id) on delete cascade,
  config jsonb not null default '{}'::jsonb,     -- PlayerConfig 타입 전체
  updated_at timestamptz not null default now()
);

-- =========================================================================
-- 3. Daily Inputs — 선수 하루 입력 (RPE, 세션, GPS, WHOOP, Wellness)
-- =========================================================================
create table if not exists public.daily_inputs (
  player_id text not null references public.players(id) on delete cascade,
  date date not null,
  payload jsonb not null,                        -- DailyInputPayload raw
  injury_reported boolean not null default false,
  nordic_imbalance_pct numeric,
  is_test_day boolean not null default false,
  -- Derived (generated columns — Postgres 가 자동 계산)
  srpe_au numeric generated always as (
    case
      when (payload->'internal_load'->>'rpe') is not null
       and (payload->'internal_load'->>'duration_min') is not null
      then (payload->'internal_load'->>'rpe')::numeric
         * (payload->'internal_load'->>'duration_min')::numeric
      else null
    end
  ) stored,
  -- whoop_day_strain_load 는 duration 폴백 체인이 필요해서 app 쪽에서 계산 후 저장.
  whoop_day_strain_load numeric,
  wellness_score numeric,
  submitted_at timestamptz not null default now(),
  primary key (player_id, date)
);

create index if not exists idx_daily_inputs_date on public.daily_inputs(date desc);
create index if not exists idx_daily_inputs_player_date on public.daily_inputs(player_id, date desc);
create index if not exists idx_daily_inputs_injury on public.daily_inputs(player_id, date desc) where injury_reported;

-- =========================================================================
-- 4. Daily Reports — computeFullDailyReport 저장. JSONB 로 §7.2 전체.
-- =========================================================================
create table if not exists public.daily_reports (
  player_id text not null references public.players(id) on delete cascade,
  date date not null,
  report jsonb not null,                         -- FullReportResult 전체
  -- 자주 조회되는 지표는 generated column 으로 노출 → AI 쿼리 SQL 간단
  tier text generated always as (report->>'tier') stored,
  confidence text generated always as (report->>'confidence') stored,
  prescription_state text generated always as (report->'prescription'->>'state') stored,
  medical_consult_recommended boolean generated always as (
    (report->'prescription'->>'medical_consult_recommended')::boolean
  ) stored,
  acwr_rolling numeric generated always as ((report->'computed'->>'acwr_rolling')::numeric) stored,
  monotony_7d numeric generated always as ((report->'computed'->>'monotony_7d')::numeric) stored,
  hrv_vs_baseline_delta numeric generated always as ((report->'computed'->>'hrv_vs_baseline_delta')::numeric) stored,
  session_wellness_score numeric generated always as ((report->'computed'->>'session_wellness_score')::numeric) stored,
  -- jsonb containment (`@>`) 는 immutable 이라 generated column 에 사용 가능.
  -- subquery 는 Postgres 제약(0A000)으로 generated 에 쓸 수 없음.
  has_danger_flag boolean generated always as (
    coalesce(report->'flags' @> '[{"severity":"danger"}]'::jsonb, false)
  ) stored,
  created_at timestamptz not null default now(),
  primary key (player_id, date)
);

create index if not exists idx_daily_reports_date on public.daily_reports(date desc);
create index if not exists idx_daily_reports_player_date on public.daily_reports(player_id, date desc);
create index if not exists idx_daily_reports_tier on public.daily_reports(tier, date desc);
create index if not exists idx_daily_reports_medical on public.daily_reports(player_id, date desc) where medical_consult_recommended;

-- =========================================================================
-- 5. Test Events — CMJ · Nordic · 30m · IMTP 등 (이벤트 기반)
-- =========================================================================
create table if not exists public.test_events (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  date date not null,
  test_type text not null,                       -- 'CMJ' | 'Nordic' | 'IMTP' | '30m_sprint' | ...
  raw_data jsonb not null default '{}'::jsonb,
  -- 자주 쓰는 metric 은 generated
  latest_value numeric generated always as (
    case
      when raw_data ? 'latest_value' then (raw_data->>'latest_value')::numeric
      when raw_data ? 'value' then (raw_data->>'value')::numeric
      else null
    end
  ) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_test_events_player_date on public.test_events(player_id, date desc);
create index if not exists idx_test_events_type on public.test_events(test_type);

-- =========================================================================
-- 6. Coach / Membership — RLS 정책용 (코치 ↔ 팀 매핑)
-- =========================================================================
create table if not exists public.team_members (
  user_id uuid not null references auth.users(id) on delete cascade,
  team_id text not null,
  role text not null check (role in ('coach', 'player', 'parent', 'medical')),
  player_id text references public.players(id) on delete cascade,  -- player/parent 일 때만
  created_at timestamptz not null default now(),
  primary key (user_id, team_id, role)
);

create index if not exists idx_team_members_user on public.team_members(user_id);
create index if not exists idx_team_members_player on public.team_members(player_id) where player_id is not null;

-- =========================================================================
-- Trigger: daily_inputs/daily_reports upsert 시 updated_at 자동
-- =========================================================================
create or replace function public.touch_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_players_updated on public.players;
create trigger trg_players_updated before update on public.players
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_player_configs_updated on public.player_configs;
create trigger trg_player_configs_updated before update on public.player_configs
  for each row execute function public.touch_updated_at();
