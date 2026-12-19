-- Strive Athlete Monitor — 선수 관리 RPC (코치 전용)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
-- 전체 선수 조회 + 정보 수정 + 활성/비활성 토글.
-- 승인 (alpha_approve_player) · 삭제 (coach_delete_player) 는 기존 RPC 재사용.

-- =========================================================================
-- 1) 팀 전체 선수 조회 (승인·대기·활성·비활성 포함 모두)
-- =========================================================================
drop function if exists public.get_team_players_full(text);

create function public.get_team_players_full(p_team_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare
  v_uid       uuid := auth.uid();
  v_is_coach  boolean;
  v_result    jsonb;
begin
  -- 권한: p_team_id 지정 시 해당 팀 coach / 미지정(null) 시 아무 팀이든 coach 면 전체 조회
  if p_team_id is null then
    select exists(
      select 1 from public.team_members
       where user_id = v_uid and role = 'coach'
    ) into v_is_coach;
  else
    select exists(
      select 1 from public.team_members
       where user_id = v_uid and team_id = p_team_id and role = 'coach'
    ) into v_is_coach;
  end if;

  if not v_is_coach and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select jsonb_build_object(
    'ok',      true,
    'team_id', p_team_id,
    'players', coalesce(jsonb_agg(
      jsonb_build_object(
        'player_id',    p.id,
        'display_name', p.display_name,
        'team_id',      p.team_id,
        'position',     p.position,
        'birthdate',    to_char(p.birthdate, 'YYYY-MM-DD'),
        'pending',      coalesce(p.pending_approval, false),
        'is_active',    coalesce((pc.config->>'is_active')::boolean, true),
        'jersey',       pc.config->>'jersey',
        'origin_team',  pc.config->>'origin_team',
        'name_english', pc.config->>'name_english',
        'user_email',   u.email,
        'registered_at', pc.config->>'self_registered_at'
      ) order by coalesce(p.pending_approval, false) desc, p.team_id, p.display_name
    ), '[]'::jsonb)
  ) into v_result
  from public.players p
  left join public.player_configs pc on pc.player_id = p.id
  left join public.team_members tm on tm.player_id = p.id and tm.role = 'player'
  left join auth.users u on u.id = tm.user_id
  where (p_team_id is null or p.team_id = p_team_id);

  return v_result;
end;
$$;

revoke all on function public.get_team_players_full(text) from public, anon;
grant execute on function public.get_team_players_full(text) to authenticated, service_role;

-- =========================================================================
-- 2) 선수 정보 수정 (display_name, jersey, position, origin_team)
--    null 전달 시 해당 필드 변경 X
-- =========================================================================
drop function if exists public.coach_update_player(text, text, text, text, text);

create function public.coach_update_player(
  p_player_id    text,
  p_display_name text default null,
  p_jersey       text default null,
  p_position     text default null,
  p_origin_team  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid         uuid := auth.uid();
  v_coach_team  text;
  v_player_team text;
  v_config      jsonb;
begin
  select team_id into v_player_team from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  -- 코치 체크: 해당 player.team_id 에 대해 coach 역할이 있어야 함 (여러 팀 관리 지원)
  if not exists(
    select 1 from public.team_members
     where user_id = v_uid and role = 'coach' and team_id = v_player_team
  ) and coalesce(auth.role() = 'service_role', false) = false then
    return jsonb_build_object('ok', false, 'error', 'not_coach_for_team');
  end if;

  if p_display_name is not null and trim(p_display_name) <> '' then
    update public.players set display_name = trim(p_display_name) where id = p_player_id;
  end if;
  if p_position is not null and trim(p_position) <> '' then
    update public.players set position = trim(p_position) where id = p_player_id;
  end if;

  -- jersey, origin_team 은 player_configs.config
  select coalesce(config, '{}'::jsonb) into v_config
    from public.player_configs where player_id = p_player_id;

  if p_jersey is not null then
    v_config := v_config || jsonb_build_object('jersey', trim(p_jersey));
  end if;
  if p_origin_team is not null and trim(p_origin_team) <> '' then
    v_config := v_config || jsonb_build_object('origin_team', trim(p_origin_team));
  end if;

  insert into public.player_configs (player_id, config)
    values (p_player_id, v_config)
    on conflict (player_id) do update set config = excluded.config;

  return jsonb_build_object(
    'ok',        true,
    'player_id', p_player_id
  );
end;
$$;

revoke all on function public.coach_update_player(text, text, text, text, text) from public, anon;
grant execute on function public.coach_update_player(text, text, text, text, text)
  to authenticated, service_role;

-- =========================================================================
-- 2b) 선수 소속팀(team_id) 변경
--     자가가입 시 잘못 선택한 team (예: 개인인데 MU18 로 가입) 수정용
--     players.team_id + team_members.team_id 동시 업데이트
--     players.id 는 유지 (FK 체인이 player_id 로 묶여 있어 cascade 안전성)
-- =========================================================================
drop function if exists public.coach_change_player_team(text, text);

