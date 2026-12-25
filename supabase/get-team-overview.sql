-- Strive Athlete Monitor — 코치 대시보드 Live mode 용 집계 RPC
-- 적용 전제: schema.sql + rls.sql 적용 완료, daily_reports 에 pipeline 결과가 있어야 의미 있음.
--
-- get_team_overview(team_id?, date?) → 대시보드 TeamOverview-ish shape.
-- 분포 (tier_distribution, status_distribution 등) 는 UI 가 players 배열에서 JS 로 계산.

create or replace function public.get_team_overview(
  p_team_id text default null,
  p_date date default null
)
returns jsonb
language plpgsql
security definer
stable
as $$
declare
  v_date date := coalesce(p_date, current_date);
  v_players jsonb;
begin
  -- 권한 (δ-2 베타):
  --   team_id null → service_role 만
  --   team_id 지정 → 해당 팀 코치 (team_members role='coach') 또는 service_role
  if p_team_id is null then
    if not coalesce(auth.role() = 'service_role', false) then
      raise exception 'team_id required for non-service-role';
    end if;
  else
    if not (
      coalesce(auth.role() = 'service_role', false)
      or public.current_user_can_view_team(p_team_id)
    ) then
      raise exception 'unauthorized: % not coach of team %', auth.uid(), p_team_id;
    end if;
  end if;

  select jsonb_agg(row_to_json(e)::jsonb order by e.player_id)
  into v_players
  from (
    select
      p.id as player_id,
      p.display_name,
      p.team_id,
      p.position,
      pc.config->>'wearable_source' as wearable_source,
      dr.report is not null as has_report,
      coalesce(dr.tier, 'T0') as tier,
      case when dr.report->>'tier_variant' = 'T1_prime' then 'T1_prime' end as tier_variant,
      dr.confidence,
      -- 대표 ACWR = EWMA (명세 §5.5 D-07). 이전 기록에는 acwr 가 없어 acwr_ewma 로 대신한다
      coalesce(dr.report->'computed'->>'acwr', dr.report->'computed'->>'acwr_ewma')::numeric as acwr,
      dr.report->'prescription'->>'acwr_label' as acwr_label,
      dr.report->'computed'->>'acwr_metric' as acwr_metric,
      dr.report->'computed'->'acwr_by_metric' as acwr_by_metric,
      dr.report->'computed'->>'acwr_as_of' as acwr_as_of,
      dr.report->'prescription'->>'load_check' as load_check,
      -- "훈련 부하" 표: 오늘 분석이 아직 없는 선수도 최근 3일 안의 마지막 분석으로 보여준다 (기준 날짜를 함께 표시)
      (
        select jsonb_build_object(
          'report_date',         lr.date,
          'acwr',                lr.report->'computed'->'acwr',
          'acwr_label',          lr.report->'prescription'->'acwr_label',
          'acwr_metric',         lr.report->'computed'->'acwr_metric',
          'acwr_by_metric',      lr.report->'computed'->'acwr_by_metric',
          'acwr_as_of',          lr.report->'computed'->'acwr_as_of',
          'acwr_as_of_by_metric', lr.report->'computed'->'acwr_as_of_by_metric',
          'load_days',           lr.report->'computed'->'load_days',
          'load_check',          lr.report->'prescription'->'load_check'
        )
        from public.daily_reports lr
        where lr.player_id = p.id
          and lr.date between v_date - 3 and v_date
          and lr.report->'computed' ? 'load_days'
        order by lr.date desc
        limit 1
      ) as load_latest,
      coalesce(dr.prescription_state, 'off_day') as prescription_state,
      coalesce((dr.report->'prescription'->>'volume_adjustment_pct')::numeric, 0) as volume_adjustment_pct,
      coalesce(dr.report->'prescription'->>'intensity_cap', 'low') as intensity_cap,
      coalesce((
        select count(*)::int
        from jsonb_array_elements(coalesce(dr.report->'flags', '[]'::jsonb)) f
        where (f->>'severity') != 'info'
      ), 0) as active_flag_count,
      coalesce((
        select jsonb_agg(distinct x)
        from (
          select f->>'type' as x
          from jsonb_array_elements(coalesce(dr.report->'flags', '[]'::jsonb)) f
          union
          select af->>'type'
          from jsonb_array_elements(coalesce(dr.report->'aggregated_flags'->'flag_details', '[]'::jsonb)) af
        ) q
      ), '[]'::jsonb) as flag_types,
      coalesce(dr.medical_consult_recommended, false) as medical_consult,
      -- deriveStatusColor 로직을 SQL 로 복제
      case
        when coalesce(dr.tier, 'T0') = 'T0' then 'grey'
        when coalesce(dr.medical_consult_recommended, false) then 'red'
        when coalesce(dr.prescription_state, '') in ('off_day', 'recovery') then 'orange'
        when coalesce(dr.prescription_state, '') = 'technical' then 'yellow'
        when dr.report->'prescription'->>'load_check' is not null then 'yellow'
        when coalesce(dr.prescription_state, '') = 'regular' then 'green'
        else 'grey'
      end as status_color,
      coalesce(dr.report->'prescription'->'decision_path', '[]'::jsonb) as decision_path,
      coalesce(dr.report->'prescription'->>'rationale', '') as rationale
    from public.players p
    left join public.daily_reports dr
      on dr.player_id = p.id and dr.date = v_date
    left join public.player_configs pc
      on pc.player_id = p.id
    where p_team_id is null or p.team_id = p_team_id
  ) e;

  return jsonb_build_object(
    'team_id', p_team_id,
    'date', v_date,
    'player_count', coalesce(jsonb_array_length(v_players), 0),
    'has_report_count', (
      select count(*) from jsonb_array_elements(coalesce(v_players, '[]'::jsonb)) r
      where (r->>'has_report')::boolean
    ),
    'players', coalesce(v_players, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_team_overview(text, date) from public;
grant execute on function public.get_team_overview(text, date) to authenticated, service_role;

-- 검증:
--   select public.get_team_overview('fc-strive', current_date);
