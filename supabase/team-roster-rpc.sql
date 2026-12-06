-- Strive Athlete Monitor — get_team_roster RPC
-- AI 어시스턴트 system prompt 에 **실제 팀 선수 목록** 을 동적으로 전달하기 위한 RPC.
-- 기존 Edge Function 의 KNOWN_PLAYERS 하드코드 (알파 데모 전용) 를 대체.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.get_team_roster(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_can_read boolean;
  v_result jsonb;
begin
  -- team_members 에 등록된 사용자만 팀 로스터 조회 가능
  select
    coalesce(auth.role() = 'service_role', false)
    or exists(
      select 1 from public.team_members
      where user_id = auth.uid() and team_id = p_team_id
    )
  into v_can_read;

  if not v_can_read then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team');
  end if;

  -- 승인된 선수만 (pending_approval = false) — origin_team, csv_name 포함
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'players', coalesce(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'display_name', p.display_name,
        'position', p.position,
        'origin_team', pc.config->>'origin_team',
        'csv_name',    pc.config->>'csv_name',
        'age_group',   pc.config->>'age_group'
      )
      order by p.id
    ), '[]'::jsonb)
  ) into v_result
  from public.players p
  left join public.player_configs pc on pc.player_id = p.id
  where p.team_id = p_team_id
    and coalesce(p.pending_approval, false) = false;

  return v_result;
end;
$$;

grant execute on function public.get_team_roster(text) to authenticated, service_role;

-- 예:
--   select public.get_team_roster('fc-strive');
--   → { ok: true, team_id: 'fc-strive',
--       players: [{id: 'A-Minjun', display_name: '김민준'},
--                 {id: 'FCSTRIVE-SunghwanKim', display_name: '김성환'}, ...] }