create function public.coach_change_player_team(
  p_player_id   text,
  p_new_team_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid       uuid := auth.uid();
  v_is_coach  boolean;
  v_exists    boolean;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 코치 체크 (아무 팀이든 coach 면 허용)
  select exists(
    select 1 from public.team_members
    where user_id = v_uid and role = 'coach'
  ) or coalesce(auth.role() = 'service_role', false)
  into v_is_coach;

  if not v_is_coach then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  -- player 존재 확인
  select exists(select 1 from public.players where id = p_player_id)
    into v_exists;
  if not v_exists then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  -- 신규 team 자동 생성 (존재하지 않을 경우)
  insert into public.teams (team_id, team_name)
  values (p_new_team_id, upper(p_new_team_id))
  on conflict (team_id) do nothing;

  -- players.team_id 변경
  update public.players
     set team_id = p_new_team_id, updated_at = now()
   where id = p_player_id;

  -- team_members.team_id 변경 (player 역할만)
  update public.team_members
     set team_id = p_new_team_id
   where player_id = p_player_id and role = 'player';

  return jsonb_build_object(
    'ok',          true,
    'player_id',   p_player_id,
    'new_team_id', p_new_team_id
  );
end;
$$;

revoke all on function public.coach_change_player_team(text, text) from public, anon;
grant execute on function public.coach_change_player_team(text, text)
  to authenticated, service_role;

-- =========================================================================
-- 3) 선수 활성/비활성 토글
--    "소집 기간 외엔 비활성" 운영 — UI 에서 필터링/뱃지 표시용
-- =========================================================================
drop function if exists public.coach_set_player_active(text, boolean);

create function public.coach_set_player_active(
  p_player_id text,
  p_is_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid         uuid := auth.uid();
  v_coach_team  text;
  v_player_team text;
  v_config      jsonb;
begin
  select team_id into v_player_team from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;

  if not exists(
    select 1 from public.team_members
     where user_id = v_uid and role = 'coach' and team_id = v_player_team
  ) and coalesce(auth.role() = 'service_role', false) = false then
    return jsonb_build_object('ok', false, 'error', 'not_coach_for_team');
  end if;

  select coalesce(config, '{}'::jsonb) into v_config
    from public.player_configs where player_id = p_player_id;
  v_config := v_config || jsonb_build_object('is_active', p_is_active);

  insert into public.player_configs (player_id, config)
    values (p_player_id, v_config)
    on conflict (player_id) do update set config = excluded.config;

  return jsonb_build_object(
    'ok',        true,
    'player_id', p_player_id,
    'is_active', p_is_active
  );
end;
$$;

revoke all on function public.coach_set_player_active(text, boolean) from public, anon;
grant execute on function public.coach_set_player_active(text, boolean)
  to authenticated, service_role;

-- 사용 예
--  select public.get_team_players_full('mu16');
--  select public.coach_update_player('MU16-박민호', '박민호', '10', 'CF', '수원삼성 u18');
--  select public.coach_set_player_active('MU16-박민호', false);
