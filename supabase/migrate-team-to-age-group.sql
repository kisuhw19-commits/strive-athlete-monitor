-- 2026-12-08: team_id 명명 규칙 재정비
-- 기존 'fc-strive' / 'u16-select' 를 소집 연령(소문자) 으로 통합.
-- 선수 가입은 앞으로 team_id = lowercase(age_group) — 'mu16', 'mu17', 'mu18' 등.

begin;

-- 1. 코치 매핑 이동 — fc-strive, u16-select 코치를 mu16 코치로
update public.team_members
   set team_id = 'mu16'
 where role = 'coach'
   and team_id in ('fc-strive', 'u16-select', 'personal-SoloKim');

-- 2. 기존 player row (테스터 등) 의 team_id 를 mu16 으로
update public.players
   set team_id = 'mu16'
 where team_id in ('fc-strive', 'u16-select');

-- 3. 선수 team_members 매핑도 동일하게
update public.team_members
   set team_id = 'mu16'
 where role = 'player'
   and team_id in ('fc-strive', 'u16-select');

-- 4. 기존 초대 코드 team_id 도 (더 이상 안 쓰지만 정합성)
update public.team_invite_codes
   set team_id = 'mu16'
 where team_id in ('fc-strive', 'u16-select');

-- 확인
select team_id, count(*) as members
  from public.team_members
 group by team_id;

commit;
