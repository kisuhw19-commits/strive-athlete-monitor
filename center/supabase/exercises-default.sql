-- 센터에 처음 넣는 운동 목록 34개. 자동 생성 파일이다. center/exercises.js 를 고치고 node center/tools/build-exercises.cjs 로 다시 만든다.
-- !! 운동, 세트, 부담 부위, 자세 설명은 성환이 확인하지 않은 예시다. 실제 회원에게 쓰기 전에 확인한다.
-- 실행 방법: 아래 '여기에_센터_ID' 를 teams.team_id 로 바꾼 뒤 실행한다. 이미 있는 이름은 건드리지 않는다. 무게는 넣지 않는다.
-- 구단용 DB에는 실행하지 않는다.
do $$
declare v_team text := '여기에_센터_ID';
begin
  if not exists (select 1 from public.teams where team_id = v_team) then raise exception '센터 ID 를 찾지 못했습니다. 파일 위쪽의 센터 ID 를 바꿔 주세요.'; end if;
  insert into public.exercises (team_id, name, record_kind, program_types, group_name, body_areas, load_type, default_sets, video_query, how_to, created_at)
  select v_team, x.name, x.kind, x.types::text[], x.grp, x.areas::text[], x.load, x.sets::jsonb, x.video, x.how_to, now() + x.no * interval '1 millisecond'
  from (values
    (1, '트랩바 데드리프트', 'kg', '{train}', '근력', '{ham,glute,back,knee}', 'heavy', '[[null,5],[null,5],[null,5]]', 'trap bar deadlift', '허리를 편 채 바닥을 밀어 일어납니다. 손잡이는 몸 가까이에 둡니다.'),
    (2, '힙 쓰러스트', 'kg', '{train}', '근력', '{ham,glute}', 'heavy', '[[null,8],[null,8],[null,8]]', 'barbell hip thrust', '등 위쪽을 벤치에 대고, 몸통과 허벅지가 일직선이 될 때까지 엉덩이를 올립니다.'),
    (3, '고블릿 스쿼트', 'kg', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,back}', 'heavy', '[[null,8],[null,8],[null,8]]', 'goblet squat', '무게를 가슴 앞에 붙이고, 무릎이 발끝과 같은 방향을 보게 앉습니다.'),
    (4, '벤치프레스', 'kg', '{train}', '근력', '{shoulder}', 'heavy', '[[null,8],[null,8],[null,8]]', 'bench press form', '발을 바닥에 붙이고 바를 가슴까지 내렸다가 밀어 올립니다. 보조자나 안전 바를 준비합니다.'),
    (5, '푸시업', 'reps', '{train,boost}', '상체', '{shoulder}', null, '[[8],[8],[8]]', 'push up form', '머리부터 발목까지 곧게 유지하며 가슴을 바닥 가까이 내립니다.'),
    (6, '풀업', 'reps', '{train}', '근력', '{shoulder}', null, '[[5],[5],[5]]', 'pull up form', '팔을 편 자세에서 시작해 턱이 바 위로 올라올 때까지 당깁니다.'),
    (7, '맨몸 스쿼트', 'reps', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,back}', null, '[[10],[10],[10]]', 'bodyweight squat', '발바닥 전체로 버티며 앉고, 무릎이 발끝과 같은 방향을 보게 합니다.'),
    (8, '박스 점프', 'reps', '{train}', '점프', '{knee,calf,ankle,foot}', 'jump', '[[5],[5],[5]]', 'box jump', '반동을 주어 뛰고 발바닥 전체로 부드럽게 착지합니다. 내려올 때는 걸어서 내려옵니다.'),
    (9, '옆으로 점프', 'reps', '{train}', '점프', '{knee,groin,ankle,foot}', 'jump', '[[5],[5],[5]]', 'lateral bound exercise', '한 발로 옆으로 뛰어 반대 발로 착지하고, 멈춘 뒤 다시 뜁니다.'),
    (10, '20m 스프린트', 'run', '{train}', '스피드', '{ham,calf,foot}', 'jump', '[[20,3.4],[20,3.4],[20,3.4],[20,3.4]]', '20m sprint technique', '상체를 앞으로 기울여 출발하고 점점 세웁니다.'),
    (11, '플랭크', 'time', '{train,boost}', '코어', '{shoulder}', null, '[[30],[30]]', 'front plank', '팔꿈치를 어깨 아래에 두고 머리부터 발목까지 곧게 유지합니다.'),
    (12, '데드버그', 'reps', '{boost,act}', '코어', '{}', null, '[[8],[8]]', 'dead bug exercise', '허리를 바닥에 붙인 채 반대쪽 팔과 다리를 천천히 뻗습니다.'),
    (13, '밴드 팔로프 프레스', 'reps', '{boost}', '코어', '{}', null, '[[10],[10]]', 'pallof press', '몸통이 돌아가지 않게 버티며 밴드를 앞으로 밉니다.'),
    (14, '사이드 플랭크', 'time', '{boost}', '코어', '{shoulder}', null, '[[20],[20]]', 'side plank', '팔꿈치를 어깨 아래에 두고 몸을 옆으로 곧게 버팁니다.'),
    (15, '코펜하겐 짧게', 'time', '{boost}', '부상 예방', '{groin,knee}', null, '[[20],[20]]', 'short lever copenhagen plank', '위쪽 무릎을 벤치에 대고 옆으로 버팁니다. 발목을 대는 방법보다 쉽습니다.'),
    (16, 'Nordic', 'reps', '{boost}', '부상 예방', '{ham,knee}', 'eccentric', '[[4],[4]]', 'nordic hamstring curl', '발목을 고정하고 무릎부터 어깨까지 곧게 편 채 천천히 내려갑니다. 버티기 어려우면 손으로 짚습니다.'),
    (17, '카프 레이즈', 'reps', '{boost}', '부상 예방', '{calf,ankle,foot}', null, '[[10],[10]]', 'calf raise', '발끝으로 천천히 올라가고 천천히 내려옵니다.'),
    (18, '밴드 풀어파트', 'reps', '{boost}', '상체', '{}', null, '[[12],[12]]', 'band pull apart', '팔을 편 채 밴드를 양옆으로 벌리며 어깨뼈를 모읍니다.'),
    (19, '벽 앞 무릎 밀기', 'reps', '{act}', '가동성', '{calf,ankle}', null, '[[8]]', 'knee to wall ankle mobility', '발을 바닥에 붙인 채 무릎을 벽 쪽으로 천천히 밉니다. 좌우 각각 합니다.'),
    (20, '네발 자세 흉추 회전', 'reps', '{act}', '가동성', '{shoulder}', null, '[[6]]', 'quadruped thoracic rotation', '네발 자세에서 한 손을 머리 뒤에 두고 가슴을 옆으로 엽니다. 좌우 각각 합니다.'),
    (21, '런지 자세 몸통 돌리기', 'reps', '{act}', '가동성', '{quad,groin,knee,back}', null, '[[4]]', 'lunge with thoracic rotation', '런지 자세로 앉아 앞다리 쪽으로 몸통을 천천히 돌립니다. 좌우 각각 합니다.'),
    (22, '밴드 옆으로 걷기', 'reps', '{act}', '활성화', '{glute,knee}', null, '[[10],[10]]', 'mini band lateral walk', '무릎을 살짝 굽히고 밴드가 느슨해지지 않게 옆으로 걷습니다. 좌우 각각 합니다.'),
    (23, '한 발 글루트 브리지', 'reps', '{act}', '활성화', '{ham,glute}', null, '[[6],[6]]', 'single leg glute bridge', '한 발로 바닥을 밀어 엉덩이를 올립니다. 허리를 젖히지 않습니다. 좌우 각각 합니다.'),
    (24, 'A 마치', 'reps', '{act}', '활성화', '{quad,calf,foot}', null, '[[10],[10]]', 'A march drill', '무릎을 골반 높이까지 올리며 걷습니다. 뛰지 않습니다. 좌우 각각 셉니다.'),
    (25, '가벼운 자전거', 'min', '{rest}', '가벼운 유산소', '{ham,quad,knee,calf,ankle}', null, '[[15]]', 'easy recovery cycling', '옆 사람과 편하게 말할 수 있는 세기로 탑니다.'),
    (26, '폼롤러 허벅지 앞', 'time', '{rest}', '폼롤러', '{quad}', null, '[[60]]', 'foam roll quads', '아프지 않은 세기로 천천히 굴립니다.'),
    (27, '폼롤러 종아리', 'time', '{rest}', '폼롤러', '{calf}', null, '[[60]]', 'foam roll calves', '아프지 않은 세기로 천천히 굴립니다.'),
    (28, '폼롤러 엉덩이', 'time', '{rest}', '폼롤러', '{glute,back}', null, '[[60]]', 'foam roll glutes', '아프지 않은 세기로 천천히 굴립니다.'),
    (29, '고관절 앞 스트레칭', 'time', '{rest}', '스트레칭', '{quad}', null, '[[30],[30]]', 'kneeling hip flexor stretch', '한쪽 무릎을 꿇고 골반을 앞으로 보냅니다. 허리는 젖히지 않습니다.'),
    (30, '햄스트링 스트레칭', 'time', '{rest}', '스트레칭', '{ham,back}', null, '[[30],[30]]', 'hamstring stretch', '당기는 느낌까지만 하고 반동을 주지 않습니다.'),
    (31, '종아리 스트레칭', 'time', '{rest}', '스트레칭', '{calf,ankle}', null, '[[30],[30]]', 'calf stretch wall', '뒤꿈치를 바닥에 붙이고 벽을 밉니다.'),
    (32, '고양이-소 자세', 'reps', '{rest}', '요가', '{}', null, '[[8]]', 'cat cow yoga', '숨을 내쉬며 등을 말고, 들이쉬며 가슴을 폅니다.'),
    (33, '아기 자세', 'time', '{rest}', '요가', '{knee}', null, '[[60]]', 'childs pose yoga', '엉덩이를 뒤꿈치 쪽으로 보내고 편하게 호흡합니다.'),
    (34, '다운독 자세', 'time', '{rest}', '요가', '{ham,calf,shoulder}', null, '[[30]]', 'downward dog yoga', '무릎을 조금 굽혀도 됩니다. 등을 길게 폅니다.')
  ) x(no, name, kind, types, grp, areas, load, sets, video, how_to)
  on conflict (team_id, name) do nothing;
end $$;
