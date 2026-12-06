-- Strive Athlete Monitor — 개인 선수 샘플 데이터 (e2e 검증용)
-- 적용: coach-contexts.sql 과 ai-rpc-session-recovery.sql 먼저 적용한 후 이 파일 실행.
-- 효과:
--   1. teams 테이블에 "fc-strive" (팀 모드) + "personal-SoloKim" (개인 모드) 두 레코드
--   2. 샘플 개인 선수 SoloKim 등록 (team_id = personal-SoloKim)
--   3. 코치 (kisuhw19@gmail.com) 를 이 개인 팀의 coach 로 매핑
-- 테스트:
--   select public.get_coach_contexts();
--   → 응답에 "fc-strive" (팀) + "SoloKim" (개인) 두 묶음 보이면 OK.

-- =========================================================================
-- 1. teams 레코드 upsert (팀 "fc-strive" + 개인 "personal-SoloKim")
-- =========================================================================
insert into public.teams (team_id, team_name, is_personal) values
  ('fc-strive',       'FC Strive',  false),
  ('personal-SoloKim','김솔로',     true)
on conflict (team_id) do update
  set team_name  = excluded.team_name,
      is_personal = excluded.is_personal;

-- =========================================================================
-- 2. 샘플 개인 선수 players 에 insert (없으면)
-- =========================================================================
insert into public.players (id, display_name, team_id, position) values
  ('SoloKim', '김솔로', 'personal-SoloKim', '없음')
on conflict (id) do update
  set team_id      = excluded.team_id,
      display_name = excluded.display_name;

-- player_configs — Tier 는 자동 (wearable 소스 명시)
insert into public.player_configs (player_id, config) values
  ('SoloKim', jsonb_build_object(
     'wearable_source', 'apple_health',
     'periodization_model', 'TP',
     'tier_cap', 'T2'
   ))
on conflict (player_id) do update
  set config = excluded.config;

-- =========================================================================
-- 3. 코치 매핑 — 현재 로그인한 코치를 personal-SoloKim 의 coach 로 지정
-- =========================================================================
-- auth.users 에서 kisuhw19@gmail.com 의 user_id 조회 후 team_members 에 insert
do $$
declare
  v_coach_id uuid;
begin
  select id into v_coach_id from auth.users where email = 'kisuhw19@gmail.com' limit 1;
  if v_coach_id is null then
    raise notice 'kisuhw19@gmail.com 계정 없음 — team_members 매핑 skip';
    return;
  end if;
  -- fc-strive 팀 코치 role (idempotent)
  insert into public.team_members (user_id, team_id, role) values
    (v_coach_id, 'fc-strive', 'coach')
  on conflict (user_id, team_id, role) do nothing;
  -- personal-SoloKim 개인 팀 코치 role
  insert into public.team_members (user_id, team_id, role) values
    (v_coach_id, 'personal-SoloKim', 'coach')
  on conflict (user_id, team_id, role) do nothing;
  raise notice '코치 % 를 fc-strive, personal-SoloKim 양쪽에 매핑 완료', v_coach_id;
end $$;

-- =========================================================================
-- 4. 샘플 daily_inputs 7일 — 세션 카드 검증용
-- =========================================================================
-- 세션 유형 섞어서: training/gym/training/match/recovery/training/gym
-- 각 세션 뒤 다음날 지표 (apple_health 블록) 로 pairing 됨
do $$
declare
  v_base date := (now() at time zone 'Asia/Seoul')::date - 7;
  v_i    int;
  v_date date;
  v_types text[] := array['training','gym','training','match','recovery','training','gym'];
  v_rpes  int[]  := array[6,       4,    7,          8,      3,         6,         5];
  v_durs  int[]  := array[80,      60,   90,         95,     40,        75,        55];
  v_hrvs  numeric[] := array[26.0, 28.5, 24.2, 20.3, 29.8, 25.1, 27.5]; -- 다음날 HRV
  v_rhrs  int[]  := array[66,      63,   68,         72,     62,        67,        64];
  v_slps  numeric[] := array[7.5, 7.8, 6.8, 6.2, 8.1, 7.2, 7.4];
  v_ses_type text; v_rpe int; v_dur int;
  v_hrv numeric; v_rhr int; v_slp numeric;
begin
  for v_i in 1..7 loop
    v_date := v_base + v_i;
    v_ses_type := v_types[v_i];
    v_rpe := v_rpes[v_i];
    v_dur := v_durs[v_i];
    v_hrv := v_hrvs[v_i];
    v_rhr := v_rhrs[v_i];
    v_slp := v_slps[v_i];

    insert into public.daily_inputs (player_id, date, payload)
    values (
      'SoloKim',
      v_date,
      jsonb_build_object(
        'internal_load', jsonb_build_object(
          'rpe', v_rpe, 'duration_min', v_dur, 'session_type', v_ses_type
        ),
        'session', jsonb_build_object('session_type', v_ses_type),
        'apple_health', jsonb_build_object(
          'hrv_sdnn_ms', v_hrv,
          'resting_hr_bpm', v_rhr,
          'sleep_hours', v_slp,
          'recorded_at', (v_date::timestamp + interval '7 hours')::text
        )
      )
    )
    on conflict (player_id, date) do update
      set payload = excluded.payload;
  end loop;
  raise notice '샘플 7일 daily_inputs (SoloKim) 삽입 완료';
end $$;

-- =========================================================================
-- 확인 쿼리 (주석)
-- =========================================================================
--  select public.get_coach_contexts();
--  select public.get_session_recovery_pattern('SoloKim', 30);
