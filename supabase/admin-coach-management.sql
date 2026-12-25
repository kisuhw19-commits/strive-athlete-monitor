-- Strive Athlete Monitor — 관리자 통합 운영 (신규 구단 추가 + 코치 가입/승인)
--
-- 코드 모델:
--   team_invite_codes.role = 'player' (기본) or 'coach'
--     player 코드 → 선수 가입 (기존)
--     coach  코드 → 코치 가입 (승인 대기 → 관리자 승인)
--
-- 관리자 = kisuhw19@gmail.com (하드코딩)
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- =========================================================================
-- 1) 공통: 관리자 체크
-- =========================================================================
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
as $$
  select exists(
    select 1 from auth.users
    where id = auth.uid() and lower(email) = 'kisuhw19@gmail.com'
  );
$$;
grant execute on function public.is_admin() to authenticated, service_role;

-- =========================================================================
-- 2) team_invite_codes 확장
-- =========================================================================
alter table public.team_invite_codes add column if not exists role text not null default 'player';
-- constraint 중복 방지 (이미 있으면 skip)
do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'team_invite_codes_role_chk'
  ) then
    alter table public.team_invite_codes add constraint team_invite_codes_role_chk
      check (role in ('player', 'coach')) not valid;
  end if;
end $$;

-- =========================================================================
-- 3) coach_users (승인 대기 코치 추적용 보조 테이블)
--    이미 team_members 에 coach role 로 들어가지만 "승인 대기" 상태 표시 필요
-- =========================================================================
create table if not exists public.coach_members_pending (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  team_id      text not null references public.teams(team_id) on delete cascade,
  display_name text,
  requested_at timestamptz not null default now(),
  approved_at  timestamptz,
  approved_by  uuid references auth.users(id)
);
-- 직접 조회 금지. 모든 접근은 아래 security definer 함수로만 한다.
alter table public.coach_members_pending enable row level security;
revoke all on table public.coach_members_pending from public, anon, authenticated;

-- 코치 가입 화면의 코드 확인 (로그인 전). 코드를 아는 사람에게 구단 이름만 알려준다.
create or replace function public.resolve_coach_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_row  record;
  v_team record;
begin
  select code, team_id, role, expires_at, max_uses, uses_count into v_row
    from public.team_invite_codes
   where upper(code) = upper(trim(coalesce(p_code, ''))) and is_active = true;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_row.role <> 'coach' then
    return jsonb_build_object('ok', false, 'error', 'not_coach_code');
  end if;
  if v_row.expires_at is not null and v_row.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'expired_code');
  end if;
  if v_row.max_uses is not null and v_row.uses_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'code_exhausted');
  end if;
  select team_name, brand_name into v_team from public.teams where team_id = v_row.team_id;
  return jsonb_build_object('ok', true, 'code', v_row.code, 'team_id', v_row.team_id,
    'team_name', v_team.team_name, 'brand_name', v_team.brand_name);
end;
$$;
revoke all on function public.resolve_coach_code(text) from public;
grant execute on function public.resolve_coach_code(text) to anon, authenticated, service_role;

-- =========================================================================
-- 4) coach_self_register — 코치 자가가입 (가입 코드 검증 + pending 저장)
-- =========================================================================
drop function if exists public.coach_self_register(text, text);
drop function if exists public.coach_self_register(text, text, text);

create function public.coach_self_register(
  p_code         text,
  p_display_name text,
  p_staff_role   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 역할은 신청일 뿐이다. 관리자가 확인하고 승인해야 권한이 생긴다
  if public.staff_role_to_role(p_staff_role) is null then
    return jsonb_build_object('ok', false, 'error', 'staff_role_required');
  end if;

  select * into v_row
    from public.team_invite_codes
   where upper(code) = upper(trim(p_code)) and is_active = true;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;
  if v_row.role != 'coach' then
    return jsonb_build_object('ok', false, 'error', 'not_coach_code');
  end if;
  if v_row.expires_at is not null and v_row.expires_at < now() then
    return jsonb_build_object('ok', false, 'error', 'expired_code');
  end if;
  if v_row.max_uses is not null and v_row.uses_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'code_exhausted');
  end if;

  -- 승인 대기 큐에 추가
  insert into public.coach_members_pending (user_id, team_id, display_name, staff_role)
  values (v_uid, v_row.team_id, p_display_name, p_staff_role)
  on conflict (user_id) do update set team_id = excluded.team_id, display_name = excluded.display_name,
    staff_role = excluded.staff_role, requested_at = now(), approved_at = null, approved_by = null;

  -- 코드 사용 횟수 증가
  update public.team_invite_codes
     set uses_count = uses_count + 1
   where code = v_row.code;

  return jsonb_build_object('ok', true, 'team_id', v_row.team_id);
