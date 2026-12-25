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
     where user_id = v_uid and team_id = p_team_id and role in ('coach', 'official')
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
  -- 저장 형식이 달라도 "항목별 10점, 높을수록 좋음 / 합계 50점" 으로 통일해 반환.
  --   구글 시트 : sleep·fatigue·muscle_soreness·stress·mood (이미 높을수록 좋음), total /50
  --   선수 앱   : *_1_10 — 피로·근육통·스트레스는 높을수록 나쁨 → 11 - 값.
  --              sleep_hours 는 submit_my_wellness 와 같은 식으로 1~10 환산. 수면 미입력이면 total /40 → /50 환산
  --   웹 폼    : mood·muscle_soreness·stress 1~5 — 근육통·스트레스는 높을수록 나쁨. 합계 없음
  raw_wellness as (
    select di.player_id, di.payload,
           di.payload->'wellness_self_report' as w,
           case
             when di.payload->'wellness_self_report'->>'source' = 'google_sheets_webapp' then 'sheet'
             when di.payload->'wellness_self_report' ?| array['fatigue_1_10','soreness_1_10','stress_1_10','mood_1_10'] then 'app'
             when di.payload->'wellness_self_report' ? 'total' then 'sheet'   -- source 표기가 없던 초기 시트 데이터
             else 'form'
           end as fmt
      from public.daily_inputs di
     where di.date = v_today
       and di.player_id in (select id from team_players)
       and jsonb_typeof(di.payload->'wellness_self_report') = 'object'
  ),
  scored as (
    select
      player_id,
      case fmt
        when 'app' then case when (w->>'sleep_hours') is not null
                             then least(10, greatest(1, round(((w->>'sleep_hours')::numeric - 4) * 10.0 / 6.0))) end
        when 'sheet' then (w->>'sleep')::numeric
      end as sleep,
      case fmt when 'app' then 11 - (w->>'fatigue_1_10')::numeric
               when 'sheet' then (w->>'fatigue')::numeric end as fatigue,
      case fmt when 'app' then 11 - (w->>'soreness_1_10')::numeric
               when 'sheet' then (w->>'muscle_soreness')::numeric
               else (6 - (w->>'muscle_soreness')::numeric) * 2 end as soreness,
      case fmt when 'app' then 11 - (w->>'stress_1_10')::numeric
               when 'sheet' then (w->>'stress')::numeric
               else (6 - (w->>'stress')::numeric) * 2 end as stress,
      case fmt when 'app' then (w->>'mood_1_10')::numeric
               when 'sheet' then (w->>'mood')::numeric
               else (w->>'mood')::numeric * 2 end as mood,
      case when fmt = 'app' and (w->>'sleep_hours') is null then round((w->>'total')::numeric * 50 / 40, 1)
           else (w->>'total')::numeric end as total,
      coalesce((payload->>'weight_kg')::numeric,
               (payload->'body_composition'->>'weight_kg')::numeric,
               (w->>'weight_kg')::numeric) as weight_kg,
      w->>'submitted_at' as submitted_at
    from raw_wellness
  ),
  today_wellness as (
    -- 매일 3문항에는 합계가 없다. 한 항목이라도 답했으면 입력한 것으로 본다
    select *, coalesce(fatigue, soreness, stress, mood, total) is not null as answered from scored
  ),
  prev_weight as (
    -- 어제 체중 — 변동 계산용
    select di.player_id,
           coalesce((di.payload->>'weight_kg')::numeric,
                    (di.payload->'body_composition'->>'weight_kg')::numeric,
                    (di.payload->'wellness_self_report'->>'weight_kg')::numeric) as weight_kg
    from public.daily_inputs di
    where di.date = v_today - 1
      and di.player_id in (select id from team_players)
  )
  select jsonb_build_object(
    'ok', true,
    'team_id', p_team_id,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'player_count',    (select count(*) from team_players),
    'submitted_count', (select count(*) from today_wellness where answered),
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
          'has_input',     coalesce(tw.answered, false),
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
            when tw.total < 25 or tw.fatigue <= 3 or tw.soreness <= 3 then 0
            when tw.answered is not true then 1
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

revoke all on function public.get_today_wellness_status(text) from public, anon;
grant execute on function public.get_today_wellness_status(text)
  to authenticated, service_role;

-- 사용 예 (코치 JWT 로):
--   select public.get_today_wellness_status('u16-select');
