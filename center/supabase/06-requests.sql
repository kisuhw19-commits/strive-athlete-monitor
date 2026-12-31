-- 회원의 운동 요청과 코치 알림 (2026-12-31, 성환). 05-whoop-schedule.sql 다음에 실행한다. 구단용 DB에는 실행하지 않는다.
-- 흐름: 회원이 앱에서 요청 → 표에 한 줄 → 코치 휴대폰에 알림(center-notify 함수) → 코치가 확인하고 보내면 요청이 끝난다.
-- 회원이 요청해도 AI 를 부르지 않고 운동이 자동으로 가지도 않는다. 두 번 실행해도 된다.

-- 1) 운동 요청. 회원마다 확인을 기다리는 요청은 하나
create table if not exists public.workout_requests (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 200),
  status text not null default 'open' check (status in ('open','sent','closed','cancelled')), -- sent 운동을 보냄 / closed 코치가 운동 없이 끝냄 / cancelled 회원이 취소
  created_at timestamptz not null default now(), handled_at timestamptz, handled_by uuid,
  notified_at timestamptz,
  check ((status = 'open') = (handled_at is null))
);
create unique index if not exists workout_requests_open on public.workout_requests(player_id) where status = 'open';
create index if not exists workout_requests_player on public.workout_requests(player_id, created_at desc);

-- 2) 코치 화면의 알림 등록. 휴대폰 한 대가 한 줄
create table if not exists public.coach_push_subscriptions (
  endpoint text primary key check (char_length(endpoint) <= 1000 and endpoint ~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'),
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'), auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at timestamptz not null default now()
);
create index if not exists coach_push_user on public.coach_push_subscriptions(user_id);
-- 알림에 서명하는 열쇠. center-notify 가 처음 쓸 때 스스로 만든다. 화면에는 공개 열쇠만 나간다
create table if not exists public.push_vapid (
  id boolean primary key default true check (id), public_key text not null, private_jwk jsonb not null, created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['workout_requests','coach_push_subscriptions','push_vapid'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- 3) 회원 앱
create or replace function public.center_request_workout(p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := center_need_player(); v_body text := btrim(coalesce(p_body, ''));
begin
  if exists (select 1 from players where id = v and coalesce(pending_approval, false)) then raise exception '코치가 가입을 승인한 뒤에 요청할 수 있습니다.'; end if;
  if v_body = '' then raise exception '어떤 운동을 하고 싶은지 적어 주세요.'; end if;
  if char_length(v_body) > 200 then raise exception '200자까지 적을 수 있습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('center_request:' || v));
  if exists (select 1 from workout_requests where player_id = v and status = 'open') then raise exception '이미 보낸 요청이 있습니다. 코치가 확인하면 운동이 옵니다.'; end if;
  if (select count(*) from workout_requests where player_id = v and created_at > now() - interval '24 hours') >= 5 then raise exception '하루에 5번까지 요청할 수 있습니다. 급하면 코치에게 직접 연락해 주세요.'; end if;
  insert into workout_requests(player_id, body) values (v, v_body);
  return center_my_request();
end $$;
create or replace function public.center_cancel_request() returns void language plpgsql security definer set search_path = public as $$
declare v text := center_need_player();
begin
  update workout_requests set status = 'cancelled', handled_at = now() where player_id = v and status = 'open';
end $$;
-- 기다리는 요청, 없으면 오늘 코치가 확인한 요청. 둘 다 없으면 null
create or replace function public.center_my_request() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := center_need_player();
begin
  return (select jsonb_build_object('id', r.id, 'body', r.body, 'status', r.status, 'created_at', r.created_at) from workout_requests r
    where r.player_id = v and (r.status = 'open' or (r.status in ('sent', 'closed') and (r.handled_at at time zone app_timezone())::date = (now() at time zone app_timezone())::date))
    order by (r.status = 'open') desc, r.created_at desc limit 1);
end $$;

-- 4) 코치 화면
create or replace function public.center_requests(p_team text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not current_user_can_view_team(p_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'player_id', r.player_id, 'body', r.body, 'created_at', r.created_at) order by r.created_at)
    from workout_requests r join players p on p.id = r.player_id where p.team_id = p_team and r.status = 'open'), '[]');
