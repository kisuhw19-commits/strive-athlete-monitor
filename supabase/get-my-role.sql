-- Strive Athlete Monitor — get_my_role RPC
-- iOS/Android 네이티브 앱에서 로그인 후 역할 (coach/player/parent/medical) 조회.
-- 앱이 역할에 따라 UI 분기 (코치: GPS 업로드 등, 선수: 내 상태).
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.get_my_role()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
begin
  -- team_members 에서 현재 사용자 매핑 (여러 개면 coach 우선 반환)
  -- player 인 경우 players.pending_approval 도 함께 반환 (앱이 승인 대기 화면 분기용)
  select jsonb_build_object(
    'ok', true,
    'role', tm.role,                  -- 'coach' | 'player' | 'parent' | 'medical'
    'staff_role', tm.staff_role,      -- 스태프만. staff-roles.sql 참고
    'team_id', tm.team_id,
    'player_id', tm.player_id,        -- player 일 때만 non-null
    'user_id', tm.user_id,
    'email', u.email,
    'pending_approval', case
      when tm.role = 'player' and tm.player_id is not null
        then coalesce(p.pending_approval, false)
      else false
    end
  ) into v_result
  from public.team_members tm
  left join auth.users u on u.id = tm.user_id
  left join public.players p on p.id = tm.player_id
  where tm.user_id = auth.uid()
  order by case tm.role
    when 'coach' then 0
    when 'player' then 1
    when 'medical' then 2
    when 'official' then 3
    when 'parent' then 4
    else 9
  end
  limit 1;

  if v_result is null then
    return jsonb_build_object('ok', false, 'error', 'no_mapping');
  end if;
  return v_result;
end;
$$;

grant execute on function public.get_my_role() to authenticated, service_role;

-- 사용 예 (코치/선수 JWT 로):
--   select public.get_my_role();
