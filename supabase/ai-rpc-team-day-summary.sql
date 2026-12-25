-- Strive Athlete Monitor — 팀 전체 요약 semantic 함수
-- 적용 전제: schema.sql + rls.sql + rpc.sql + ai-rpc-day-activity.sql 적용 완료
--
-- get_team_day_summary(date, [team_id])
-- 선수별 세션/부상/wellness 요약 jsonb 배열 반환.
-- "선수별로 오늘 세션 비교해줘" 류 질문 결정적 처리 → Claude 가 되묻지 않음.

create or replace function public.get_team_day_summary(
  p_date date,
  p_team_id text default null
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_rows jsonb;
  v_team_filter text;
begin
  -- 권한: service_role 또는 해당 팀 소속 사용자만.
  -- team_id 지정 안 됐으면 service_role 로만 호출 가능 (알파 service_role_fallback 에서는 통과).
  if p_team_id is null then
    if not coalesce(auth.role() = 'service_role', false) then
      raise exception 'team_id required for non-service-role access';
    end if;
  else
    if not (
      coalesce(auth.role() = 'service_role', false)
      or public.current_user_can_view_team(p_team_id)
    ) then
      raise exception 'unauthorized: % not coach of team %', auth.uid(), p_team_id;
    end if;
  end if;

  -- 모든 선수 LEFT JOIN daily_inputs (그날 입력 없어도 선수 리스트는 포함)
  select jsonb_agg(
    jsonb_build_object(
      'player_id', p.id,
      'display_name', p.display_name,
      'team_id', p.team_id,
      'has_data', di.player_id is not null,
      'session_type', di.payload->'session'->>'session_type',
      'rpe', nullif(di.payload->'internal_load'->>'rpe', '')::numeric,
      'duration_min', nullif(di.payload->'internal_load'->>'duration_min', '')::numeric,
      'srpe_au', di.srpe_au,
      'wellness_score', di.wellness_score,
      'whoop_day_strain_load', di.whoop_day_strain_load,
      'pain_areas', di.payload->'pain_areas',
      'injury_reported', coalesce(di.injury_reported, false),
      'is_test_day', coalesce(di.is_test_day, false),
      'total_distance_m', nullif(di.payload->'external_load'->>'total_distance_m', '')::numeric,
      'submitted_at', di.submitted_at
    ) order by p.id
  )
  into v_rows
  from public.players p
  left join public.daily_inputs di
    on di.player_id = p.id and di.date = p_date
  where (p_team_id is null or p.team_id = p_team_id);

  return jsonb_build_object(
    'date', p_date,
    'team_id', p_team_id,
    'player_count', coalesce(jsonb_array_length(v_rows), 0),
    'submitted_count', (
      select count(*)
      from jsonb_array_elements(coalesce(v_rows, '[]'::jsonb)) r
      where (r->>'has_data')::boolean
    ),
    'injured_count', (
      select count(*)
      from jsonb_array_elements(coalesce(v_rows, '[]'::jsonb)) r
      where (r->>'injury_reported')::boolean
    ),
    'players', coalesce(v_rows, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_team_day_summary(date, text) from public;
grant execute on function public.get_team_day_summary(date, text) to authenticated, service_role;

-- 검증:
--   select public.get_team_day_summary(current_date);
