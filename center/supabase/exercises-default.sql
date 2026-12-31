-- 센터에 처음 넣는 운동 목록 59개. 자동 생성 파일이다. center/exercises.js 를 고치고 node center/tools/build-exercises.cjs 로 다시 만든다.
-- 운동과 부담 부위는 성환이 2026-12-31 확인했다(구단용 처방과 같은 표). 자세 설명은 예시다.
-- 실행 방법: 아래 '여기에_센터_ID' 를 teams.team_id 로 바꾼 뒤 실행한다. 이미 있는 이름은 건드리지 않는다. 무게는 넣지 않는다.
-- 구단용 DB에는 실행하지 않는다.
do $$
declare v_team text := '여기에_센터_ID';
begin
  if not exists (select 1 from public.teams where team_id = v_team) then raise exception '센터 ID 를 찾지 못했습니다. 파일 위쪽의 센터 ID 를 바꿔 주세요.'; end if;
  insert into public.exercises (team_id, name, record_kind, program_types, group_name, body_areas, load_type, default_sets, video_query, how_to, created_at)
  select v_team, x.name, x.kind, x.types::text[], x.grp, x.areas::text[], x.load, x.sets::jsonb, x.video, x.how_to, now() + x.no * interval '1 millisecond'
  from (values
    (1, '트랩바 데드리프트', 'kg', '{train}', '근력', '{ham,glute,back,knee,quad,ankle,foot}', 'heavy', '[[null,5],[null,5],[null,5]]', 'trap bar deadlift', '허리를 편 채 바닥을 밀어 일어납니다. 손잡이는 몸 가까이에 둡니다.'),
    (2, '루마니안 데드리프트', 'kg', '{train}', '근력', '{ham,glute,back,foot}', 'heavy', '[[null,8],[null,8],[null,8]]', 'romanian deadlift form', '무릎을 살짝 굽힌 채 엉덩이를 뒤로 보내며 내려갑니다. 허리는 편 채로 유지합니다.'),
    (3, '힙 쓰러스트', 'kg', '{train}', '근력', '{ham,glute,back}', 'heavy', '[[null,8],[null,8],[null,8]]', 'barbell hip thrust', '등 위쪽을 벤치에 대고, 몸통과 허벅지가 일직선이 될 때까지 엉덩이를 올립니다.'),
    (4, '고블릿 스쿼트', 'kg', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,back,foot}', 'heavy', '[[null,8],[null,8],[null,8]]', 'goblet squat', '무게를 가슴 앞에 붙이고, 무릎이 발끝과 같은 방향을 보게 앉습니다.'),
    (5, '백 스쿼트', 'kg', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,back,foot,shoulder}', 'heavy', '[[null,5],[null,5],[null,5]]', 'back squat form', '배에 힘을 주고 앉았다가 바닥을 밀며 일어납니다. 안전 바를 준비합니다.'),
    (6, '불가리안 스플릿 스쿼트', 'kg', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,foot,back}', 'heavy', '[[null,8],[null,8],[null,8]]', 'bulgarian split squat form', '뒷발을 벤치에 올리고 앞발로 버티며 내려갑니다. 좌우 각각 합니다.'),
    (7, '한 발 루마니안 데드리프트', 'kg', '{train}', '근력', '{ham,glute,back,ankle,foot}', 'heavy', '[[null,8],[null,8],[null,8]]', 'single leg romanian deadlift', '한 발로 서서 골반이 돌아가지 않게 상체를 숙입니다. 좌우 각각 합니다.'),
    (8, '스텝업', 'kg', '{train}', '근력', '{ham,quad,glute,knee,ankle,foot}', 'heavy', '[[null,8],[null,8],[null,8]]', 'dumbbell step up form', '올린 발로 밀어 올라갑니다. 아래쪽 발로 차지 않습니다. 좌우 각각 합니다.'),
    (9, '맨몸 스쿼트', 'reps', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,back,foot}', null, '[[10],[10]]', 'bodyweight squat', '발바닥 전체로 버티며 앉고, 무릎이 발끝과 같은 방향을 보게 합니다.'),
    (10, '맨몸 스플릿 스쿼트', 'reps', '{train}', '근력', '{ham,quad,groin,glute,knee,ankle,foot}', null, '[[8],[8]]', 'bodyweight split squat', '앞뒤로 발을 벌리고 똑바로 내려갑니다. 좌우 각각 합니다.'),
    (11, '박스 점프', 'reps', '{train}', '점프', '{knee,calf,ankle,foot,ham,quad,glute,groin,back}', 'jump', '[[3],[3],[3]]', 'box jump', '반동을 주어 뛰고 발바닥 전체로 부드럽게 착지합니다. 내려올 때는 걸어서 내려옵니다.'),
    (12, '옆으로 점프', 'reps', '{train}', '점프', '{knee,groin,ankle,foot,ham,quad,glute,calf,back}', 'jump', '[[3],[3],[3]]', 'lateral bound exercise', '한 발로 옆으로 뛰어 반대 발로 착지하고, 멈춘 뒤 다시 뜁니다.'),
    (13, '스냅다운 착지', 'reps', '{boost}', '점프', '{ham,quad,groin,glute,knee,calf,ankle,foot,back}', 'jump', '[[3],[3]]', 'snap down landing drill', '발끝으로 섰다가 빠르게 앉으며 착지 자세로 멈춥니다.'),
    (14, '20m 스프린트', 'run', '{train}', '스피드', '{ham,calf,foot,quad,groin,glute,knee,ankle,back}', 'jump', '[[20,3.4],[20,3.4],[20,3.4]]', '20m sprint technique', '상체를 앞으로 기울여 출발하고 점점 세웁니다.'),
    (15, '벤치프레스', 'kg', '{train}', '상체', '{shoulder}', 'heavy', '[[null,8],[null,8],[null,8]]', 'bench press form', '발을 바닥에 붙이고 바를 가슴까지 내렸다가 밀어 올립니다. 보조자나 안전 바를 준비합니다.'),
    (16, '푸시업', 'reps', '{train,boost}', '상체', '{shoulder,foot,ankle,back}', null, '[[10],[10]]', 'push up form', '머리부터 발목까지 곧게 유지하며 가슴을 바닥 가까이 내립니다.'),
    (17, '무릎 대고 푸시업', 'reps', '{boost}', '상체', '{shoulder,knee,back}', null, '[[10],[10]]', 'knee push up form', '무릎을 바닥에 대고, 머리부터 무릎까지 곧게 유지하며 내려갑니다.'),
    (18, '풀업', 'reps', '{train,boost}', '상체', '{shoulder}', null, '[[5],[5],[5]]', 'pull up form', '팔을 편 자세에서 시작해 턱이 바 위로 올라올 때까지 당깁니다.'),
    (19, '랫 풀다운', 'kg', '{train,boost}', '상체', '{shoulder}', null, '[[null,10],[null,10],[null,10]]', 'lat pulldown form', '가슴을 편 채 바를 쇄골 쪽으로 당깁니다. 몸을 뒤로 젖히지 않습니다.'),
    (20, '앉아서 밴드 로우', 'reps', '{boost}', '상체', '{shoulder}', null, '[[12],[12]]', 'seated band row', '허리를 편 채 팔꿈치를 뒤로 당기며 어깨뼈를 모읍니다.'),
    (21, '밴드 풀어파트', 'reps', '{boost}', '상체', '{shoulder}', null, '[[12],[12]]', 'band pull apart', '팔을 편 채 밴드를 양옆으로 벌리며 어깨뼈를 모읍니다.'),
    (22, '앉아서 어깨 뒤로 모으기', 'reps', '{boost,act}', '상체', '{shoulder}', null, '[[10],[10]]', 'seated scapular squeeze', '앉아서 어깨를 으쓱하지 않고 어깨뼈만 뒤로 모읍니다.'),
    (23, '데드버그', 'reps', '{boost,act}', '코어', '{groin}', null, '[[8],[8]]', 'dead bug exercise', '허리를 바닥에 붙인 채 반대쪽 팔과 다리를 천천히 뻗습니다.'),
    (24, '누워서 뒤꿈치 번갈아 대기', 'reps', '{boost,act}', '코어', '{}', null, '[[8],[8]]', 'supine heel taps core', '누워서 무릎을 들고, 허리를 바닥에 붙인 채 뒤꿈치를 번갈아 바닥에 댑니다.'),
    (25, '버드독', 'reps', '{boost,act}', '코어', '{knee,shoulder,back}', null, '[[6],[6]]', 'bird dog exercise', '네발 자세에서 반대쪽 팔과 다리를 뻗습니다. 허리가 꺾이지 않게 합니다. 좌우 각각 합니다.'),
    (26, '밴드 팔로프 프레스', 'reps', '{boost}', '코어', '{shoulder}', null, '[[10],[10]]', 'pallof press', '몸통이 돌아가지 않게 버티며 밴드를 앞으로 밉니다.'),
    (27, '플랭크', 'time', '{boost}', '코어', '{shoulder,foot,ankle,back}', null, '[[30],[30]]', 'front plank', '팔꿈치를 어깨 아래에 두고 머리부터 발목까지 곧게 유지합니다.'),
    (28, '사이드 플랭크', 'time', '{boost}', '코어', '{shoulder,foot,ankle,back}', null, '[[20],[20]]', 'side plank', '팔꿈치를 어깨 아래에 두고 몸을 옆으로 곧게 버팁니다.'),
    (29, '베어 홀드', 'time', '{boost}', '코어', '{shoulder,knee,foot,back,quad}', null, '[[20],[20]]', 'bear hold exercise', '네발 자세에서 무릎을 바닥에서 조금 띄우고 버팁니다.'),
    (30, 'Nordic', 'reps', '{boost}', '부상 예방', '{ham,knee,calf}', 'eccentric', '[[4],[4]]', 'nordic hamstring curl', '발목을 고정하고 무릎부터 어깨까지 곧게 편 채 천천히 내려갑니다. 버티기 어려우면 손으로 짚습니다.'),
    (31, '햄스트링 워크아웃', 'reps', '{boost}', '부상 예방', '{ham,glute,back}', null, '[[4],[4]]', 'hamstring walkout bridge', '브리지 자세에서 발을 조금씩 앞으로 걸었다가 돌아옵니다.'),
    (32, '다리를 멀리 둔 브리지 버티기', 'time', '{boost,act}', '부상 예방', '{ham,glute,back}', null, '[[20],[20]]', 'long lever glute bridge hold', '발을 멀리 두고 엉덩이를 올려 버팁니다. 허리를 젖히지 않습니다.'),
    (33, '코펜하겐 짧게', 'time', '{boost}', '부상 예방', '{groin,knee,shoulder}', null, '[[15],[15]]', 'short lever copenhagen plank', '위쪽 무릎을 벤치에 대고 옆으로 버팁니다. 발목을 대는 방법보다 쉽습니다.'),
    (34, '무릎 사이 공 누르기', 'time', '{boost,act}', '부상 예방', '{groin}', null, '[[10],[10]]', 'adductor ball squeeze', '무릎 사이에 공을 끼우고 아프지 않은 세기로 누르며 버팁니다.'),
    (35, '카프 레이즈', 'reps', '{boost}', '부상 예방', '{calf,ankle,foot}', null, '[[10],[10]]', 'calf raise', '발끝으로 천천히 올라가고 천천히 내려옵니다.'),
    (36, '두 발 글루트 브리지', 'reps', '{boost,act}', '부상 예방', '{ham,glute,back}', null, '[[10],[10]]', 'glute bridge form', '두 발로 바닥을 밀어 엉덩이를 올립니다. 허리를 젖히지 않습니다.'),
    (37, '한 발 글루트 브리지', 'reps', '{boost,act}', '부상 예방', '{ham,glute,back}', null, '[[6],[6]]', 'single leg glute bridge', '한 발로 바닥을 밀어 엉덩이를 올립니다. 허리를 젖히지 않습니다. 좌우 각각 합니다.'),
    (38, '클램셸', 'reps', '{boost,act}', '부상 예방', '{glute}', null, '[[10],[10]]', 'clamshell exercise', '옆으로 누워 발을 붙인 채 위쪽 무릎을 엽니다. 골반은 움직이지 않습니다. 좌우 각각 합니다.'),
    (39, '옆으로 누워 다리 들기', 'reps', '{boost,act}', '부상 예방', '{glute}', null, '[[10],[10]]', 'side lying hip abduction', '옆으로 누워 위쪽 다리를 조금 뒤로 보내며 올립니다. 좌우 각각 합니다.'),
    (40, '밴드 옆으로 걷기', 'reps', '{boost,act}', '부상 예방', '{glute,knee,groin,ankle,foot}', null, '[[10],[10]]', 'mini band lateral walk', '무릎을 살짝 굽히고 밴드가 느슨해지지 않게 옆으로 걷습니다. 좌우 각각 합니다.'),
    (41, '앉아서 무릎 펴기(밴드)', 'reps', '{boost}', '부상 예방', '{quad,knee}', null, '[[10],[10]]', 'seated band knee extension', '앉아서 발목에 밴드를 걸고 무릎을 천천히 폅니다. 좌우 각각 합니다.'),
    (42, '한 발 서기', 'time', '{boost,act}', '부상 예방', '{ankle,foot,calf,knee}', null, '[[20],[20]]', 'single leg balance exercise', '한 발로 서서 무릎과 골반이 흔들리지 않게 버팁니다. 좌우 각각 합니다.'),
    (43, 'A 마치', 'reps', '{act}', '활성화', '{quad,calf,foot,groin,ankle,glute,knee}', null, '[[10],[10]]', 'A march drill', '무릎을 골반 높이까지 올리며 걷습니다. 뛰지 않습니다. 좌우 각각 셉니다.'),
    (44, '벽 앞 무릎 밀기', 'reps', '{act}', '가동성', '{calf,ankle,foot,knee}', null, '[[8]]', 'knee to wall ankle mobility', '발을 바닥에 붙인 채 무릎을 벽 쪽으로 천천히 밉니다. 좌우 각각 합니다.'),
    (45, '90/90 고관절 전환', 'reps', '{act,rest}', '가동성', '{groin,glute,knee,back}', null, '[[6]]', '90 90 hip switch', '앉아서 두 무릎을 좌우로 천천히 넘깁니다.'),
    (46, '런지 자세 몸통 돌리기', 'reps', '{act}', '가동성', '{quad,groin,knee,back,ankle,foot,glute,ham}', null, '[[4]]', 'lunge with thoracic rotation', '런지 자세로 앉아 앞다리 쪽으로 몸통을 천천히 돌립니다. 좌우 각각 합니다.'),
    (47, '네발 자세 흉추 회전', 'reps', '{act,rest}', '가동성', '{shoulder,knee,back}', null, '[[6]]', 'quadruped thoracic rotation', '네발 자세에서 한 손을 머리 뒤에 두고 가슴을 옆으로 엽니다. 좌우 각각 합니다.'),
    (48, '앉아서 몸통 돌리기', 'reps', '{act,rest}', '가동성', '{back}', null, '[[8]]', 'seated trunk rotation', '앉아서 골반은 그대로 두고 가슴을 좌우로 천천히 돌립니다.'),
    (49, '가벼운 자전거', 'min', '{rest,act}', '가벼운 유산소', '{ham,quad,knee,calf,ankle,foot,glute,groin}', null, '[[10]]', 'easy recovery cycling', '옆 사람과 편하게 말할 수 있는 세기로 탑니다.'),
    (50, '폼롤러 허벅지 앞', 'time', '{rest}', '폼롤러', '{quad,shoulder,knee}', null, '[[60]]', 'foam roll quads', '아프지 않은 세기로 천천히 굴립니다.'),
    (51, '폼롤러 종아리', 'time', '{rest}', '폼롤러', '{calf,ankle}', null, '[[60]]', 'foam roll calves', '아프지 않은 세기로 천천히 굴립니다.'),
    (52, '폼롤러 엉덩이', 'time', '{rest}', '폼롤러', '{glute,back}', null, '[[60]]', 'foam roll glutes', '아프지 않은 세기로 천천히 굴립니다.'),
    (53, '고관절 앞 스트레칭', 'time', '{rest}', '스트레칭', '{quad,knee,groin,back}', null, '[[30],[30]]', 'kneeling hip flexor stretch', '한쪽 무릎을 꿇고 골반을 앞으로 보냅니다. 허리는 젖히지 않습니다.'),
    (54, '햄스트링 스트레칭', 'time', '{rest}', '스트레칭', '{ham,back}', null, '[[30],[30]]', 'hamstring stretch', '당기는 느낌까지만 하고 반동을 주지 않습니다.'),
    (55, '종아리 스트레칭', 'time', '{rest}', '스트레칭', '{calf,ankle,foot}', null, '[[30],[30]]', 'calf stretch wall', '뒤꿈치를 바닥에 붙이고 벽을 밉니다.'),
    (56, '고양이-소 자세', 'reps', '{rest}', '요가', '{back,knee}', null, '[[8]]', 'cat cow yoga', '숨을 내쉬며 등을 말고, 들이쉬며 가슴을 폅니다.'),
    (57, '아기 자세', 'time', '{rest}', '요가', '{knee,ankle,back,glute,quad}', null, '[[60]]', 'childs pose yoga', '엉덩이를 뒤꿈치 쪽으로 보내고 편하게 호흡합니다.'),
    (58, '다운독 자세', 'time', '{rest}', '요가', '{ham,calf,shoulder,foot,ankle,back}', null, '[[30]]', 'downward dog yoga', '무릎을 조금 굽혀도 됩니다. 등을 길게 폅니다.'),
    (59, '누워서 복식 호흡', 'min', '{rest,act}', '요가', '{}', null, '[[3]]', 'diaphragmatic breathing', '누워서 코로 들이쉬며 배를 부풀리고 입으로 길게 내쉽니다.')
  ) x(no, name, kind, types, grp, areas, load, sets, video, how_to)
  on conflict (team_id, name) do nothing;
end $$;
