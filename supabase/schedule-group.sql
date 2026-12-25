-- Strive Athlete Monitor — 여러 날·여러 선수에게 한 번에 넣은 일정의 묶음 번호
-- 적용: SQL Editor → 전체 실행 (idempotent). schedule.sql, player-schedule-crud.sql 다음.
-- 기간으로 넣어도 하루·선수마다 1줄로 저장한다. MD, 선수 앱, ACWR 이 모두 하루 1줄을 읽기 때문이다.
-- 하루·한 명(또는 팀 전체) 일정은 비워 둔다. 권한 규칙은 바꾸지 않는다.
alter table public.training_plan  add column if not exists group_id uuid;
alter table public.match_schedule add column if not exists group_id uuid;
create index if not exists idx_training_plan_group  on public.training_plan(group_id)  where group_id is not null;
create index if not exists idx_match_schedule_group on public.match_schedule(group_id) where group_id is not null;
notify pgrst, 'reload schema';
