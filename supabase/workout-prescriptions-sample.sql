-- A-Minjun 보강운동 샘플 2건
-- 적용: supabase/workout-prescriptions.sql 먼저 적용 후 실행.

delete from public.workout_prescriptions where player_id = 'A-Minjun';

do $$
declare
  t date := (now() at time zone 'Asia/Seoul')::date;
  v_coach uuid;
begin
  select id into v_coach from auth.users where email = 'kisuhw19@gmail.com' limit 1;

  -- 1) ACTIVE — 햄스트링 비대칭 교정 (Nordic 테스트 비대칭 8.3% 대응)
  insert into public.workout_prescriptions
    (player_id, title, description, from_date, to_date, status, items, prescribed_by)
  values (
    'A-Minjun',
    '햄스트링 비대칭 교정 — 3주 집중',
    'Nordic 비대칭 비율이 1.8% → 8.3% 로 상승. 우측 햄스트링 이심성 강화 중심.',
    t - 7,
    t + 14,
    'active',
    jsonb_build_array(
      jsonb_build_object('name','Nordic Hamstring Curl', 'sets', 3, 'reps', 6,  'duration_s', null, 'sides','both',   'notes','천천히 (5초 하강) · 이심성 강조'),
      jsonb_build_object('name','Single Leg RDL',         'sets', 3, 'reps', 10, 'duration_s', null, 'sides','right',  'notes','우측 우선 · 좌측 1:1.5 비율'),
      jsonb_build_object('name','Copenhagen Plank',       'sets', 2, 'reps', null,'duration_s', 30,  'sides','both',   'notes','고관절 내전근 활성화'),
      jsonb_build_object('name','Glute Bridge (single)',  'sets', 3, 'reps', 12, 'duration_s', null, 'sides','right',  'notes','엉덩이 수축 2초 홀드'),
      jsonb_build_object('name','Hamstring Stretch',      'sets', 2, 'reps', null,'duration_s', 45,  'sides','both',   'notes','PNF 방식 — 저항 5초 후 이완')
    ),
    v_coach
  );

  -- 2) COMPLETED — 복부·코어 안정화 (지난달 완료)
  insert into public.workout_prescriptions
    (player_id, title, description, from_date, to_date, status, items, prescribed_by)
  values (
    'A-Minjun',
    '코어 안정화 — 월간',
    '여름 리그 대비 코어 안정성 집중.',
    t - 45,
    t - 15,
    'completed',
    jsonb_build_array(
      jsonb_build_object('name','Front Plank',   'sets', 3, 'reps', null, 'duration_s', 45, 'sides','both',  'notes','호흡 유지'),
      jsonb_build_object('name','Side Plank',    'sets', 3, 'reps', null, 'duration_s', 30, 'sides','both',  'notes','양쪽 각각'),
      jsonb_build_object('name','Dead Bug',      'sets', 3, 'reps', 10,   'duration_s', null,'sides','both', 'notes','허리 눌러 지면 밀착'),
      jsonb_build_object('name','Bird Dog',      'sets', 3, 'reps', 8,    'duration_s', null,'sides','both', 'notes','반대 손/발 뻗기 2초 홀드')
    ),
    v_coach
  );
end $$;

-- 확인
--  select public.get_workout_prescriptions('A-Minjun', null);
