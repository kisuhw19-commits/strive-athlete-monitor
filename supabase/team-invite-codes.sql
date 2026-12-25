-- Strive Athlete Monitor — 팀 초대 코드 (상시 코드 모델)
--
-- 코치가 팀별 코드 1~N개 발급 → 선수 앱 가입 시 "팀 코드" 입력 → team_id 자동 결정.
-- URL 해시 방식 폐기.
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- =========================================================================
-- 1) team_invite_codes 테이블 (기존 테이블 있으면 컬럼 ADD, 없으면 CREATE)
-- =========================================================================
create table if not exists public.team_invite_codes (
  code          text primary key,
  team_id       text not null references public.teams(team_id) on delete cascade,
  created_by    uuid references auth.users(id),
  created_at    timestamptz not null default now()
);

-- 기존 테이블에 신규 컬럼 ADD (중복 add 방지 if not exists)
alter table public.team_invite_codes add column if not exists label text;
alter table public.team_invite_codes add column if not exists expires_at timestamptz;
alter table public.team_invite_codes add column if not exists max_uses int;
alter table public.team_invite_codes add column if not exists uses_count int not null default 0;
alter table public.team_invite_codes add column if not exists is_active boolean not null default true;
-- 옛 테이블(self-register.sql)의 필수 조건 해제: 기한·횟수 없는 코드와 코치 코드를 발급할 수 있게
alter table public.team_invite_codes alter column expires_at drop not null;
alter table public.team_invite_codes alter column max_uses   drop not null;

create index if not exists team_invite_codes_team_idx on public.team_invite_codes(team_id);
create index if not exists team_invite_codes_active_idx on public.team_invite_codes(is_active) where is_active = true;

-- RLS: service_role bypass, 코치/선수 각자 역할로 접근
alter table public.team_invite_codes enable row level security;

-- 코드 목록은 공개하지 않는다. 가입 전 확인은 resolve_invite_code(선수) / resolve_coach_code(코치) 만 쓴다.
drop policy if exists "invite_codes_public_lookup" on public.team_invite_codes;

-- 코치 본인이 발급한 코드만 수정/삭제
drop policy if exists "invite_codes_coach_write" on public.team_invite_codes;
create policy "invite_codes_coach_write"
  on public.team_invite_codes
  for all to authenticated
  using (
    exists(
      select 1 from public.team_members tm
       where tm.user_id = auth.uid()
         and tm.team_id = team_invite_codes.team_id
         and tm.role = 'coach'
    )
  )
  with check (
    exists(
      select 1 from public.team_members tm
       where tm.user_id = auth.uid()
         and tm.team_id = team_invite_codes.team_id
         and tm.role = 'coach'
    )
  );

-- =========================================================================
-- 2) coach_issue_invite_code — 코치가 코드 발급
-- =========================================================================
drop function if exists public.coach_issue_invite_code(text, text, text, timestamptz, int);

create function public.coach_issue_invite_code(
  p_team_id    text,
  p_code       text default null,       -- null 이면 자동 생성 (TEAM-XXXX)
  p_label      text default null,
  p_expires_at timestamptz default null,
  p_max_uses   int default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := p_code;
  v_rand text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;
  if not exists(
    select 1 from public.team_members
     where user_id = v_uid and team_id = p_team_id and role = 'coach'
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_coach_for_team');
  end if;

  if v_code is null then
    -- 자동 생성: TEAM-XXXX (대문자 영문+숫자 4자)
    v_rand := upper(substr(md5(gen_random_uuid()::text), 1, 4));
    v_code := upper(p_team_id) || '-' || v_rand;
  else
    v_code := upper(trim(v_code));
  end if;

  insert into public.team_invite_codes (code, team_id, label, created_by, expires_at, max_uses)
  values (v_code, p_team_id, p_label, v_uid, p_expires_at, p_max_uses);

  return jsonb_build_object('ok', true, 'code', v_code, 'team_id', p_team_id);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'code_already_exists', 'code', v_code);
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error', 'message', SQLERRM, 'sqlstate', SQLSTATE);
end;
$$;

revoke all on function public.coach_issue_invite_code(text, text, text, timestamptz, int) from public, anon;
grant execute on function public.coach_issue_invite_code(text, text, text, timestamptz, int)
  to authenticated, service_role;

-- =========================================================================
-- 3) resolve_invite_code — 선수 가입 전 코드 → team_id 확인
-- =========================================================================
drop function if exists public.resolve_invite_code(text);

