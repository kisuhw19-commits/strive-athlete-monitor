-- Strive Athlete Monitor — submit_my_wellness RPC (선수 본인 앱 직접 입력)
--
-- 기존 Google Sheets → submit_wellness_from_sheet 와 동일 payload 구조 유지.
-- 다만 선수가 iOS/Android 앱에서 직접 입력 시 Sheets 경유 불필요 + 자기 player_id 고정.
--
-- payload.wellness_self_report = {
--   sleep_hours, fatigue_1_10, soreness_1_10, stress_1_10, mood_1_10, total (자동),
--   note, weight_kg(optional), submitted_source, submitted_at
-- }
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- 통증 질문 (2026-12-23, 앱 빌드 39 부터):
--   p_pain = true  → 부위(p_pain_areas)와 증상(p_pain_detail)을 함께 받아 payload.pain_areas / pain_detail 에 저장, injury_reported = true
--   p_pain = false → 통증 없음. 그날 이미 신고된 통증은 지우지 않는다 (해제는 코치의 복귀 확인, 명세 D-06)
--   p_pain = null  → 묻지 않은 것 (이전 버전 앱). 통증 정보를 건드리지 않는다

drop function if exists public.submit_my_wellness(date, numeric, int, int, int, int, numeric, text);
drop function if exists public.submit_my_wellness(date, numeric, int, int, int, int, numeric, text, boolean, text[], text);

create function public.submit_my_wellness(
  p_date         date default null,  -- null 이면 오늘 (app_timezone 기준)
  p_sleep_hours  numeric default null,
  p_fatigue      int default null,
  p_soreness     int default null,
  p_stress       int default null,
  p_mood         int default null,
  p_weight_kg    numeric default null,
  p_note         text default null,
  p_pain         boolean default null,
  p_pain_areas   text[] default null,
  p_pain_detail  text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
volatile
as $$
declare
  v_player_id text;
  v_date      date := coalesce(p_date, (now() at time zone public.app_timezone())::date);
  v_existing  jsonb;
  v_sub_source text := 'app_direct';
  v_total     int;
  v_wellness  jsonb;
  v_merged    jsonb;
  v_old_injury boolean;
  v_areas     text[];
  v_detail    text := left(nullif(trim(coalesce(p_pain_detail, '')), ''), 500);
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  -- 1-10 범위 가드 (null 은 허용 — 선택 입력)
  if p_fatigue  is not null and (p_fatigue  < 1 or p_fatigue  > 10) then
    return jsonb_build_object('ok', false, 'error', 'fatigue_out_of_range');
  end if;
  if p_soreness is not null and (p_soreness < 1 or p_soreness > 10) then
    return jsonb_build_object('ok', false, 'error', 'soreness_out_of_range');
  end if;
  if p_stress   is not null and (p_stress   < 1 or p_stress   > 10) then
    return jsonb_build_object('ok', false, 'error', 'stress_out_of_range');
  end if;
  if p_mood     is not null and (p_mood     < 1 or p_mood     > 10) then
    return jsonb_build_object('ok', false, 'error', 'mood_out_of_range');
  end if;

  if p_sleep_hours is not null and (p_sleep_hours < 0 or p_sleep_hours > 24) then
    return jsonb_build_object('ok', false, 'error', 'sleep_out_of_range');
  end if;
  if p_weight_kg is not null and (p_weight_kg < 25 or p_weight_kg > 200) then
    return jsonb_build_object('ok', false, 'error', 'weight_out_of_range');
  end if;

  -- 통증 있음이면 부위와 증상이 모두 있어야 한다
  if p_pain then
    select array_agg(distinct left(trim(a), 40)) into v_areas
      from unnest(p_pain_areas) a where trim(coalesce(a, '')) not in ('', '없음');
    if v_areas is null or v_detail is null then
      return jsonb_build_object('ok', false, 'error', 'pain_detail_required', 'message', '아픈 부위와 증상을 입력해 주세요.');
    end if;
  end if;

  -- 합계: 피로/근육통/스트레스 는 역산 (10 - 값 + 1), 수면/기분 은 정값
  -- 기존 Google Sheets 매퍼와 동일 포맷.
  v_total := null;
  if p_fatigue is not null and p_soreness is not null and p_stress is not null and p_mood is not null then
    v_total := (11 - p_fatigue) + (11 - p_soreness) + (11 - p_stress) + p_mood;
    -- 수면 4~10h 를 1~10 로 환산해 추가
    if p_sleep_hours is not null then
      v_total := v_total + least(10, greatest(1, round((p_sleep_hours - 4) * 10.0 / 6.0)::int));
    end if;
  end if;

  v_wellness := jsonb_build_object(
    'sleep_hours',      p_sleep_hours,
    'fatigue_1_10',     p_fatigue,
    'soreness_1_10',    p_soreness,
    'stress_1_10',      p_stress,
    'mood_1_10',        p_mood,
    'total',            v_total,
    'weight_kg',        p_weight_kg,
    'note',             nullif(trim(coalesce(p_note, '')), ''),
    'submitted_source', v_sub_source,
    -- 2 = 매일 3문항(피로도·근육통·통증, 앱 빌드 42 부터). 묻지 않은 항목은 비워 둔다
    'survey_version',   case when p_pain is not null and p_stress is null and p_mood is null then 2 else 1 end,
    'submitted_at',     now()
  );

  select payload, injury_reported into v_existing, v_old_injury
    from public.daily_inputs
   where player_id = v_player_id and date = v_date;

  v_merged := coalesce(v_existing, '{}'::jsonb)
           || jsonb_build_object('wellness_self_report', v_wellness);

  if p_pain is not null then
    v_merged := jsonb_set(v_merged, '{wellness_self_report,pain}', to_jsonb(p_pain));
  end if;
  if p_pain then
    v_merged := v_merged || jsonb_build_object('pain_areas', to_jsonb(v_areas), 'pain_detail', v_detail,
                'injury_reported_at', now(), 'injury_areas', to_jsonb(v_areas));  -- 부상 유지 기준 (injury-status.sql)
  elsif p_pain = false and not coalesce(v_old_injury, false) then
    v_merged := (v_merged - 'pain_detail') || jsonb_build_object('pain_areas', '[]'::jsonb);
  end if;

  insert into public.daily_inputs (player_id, date, payload, wellness_score, injury_reported)
  values (v_player_id, v_date, v_merged, v_total, coalesce(p_pain, false))
  on conflict (player_id, date) do update set
    payload        = v_merged,
    wellness_score = coalesce(v_total, public.daily_inputs.wellness_score),
    injury_reported = coalesce(p_pain, false) or coalesce(public.daily_inputs.injury_reported, false),
    submitted_at   = now();

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', v_date,
    'total', v_total,
    'source', v_sub_source
  );
exception
  when others then
    return jsonb_build_object(
      'ok', false,
      'error', 'db_error',
      'message', SQLERRM,
      'sqlstate', SQLSTATE
    );
end;
$$;

revoke all on function public.submit_my_wellness(date, numeric, int, int, int, int, numeric, text, boolean, text[], text) from public, anon;
grant execute on function public.submit_my_wellness(date, numeric, int, int, int, int, numeric, text, boolean, text[], text)
  to authenticated, service_role;

-- 사용 예
--   select public.submit_my_wellness(current_date, 7.5, 3, 2, 4, 7, 72.3, '몸 가벼움');
