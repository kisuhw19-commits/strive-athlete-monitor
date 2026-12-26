-- Strive Athlete Monitor — EXERCISE MEDIA 라이브러리
-- 보강운동 처방 item 별로 썸네일·영상·설명 제공.
-- 하이브리드: 큐레이트된 라이브러리 + YouTube 검색 폴백.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- 테이블
-- =========================================================================
create table if not exists public.exercise_media (
  name_key        text primary key,   -- lower(replace(name, ' ', '_'))
  display_name    text not null,
  category        text,               -- 'hamstring'|'hip'|'core'|'quad'|'calf'|'upper'|'mobility'|'cardio'|'rehab'
  description     text,
  youtube_id      text,               -- 있으면 embed/썸네일 자동 생성. 없으면 search 폴백
  youtube_query   text,               -- 폴백용 검색어 (기본: display_name)
  musclewiki_url  text,               -- 직접 URL (없으면 UI 가 검색 URL 구성)
  exrx_url        text,               -- 직접 URL (없으면 UI 가 검색 URL 구성)
  image_url       text,               -- 선택 — 커스텀 이미지 override
  created_at      timestamptz not null default now()
);

-- 기존 테이블 재적용 (ALTER — idempotent)
alter table public.exercise_media add column if not exists musclewiki_url     text;
alter table public.exercise_media add column if not exists exrx_url           text;
alter table public.exercise_media add column if not exists free_exercise_id   text;
-- free_exercise_id: yuhonas/free-exercise-db GitHub repo 의 exercise 폴더명
-- 이미지 URL: https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@main/exercises/<id>/0.jpg (및 /1.jpg)

create index if not exists idx_ex_media_cat on public.exercise_media(category);

-- 공개 읽기 (코치/선수 모두)
alter table public.exercise_media enable row level security;
drop policy if exists exercise_media_read on public.exercise_media;
create policy exercise_media_read on public.exercise_media
  for select using (true);
drop policy if exists exercise_media_write on public.exercise_media;
create policy exercise_media_write on public.exercise_media
  for all using ((select auth.role()) = 'service_role')
  with check ((select auth.role()) = 'service_role');