end;
$$;
revoke all on function public.coach_self_register(text, text, text) from public, anon;
grant execute on function public.coach_self_register(text, text, text) to authenticated;

-- =========================================================================
-- 5) admin_list_pending_coaches — 관리자용 승인 대기 목록
-- =========================================================================
drop function if exists public.admin_list_pending_coaches();

create function public.admin_list_pending_coaches()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare v_result jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select jsonb_build_object(
    'ok', true,
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'user_id', p.user_id,
        'email', u.email,
        'display_name', p.display_name,
        'staff_role', p.staff_role,
        'team_id', p.team_id,
        'team_name', t.team_name,
        'requested_at', p.requested_at
      ) order by p.requested_at desc
    ), '[]'::jsonb)
  ) into v_result
  from public.coach_members_pending p
  join auth.users u on u.id = p.user_id
  left join public.teams t on t.team_id = p.team_id
  where p.approved_at is null;

  return v_result;
end;
$$;
grant execute on function public.admin_list_pending_coaches() to authenticated;

-- =========================================================================
-- 6) admin_approve_coach — 승인 → team_members 에 coach role 추가
-- =========================================================================
drop function if exists public.admin_approve_coach(uuid, boolean);
drop function if exists public.admin_approve_coach(uuid, boolean, text);

-- p_staff_role: 관리자가 확인한 역할. 비우면 신청한 역할
create function public.admin_approve_coach(p_user_id uuid, p_approve boolean default true, p_staff_role text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare v_team text; v_role text;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select team_id, coalesce(p_staff_role, staff_role) into v_team, v_role
    from public.coach_members_pending where user_id = p_user_id and approved_at is null;
  if v_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_pending');
  end if;

  if p_approve then
    if public.staff_role_to_role(v_role) is null then
      return jsonb_build_object('ok', false, 'error', 'staff_role_required');
    end if;
    perform public.set_staff_member(p_user_id, v_team, v_role);
    update public.coach_members_pending
       set approved_at = now(), approved_by = auth.uid()
     where user_id = p_user_id;
    return jsonb_build_object('ok', true, 'approved', true, 'team_id', v_team, 'staff_role', v_role);
  else
    delete from public.coach_members_pending where user_id = p_user_id;
    return jsonb_build_object('ok', true, 'approved', false);
  end if;
end;
$$;
revoke all on function public.admin_approve_coach(uuid, boolean, text) from public, anon;
grant execute on function public.admin_approve_coach(uuid, boolean, text) to authenticated;

-- 스태프 1명의 역할을 정한다. role 이 기본 키라 옛 줄을 지우고 새 줄을 넣는다. 관리자 함수 안에서만 부른다
create or replace function public.set_staff_member(p_user_id uuid, p_team_id text, p_staff_role text)
returns void language plpgsql security definer set search_path = public volatile as $$
begin
  delete from public.team_members
   where user_id = p_user_id and team_id = p_team_id
     and (role in ('coach', 'official') or (role = 'medical' and player_id is null));
  insert into public.team_members (user_id, team_id, role, staff_role)
  values (p_user_id, p_team_id, public.staff_role_to_role(p_staff_role), p_staff_role);
end;
$$;
revoke all on function public.set_staff_member(uuid, text, text) from public, anon, authenticated;

-- 6b) admin_set_staff_role — 승인된 스태프의 역할 변경 (관리자)
create or replace function public.admin_set_staff_role(p_user_id uuid, p_team_id text, p_staff_role text)
returns jsonb language plpgsql security definer set search_path = public volatile as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if public.staff_role_to_role(p_staff_role) is null then
    return jsonb_build_object('ok', false, 'error', 'staff_role_required');
  end if;
  if not exists (select 1 from public.team_members where user_id = p_user_id and team_id = p_team_id
                  and (role in ('coach', 'official') or (role = 'medical' and player_id is null))) then
    return jsonb_build_object('ok', false, 'error', 'not_staff');
  end if;
  perform public.set_staff_member(p_user_id, p_team_id, p_staff_role);
  return jsonb_build_object('ok', true, 'staff_role', p_staff_role);
