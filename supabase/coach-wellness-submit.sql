-- Strive Athlete Monitor — 코치 대리 입력 (아침 웰니스 3문항)
--
-- 답하지 않은 선수에게 코치가 직접 물어보고 대신 넣는다. submitted_source = 'coach_proxy' 로 구분한다.
--   · 선수가 이미 답했으면 저장하지 않는다 (선수 답이 우선)
--   · 코치가 넣은 뒤 선수가 답하면 선수 답으로 바뀐다 (submit_my_wellness)
--   · 통증 처리는 submit_my_wellness 와 같다. "없음" 은 선수가 이미 신고한 통증을 지우지 않는다 (명세 D-06)

create or replace function public.coach_submit_wellness(
  p_player_id   text,
  p_date        date,
  p_fatigue     int,
  p_soreness    int,
  p_pain        boolean,
  p_pain_areas  text[] default null,
  p_pain_detail text default null,
  p_note        text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_team     text;
  v_today    date := (now() at time zone public.app_timezone())::date;
  v_old      jsonb;
  v_injury   boolean;
  v_before   boolean;   -- 코치가 대신 넣기 전부터 있던 통증 신고
  v_prev     jsonb;     -- 그 신고의 부위·증상·시각 (코치가 잘못 누른 값을 되돌릴 때 쓴다)
  v_keys     constant text[] := array['pain_areas', 'pain_detail', 'injury_areas', 'injury_reported_at'];
  v_new      jsonb;
  v_areas    text[];
  v_detail   text := left(nullif(trim(coalesce(p_pain_detail, '')), ''), 500);
begin
  select team_id into v_team from public.players
   where id = p_player_id and not coalesce(pending_approval, false);
  if auth.uid() is null or v_team is null or not public.current_user_is_coach_of(v_team) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 선수의 기록을 입력할 권한이 없습니다.');
  end if;
  -- 선수 현지 날짜와 한국 날짜가 하루 다를 수 있어 앞뒤 하루까지 받는다
  if p_date is null or abs(p_date - v_today) > 1 then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '오늘 기록만 입력할 수 있습니다.');
  end if;
  if p_fatigue is null or p_soreness is null or p_pain is null
     or p_fatigue not between 1 and 10 or p_soreness not between 1 and 10 then
    return jsonb_build_object('ok', false, 'error', 'required', 'message', '피로도, 근육통, 통증 여부를 모두 선택해 주세요.');
  end if;
  if p_pain then
    select array_agg(distinct left(trim(a), 40)) into v_areas
      from unnest(p_pain_areas) a where trim(coalesce(a, '')) not in ('', '없음');
    if v_areas is null or v_detail is null then
      return jsonb_build_object('ok', false, 'error', 'pain_detail_required', 'message', '아픈 부위와 증상을 입력해 주세요.');
    end if;
  end if;

  insert into public.daily_inputs (player_id, date, payload) values (p_player_id, p_date, '{}'::jsonb)
  on conflict (player_id, date) do nothing;
  select payload, injury_reported into v_old, v_injury
    from public.daily_inputs where player_id = p_player_id and date = p_date for update;

  if coalesce(v_old->'wellness_self_report'->>'submitted_source', '') <> 'coach_proxy'
     and exists (select 1 from jsonb_each(case when jsonb_typeof(v_old->'wellness_self_report') = 'object'
                                               then v_old->'wellness_self_report' else '{}'::jsonb end) e
                  where e.value <> 'null'::jsonb) then
    return jsonb_build_object('ok', false, 'error', 'already_answered', 'message', '선수가 방금 직접 답했습니다. 선수 답을 그대로 둡니다.');
  end if;

  -- 코치가 잘못 누른 "통증 있음" 은 다시 입력해 바로잡을 수 있다. 그 전에 선수가 신고한 통증은 지우지 않는다
  v_before := coalesce((v_old->'wellness_self_report'->>'injury_before')::boolean, v_injury, false);
  v_prev := v_old->'wellness_self_report'->'injury_prev';
  if v_prev is null or v_prev = 'null'::jsonb then
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_prev
      from jsonb_each(case when v_before then v_old else '{}'::jsonb end) e where e.key = any(v_keys);
  end if;
  v_new := coalesce(v_old, '{}'::jsonb) || jsonb_build_object('wellness_self_report', jsonb_build_object(
    'fatigue_1_10', p_fatigue, 'soreness_1_10', p_soreness, 'stress_1_10', null, 'mood_1_10', null,
    'sleep_hours', null, 'total', null, 'pain', p_pain,
    'note', nullif(left(trim(coalesce(p_note, '')), 500), ''),
    'submitted_source', 'coach_proxy', 'survey_version', 2, 'injury_before', v_before, 'injury_prev', v_prev, 'submitted_at', now()));
  if p_pain then
    v_new := v_new || jsonb_build_object('pain_areas', to_jsonb(v_areas), 'pain_detail', v_detail,
             'injury_reported_at', now(), 'injury_areas', to_jsonb(v_areas));
  else
    v_new := (v_new - v_keys) || jsonb_build_object('pain_areas', '[]'::jsonb) || v_prev;
  end if;

  update public.daily_inputs
     set payload = v_new, injury_reported = p_pain or v_before, submitted_at = now()
   where player_id = p_player_id and date = p_date;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.coach_submit_wellness(text, date, int, int, boolean, text[], text, text) from public, anon;
grant execute on function public.coach_submit_wellness(text, date, int, int, boolean, text[], text, text) to authenticated;