-- =========================================================================
-- Seed — 축구 보강운동 25종 + 일반 추가
-- =========================================================================
insert into public.exercise_media (name_key, display_name, category, description, youtube_query, youtube_id) values
  -- Hamstring
  ('nordic_hamstring_curl',  'Nordic Hamstring Curl', 'hamstring', '무릎 꿇은 자세에서 앞으로 천천히 내려가며 햄스트링 이심성 수축. 5~7초 하강. 햄스트링 부상 예방 최상위 효과.', 'Nordic hamstring curl technique', null),
  ('single_leg_rdl',         'Single Leg RDL',        'hamstring', '한 다리로 균형 유지하며 상체를 숙여 반대 다리를 뒤로. 햄스트링·엉덩이 신전근 강화 + 균형감.', 'single leg Romanian deadlift', null),
  ('iso_prone_hamstring',    'ISO Prone Hamstring',   'hamstring', '엎드려 무릎 굽혀 들어 올린 상태 유지. 햄스트링 등척성 수축 측정/강화.', 'iso prone hamstring hold', null),
  ('hamstring_pnf_stretch',  'Hamstring PNF Stretch', 'mobility',  'PNF 방식 스트레칭 — 5초 수축 후 10초 이완. 가동성·근건 적응.', 'hamstring PNF stretch', null),

  -- Hip / Glute
  ('copenhagen_plank',       'Copenhagen Plank',      'hip',       '측면 플랭크 변형 — 다리를 벤치/파트너 위에. 고관절 내전근 활성화 + 서혜부 부상 예방.', 'Copenhagen plank', null),
  ('clam_shell',             'Clam Shell',            'hip',       '옆으로 누워 밴드로 저항 주며 무릎 벌리기. 엉덩이 외회전·외전근 활성화.', 'clam shell exercise glute med', null),
  ('fire_hydrant',           'Fire Hydrant',          'hip',       '네발 자세에서 한 다리를 옆으로 들기. 엉덩이 외전근 집중.', 'fire hydrant exercise', null),
  ('glute_bridge_single',    'Single Leg Glute Bridge','hip',      '한 다리로 엉덩이 들기. 좌우 균형적 엉덩이 활성화.', 'single leg glute bridge', null),
  ('hip_thrust',             'Hip Thrust',            'hip',       '등 상부를 벤치에 올리고 엉덩이 들기. 둔근 집중 최대 수축.', 'barbell hip thrust', null),
  ('side_lying_hip_abd',     'Side Lying Hip Abduction', 'hip',    '옆으로 누워 다리 들어 올리기. 중둔근 집중.', 'side lying hip abduction', null),
  ('adductor_side_plank',    'Adductor Side Plank',   'hip',       '측면 플랭크에서 위쪽 다리 지면 지지. 내전근 isometric.', 'adductor side plank', null),

  -- Core / Spine
  ('front_plank',            'Front Plank',           'core',      '팔꿈치와 발끝으로 몸 일자 유지. 복부·요추 안정성.', 'front plank proper form', null),
  ('side_plank',             'Side Plank',            'core',      '옆으로 서서 측면 플랭크. 요방형근·내복사근 강화.', 'side plank', null),
  ('dead_bug',               'Dead Bug',              'core',      '누워 반대 손/발 뻗기. 요추 중립 유지 + 복압.', 'dead bug core exercise', null),
  ('bird_dog',               'Bird Dog',              'core',      '네발 자세에서 반대 손/발 뻗어 2초 홀드. 요추 안정성 + 교차 패턴.', 'bird dog exercise', null),
  ('pallof_press',           'Pallof Press',          'core',      '케이블/밴드 측면 저항을 앞으로 밀기. 회전 저항 (anti-rotation) 코어.', 'Pallof press', null),
  ('russian_twist',          'Russian Twist',         'core',      '앉아 몸통 좌우 회전. 복사근 회전 근력.', 'Russian twist', null),

  -- Quad / Knee
  ('bulgarian_split_squat',  'Bulgarian Split Squat', 'quad',      '한 발을 뒤 벤치에 올리고 스쿼트. 좌우 비대칭 교정 + 단측 근력.', 'Bulgarian split squat', null),
  ('reverse_nordic',         'Reverse Nordic',        'quad',      '무릎 꿇고 뒤로 눕듯 — 대퇴 사두 신전 길이 하 강화. 슬개건 부상 예방.', 'reverse Nordic curl', null),
  ('spanish_squat',          'Spanish Squat',         'quad',      '밴드로 무릎 뒤 걸고 스쿼트 isometric. 슬개건병 재활.', 'Spanish squat patellar tendon', null),
  ('wall_sit',               'Wall Sit',              'quad',      '벽에 등 대고 앉은 자세 유지. 대퇴 사두 등척성.', 'wall sit exercise', null),

  -- Jump / Speed
  ('cmj',                    'CMJ (Counter-Movement Jump)', 'cardio', '빠르게 내려갔다가 폭발적 수직 점프. 하지 폭발력.', 'countermovement jump CMJ', null),
  ('broad_jump',             'Broad Jump',            'cardio',    '서서 수평 멀리 점프. 수평 폭발력.', 'standing broad jump', null),
  ('pogo_hop',               'Pogo Hop',              'cardio',    '다리 곧게 펴고 짧게 연속 점프. 발목 탄성·반응력.', 'pogo hops reactive', null),

  -- Mobility
  ('world_greatest_stretch', 'World''s Greatest Stretch', 'mobility', '런지 자세에서 몸통 회전 + 햄스트링 신전. 전신 동적 스트레칭.', 'world greatest stretch mobility', null),
  ('90_90_stretch',          '90/90 Stretch',         'mobility',  '앉아 양 무릎 90도 — 좌우 전환. 고관절 내외 회전 가동성.', '90 90 hip stretch', null),
  ('hamstring_stretch',      'Hamstring Stretch',     'mobility',  '선 자세에서 한 다리 뻗어 숙이기. 햄스트링 정적 스트레칭.', 'hamstring stretch', null),

  -- Upper (근비대/가동성)
  ('bench_press',            'Bench Press',           'upper',     '바벨 벤치 프레스. 가슴·삼두 복합 근비대.', 'bench press form', null),
  ('pull_up',                'Pull-Up',               'upper',     '턱걸이. 광배근·이두근 복합 근비대.', 'pull up form', null),
  ('barbell_row',            'Barbell Row',           'upper',     '바벨 벤트오버 로우. 광배근·승모근 수평 당김.', 'barbell row form', null),
  ('overhead_press',         'Overhead Press',        'upper',     '서서 바벨 머리 위로 밀기. 어깨·삼두 수직 밀기.', 'overhead press standing', null),
  ('dumbbell_row',           'Dumbbell Row',          'upper',     '한 손 덤벨 로우. 좌우 비대칭 교정.', 'dumbbell row single arm', null),
  ('lat_pulldown',           'Lat Pulldown',          'upper',     '머리 위 바를 끌어내려 광배근 수직 당김.', 'lat pulldown', null),
  ('incline_dumbbell_press', 'Incline Dumbbell Press','upper',     '경사 벤치 덤벨 프레스. 상부 가슴 근비대.', 'incline dumbbell press', null)