end;
$$;
revoke all on function public.admin_set_staff_role(uuid, text, text) from public, anon;
grant execute on function public.admin_set_staff_role(uuid, text, text) to authenticated;

-- =========================================================================
-- 7) admin_list_teams — 전체 구단 리스트 (운영 상태 포함)
-- =========================================================================
drop function if exists public.admin_list_teams();

create function public.admin_list_teams()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare v_result jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select jsonb_build_object(
    'ok', true,
    'teams', coalesce(jsonb_agg(
      jsonb_build_object(
        'team_id', t.team_id,
        'team_name', t.team_name,
        'is_personal', coalesce(t.is_personal, false),
        'brand_name', t.brand_name,
        'logo_url', t.logo_url,
        'primary_color', t.primary_color,
        'player_count', (
          select count(*) from public.players p
           where p.team_id = t.team_id and coalesce(p.pending_approval, false) = false
        ),
        'coach_count', (
          select count(*) from public.team_members tm
           where tm.team_id = t.team_id and (tm.role in ('coach', 'official') or (tm.role = 'medical' and tm.player_id is null))
        ),
        'player_code_count', (
          select count(*) from public.team_invite_codes c
           where c.team_id = t.team_id and c.is_active = true and coalesce(c.role, 'player') = 'player'
        ),
        'coach_code_count', (
          select count(*) from public.team_invite_codes c
           where c.team_id = t.team_id and c.is_active = true and c.role = 'coach'
        )
      ) order by t.is_personal, t.team_id
    ), '[]'::jsonb)
  ) into v_result
  from public.teams t;

  return v_result;
end;
$$;
grant execute on function public.admin_list_teams() to authenticated;

-- =========================================================================
-- 8) admin_create_team — 신규 구단 추가
-- =========================================================================
drop function if exists public.admin_create_team(text, text, text, text, text, boolean);
drop function if exists public.admin_create_team(text, text, text, text, text, text, text, boolean);
drop function if exists public.admin_create_team(text, text, text, text, text, text, text, jsonb, boolean);

create function public.admin_create_team(
  p_team_id          text,
  p_team_name        text,
  p_brand_name       text default null,
  p_logo_url         text default null,
  p_primary_color    text default null,
  p_background_color text default null,
  p_topbar_color     text default null,
  p_theme            jsonb default null,
  p_is_personal      boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  insert into public.teams (team_id, team_name, is_personal, brand_name, logo_url, primary_color, background_color, topbar_color, theme)
  values (lower(trim(p_team_id)), p_team_name, coalesce(p_is_personal, false),
          nullif(trim(coalesce(p_brand_name, '')), ''),
          nullif(trim(coalesce(p_logo_url, '')), ''),
          nullif(trim(coalesce(p_primary_color, '')), ''),
          nullif(trim(coalesce(p_background_color, '')), ''),
          nullif(trim(coalesce(p_topbar_color, '')), ''),
          p_theme)
  on conflict (team_id) do update set
    team_name        = excluded.team_name,
    brand_name       = coalesce(excluded.brand_name, teams.brand_name),
    logo_url         = coalesce(excluded.logo_url, teams.logo_url),
    primary_color    = coalesce(excluded.primary_color, teams.primary_color),
    background_color = coalesce(excluded.background_color, teams.background_color),
    topbar_color     = coalesce(excluded.topbar_color, teams.topbar_color),
    theme            = coalesce(excluded.theme, teams.theme);

  -- 관리자(kisuhw19)를 자동으로 team coach 로 등록 — 모든 RPC team_members 체크 자동 통과
  insert into public.team_members (user_id, team_id, role, staff_role)
  select u.id, lower(trim(p_team_id)), 'coach', 'physical_coach'
    from auth.users u where lower(u.email) = 'kisuhw19@gmail.com'
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'team_id', lower(trim(p_team_id)));
exception
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error', 'message', SQLERRM);
end;
$$;
grant execute on function public.admin_create_team(text, text, text, text, text, text, text, jsonb, boolean) to authenticated;

