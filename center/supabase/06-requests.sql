-- 센터용 운동 요청과 알림 (2026-12-31, 성환. 2027-01-01 구단용과 합침). 05-whoop-schedule.sql 다음에 실행한다. 구단용 DB에는 실행하지 않는다.
-- 표와 규칙은 공통 파일 supabase/workout-requests.sql 에 있다. **그 파일을 먼저 실행한다.** 여기에는 센터에만 있는 것만 둔다. 두 번 실행해도 된다.

-- 1) 알림 함수 주소 (센터용 프로젝트)
create or replace function public.workout_push_url() returns text language sql immutable as $$ select 'https://ujddfrkvilnzoaomgfiz.supabase.co/functions/v1/workout-push' $$;

-- 2) 센터에서 앱으로 보내는 운동은 workouts 에 저장된다. 보내거나 고쳐서 다시 보내면 요청이 끝나고 회원에게 알린다. 레슨 기록은 해당하지 않는다
create or replace function public.center_request_done() returns trigger language plpgsql security definer set search_path = public as $$
begin perform workout_sent(new.player_id); return new; end $$;
drop trigger if exists center_request_done on public.workouts;
create trigger center_request_done after insert or update of updated_at on public.workouts
  for each row when (new.channel = 'sent' and new.status = 'sent') execute function public.center_request_done();

-- 3) 합치기 전 이름. 센터 화면과 center-prescribe 함수가 쓴다. 권한 확인은 공통 함수가 한다
drop trigger if exists center_request_notify on public.workout_requests;
drop function if exists public.center_request_notify();
drop function if exists public.center_notify_targets(uuid);
create or replace function public.center_request_workout(p_body text) returns jsonb language sql security definer set search_path = public as $$ select request_workout(p_body) $$;
create or replace function public.center_cancel_request() returns void language sql security definer set search_path = public as $$ select cancel_workout_request() $$;
create or replace function public.center_my_request() returns jsonb language sql stable security definer set search_path = public as $$ select get_my_workout_request() $$;
create or replace function public.center_requests(p_team text) returns jsonb language sql stable security definer set search_path = public as $$ select get_workout_requests(p_team) $$;
create or replace function public.center_close_request(p_id uuid) returns void language sql security definer set search_path = public as $$ select close_workout_request(p_id) $$;
create or replace function public.center_save_push(p jsonb) returns void language sql security definer set search_path = public as $$ select save_coach_push(p) $$;
create or replace function public.center_delete_push(p_endpoint text) returns void language sql security definer set search_path = public as $$ select delete_coach_push(p_endpoint) $$;

-- 4) 동의: AI 항목은 초안이며 법률 전문가 확인 전에는 공개하지 않는다
insert into public.consent_documents (audience, item, version, required, sort, title, summary, body) values
('center', 'ai', 1, false, 4, 'AI 분석 이용', '코치가 AI로 운동을 준비할 때 기록이 미국으로 전송됩니다', '[
  {"k":"언제","v":"코치가 AI 처방 초안을 만들 때"},
  {"k":"보내는 정보","v":"내가 적은 운동 요청, 훈련, 컨디션, 수면, 통증 기록과 메모, 훈련·경기 일정, 레슨에서 한 운동. 이름 대신 번호로 보냅니다."},
  {"k":"받는 곳","v":"Anthropic (미국). 인터넷으로 전송합니다."},
  {"k":"받는 곳의 보관 기간","v":"보통 30일 안에 삭제합니다. 안전 정책이나 법에 따라 더 보관할 수 있습니다."},
  {"k":"동의하지 않으면","v":"앱은 그대로 쓸 수 있고 내 기록은 AI에 보내지 않습니다. \"내 정보\"에서 언제든 바꿀 수 있습니다."}]')
on conflict (audience, item, version) do nothing;

do $$ declare f regprocedure; begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('center_request_workout','center_cancel_request','center_my_request','center_requests','center_close_request','center_request_done','center_save_push','center_delete_push','workout_push_url') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if split_part(f::text, '(', 1) not in ('center_request_done','workout_push_url') then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