on conflict (name_key) do update
  set display_name  = excluded.display_name,
      category      = excluded.category,
      description   = excluded.description,
      youtube_query = excluded.youtube_query,
      youtube_id    = coalesce(excluded.youtube_id, exercise_media.youtube_id),
      image_url     = coalesce(excluded.image_url,  exercise_media.image_url);

-- =========================================================================
-- MuscleWiki · ExRx.net 직접 URL 추가 (대표 운동 중심)
-- MuscleWiki 는 modern GIF 우선, ExRx 는 과학적 설명·재활 특화
-- =========================================================================
update public.exercise_media set
  musclewiki_url = case name_key
    when 'nordic_hamstring_curl'  then 'https://musclewiki.com/exercises/male/hamstrings/bodyweight-nordic-curl'
    when 'single_leg_rdl'         then 'https://musclewiki.com/exercises/male/hamstrings/dumbbell-single-leg-romanian-deadlift'
    when 'copenhagen_plank'       then 'https://musclewiki.com/exercises/male/adductors/bodyweight-copenhagen-plank'
    when 'glute_bridge_single'    then 'https://musclewiki.com/exercises/male/glutes/bodyweight-single-leg-glute-bridge'
    when 'hip_thrust'             then 'https://musclewiki.com/exercises/male/glutes/barbell-hip-thrust'
    when 'front_plank'            then 'https://musclewiki.com/exercises/male/abdominals/bodyweight-plank'
    when 'side_plank'             then 'https://musclewiki.com/exercises/male/obliques/bodyweight-side-plank'
    when 'dead_bug'               then 'https://musclewiki.com/exercises/male/abdominals/bodyweight-dead-bug'
    when 'bird_dog'               then 'https://musclewiki.com/exercises/male/erectors/bodyweight-bird-dog'
    when 'pallof_press'           then 'https://musclewiki.com/exercises/male/obliques/band-pallof-press'
    when 'bulgarian_split_squat'  then 'https://musclewiki.com/exercises/male/quads/dumbbell-bulgarian-split-squat'
    when 'cmj'                    then 'https://musclewiki.com/exercises/male/calves/bodyweight-vertical-jump'
    when 'broad_jump'             then 'https://musclewiki.com/exercises/male/quads/bodyweight-broad-jump'
    when 'bench_press'            then 'https://musclewiki.com/exercises/male/chest/barbell-bench-press'
    when 'pull_up'                then 'https://musclewiki.com/exercises/male/lats/bodyweight-pullup'
    when 'barbell_row'            then 'https://musclewiki.com/exercises/male/lats/barbell-bent-over-row'
    when 'overhead_press'         then 'https://musclewiki.com/exercises/male/shoulders/barbell-overhead-press'
    when 'dumbbell_row'           then 'https://musclewiki.com/exercises/male/lats/dumbbell-single-arm-row'
    when 'lat_pulldown'           then 'https://musclewiki.com/exercises/male/lats/cable-lat-pulldown'
    when 'incline_dumbbell_press' then 'https://musclewiki.com/exercises/male/chest/dumbbell-incline-bench-press'
    else musclewiki_url
  end,
  exrx_url = case name_key
    when 'nordic_hamstring_curl' then 'https://exrx.net/WeightExercises/Hamstrings/BWNordicHamstring'
    when 'copenhagen_plank'      then 'https://exrx.net/WeightExercises/HipAdductors/BWSideBridgeAdductorHold'
    when 'hamstring_pnf_stretch' then 'https://exrx.net/Stretches/Hamstrings/StandingSupine'
    when 'reverse_nordic'        then 'https://exrx.net/WeightExercises/Quadriceps/BWReverseNordicCurl'
    when 'spanish_squat'         then 'https://exrx.net/WeightExercises/Quadriceps/BandSpanishSquat'
    when 'world_greatest_stretch' then 'https://exrx.net/Stretches/Hips/WorldsGreatestStretch'
    when '90_90_stretch'         then 'https://exrx.net/Stretches/Hips/9090HipStretch'
    when 'hamstring_stretch'     then 'https://exrx.net/Stretches/Hamstrings/Standing'
    when 'clam_shell'            then 'https://exrx.net/WeightExercises/HipAbductors/BandClam'
    when 'fire_hydrant'          then 'https://exrx.net/WeightExercises/HipAbductors/BWFireHydrant'
    when 'side_lying_hip_abd'    then 'https://exrx.net/WeightExercises/HipAbductors/BWSideLyingHipAbduction'
    else exrx_url
  end;

