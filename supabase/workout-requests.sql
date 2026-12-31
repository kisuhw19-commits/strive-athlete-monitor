-- 선수의 운동 요청, 코치 휴대폰 알림, 운동 도착 알림 (2027-01-01, 성환). 구단용과 센터용이 함께 쓴다.
-- 흐름: 선수가 앱에서 요청 → 코치 휴대폰에 알림 → 코치가 확인하고 보냄 → 요청이 끝나고 선수 휴대폰에 알림.
-- 요청해도 AI 를 부르지 않고 운동이 자동으로 가지도 않는다. consent.sql, push-notifications.sql, workout-prescriptions.sql 다음에 실행한다. 두 번 실행해도 된다.

-- 1) 운동 요청. 선수마다 확인을 기다리는 요청은 하나
create table if not exists public.workout_requests (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 200),
  status text not null default 'open' check (status in ('open','sent','closed','cancelled')), -- sent 운동을 보냄 / closed 코치가 운동 없이 끝냄 / cancelled 선수가 취소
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
-- 알림에 서명하는 열쇠. workout-push 함수가 처음 쓸 때 스스로 만든다. 화면에는 공개 열쇠만 나간다
create table if not exists public.push_vapid (
  id boolean primary key default true check (id), public_key text not null, private_jwk jsonb not null, created_at timestamptz not null default now()
);
-- 3) 선수에게 마지막으로 알린 시각. 처방 여러 개를 한 번에 저장해도 알림은 한 번만 간다
create table if not exists public.workout_push_log (
  player_id text primary key references public.players(id) on delete cascade, sent_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['workout_requests','coach_push_subscriptions','push_vapid','workout_push_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- 4) 선수 앱
create or replace function public.workout_request_player() returns text language plpgsql stable security definer set search_path = public as $$
declare v text;
begin
  select player_id into v from team_members where user_id = auth.uid() and role = 'player' and player_id is not null limit 1;
  if v is null then raise exception '선수 계정으로 로그인해 주세요.' using errcode = '42501'; end if;
  return v;
end $$;
-- 기다리는 요청, 없으면 오늘 코치가 확인한 요청. 둘 다 없으면 null
create or replace function public.get_my_workout_request() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := workout_request_player();
begin
  return (select jsonb_build_object('id', r.id, 'body', r.body, 'status', r.status, 'created_at', r.created_at) from workout_requests r
    where r.player_id = v and (r.status = 'open' or (r.status in ('sent', 'closed') and (r.handled_at at time zone app_timezone())::date = (now() at time zone app_timezone())::date))
    order by (r.status = 'open') desc, r.created_at desc limit 1);
end $$;
create or replace function public.request_workout(p_body text) returns jsonb language plpgsql security definer set search_path = public as $$
declare v text := workout_request_player(); v_body text := btrim(coalesce(p_body, ''));
begin
  if exists (select 1 from players where id = v and coalesce(pending_approval, false)) then raise exception '코치가 가입을 승인한 뒤에 요청할 수 있습니다.'; end if;
  if v_body = '' then raise exception '어떤 운동을 하고 싶은지 적어 주세요.'; end if;
  if char_length(v_body) > 200 then raise exception '200자까지 적을 수 있습니다.'; end if;
  perform pg_advisory_xact_lock(hashtext('workout_request:' || v));
  if exists (select 1 from workout_requests where player_id = v and status = 'open') then raise exception '이미 보낸 요청이 있습니다. 코치가 확인하면 운동이 옵니다.'; end if;
  if (select count(*) from workout_requests where player_id = v and created_at > now() - interval '24 hours') >= 5 then raise exception '하루에 5번까지 요청할 수 있습니다. 급하면 코치에게 직접 연락해 주세요.'; end if;
  insert into workout_requests(player_id, body) values (v, v_body);
  return get_my_workout_request();
end $$;
create or replace function public.cancel_workout_request() returns void language plpgsql security definer set search_path = public as $$
declare v text := workout_request_player();
begin
  update workout_requests set status = 'cancelled', handled_at = now() where player_id = v and status = 'open';
end $$;

-- 5) 코치 화면. 요청 글에 건강 이야기가 있을 수 있어 코치에게만 보인다 (구단 관계자 제외)
create or replace function public.get_workout_requests(p_team_id text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not current_user_is_coach_of(p_team_id) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'player_id', r.player_id, 'name', p.display_name, 'body', r.body, 'created_at', r.created_at) order by r.created_at)
    from workout_requests r join players p on p.id = r.player_id where p.team_id = p_team_id and r.status = 'open'), '[]');
