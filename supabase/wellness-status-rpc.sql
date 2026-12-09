-- Strive Athlete Monitor — get_today_wellness_status RPC
-- 코치 HOME 상단 "오늘 모닝 웰니스" 카드용.
-- 팀 선수 전원의 오늘 wellness_self_report + weight_kg 상태 반환.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

create or replace function public.get_today_wellness_status(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid     uuid := auth.uid();
  v_coach   boolean;
  v_today   date := (now() at time zone public.app_timezone())::date;
  v_result  jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  select exists(
    select 1 from public.team_members
     where user_id = v_uid and team_id = p_team_id and role = 'coach'
  ) or coalesce(auth.role() = 'service_role', false)
  into v_coach;

  if not v_coach then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with
  team_players as (
    select p.id, p.display_name,
           pc.config->>'origin_team' as origin_team,
           pc.config->>'jersey'      as jersey
      from public.players p
      left join public.player_configs pc on pc.player_id = p.id
     where p.team_id = p_team_id
       and coalesce(p.pending_approval, false) = false
  ),
  today_wellness as (
    select
      di.player_id,
      (di.payload->'wellness_self_report'->>'sleep')::numeric           as sleep,
      (di.payload->'wellness_self_report'->>'fatigue')::numeric         as fatigue,
      (di.payload->'wellness_self_report'->>'muscle_soreness')::numeric as soreness,
      (di.payload->'wellness_self_report'->>'stress')::numeric          as stress,
      (di.payload->'wellness_self_report'->>'mood')::numeric            as mood,
      (di.payload->'wellness_self_report'->>'total')::numeric           as total,
      (di.payload->>'weight_kg')::numeric                               as weight_kg,
      di.payload->'wellness_self_report'->>'submitted_at'               as submitted_at
    from public.daily_inputs di
    where di.date = v_today
      and di.player_id in (select id from team_players)
      and di.payload->'wellness_self_report' is not null
  ),
  prev_weight as (
    -- 어제 체중 — 변동 계산용
    select di.player_id,
           (di.payload->>'weight_kg')::numeric as weight_kg
    from public.daily_inputs di
    where di.date = v_today - 1
      and di.player_id in (select id from team_players)
  )
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'player_count',    (select count(*) from team_players),
    'submitted_count', (select count(*) from today_wellness),
    'low_count',       (select count(*) from today_wellness where total < 25),  -- 저조 기준 25/50
    'avg_total',       (select round(avg(total), 1) from today_wellness),
    'min_total',       (select min(total) from today_wellness),
    'max_total',       (select max(total) from today_wellness),
    'avg_weight',      (select round(avg(weight_kg), 1) from today_wellness),
    'players', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'player_id',     tp.id,
          'display_name',  tp.display_name,
          'origin_team',   tp.origin_team,
          'jersey',        tp.jersey,
          'has_input',     tw.total is not null,
          'sleep',         tw.sleep,
          'fatigue',       tw.fatigue,
          'soreness',      tw.soreness,
          'stress',        tw.stress,
          'mood',          tw.mood,
          'total',         tw.total,
          'weight_kg',     tw.weight_kg,
          'weight_delta',  case when tw.weight_kg is not null and pw.weight_kg is not null
                                then round(tw.weight_kg - pw.weight_kg, 1)
                                else null end,
          'submitted_at',  tw.submitted_at
        )
        order by
          -- 저조 → 미입력 → 정상 순
          case
            when tw.total is not null and tw.total < 25 then 0
            when tw.total is null then 1
            else 2
          end,
          tw.total nulls last,
          tp.display_name
      ), '[]'::jsonb)
      from team_players tp
      left join today_wellness tw on tw.player_id = tp.id
      left join prev_weight pw on pw.player_id = tp.id
    )
  ) into v_result;

  return v_result;
end;
$$;

grant execute on function public.get_today_wellness_status(text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.get_today_wellness_status('u16-select');