-- =========================================================================
-- free-exercise-db (yuhonas/free-exercise-db) 매핑 — 2장 이미지 CDN hotlink 가능
-- 폴더 구조: exercises/<id>/0.jpg + /1.jpg
-- =========================================================================
update public.exercise_media set
  free_exercise_id = case name_key
    -- Upper (근비대)
    when 'bench_press'            then 'Barbell_Bench_Press_-_Medium_Grip'
    when 'incline_dumbbell_press' then 'Incline_Dumbbell_Press'
    when 'overhead_press'         then 'Standing_Military_Press'
    when 'pull_up'                then 'Pullups'
    when 'barbell_row'            then 'Bent_Over_Barbell_Row'
    when 'dumbbell_row'           then 'Bent_Over_Dumbbell_Row'
    when 'lat_pulldown'           then 'Wide-Grip_Lat_Pulldown'
    -- Lower
    when 'bulgarian_split_squat'  then 'Dumbbell_Bulgarian_Split_Squat'
    when 'hip_thrust'             then 'Hip_Thrust_With_Bands'
    when 'wall_sit'               then 'Wall_Squat'
    -- Core
    when 'front_plank'            then 'Plank'
    when 'side_plank'             then 'Side_Bridge'
    when 'dead_bug'               then 'Dead_Bug'
    when 'bird_dog'               then 'Bird_Dog'
    when 'russian_twist'          then 'Russian_Twist'
    when 'pallof_press'           then 'Cable_Judo_Flip'
    -- Hip / Glute
    when 'glute_bridge_single'    then 'Glute_Bridge'
    when 'clam_shell'             then 'Clam'
    when 'fire_hydrant'           then 'Fire_Hydrants'
    when 'side_lying_hip_abd'     then 'Lying_Prone_Quadriceps'
    -- Hamstring
    when 'single_leg_rdl'         then 'Single-leg_Deadlift_with_Kettlebell'
    when 'hamstring_stretch'      then 'Standing_Hamstring_and_Calf_Stretch'
    -- Mobility
    when 'world_greatest_stretch' then 'Worlds_Greatest_Stretch'
    when '90_90_stretch'          then 'Seated_Glute'
    else free_exercise_id
  end;

