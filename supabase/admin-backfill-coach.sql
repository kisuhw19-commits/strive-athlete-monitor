-- 관리자(kisuhw19@gmail.com) 를 기존 모든 팀의 coach 로 등록
-- 모든 RPC 의 team_members 체크를 자동 통과시키는 가장 효율적 방법
--
-- 적용: Supabase SQL Editor 에서 1회 실행
-- (admin_create_team 함수 수정으로 신규 팀은 자동 등록됨 — 이건 기존 팀 backfill)

insert into public.team_members (user_id, team_id, role, staff_role)
select
  u.id,
  t.team_id,
  'coach', 'physical_coach'
from public.teams t
cross join auth.users u
where lower(u.email) = 'kisuhw19@gmail.com'
on conflict do nothing;

-- 검증: 관리자가 몇 개 팀의 coach 로 등록됐는지
select count(*) as admin_team_count
from public.team_members tm
join auth.users u on u.id = tm.user_id
where lower(u.email) = 'kisuhw19@gmail.com' and tm.role = 'coach';
