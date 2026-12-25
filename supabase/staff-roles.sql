-- Strive Athlete Monitor — 스태프 역할 5가지와 권한 확인 함수
-- 적용: SQL Editor → 전체 실행 (idempotent). rls.sql 다음, 이 역할을 쓰는 함수 파일들보다 먼저.
--
--   화면 이름        staff_role        role
--   의무 트레이너    medical_trainer   medical  (player_id 비움)
--   피지컬 코치      physical_coach    coach
--   코치             coach             coach
--   감독             head_coach        coach
--   구단 관계자      club_official     official (열람 전용)
--
-- 저장·삭제는 지금처럼 role='coach' 또는 current_user_is_coach_of 만 통과한다. 구단 관계자와 의무 트레이너는 거기에 넣지 않는다.

alter table public.team_members          add column if not exists staff_role text;
alter table public.coach_members_pending add column if not exists staff_role text;

-- 지금 있는 코치는 피지컬 코치로 채운다 (도입 때 한 번)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'team_members_staff_role_check') then
    update public.team_members set staff_role = 'physical_coach' where role = 'coach' and staff_role is null;
  end if;
end $$;

alter table public.team_members drop constraint if exists team_members_role_check;
alter table public.team_members add constraint team_members_role_check
  check (role in ('coach', 'player', 'parent', 'medical', 'official'));
-- role 과 staff_role 의 짝이 맞지 않으면 막는다. 비어 있으면 진단명 권한이 없다
alter table public.team_members drop constraint if exists team_members_staff_role_check;
alter table public.team_members add constraint team_members_staff_role_check check (
  case role
    when 'coach'    then staff_role is null or staff_role in ('physical_coach', 'coach', 'head_coach')
    when 'medical'  then staff_role is null or (staff_role = 'medical_trainer' and player_id is null)
    when 'official' then coalesce(staff_role = 'club_official', false) and player_id is null
    else staff_role is null
  end);

create or replace function public.staff_role_to_role(p_staff_role text)
returns text language sql immutable set search_path = public as $$
  select case p_staff_role
    when 'medical_trainer' then 'medical'
    when 'physical_coach'  then 'coach'
    when 'coach'           then 'coach'
    when 'head_coach'      then 'coach'
    when 'club_official'   then 'official'
  end
$$;

-- 읽기 전용. 이 조건으로 저장·삭제를 허용하는 함수를 만들지 않는다
create or replace function public.current_user_can_view_team(p_team_id text)
returns boolean language sql security definer stable set search_path = public as $$
  select public.current_user_is_coach_of(p_team_id)
      or exists (select 1 from public.team_members
                  where user_id = auth.uid() and team_id = p_team_id and role = 'official')
$$;

-- 진단명·의무 메모 읽기와 모든 부상 입력은 이 함수 하나로 확인한다 (의무 트레이너 = 피지컬 코치)
create or replace function public.current_user_can_manage_medical(p_team_id text)
returns boolean language sql security definer stable set search_path = public as $$
  select coalesce(auth.role() = 'service_role', false)
      or public.is_admin()
      or exists (select 1 from public.team_members
                  where user_id = auth.uid() and team_id = p_team_id and player_id is null
                    and staff_role in ('medical_trainer', 'physical_coach'))
$$;

revoke all on function public.staff_role_to_role(text)              from public, anon;
revoke all on function public.current_user_can_view_team(text)      from public, anon;
revoke all on function public.current_user_can_manage_medical(text) from public, anon;
grant execute on function public.staff_role_to_role(text)              to authenticated, service_role;
grant execute on function public.current_user_can_view_team(text)      to authenticated, service_role;
grant execute on function public.current_user_can_manage_medical(text) to authenticated, service_role;

-- 구글 시트 연동은 서버 키로만 부른다. 로그인한 사용자가 이름만으로 다른 선수의 웰니스를 쓸 수 있던 권한을 뺀다
revoke all on function public.submit_wellness_from_sheet(date, text, text, numeric, numeric, numeric, numeric, numeric, numeric, numeric, timestamptz)
  from public, anon, authenticated;
