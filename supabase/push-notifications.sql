-- Strive Athlete Monitor — Push Notifications
-- 선수 iOS/Android 앱이 APNs/FCM 토큰 등록 → 코치가 미입력 선수에게 푸시 발송.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- Step 1 — device_tokens 테이블
-- =========================================================================
create table if not exists public.device_tokens (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null,
  player_id     text,                 -- team_members 매핑 캐시 (선수 역할일 때만)
  device_type   text        not null check (device_type in ('ios', 'android')),
  token         text        not null,
  bundle_id     text,                 -- com.sitng13.StriveSync2026
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  revoked       boolean     not null default false,
  unique (user_id, device_type, token)
);

create index if not exists idx_device_tokens_player on public.device_tokens(player_id)
  where revoked = false;
create index if not exists idx_device_tokens_user on public.device_tokens(user_id)
  where revoked = false;

alter table public.device_tokens enable row level security;

-- 선수 본인만 자기 토큰 읽기/삭제. 코치는 팀 선수의 토큰 조회 가능 (발송용).
drop policy if exists "device_tokens self read" on public.device_tokens;
create policy "device_tokens self read" on public.device_tokens
  for select
  using (user_id = auth.uid());

drop policy if exists "device_tokens coach read" on public.device_tokens;
create policy "device_tokens coach read" on public.device_tokens
  for select
  using (
    exists(
      select 1 from public.team_members tm_coach
      join public.team_members tm_player
        on tm_player.team_id = tm_coach.team_id
       and tm_player.user_id = device_tokens.user_id
      where tm_coach.user_id = auth.uid() and tm_coach.role = 'coach'
    )
  );

-- =========================================================================
-- Step 2 — RPC: register_device_token (선수 앱이 로그인 후 호출)
-- =========================================================================
create or replace function public.register_device_token(
  p_device_type text,
  p_token       text,
  p_bundle_id   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid       uuid := auth.uid();
  v_player_id text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if p_device_type not in ('ios', 'android') then
    return jsonb_build_object('ok', false, 'error', 'invalid_device_type');
  end if;
  if coalesce(trim(p_token), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_token');
  end if;

  -- player_id 캐시 (선수 역할일 때만)
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'player'
   limit 1;

  -- upsert — 동일 (user, device_type, token) 이면 updated_at 만 갱신
  insert into public.device_tokens (user_id, player_id, device_type, token, bundle_id)
  values (v_uid, v_player_id, p_device_type, p_token, p_bundle_id)
  on conflict (user_id, device_type, token) do update
    set updated_at = now(),
        revoked = false,
        player_id = excluded.player_id,
        bundle_id = excluded.bundle_id;

  return jsonb_build_object(
    'ok', true,
    'user_id', v_uid,
    'player_id', v_player_id
  );
end;
$$;

grant execute on function public.register_device_token(text, text, text)
  to authenticated, service_role;

-- =========================================================================
-- Step 3 — RPC: unregister_device_token (로그아웃·앱 삭제 등)
-- =========================================================================
create or replace function public.unregister_device_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  update public.device_tokens
     set revoked = true, updated_at = now()
   where user_id = v_uid and token = p_token;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.unregister_device_token(text)
  to authenticated, service_role;

-- =========================================================================
-- Step 4 — RPC: get_missing_input_tokens (코치 → 오늘 미입력 선수들 토큰)
-- =========================================================================
create or replace function public.get_missing_input_tokens(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid     uuid := auth.uid();
  v_coach   boolean;
  v_today   date := (now() at time zone 'Asia/Seoul')::date;
  v_result  jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select exists(
    select 1 from public.team_members
     where user_id = v_uid and team_id = p_team_id and role = 'coach'
  ) into v_coach;

  if not v_coach then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with
  team_players as (
    select p.id as player_id, p.display_name
      from public.players p
     where p.team_id = p_team_id
       and coalesce(p.pending_approval, false) = false
  ),
  today_rpe_inputs as (
    select di.player_id
      from public.daily_inputs di
     where di.date = v_today
       and (di.payload->'session'->>'rpe') ~ '^[0-9.]+$'
  ),
  missing_players as (
    select tp.player_id, tp.display_name
      from team_players tp
     where tp.player_id not in (select player_id from today_rpe_inputs where player_id is not null)
  ),
  tokens as (
    select dt.user_id, dt.player_id, dt.device_type, dt.token, dt.bundle_id,
           p.display_name
      from public.device_tokens dt
      join public.team_members tm on tm.user_id = dt.user_id and tm.role = 'player'
      join missing_players p on p.player_id = tm.player_id
     where dt.revoked = false
       and tm.team_id = p_team_id
  )
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'missing_player_count', (select count(*) from missing_players),
    'target_count', (select count(*) from tokens),
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'player_id', t.player_id,
        'display_name', t.display_name,
        'device_type', t.device_type,
        'token', t.token,
        'bundle_id', t.bundle_id
      )) from tokens t
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_missing_input_tokens(text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.get_missing_input_tokens('fc-strive');

-- =========================================================================
-- Step 5 — RPC: get_player_tokens (특정 선수 1명 이상에게 push 발송)
-- =========================================================================
-- 코치가 알림을 특정 선수들에게만 보낼 때 (예: 승인 완료 알림, 1:1 메시지).
-- 보안: 호출자가 해당 팀의 코치여야 함. 같은 팀 선수에게만 발송 가능.

create or replace function public.get_player_tokens(
  p_team_id text,
  p_player_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid     uuid := auth.uid();
  v_coach   boolean;
  v_result  jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select exists(
    select 1 from public.team_members
     where user_id = v_uid and team_id = p_team_id and role = 'coach'
  ) into v_coach;

  if not v_coach then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  if p_player_ids is null or array_length(p_player_ids, 1) is null then
    return jsonb_build_object('ok', false, 'error', 'empty_player_ids');
  end if;

  with
  team_players as (
    select p.id as player_id, p.display_name
      from public.players p
     where p.team_id = p_team_id
       and p.id = any(p_player_ids)
  ),
  tokens as (
    select dt.user_id, dt.player_id, dt.device_type, dt.token, dt.bundle_id,
           tp.display_name
      from public.device_tokens dt
      join public.team_members tm on tm.user_id = dt.user_id and tm.role = 'player'
      join team_players tp on tp.player_id = tm.player_id
     where dt.revoked = false
       and tm.team_id = p_team_id
  )
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'requested_count', array_length(p_player_ids, 1),
    'target_count', (select count(*) from tokens),
    'targets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'player_id', t.player_id,
        'display_name', t.display_name,
        'device_type', t.device_type,
        'token', t.token,
        'bundle_id', t.bundle_id
      )) from tokens t
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_player_tokens(text, text[])
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로 — 승인 완료 알림):
--   select public.get_player_tokens('fc-strive', array['MU16-tester']);
