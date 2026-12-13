-- Strive Athlete Monitor — 선수 관리 RPC (코치 전용)
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent; drop → create).
-- 전체 선수 조회 + 정보 수정 + 활성/비활성 토글.
-- 승인 (alpha_approve_player) · 삭제 (coach_delete_player) 는 기존 RPC 재사용.

-- =========================================================================
-- 1) 팀 전체 선수 조회 (승인·대기·활성·비활성 포함 모두)
-- =========================================================================
drop function if exists public.get_team_players_full(text);

create function public.get_team_players_full(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
stable
as $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid() and tm.role = 'coach'
  ) and (select auth.role()) != 'service_role' then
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
        'pending',      coalesce(p.pending_approval, false),
        'is_active',    coalesce((pc.config->>'is_active')::boolean, true),
        'jersey',       pc.config->>'jersey',
        'origin_team',  pc.config->>'origin_team',
        'name_english', pc.config->>'name_english',
        'user_email',   u.email,
        'registered_at', pc.config->>'self_registered_at'
      ) order by coalesce(p.pending_approval, false) desc, p.display_name
    ), '[]'::jsonb)
  ) into v_result
  from public.players p
  left join public.player_configs pc on pc.player_id = p.id
  left join public.team_members tm on tm.player_id = p.id and tm.role = 'player'
  left join auth.users u on u.id = tm.user_id
  where p.team_id = p_team_id;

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
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' limit 1;
  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select team_id into v_player_team from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if v_player_team <> v_coach_team then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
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
  select tm.team_id into v_coach_team
    from public.team_members tm
   where tm.user_id = v_uid and tm.role = 'coach' limit 1;
  if v_coach_team is null then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select team_id into v_player_team from public.players where id = p_player_id;
  if v_player_team is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if v_player_team <> v_coach_team then
    return jsonb_build_object('ok', false, 'error', 'wrong_team');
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