-- =========================================================================
-- 9) admin_issue_coach_code — 코치 초대 코드 발급
-- =========================================================================
drop function if exists public.admin_issue_coach_code(text, text, text, int);

create function public.admin_issue_coach_code(
  p_team_id  text,
  p_code     text default null,
  p_label    text default null,
  p_max_uses int  default 3
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := p_code;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if v_code is null then
    v_code := 'COACH-' || upper(p_team_id) || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 4));
  else
    v_code := upper(trim(v_code));
  end if;

  insert into public.team_invite_codes (code, team_id, label, created_by, is_active, max_uses, role)
  values (v_code, p_team_id, coalesce(p_label, '코치 초대'), v_uid, true, p_max_uses, 'coach');

  return jsonb_build_object('ok', true, 'code', v_code);
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'code_already_exists', 'code', v_code);
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error', 'message', SQLERRM);
end;
$$;
grant execute on function public.admin_issue_coach_code(text, text, text, int) to authenticated;

-- =========================================================================
-- 9b) my_coach_status — 로그인한 사용자의 코치 승인 상태 조회
--     반환: { status: 'approved' | 'pending' | 'none', team_id, team_name }
-- =========================================================================
drop function if exists public.my_coach_status();

create function public.my_coach_status()
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_team text;
  v_role text;
  v_team_name text;
  v_brand text;
  v_email text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 0) 관리자 (kisuhw19@gmail.com) 는 자동 approved (전체 팀 접근)
  select u.email into v_email from auth.users u where u.id = v_uid;
  if lower(coalesce(v_email, '')) = 'kisuhw19@gmail.com' then
    return jsonb_build_object('ok', true, 'status', 'approved', 'is_admin', true);
  end if;

  -- 1) 이미 승인된 스태프 (코치·감독·피지컬 코치·의무 트레이너·구단 관계자)
  select tm.team_id, coalesce(tm.staff_role, tm.role) into v_team, v_role
    from public.team_members tm
   where tm.user_id = v_uid and (tm.role in ('coach', 'official') or (tm.role = 'medical' and tm.player_id is null))
   order by case tm.role when 'coach' then 0 else 1 end
   limit 1;
  if v_team is not null then
    select team_name, brand_name into v_team_name, v_brand
      from public.teams where team_id = v_team;
    return jsonb_build_object(
      'ok', true, 'status', 'approved', 'staff_role', v_role,
      'team_id', v_team, 'team_name', v_team_name, 'brand_name', v_brand
    );
  end if;

  -- 2) 승인 대기 중
  select p.team_id, p.staff_role into v_team, v_role
    from public.coach_members_pending p
   where p.user_id = v_uid and p.approved_at is null;
  if v_team is not null then
    select team_name, brand_name into v_team_name, v_brand
      from public.teams where team_id = v_team;
    return jsonb_build_object(
      'ok', true, 'status', 'pending', 'staff_role', v_role,
      'team_id', v_team, 'team_name', v_team_name, 'brand_name', v_brand
    );
  end if;

  -- 3) 코치 아님
  return jsonb_build_object('ok', true, 'status', 'none');
end;
$$;

grant execute on function public.my_coach_status() to authenticated;
alter function public.my_coach_status() owner to postgres;