-- =========================================================================
-- Mobility / Warmup 추가 운동 — AI 가 자주 생성하지만 미매칭되는 것들
-- =========================================================================
insert into public.exercise_media (name_key, display_name, category, description, youtube_query, free_exercise_id)
values
  ('90_90_hip_switch',   '90/90 Hip Switch',  'mobility', '앉아 양 무릎 90도 — 좌우 전환. 고관절 내외 회전 가동성.', '90 90 hip switch mobility', 'Seated_Glute'),
  ('90_90_hip_stretch',  '90/90 Hip Stretch', 'mobility', '앉아 양 무릎 90도 홀드. 고관절 가동성.', '90 90 hip stretch', 'Seated_Glute'),
  ('hip_airplane',       'Hip Airplane',       'mobility', '한 다리 서서 비행기 자세로 고관절 회전. 균형 + 외회전 강화.', 'hip airplane exercise', 'Single_Leg_Deadlift_with_Dumbbell'),
  ('leg_swings',         'Leg Swings',         'mobility', '선 자세에서 한 다리 앞뒤 or 좌우 스윙. 동적 가동성.', 'leg swings warmup', 'Dynamic_Back_Stretch'),
  ('monster_walk',       'Monster Walk',       'hip',      '밴드 발목 or 무릎 - 외측으로 걷기. 엉덩이 중간둔근 활성화.', 'monster walk band glute activation', 'Mini_Band_Side_Walks'),
  ('cossack_squat',      'Cossack Squat',      'mobility', '넓게 서서 한 쪽 다리로 깊이 앉기. 고관절·내전근 가동성.', 'cossack squat', 'Side_Lateral_Lunge'),
  ('thoracic_rotation',  'Thoracic Rotation',  'mobility', '네발 자세에서 한쪽 손 머리 뒤 → 회전. 흉추 가동성.', 'thoracic spine rotation exercise', 'Thread_The_Needle'),
  ('scorpion_stretch',   'Scorpion Stretch',   'mobility', '엎드려 한 다리를 반대쪽으로 넘기기. 요추·고관절 가동성.', 'scorpion stretch mobility', 'Lying_Prone_Quadriceps'),
  ('ankle_mobility',     'Ankle Mobility',     'mobility', '벽 터치 발목 가동성. 거리 점진 증가.', 'ankle mobility wall touch', 'Calf_Stretch_Hands_Against_Wall'),
  ('frog_stretch',       'Frog Stretch',       'mobility', '개구리 자세로 내전근 신전.', 'frog stretch groin', 'Frog_Sit'),
  ('cat_cow',            'Cat-Cow',            'mobility', '네발 자세 척추 굴곡-신전 교대. 척추 가동성.', 'cat cow stretch', 'Cat_Stretch'),
  ('child_pose',         'Child''s Pose',      'mobility', '요가 아기 자세. 허리·엉덩이 신전.', 'childs pose yoga', 'Childs_Pose'),
  ('bridge_march',       'Bridge March',       'hip',      '엉덩이 브릿지 상태에서 교대로 다리 들기. 엉덩이 안정성.', 'bridge march glute', 'Butt_Lift_Bridge'),
  ('lateral_lunge',      'Lateral Lunge',      'quad',     '옆으로 큰 보폭 런지. 내전근·대퇴사두 강화.', 'lateral lunge', 'Side_Lateral_Lunge'),
  ('step_up',            'Step-Up',            'quad',     '박스/벤치에 한 다리 올라가기. 단측 하지 강화.', 'step up exercise', 'Dumbbell_Step_Ups'),
  ('rfess',              'RFESS',              'quad',     '뒤 발 올린 스플릿 스쿼트 (Rear-Foot Elevated Split Squat).', 'rear foot elevated split squat', 'Dumbbell_Bulgarian_Split_Squat'),
  ('medicine_ball_slam', 'Medicine Ball Slam', 'cardio',   '메디신볼을 머리 위에서 바닥으로 강하게 내리치기. 전신 파워.', 'medicine ball slam', 'Medicine_Ball_Chest_Pass'),
  ('kettlebell_swing',   'Kettlebell Swing',   'hip',      '케틀벨 러시아식 스윙. 고관절 힌지 파워.', 'kettlebell swing russian', 'Kettlebell_Swing'),
  ('hang_clean',         'Hang Clean',         'cardio',   '행잉 포지션에서 클린. 올림픽 리프트 변형.', 'hang clean technique', 'Hang_Clean'),
  ('box_jump',           'Box Jump',           'cardio',   '박스에 수직 점프. 하지 폭발력.', 'box jump', 'Box_Jump_(Multiple_Response)'),
  ('skater_jump',        'Skater Jump',        'cardio',   '옆으로 넓게 측면 점프. 외측 안정성 + 파워.', 'skater jump exercise', 'Lateral_Bound'),
  ('trap_bar_deadlift',  'Trap Bar Deadlift',  'quad',     '트랩바 데드리프트. 대퇴·엉덩이 복합.', 'trap bar deadlift', 'Trap_Bar_Deadlift'),
  ('back_squat',         'Back Squat',         'quad',     '바벨 백 스쿼트. 복합 하지 근력.', 'back squat form', 'Barbell_Squat'),
  ('front_squat',        'Front Squat',        'quad',     '바벨 프론트 스쿼트. 사두·코어 강조.', 'front squat', 'Barbell_Front_Squat'),
  ('suitcase_carry',     'Suitcase Carry',     'core',     '한 손 덤벨 들고 걷기. 측면 코어 안정성.', 'suitcase carry loaded', 'Farmers_Walk'),
  ('calf_raise',         'Calf Raise',         'calf',     '종아리 들어올리기 (단일/양측).', 'calf raise', 'Standing_Calf_Raises')
