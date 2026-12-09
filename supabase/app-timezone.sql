-- Strive Athlete Monitor — App Timezone 토글
-- 모든 RPC 가 "오늘" 을 계산할 때 사용하는 timezone.
-- 해외 소집 시 한 줄만 바꿔 전체 시스템 TZ 전환.

create or replace function public.app_timezone()
returns text
language sql
immutable
parallel safe
as $$
  -- 2026-12-09 ~ 12-16 베트남 MU16 4차 소집 진행 중
  select 'Asia/Ho_Chi_Minh'::text
  -- 복귀 후 'Asia/Seoul' 로 바꿔서 1회 실행
$$;

grant execute on function public.app_timezone() to anon, authenticated, service_role;

-- 사용 예:
--   select public.app_timezone();                           → 'Asia/Ho_Chi_Minh'
--   select (now() at time zone public.app_timezone())::date → 2026-12-10