end $$;
create or replace function public.close_workout_request(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare v_team text;
begin
  select p.team_id into v_team from workout_requests r join players p on p.id = r.player_id where r.id = p_id;
  if v_team is null or not current_user_is_coach_of(v_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  update workout_requests set status = 'closed', handled_at = now(), handled_by = auth.uid() where id = p_id and status = 'open';
end $$;
create or replace function public.save_coach_push(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from team_members where user_id = auth.uid() and role = 'coach') then raise exception '코치만 알림을 받을 수 있습니다.' using errcode = '42501'; end if;
  insert into coach_push_subscriptions(endpoint, user_id, p256dh, auth) values (p->>'endpoint', auth.uid(), p->>'p256dh', p->>'auth')
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- 한 사람이 쓰는 기기는 10대까지. 오래된 것부터 지운다
  delete from coach_push_subscriptions where user_id = auth.uid() and endpoint not in (select endpoint from coach_push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
exception when check_violation or not_null_violation then raise exception '이 브라우저에서는 알림을 받을 수 없습니다.';
end $$;
create or replace function public.delete_coach_push(p_endpoint text) returns void language sql security definer set search_path = public as $$
  delete from coach_push_subscriptions where endpoint = p_endpoint and user_id = auth.uid() $$;

-- 6) 알림 받을 기기. 서버 함수만 읽는다. 같은 요청은 한 번만 알리고, 지금도 그 팀의 코치인 사람에게만 보낸다
create or replace function public.workout_request_targets(p_request uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare r workout_requests;
begin
  update workout_requests set notified_at = now() where id = p_request and status = 'open' and notified_at is null returning * into r;
  if r.id is null then return null; end if;
  return (select jsonb_build_object('player_id', p.id, 'team_id', p.team_id, 'name', p.display_name, 'to', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
    from coach_push_subscriptions s where exists (select 1 from team_members t where t.user_id = s.user_id and t.team_id = p.team_id and t.role = 'coach')), '[]')) from players p where p.id = r.player_id);
end $$;
create or replace function public.workout_player_devices(p_player text) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(distinct jsonb_build_object('type', d.device_type, 'token', d.token, 'bundle', d.bundle_id)), '[]') from device_tokens d
   where not d.revoked and exists (select 1 from team_members t where t.user_id = d.user_id and t.role = 'player' and t.player_id = p_player) $$;

-- 7) 함수 주소는 프로젝트마다 다르다. 이미 있으면 바꾸지 않는다 (센터용은 center/supabase/06-requests.sql 이 센터 주소로 정한다)
do $$ begin
  if to_regprocedure('public.workout_push_url()') is null then
    create function public.workout_push_url() returns text language sql immutable as $f$ select 'https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/workout-push' $f$;
  end if;
end $$;
-- 알림을 부르지 못해도 요청과 처방은 저장된다
create or replace function public.call_workout_push(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  select decrypted_secret into k from vault.decrypted_secrets where name = 'strive_cron_secret';
  if k is not null then
    perform net.http_post(url := workout_push_url(), body := p, headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', k), timeout_milliseconds := 20000);
  end if;
exception when others then raise warning '알림을 부르지 못했습니다 (%)', sqlstate;
end $$;
create or replace function public.workout_request_notify() returns trigger language plpgsql security definer set search_path = public as $$
begin perform call_workout_push(jsonb_build_object('request_id', new.id)); return new; end $$;
drop trigger if exists workout_request_notify on public.workout_requests;
create trigger workout_request_notify after insert on public.workout_requests for each row execute function public.workout_request_notify();

-- 8) 코치가 운동을 보냈다: 기다리던 요청이 끝나고 선수에게 알린다. 5분 안에 여러 개를 보내면 알림은 한 번
create or replace function public.workout_sent(p_player text) returns void language plpgsql security definer set search_path = public as $$
begin
  update workout_requests set status = 'sent', handled_at = now(), handled_by = auth.uid() where player_id = p_player and status = 'open';
  insert into workout_push_log as l (player_id, sent_at) values (p_player, now()) on conflict (player_id) do update set sent_at = now() where l.sent_at < now() - interval '5 minutes';
  if found then perform call_workout_push(jsonb_build_object('player_id', p_player)); end if;
end $$;
create or replace function public.workout_prescription_sent() returns trigger language plpgsql security definer set search_path = public as $$
begin perform workout_sent(new.player_id); return new; end $$;
drop trigger if exists workout_prescription_sent on public.workout_prescriptions;
create trigger workout_prescription_sent after insert on public.workout_prescriptions
  for each row when (new.status = 'active') execute function public.workout_prescription_sent();

-- 9) 동의: 선수가 적은 요청도 기록이라 함께 막는다. 아직 공개하지 않은 AI 동의 초안에 요청 글을 더한다
drop trigger if exists consent_guard on public.workout_requests;
create trigger consent_guard before insert on public.workout_requests for each row execute function public.consent_guard_player_write();
update public.consent_documents set body = replace(body::text, '"v": "훈련, 컨디션, 통증 기록과 메모', '"v": "내가 적은 운동 요청, 훈련, 컨디션, 통증 기록과 메모')::jsonb
  where audience = 'club' and item = 'ai' and published_at is null;

do $$ declare f regprocedure; begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname in ('workout_request_player','get_my_workout_request','request_workout','cancel_workout_request','get_workout_requests',
    'close_workout_request','save_coach_push','delete_coach_push','workout_request_targets','workout_player_devices','workout_push_url','call_workout_push','workout_request_notify','workout_sent','workout_prescription_sent') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if split_part(f::text, '(', 1) in ('get_my_workout_request','request_workout','cancel_workout_request','get_workout_requests','close_workout_request','save_coach_push','delete_coach_push') then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;