-- =========================================================================
-- 10) admin_delete_team — 구단 완전 삭제 (연쇄 정리)
-- =========================================================================
drop function if exists public.admin_delete_team(text);
create function public.admin_delete_team(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
volatile
as $$
declare
  v_team_id   text;
  v_players   text[];
  v_users     uuid[];
  v_uid       uuid;
  v_n_players int;
  v_accounts  int := 0;
  v_kept      int := 0;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select team_id into v_team_id from public.teams where lower(team_id) = lower(trim(p_team_id));
  if v_team_id is null then
    return jsonb_build_object('ok', false, 'error', 'team_not_found', 'message', '해당 구단이 없습니다');
  end if;
  if v_team_id in ('mu16', 'personal') then
    return jsonb_build_object('ok', false, 'error', 'protected_team',
      'message', 'MU16/personal 은 삭제 불가');
  end if;

  select coalesce(array_agg(id), '{}') into v_players from public.players where team_id = v_team_id;
  v_n_players := cardinality(v_players);
  select coalesce(array_agg(distinct uid), '{}') into v_users from (
    select user_id as uid from public.team_members          where team_id = v_team_id
    union select user_id from public.coach_members_pending   where team_id = v_team_id
  ) u;

  delete from public.device_tokens         where player_id = any(v_players);
  delete from public.ai_query_log          where player_id = any(v_players);
  delete from public.gps_raw_uploads       where team_id = v_team_id or matched_player_id = any(v_players);
  delete from public.training_plan         where team_id = v_team_id or player_id = any(v_players);
  delete from public.match_schedule        where team_id = v_team_id;
  delete from public.team_invite_codes     where team_id = v_team_id;
  delete from public.team_members          where team_id = v_team_id;
  delete from public.coach_members_pending where team_id = v_team_id;
  delete from public.players               where team_id = v_team_id;   -- daily_inputs, daily_reports 등은 cascade
  delete from public.teams                 where team_id = v_team_id;

  -- 이 구단에만 속했던 로그인 계정 삭제. 관리자와 다른 팀 소속 계정은 남긴다.
  foreach v_uid in array v_users loop
    if v_uid = auth.uid()
       or exists(select 1 from auth.users where id = v_uid and lower(email) = 'kisuhw19@gmail.com')
       or exists(select 1 from public.team_members where user_id = v_uid)
       or exists(select 1 from public.coach_members_pending where user_id = v_uid) then
      continue;
    end if;
    begin
      delete from public.device_tokens where user_id = v_uid;
      delete from auth.users where id = v_uid;
      v_accounts := v_accounts + 1;
    exception when others then
      v_kept := v_kept + 1;   -- 다른 기록이 참조 중인 계정은 남기고 개수를 알린다
    end;
  end loop;

  return jsonb_build_object('ok', true, 'team_id', v_team_id, 'deleted_players', v_n_players,
    'deleted_accounts', v_accounts, 'kept_accounts', v_kept);
end;
$$;

revoke all on function public.admin_delete_team(text) from public, anon;
grant execute on function public.admin_delete_team(text) to authenticated, service_role;

-- =========================================================================
-- 10b) admin_team_detail — 구단 상세 (코치 + 선수 전체)
-- =========================================================================
drop function if exists public.admin_team_detail(text);

create function public.admin_team_detail(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare v_result jsonb;
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select jsonb_build_object(
    'ok', true,
    'team', (
      select jsonb_build_object(
        'team_id', t.team_id,
        'team_name', t.team_name,
        'is_personal', coalesce(t.is_personal, false),
        'brand_name', t.brand_name,
        'logo_url', t.logo_url,
        'primary_color', t.primary_color,
        'background_color', t.background_color,
        'topbar_color', t.topbar_color,
        'theme', t.theme
      )
      from public.teams t where t.team_id = p_team_id
    ),
    'coaches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', tm.user_id,
        'email', u.email,
        'staff_role', coalesce(tm.staff_role, tm.role),
        'display_name', (select cp.display_name from public.coach_members_pending cp where cp.user_id = tm.user_id and cp.team_id = tm.team_id),
        'added_at', tm.created_at
      ) order by tm.created_at)
      from public.team_members tm
      join auth.users u on u.id = tm.user_id
      where tm.team_id = p_team_id and (tm.role in ('coach', 'official') or (tm.role = 'medical' and tm.player_id is null))
    ), '[]'::jsonb),
    'pending_coaches', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', p.user_id,
        'email', u.email,
        'display_name', p.display_name,
        'staff_role', p.staff_role,
        'requested_at', p.requested_at
      ) order by p.requested_at)
      from public.coach_members_pending p
      join auth.users u on u.id = p.user_id
      where p.team_id = p_team_id and p.approved_at is null
    ), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'player_id', p.id,
        'display_name', p.display_name,
        'position', p.position,
        'birthdate', p.birthdate,
        'pending', coalesce(p.pending_approval, false),
        'jersey', pc.config->>'jersey',
        'origin_team', pc.config->>'origin_team',
        'user_email', u.email
      ) order by coalesce(p.pending_approval, false) desc, p.display_name)
      from public.players p
      left join public.player_configs pc on pc.player_id = p.id
      left join public.team_members tm on tm.player_id = p.id and tm.role = 'player'
      left join auth.users u on u.id = tm.user_id
      where p.team_id = p_team_id
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
grant execute on function public.admin_team_detail(text) to authenticated;
alter function public.admin_team_detail(text) owner to postgres;

