-- Strive Athlete Monitor — Self-Registration (선수 자가 가입)
-- 2026-12-06 · 알파 파일럿 u16-select 소집 대비.
--
-- 흐름:
--   1. 코치: generate_team_invite_code(team_id, max_uses, ttl_hours) → 코드 발급
--   2. 코치: strive-player.vercel.app/join?code=<CODE> 를 선수들에게 뿌림
--   3. 선수: 환경 선택 → Supabase Auth signup (email/password) → alpha_self_register RPC
--   4. alpha_self_register: 초대 코드 검증 → players row (pending_approval=true) +
--      team_members row (role=player, user_id=auth.uid()) 생성
--   5. 코치: 대시보드 "승인 대기 선수" 탭 → alpha_approve_player RPC 로 승격
--   6. 승인 후 선수는 입력 폼 접근 가능
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- Step 1 — 컬럼 추가: players.pending_approval
-- =========================================================================
alter table public.players
  add column if not exists pending_approval boolean not null default false;

-- 기존 선수는 모두 승인 완료 상태로 (default=false 가 정확).
-- 새 가입 선수는 RPC 안에서 명시적으로 true 세팅.

create index if not exists idx_players_pending
  on public.players(team_id, pending_approval)
  where pending_approval = true;

-- =========================================================================
-- Step 2 — team_invite_codes 테이블
-- =========================================================================
-- teams 테이블은 현 스키마에 없음 — team_id 는 text 로만 유지 (FK X).
create table if not exists public.team_invite_codes (
  code          text        primary key,
  team_id       text        not null,
  created_by    uuid        not null,                -- auth.uid() of 코치
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  max_uses      integer     not null default 50 check (max_uses > 0),
  used_count    integer     not null default 0,
  revoked       boolean     not null default false,
  note          text
);

alter table public.team_invite_codes enable row level security;

drop policy if exists "invite_codes read by coach" on public.team_invite_codes;
create policy "invite_codes read by coach" on public.team_invite_codes
  for select
  using (public.current_user_is_coach_of(team_id));

drop policy if exists "invite_codes write by coach" on public.team_invite_codes;
create policy "invite_codes write by coach" on public.team_invite_codes
  for all
  using (public.current_user_is_coach_of(team_id))
  with check (public.current_user_is_coach_of(team_id));

-- =========================================================================
-- Step 3 — 코치: 초대 코드 발급
-- =========================================================================
create or replace function public.generate_team_invite_code(
  p_team_id   text,
  p_max_uses  integer default 50,
  p_ttl_hours integer default 168,   -- 기본 7일
  p_note      text    default null
)
returns jsonb
language plpgsql
security invoker
volatile
as $$
declare
  v_code text;
  v_uid  uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if not public.current_user_is_coach_of(p_team_id) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;
  if p_max_uses < 1 or p_max_uses > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid_max_uses');
  end if;
  if p_ttl_hours < 1 or p_ttl_hours > 8760 then
    return jsonb_build_object('ok', false, 'error', 'invalid_ttl_hours');
  end if;

  -- 사람이 읽기 좋은 코드: <TEAM>-<4자리 랜덤>
  v_code := upper(regexp_replace(p_team_id, '[^a-zA-Z0-9]+', '-', 'g'))
            || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  insert into public.team_invite_codes
    (code, team_id, created_by, expires_at, max_uses, note)
  values
    (v_code, p_team_id, v_uid, now() + (p_ttl_hours || ' hours')::interval, p_max_uses, p_note);

  return jsonb_build_object(
    'ok',         true,
    'code',       v_code,
    'team_id',    p_team_id,
    'expires_at', to_char(now() + (p_ttl_hours || ' hours')::interval, 'YYYY-MM-DD"T"HH24:MI:SSOF'),
    'max_uses',   p_max_uses,
    'join_url_hint', '/join.html?code=' || v_code
  );
end;
$$;

grant execute on function public.generate_team_invite_code(text, integer, integer, text)
  to authenticated, service_role;