on conflict (name_key) do update
  set display_name     = excluded.display_name,
      category         = excluded.category,
      description      = excluded.description,
      youtube_query    = excluded.youtube_query,
      free_exercise_id = coalesce(excluded.free_exercise_id, exercise_media.free_exercise_id);

-- =========================================================================
-- 사진 연결 확정표 (2026-12-26). 이 표가 위의 free_exercise_id 를 모두 덮어쓴다
--   선수 앱에 나오므로 시작·끝 사진 두 장을 눈으로 보고 같은 동작인 것만 넣는다.
--   비슷한 운동으로 대신하지 않는다. 맞는 사진이 없으면 비워 둔다 (앱은 영상 찾기만 보여준다).
--   더할 때: 사진 자료(yuhonas/free-exercise-db, 저작권 없음)에 그 폴더가 있는지, 0.jpg·1.jpg 동작이 맞는지 확인
-- =========================================================================
insert into public.exercise_media (name_key, display_name, category, youtube_query) values
  ('world''s_greatest_stretch', 'World''s Greatest Stretch', 'mobility', 'World''s Greatest Stretch exercise'),
  ('child''s_pose', 'Child''s Pose', 'mobility', 'Child''s Pose exercise'),
  ('glute_bridge', 'Glute Bridge', 'hip', 'Glute Bridge exercise'),
  ('single_leg_glute_bridge', 'Single Leg Glute Bridge', 'hip', 'Single Leg Glute Bridge exercise'),
  ('lateral_band_walk', 'Lateral Band Walk', 'hip', 'Lateral Band Walk exercise'),
  ('plank', 'Plank', 'core', 'Plank exercise'),
  ('band_pallof_press', 'Band Pallof Press', 'core', 'Band Pallof Press exercise'),
  ('superman', 'Superman', 'core', 'Superman exercise'),
  ('bodyweight_squat', 'Bodyweight Squat', 'quad', 'Bodyweight Squat exercise'),
  ('goblet_squat', 'Goblet Squat', 'quad', 'Goblet Squat exercise'),
  ('split_squat', 'Split Squat', 'quad', 'Split Squat exercise'),
  ('bodyweight_split_squat', 'Bodyweight Split Squat', 'quad', 'Bodyweight Split Squat exercise'),
  ('walking_lunge', 'Walking Lunge', 'quad', 'Walking Lunge exercise'),
  ('romanian_deadlift', 'Romanian Deadlift', 'hamstring', 'Romanian Deadlift exercise'),
  ('single_leg_romanian_deadlift', 'Single Leg Romanian Deadlift', 'hamstring', 'Single Leg Romanian Deadlift exercise'),
  ('bodyweight_single_leg_rdl', 'Bodyweight Single Leg RDL', 'hamstring', 'Bodyweight Single Leg RDL exercise'),
  ('kneeling_hip_flexor_stretch', 'Kneeling Hip Flexor Stretch', 'mobility', 'Kneeling Hip Flexor Stretch exercise'),
  ('half_kneeling_hip_flexor_stretch', 'Half Kneeling Hip Flexor Stretch', 'mobility', 'Half Kneeling Hip Flexor Stretch exercise'),
  ('band_pull_apart', 'Band Pull Apart', 'upper', 'Band Pull Apart exercise'),
  ('foam_roll_quads', 'Foam Roll Quads', 'mobility', 'Foam Roll Quads exercise'),
  ('foam_roll_calves', 'Foam Roll Calves', 'mobility', 'Foam Roll Calves exercise'),
  ('foam_roll_glutes', 'Foam Roll Glutes', 'mobility', 'Foam Roll Glutes exercise'),
  ('foam_roll_hamstrings', 'Foam Roll Hamstrings', 'mobility', 'Foam Roll Hamstrings exercise')
