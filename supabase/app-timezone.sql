-- Strive Athlete Monitor — App Timezone 토글
-- 모든 RPC 가 "오늘" 을 계산할 때 사용하는 timezone.
-- 해외 소집 시 한 줄만 바꿔 전체 시스템 TZ 전환.

create or replace function public.app_timezone()
returns text
language sql
immutable
parallel safe
as $$
  -- 해외 소집 시 현지 시간대로 바꿔 1회 실행, 복귀 후 'Asia/Seoul' 로 되돌림
  -- (이력: 2026-12-09 ~ 12-16 베트남 소집 — 'Asia/Ho_Chi_Minh')
  select 'Asia/Seoul'::text
$$;

grant execute on function public.app_timezone() to anon, authenticated, service_role;

-- 사용 예:
--   select public.app_timezone();                           → 'Asia/Seoul'
--   select (now() at time zone public.app_timezone())::date → 2026-12-10