-- =========================================================================
-- Step 4 — 선수: 자가 가입 (초대 코드 사용) — 2026-12-06 리팩터
-- =========================================================================
-- 선수가 Supabase Auth signUp 완료 후 (auth.uid() 세팅됨) 호출.
-- 입력:
--   p_code         — 초대 코드
--   p_display_name — 한글 이름 (예: "김 민준")  * 공백 허용
--   p_origin_team  — 원 소속팀 (예: "울산HDU18") * GPS CSV teamTag 매칭 키
--   p_age_group    — 소집 연령 (예: "MU16")      * config 저장용
--   p_jersey       — 등번호
--   p_position     — GK/CB/FB/MF/WF/CF
--   p_birthdate    — 생년월일 (optional)
--
-- 처리:
--   - 코드 유효성 체크
--   - 이름 공백 제거 + origin_team 공백 제거 로 player_id 생성:
--     <TEAMPREFIX>-<이름>-<origin_team> (중복 시 -2, -3 suffix)
--   - display_name 저장: "김민준(울산HDU18)" 포맷 (코치가 보기 쉽게)
--   - player_configs.config 에 origin_team, age_group, jersey 저장

-- 기존 시그니처가 다르므로 drop 후 재생성
drop function if exists public.alpha_self_register(text, text, text, integer, text, date);