on conflict (name_key) do nothing;

update public.exercise_media m
   set free_exercise_id = v.id
  from public.exercise_media k
  left join (values
    ('back_squat', 'Barbell_Squat'),
    ('barbell_row', 'Bent_Over_Barbell_Row'),
    ('bench_press', 'Barbell_Bench_Press_-_Medium_Grip'),
    ('box_jump', 'Front_Box_Jump'),
    ('broad_jump', 'Standing_Long_Jump'),
    ('bulgarian_split_squat', 'Split_Squat_with_Dumbbells'),
    ('rfess', 'Split_Squat_with_Dumbbells'),
    ('calf_raise', 'Standing_Calf_Raises'),
    ('cat_cow', 'Cat_Stretch'),
    ('child_pose', 'Childs_Pose'),
    ('dead_bug', 'Dead_Bug'),
    ('dumbbell_row', 'One-Arm_Dumbbell_Row'),
    ('front_plank', 'Plank'),
    ('front_squat', 'Front_Barbell_Squat'),
    ('glute_bridge_single', 'Single_Leg_Glute_Bridge'),
    ('hamstring_stretch', 'Standing_Hamstring_and_Calf_Stretch'),
    ('hang_clean', 'Hang_Clean'),
    ('hip_thrust', 'Barbell_Hip_Thrust'),
    ('incline_dumbbell_press', 'Incline_Dumbbell_Press'),
    ('lat_pulldown', 'Wide-Grip_Lat_Pulldown'),
    ('leg_swings', 'Front_Leg_Raises'),
    ('medicine_ball_slam', 'Overhead_Slam'),
    ('monster_walk', 'Monster_Walk'),
    ('nordic_hamstring_curl', 'Floor_Glute-Ham_Raise'),
    ('overhead_press', 'Standing_Military_Press'),
    ('pallof_press', 'Pallof_Press'),
    ('pull_up', 'Pullups'),
    ('russian_twist', 'Russian_Twist'),
    ('scorpion_stretch', 'Iron_Crosses_stretch'),
    ('side_plank', 'Side_Bridge'),
    ('single_leg_rdl', 'Kettlebell_One-Legged_Deadlift'),
    ('skater_jump', 'Lateral_Bound'),
    ('step_up', 'Dumbbell_Step_Ups'),
    ('trap_bar_deadlift', 'Trap_Bar_Deadlift'),
    ('world_greatest_stretch', 'Worlds_Greatest_Stretch'),
    ('world''s_greatest_stretch', 'Worlds_Greatest_Stretch'),
    ('child''s_pose', 'Childs_Pose'),
    ('glute_bridge', 'Butt_Lift_Bridge'),
    ('single_leg_glute_bridge', 'Single_Leg_Glute_Bridge'),
    ('lateral_band_walk', 'Monster_Walk'),
    ('plank', 'Plank'),
    ('band_pallof_press', 'Pallof_Press'),
    ('superman', 'Superman'),
    ('bodyweight_squat', 'Bodyweight_Squat'),
    ('goblet_squat', 'Goblet_Squat'),
    ('split_squat', 'Split_Squats'),
    ('bodyweight_split_squat', 'Split_Squats'),
    ('walking_lunge', 'Bodyweight_Walking_Lunge'),
    ('romanian_deadlift', 'Romanian_Deadlift'),
    ('single_leg_romanian_deadlift', 'Kettlebell_One-Legged_Deadlift'),
    ('bodyweight_single_leg_rdl', 'Kettlebell_One-Legged_Deadlift'),
    ('kneeling_hip_flexor_stretch', 'Kneeling_Hip_Flexor'),
    ('half_kneeling_hip_flexor_stretch', 'Kneeling_Hip_Flexor'),
    ('band_pull_apart', 'Band_Pull_Apart'),
    ('foam_roll_quads', 'Quadriceps-SMR'),
    ('foam_roll_calves', 'Calves-SMR'),
    ('foam_roll_glutes', 'Piriformis-SMR'),
    ('foam_roll_hamstrings', 'Hamstring-SMR')
  ) as v(name_key, id) on v.name_key = k.name_key
 where m.name_key = k.name_key
   and m.free_exercise_id is distinct from v.id;