create function public.resolve_invite_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_row record;
  v_team record;
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'error', 'empty_code');
  end if;

  -- security definer 이므로 RLS bypass. 명시적으로 함수 owner 권한으로 조회.
  select code, team_id, is_active, expires_at, uses_count, max_uses, coalesce(role, 'player') as role
    into v_row
    from public.team_invite_codes
   where upper(code) = v_code
     and coalesce(is_active, true) = true;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_code', 'debug_code', v_code);
  end if;
  -- 선수 가입 흐름에서 코치 코드 입력 차단 (코치 코드는 /join-coach.html 에서만 사용)
  if v_row.role != 'player' then
    return jsonb_build_object('ok', false, 'error', 'coach_code_not_allowed');
  end if;

  if v_row.expires_at is not null and v_row.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'expired_code');
  end if;

  if v_row.max_uses is not null and v_row.uses_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'code_exhausted');
  end if;

  select team_id, team_name, is_personal, brand_name, logo_url, primary_color, theme
    into v_team
    from public.teams where team_id = v_row.team_id;

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'team_id', v_row.team_id,
    'team_name', v_team.team_name,
    'is_personal', coalesce(v_team.is_personal, false),
    'brand_name', v_team.brand_name,
    'logo_url', v_team.logo_url,
    'primary_color', v_team.primary_color, 'theme', v_team.theme - 'bg_image_url',
    'age_group', case when coalesce(v_team.is_personal, false) then '개인' else upper(v_row.team_id) end
  );
end;
$$;

revoke all on function public.resolve_invite_code(text) from public;
grant execute on function public.resolve_invite_code(text) to anon, authenticated, service_role;

-- =========================================================================
-- 4) consume_invite_code — 가입 완료 시 uses_count++
--    (alpha_self_register 가 내부에서 호출)
-- =========================================================================
drop function if exists public.consume_invite_code(text);

create function public.consume_invite_code(p_code text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.team_invite_codes
     set uses_count = uses_count + 1
   where code = upper(trim(p_code));
$$;
revoke all on function public.consume_invite_code(text) from public, anon;
grant execute on function public.consume_invite_code(text) to authenticated, service_role;

-- =========================================================================
-- 5) coach_list_invite_codes — 코치가 발급한 코드 리스트
-- =========================================================================
drop function if exists public.coach_list_invite_codes();

create function public.coach_list_invite_codes()
returns jsonb
language plpgsql
security invoker
set search_path = public
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select jsonb_build_object(
    'ok', true,
    'codes', coalesce(jsonb_agg(
      jsonb_build_object(
        'code', c.code,
        'team_id', c.team_id,
        'label', c.label,
        'expires_at', c.expires_at,
        'max_uses', c.max_uses,
        'uses_count', c.uses_count,
        'is_active', c.is_active,
        'created_at', c.created_at
      ) order by c.created_at desc
    ), '[]'::jsonb)
  ) into v_result
  from public.team_invite_codes c
  where exists(
    select 1 from public.team_members tm
     where tm.user_id = v_uid and tm.team_id = c.team_id and tm.role = 'coach'
  );

  return v_result;
end;
$$;

revoke all on function public.coach_list_invite_codes() from public, anon;
grant execute on function public.coach_list_invite_codes()
  to authenticated, service_role;

-- =========================================================================
-- 6) coach_toggle_invite_code — 활성/비활성
-- =========================================================================
drop function if exists public.coach_toggle_invite_code(text, boolean);

create function public.coach_toggle_invite_code(p_code text, p_is_active boolean)
returns jsonb
language plpgsql
security invoker
set search_path = public
volatile
as $$
begin
  update public.team_invite_codes
     set is_active = p_is_active
   where code = upper(trim(p_code));
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.coach_toggle_invite_code(text, boolean) from public, anon;
grant execute on function public.coach_toggle_invite_code(text, boolean)
  to authenticated, service_role;

-- =========================================================================
-- 7) 초기 시드 — MU16, personal 각각 상시 코드 1개 자동 발급
-- =========================================================================
--  상시 코드는 수동으로 Dashboard SQL 에서 아래 실행:
--
--  -- 예시: MU16-2026, PERSONAL-2026 (expires_at=null, max_uses=null 무제한)
--  select public.coach_issue_invite_code('mu16', 'MU16-2026', 'U16 소집 상시', null, null);
--  select public.coach_issue_invite_code('personal', 'PERSONAL-2026', '개인 선수 상시', null, null);
