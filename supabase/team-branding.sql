-- Strive Athlete Monitor — 팀별 브랜딩 (로고 · 팀명 · 하이라이트 컬러)
--
-- teams 테이블에 브랜딩 컬럼 3종 추가 + get_coach_contexts RPC 가 함께 반환.
-- 로고는 Supabase Storage 'team-logos' bucket 에 보관 (public read).
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- =========================================================================
-- 1) teams 테이블 확장
-- =========================================================================
alter table public.teams
  add column if not exists brand_name text,
  add column if not exists logo_url text,            -- Storage URL
  add column if not exists primary_color text,       -- accent hex (legacy — theme 안쓸때 fallback)
  add column if not exists background_color text,    -- legacy (지금은 미사용, 호환)
  add column if not exists topbar_color text,        -- legacy (지금은 theme.topbar_bg 가 우선)
  add column if not exists theme jsonb;              -- 7-slot 테마: {topbar_bg, topbar_border, brand_bar, section_bar, active_tab, player_accent, button_bg}

comment on column public.teams.brand_name is '대시보드 상단 표시명. null 이면 team_name fallback';
comment on column public.teams.logo_url is '로고 이미지 public URL. null 이면 기본 SH 로고';
comment on column public.teams.primary_color is 'accent/강조 hex 색상 (legacy — theme 미설정시 fallback)';
comment on column public.teams.background_color is 'legacy (전체 다크 테마 유지로 미사용)';
comment on column public.teams.topbar_color is 'legacy (theme.topbar_bg 가 우선)';
comment on column public.teams.theme is '7-slot 색상 JSON: topbar_bg / topbar_border / brand_bar / section_bar / active_tab / player_accent / button_bg';

-- =========================================================================
-- 2) get_coach_contexts 확장 — 기존 컬럼 유지 + 브랜딩 3종 추가
-- =========================================================================
-- 기존 함수 정의 확인 후 교체. 반환 컬럼이 늘어나는 것이므로 drop + create.
drop function if exists public.get_coach_contexts();

create function public.get_coach_contexts()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  with my_teams as (
    -- 관리자 (kisuhw19@gmail.com) 는 전체 팀 접근
    select t.team_id
      from public.teams t
     where (
       select (u.email = 'kisuhw19@gmail.com')
         from auth.users u where u.id = v_uid
     )
    union
    select distinct tm.team_id
      from public.team_members tm
     where tm.user_id = v_uid and (tm.role in ('coach', 'official') or (tm.role = 'medical' and tm.player_id is null))
  ),
  team_rows as (
    select
      t.team_id,
      t.team_name,
      coalesce(t.is_personal, false) as is_personal,
      t.brand_name,
      t.logo_url,
      t.primary_color,
      t.background_color,
      t.topbar_color,
      t.theme,
      -- 화면이 역할에 맞는 탭과 버튼만 보이게 하는 값. 실제 권한은 서버 함수가 따로 확인한다
      case when public.is_admin() then 'physical_coach' else (
        select coalesce(tm.staff_role, tm.role) from public.team_members tm
         where tm.user_id = v_uid and tm.team_id = t.team_id and (tm.role in ('coach', 'official') or (tm.role = 'medical' and tm.player_id is null))
         order by case tm.role when 'coach' then 0 when 'official' then 1 else 2 end limit 1) end as staff_role,
      (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'player_id',    p.id,
            'display_name', p.display_name,
            'position',     p.position
          ) order by p.display_name
        ), '[]'::jsonb)
        from public.players p
        where p.team_id = t.team_id
          and coalesce(p.pending_approval, false) = false
      ) as players,
      (
        select count(*)
        from public.players p
        where p.team_id = t.team_id
          and coalesce(p.pending_approval, false) = false
      ) as player_count
    from public.teams t
    where t.team_id in (select team_id from my_teams)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'team_id',        team_id,
      'team_name',      team_name,
      'is_personal',    is_personal,
      'brand_name',       brand_name,
      'logo_url',         logo_url,
      'primary_color',    primary_color,
      'background_color', background_color,
      'topbar_color',     topbar_color,
      'theme',            theme,
      'staff_role',       staff_role,
      'player_count',     player_count,
      'players',          players
    ) order by is_personal, team_id
  ), '[]'::jsonb)
  into v_result
  from team_rows;

  return v_result;
end;
$$;

revoke all on function public.get_coach_contexts() from public, anon;
grant execute on function public.get_coach_contexts() to authenticated, service_role;

-- =========================================================================
-- 3) 기본값 시드 — SH PERFORMANCE LAB 본사 (team_id = 'main' 가상 or 전체 기본)
--    각 팀별 브랜드는 아래 UPDATE 로 설정 (개발자가 Supabase Dashboard 에서 직접 editable)
-- =========================================================================
--  예시:
--    update public.teams
--       set brand_name = 'MU16 소집',
--           logo_url = 'https://zxmminqdsmyoafpudtqr.supabase.co/storage/v1/object/public/team-logos/mu16.png',
--           primary_color = '#B4FF39'
--     where team_id = 'mu16';
--
--  개인 팀은 SH 본사 브랜드 유지 (null 이면 기본값 사용)