-- =========================================================================
-- Name 정규화 함수
-- =========================================================================
create or replace function public.normalize_exercise_name(p_name text)
returns text
language sql
immutable
as $$
  -- 괄호 내용 제거 → trim → lower → 공백/하이픈 → underscore
  select lower(regexp_replace(
           regexp_replace(trim(p_name), '\s*\([^)]*\)', '', 'g'),
           '[\s\-]+', '_', 'g'
         ));
$$;

-- =========================================================================
-- RPC: get_exercise_media(names)
-- =========================================================================
-- 입력: names text[]
-- 출력: { ok, items: [ { input, matched, display_name, category, description, youtube_id, youtube_query, image_url } ] }
--       matched = true 면 큐레이트 라이브러리에 있음. false 면 YouTube 검색 폴백 (youtube_query = input).

create or replace function public.get_exercise_media(p_names text[])
returns jsonb
language sql
security invoker
stable
as $$
  with inputs as (
    select unnest(p_names) as input
  ),
  resolved as (
    select i.input,
           em.name_key,
           em.display_name,
           em.category,
           em.description,
           em.youtube_id,
           coalesce(em.youtube_query, em.display_name) as youtube_query,
           em.musclewiki_url,
           em.exrx_url,
           em.free_exercise_id,
           em.image_url,
           case when em.name_key is null then false else true end as matched
      from inputs i
      left join public.exercise_media em
        on em.name_key = public.normalize_exercise_name(i.input)
  )
  select jsonb_build_object(
    'ok', true,
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'input',            input,
        'matched',          matched,
        'display_name',     coalesce(display_name, input),
        'category',         category,
        'description',      description,
        'youtube_id',       youtube_id,
        'youtube_query',    coalesce(youtube_query, input),
        'musclewiki_url',   musclewiki_url,
        'exrx_url',         exrx_url,
        'free_exercise_id', free_exercise_id,
        'image_url',        image_url
      )
    ), '[]'::jsonb)
  ) from resolved;
$$;

revoke all on function public.get_exercise_media(text[]) from public, anon;
grant execute on function public.get_exercise_media(text[]) to authenticated, service_role;

-- 사용 예
--  select public.get_exercise_media(array['Nordic Hamstring Curl','알 수 없는 운동','Bench Press']);