end $$;
create or replace function public.center_close_request(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r workout_requests;
begin
  select * into r from workout_requests where id = p_id for update; perform center_need_coach(r.player_id);
  update workout_requests set status = 'closed', handled_at = now(), handled_by = auth.uid() where id = p_id and status = 'open';
end $$;
-- 운동을 앱으로 보내면(고쳐서 다시 보내기 포함) 기다리던 요청이 끝난다
create or replace function public.center_request_done() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update workout_requests set status = 'sent', handled_at = now(), handled_by = auth.uid() where player_id = new.player_id and status = 'open';
  return new;
end $$;
drop trigger if exists center_request_done on public.workouts;
create trigger center_request_done after insert or update of updated_at on public.workouts
  for each row when (new.channel = 'sent' and new.status = 'sent') execute function public.center_request_done();

create or replace function public.center_save_push(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from team_members where user_id = auth.uid() and role = 'coach') then raise exception '코치만 알림을 받을 수 있습니다.' using errcode = '42501'; end if;
  insert into coach_push_subscriptions(endpoint, user_id, p256dh, auth) values (p->>'endpoint', auth.uid(), p->>'p256dh', p->>'auth')
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- 한 사람이 쓰는 기기는 10대까지. 오래된 것부터 지운다
  delete from coach_push_subscriptions where user_id = auth.uid() and endpoint not in (select endpoint from coach_push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
exception when check_violation or not_null_violation then raise exception '이 브라우저에서는 알림을 받을 수 없습니다.';
end $$;
create or replace function public.center_delete_push(p_endpoint text) returns void language sql security definer set search_path = public as $$
  delete from coach_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid() $$;

-- 5) 알림. 서버 함수만 부른다. 같은 요청은 한 번만 알리고, 지금도 그 센터의 코치인 사람에게만 보낸다
create or replace function public.center_notify_targets(p_request uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare r workout_requests;
begin
  update workout_requests set notified_at = now() where id = p_request and status = 'open' and notified_at is null returning * into r;
  if r.id is null then return null; end if;
  return (select jsonb_build_object('player_id', p.id, 'name', p.display_name, 'to', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
    from coach_push_subscriptions s where exists (select 1 from team_members t where t.user_id = s.user_id and t.team_id = p.team_id and t.role = 'coach')), '[]')) from players p where p.id = r.player_id);
end $$;
-- 알림을 부르지 못해도 요청은 저장된다. 주소는 센터용이다
create or replace function public.center_request_notify() returns trigger language plpgsql security definer set search_path = public as $$
declare k text;
begin
  begin
    select decrypted_secret into k from vault.decrypted_secrets where name = 'strive_cron_secret';
    if k is not null then
      perform net.http_post(url := 'https://ujddfrkvilnzoaomgfiz.supabase.co/functions/v1/center-notify', body := jsonb_build_object('request_id', new.id),
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', k), timeout_milliseconds := 20000);
    end if;
  exception when others then raise warning '알림을 부르지 못했습니다 (%)', sqlstate;
  end;
  return new;
end $$;
drop trigger if exists center_request_notify on public.workout_requests;
create trigger center_request_notify after insert on public.workout_requests for each row execute function public.center_request_notify();

-- 6) 동의: 회원이 적은 요청도 기록이라 함께 막는다. AI 항목은 초안이며 법률 전문가 확인 전에는 공개하지 않는다
drop trigger if exists consent_guard on public.workout_requests;
create trigger consent_guard before insert on public.workout_requests for each row execute function public.consent_guard_player_write();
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
    and proname in ('center_request_workout','center_cancel_request','center_my_request','center_requests','center_close_request','center_request_done','center_save_push','center_delete_push','center_notify_targets','center_request_notify') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if split_part(f::text, '(', 1) not in ('center_request_done','center_notify_targets','center_request_notify') then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