create or replace function public.alpha_self_register(
  p_code         text,
  p_display_name text,     -- "김 민준"
  p_origin_team  text,     -- "울산HDU18"
  p_age_group    text,     -- "MU16"
  p_jersey       integer,
  p_position     text,
  p_birthdate    date default null
)
returns jsonb
language plpgsql
security definer
volatile
set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_invite      record;
  v_player_id   text;
  v_suffix      integer := 1;
  v_exists      boolean;
  v_name_clean  text;
  v_origin_clean text;
  v_display     text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 이미 가입한 user 인지
  if exists(select 1 from public.team_members where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'already_registered');
  end if;

  -- 코드 검증
  select * into v_invite from public.team_invite_codes where code = upper(p_code);
  if v_invite.code is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_invite.revoked then
    return jsonb_build_object('ok', false, 'error', 'code_revoked');
  end if;
  if v_invite.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'code_expired');
  end if;
  if v_invite.used_count >= v_invite.max_uses then
    return jsonb_build_object('ok', false, 'error', 'code_exhausted');
  end if;

  -- 입력 검증
  if coalesce(trim(p_display_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_display_name');
  end if;
  if coalesce(trim(p_origin_team), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_origin_team');
  end if;
  if coalesce(trim(p_age_group), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_age_group');
  end if;
  if p_jersey is null or p_jersey < 1 or p_jersey > 99 then
    return jsonb_build_object('ok', false, 'error', 'invalid_jersey');
  end if;
  if p_position not in ('GK', 'CB', 'FB', 'MF', 'WF', 'CF') then
    return jsonb_build_object('ok', false, 'error', 'invalid_position');
  end if;

  -- 이름/소속 정규화 (공백·괄호 제거)
  v_name_clean   := regexp_replace(regexp_replace(trim(p_display_name), '[()]', '', 'g'), '\s+', '', 'g');
  v_origin_clean := regexp_replace(regexp_replace(trim(p_origin_team),  '[()]', '', 'g'), '\s+', '', 'g');
  v_display      := v_name_clean || '(' || trim(p_origin_team) || ')';

  -- player_id = <TEAMPREFIX>-<이름>-<원소속>
  v_player_id := upper(regexp_replace(v_invite.team_id, '[^a-zA-Z0-9]+', '', 'g'))
                 || '-' || v_name_clean
                 || '-' || v_origin_clean;
  loop
    select exists(select 1 from public.players where id = v_player_id) into v_exists;
    exit when not v_exists;
    v_suffix := v_suffix + 1;
    v_player_id := upper(regexp_replace(v_invite.team_id, '[^a-zA-Z0-9]+', '', 'g'))
                   || '-' || v_name_clean || '-' || v_origin_clean || '-' || v_suffix;
  end loop;

  -- players insert
  insert into public.players (id, display_name, team_id, position, birthdate, pending_approval)
  values (v_player_id, v_display, v_invite.team_id, p_position, p_birthdate, true);

  insert into public.player_configs (player_id, config)
  values (v_player_id, jsonb_build_object(
    'jersey',             p_jersey,
    'origin_team',        trim(p_origin_team),
    'age_group',          trim(p_age_group),
    'csv_name',           trim(p_display_name),   -- CSV 매칭용 raw 이름
    'self_registered_at', now()
  ))
  on conflict (player_id) do update
    set config = public.player_configs.config || excluded.config;

  -- team_members
  insert into public.team_members (user_id, team_id, role, player_id)
  values (v_uid, v_invite.team_id, 'player', v_player_id);

  -- 코드 사용 수 +1
  update public.team_invite_codes set used_count = used_count + 1 where code = v_invite.code;

  return jsonb_build_object(
    'ok',                true,
    'player_id',         v_player_id,
    'display_name',      v_display,
    'team_id',           v_invite.team_id,
    'origin_team',       trim(p_origin_team),
    'pending_approval',  true,
    'message',           '가입 완료. 코치 승인 대기 중.'
  );
end;
$$;

revoke all on function public.alpha_self_register(text, text, text, text, integer, text, date)
  from public, anon;
grant execute on function public.alpha_self_register(text, text, text, text, integer, text, date)
  to authenticated, service_role;

-- =========================================================================
-- Step 5 — 코치: 승인 대기 선수 목록 조회
-- =========================================================================
create or replace function public.get_pending_players(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
begin
  if not public.current_user_is_coach_of(p_team_id) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select jsonb_build_object(
    'ok',      true,
    'team_id', p_team_id,
    'players', coalesce(jsonb_agg(
      jsonb_build_object(
        'player_id',    p.id,
        'display_name', p.display_name,
        'position',     p.position,
        'birthdate',    to_char(p.birthdate, 'YYYY-MM-DD'),
        'jersey',       pc.config->>'jersey',
        'registered_at', pc.config->>'self_registered_at',
        'user_email',   u.email
      ) order by (pc.config->>'self_registered_at')
    ), '[]'::jsonb)
  ) into v_result
  from public.players p
  left join public.player_configs pc on pc.player_id = p.id
  left join public.team_members tm on tm.player_id = p.id and tm.role = 'player'
  left join auth.users u on u.id = tm.user_id
  where p.team_id = p_team_id and p.pending_approval = true;

  return v_result;
end;
$$;

grant execute on function public.get_pending_players(text) to authenticated, service_role;

-- =========================================================================
-- Step 6 — 코치: 선수 승인 / 거절
-- =========================================================================
create or replace function public.alpha_approve_player(
  p_player_id text,
  p_approve   boolean default true   -- false 면 거절 (삭제)
)
returns jsonb
language plpgsql
security definer
volatile
set search_path = public
as $$
declare
  v_player record;
begin
  select * into v_player from public.players where id = p_player_id;
  if v_player.id is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if not public.current_user_is_coach_of(v_player.team_id) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  if p_approve then
    update public.players set pending_approval = false where id = p_player_id;
    return jsonb_build_object('ok', true, 'action', 'approved', 'player_id', p_player_id);
  else
    -- 거절 — team_members, player_configs, players 전부 삭제 (cascade)
    delete from public.team_members where player_id = p_player_id;
    delete from public.player_configs where player_id = p_player_id;
    delete from public.players where id = p_player_id;
    return jsonb_build_object('ok', true, 'action', 'rejected', 'player_id', p_player_id);
  end if;
end;
$$;

revoke all on function public.alpha_approve_player(text, boolean) from public, anon;
grant execute on function public.alpha_approve_player(text, boolean) to authenticated, service_role;

-- =========================================================================
-- Step 7 — 선수 본인: 자기 승인 상태 조회 (PWA 가 호출)
-- =========================================================================
create or replace function public.get_my_approval_status()
returns jsonb
language plpgsql
security invoker
stable
as $$
declare
  v_player_id text;
  v_pending   boolean;
  v_display   text;
  v_team      text;
begin
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;

  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_player_mapping');
  end if;

  select pending_approval, display_name, team_id
    into v_pending, v_display, v_team
    from public.players
   where id = v_player_id;

  return jsonb_build_object(
    'ok',                true,
    'player_id',         v_player_id,
    'display_name',      v_display,
    'team_id',           v_team,
    'pending_approval',  coalesce(v_pending, false)
  );
end;
$$;

grant execute on function public.get_my_approval_status() to authenticated, service_role;

-- =========================================================================
-- 사용 예
-- =========================================================================
-- 코치 (JWT 로그인 된 코치):
--   select public.generate_team_invite_code('u16-select', 30, 168, 'U16 소집 2026-12');
--   → { code: 'U16-SELECT-A3F8C1', expires_at: ..., join_url_hint: '/join.html?code=...' }
--
-- 선수 (Supabase Auth signup 후):
--   select public.alpha_self_register(
--     'U16-SELECT-A3F8C1',
--     '김민준',
--     'MinjunKim',
--     11,
--     'CF',
--     '2010-03-15'::date
--   );
--   → { ok: true, player_id: 'U16SELECT-MinjunKim', pending_approval: true }
--
-- 코치:
--   select public.get_pending_players('u16-select');
--   select public.alpha_approve_player('U16SELECT-MinjunKim', true);
--
-- 선수 PWA 가 로그인 직후:
--   select public.get_my_approval_status();