-- =========================================================================
-- 10c) admin_update_team — 구단 정보 수정
-- =========================================================================
drop function if exists public.admin_update_team(text, text, text, text, text);
drop function if exists public.admin_update_team(text, text, text, text, text, text, text);
drop function if exists public.admin_update_team(text, text, text, text, text, text, text, jsonb);

create function public.admin_update_team(
  p_team_id          text,
  p_team_name        text default null,
  p_brand_name       text default null,
  p_logo_url         text default null,
  p_primary_color    text default null,
  p_background_color text default null,
  p_topbar_color     text default null,
  p_theme            jsonb default null
)
returns jsonb
language plpgsql security definer set search_path = public volatile
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  update public.teams
     set team_name        = coalesce(nullif(trim(p_team_name), ''), team_name),
         brand_name       = coalesce(nullif(trim(p_brand_name), ''), brand_name),
         logo_url         = coalesce(nullif(trim(p_logo_url), ''), logo_url),
         primary_color    = coalesce(nullif(trim(p_primary_color), ''), primary_color),
         background_color = coalesce(nullif(trim(p_background_color), ''), background_color),
         topbar_color     = coalesce(nullif(trim(p_topbar_color), ''), topbar_color),
         theme            = coalesce(p_theme, theme)
   where team_id = p_team_id;
  return jsonb_build_object('ok', true, 'team_id', p_team_id);
end;
$$;
grant execute on function public.admin_update_team(text, text, text, text, text, text, text, jsonb) to authenticated;
alter function public.admin_update_team(text, text, text, text, text, text, text, jsonb) owner to postgres;

-- =========================================================================
-- 10d) admin_remove_coach — 코치 제거 (팀에서 분리, 계정은 유지)
-- =========================================================================
drop function if exists public.admin_remove_coach(uuid, text);

create function public.admin_remove_coach(p_user_id uuid, p_team_id text)
returns jsonb
language plpgsql security definer set search_path = public volatile
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  delete from public.team_members
   where user_id = p_user_id and team_id = p_team_id
     and (role in ('coach', 'official') or (role = 'medical' and player_id is null));
  delete from public.coach_members_pending
   where user_id = p_user_id and team_id = p_team_id;
  return jsonb_build_object('ok', true);
end;
$$;
grant execute on function public.admin_remove_coach(uuid, text) to authenticated;
alter function public.admin_remove_coach(uuid, text) owner to postgres;

-- =========================================================================
-- 10e) admin_delete_player — 선수 완전 삭제 (player + daily_inputs 등 cascade)
-- =========================================================================
drop function if exists public.admin_delete_player(text);

create function public.admin_delete_player(p_player_id text)
returns jsonb
language plpgsql security definer set search_path = public volatile
as $$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  delete from public.team_members    where player_id = p_player_id;
  delete from public.player_configs  where player_id = p_player_id;
  delete from public.players         where id = p_player_id;  -- cascade로 daily_inputs 등
  return jsonb_build_object('ok', true, 'player_id', p_player_id);
end;
$$;
grant execute on function public.admin_delete_player(text) to authenticated;
alter function public.admin_delete_player(text) owner to postgres;

-- =========================================================================
-- 11) 함수 owner → postgres (RLS bypass)
-- =========================================================================
alter function public.is_admin()                                           owner to postgres;
alter function public.coach_self_register(text, text, text)                owner to postgres;
alter function public.admin_list_pending_coaches()                         owner to postgres;
alter function public.admin_approve_coach(uuid, boolean, text)             owner to postgres;
alter function public.admin_list_teams()                                   owner to postgres;
alter function public.admin_create_team(text, text, text, text, text, text, text, jsonb, boolean) owner to postgres;
alter function public.admin_issue_coach_code(text, text, text, int)        owner to postgres;
alter function public.admin_delete_team(text)                              owner to postgres;
