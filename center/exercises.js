// 센터에 처음 넣어 주는 운동 목록. 운동, 세트, 부담 부위, 설명은 성환이 확인하지 않은 예시다.
// 가상 회원 화면과 center/supabase/exercises-default.sql 이 함께 쓴다. 고치면 다시 만든다:
//   node center/tools/build-exercises.cjs
// types: train 훈련 / boost 보강 / act 액티베이션(경기 전날·당일) / rest 회복. areas: 부담이 가는 부위. load: heavy 고중량 / jump 점프·스프린트 / eccentric 강한 이심성
(function (root) {
  const reps = (n, ...v) => Array.from({ length: n }, () => [...v]);
  const x = (name, kind, types, group, areas, load, sets, video, how_to) => ({ name, kind, types: types.split(' '), group, areas: areas ? areas.split(' ') : [], load: load || null, sets, video, how_to });
  // 엉덩이(glute)와 발(foot)은 시안에 없던 부위다. 앱의 통증 부위에는 있어서 관련 운동에 더했다
  root.CENTER_EXERCISES = [
    x('트랩바 데드리프트', 'kg', 'train', '근력', 'ham glute back knee', 'heavy', reps(3, null, 5), 'trap bar deadlift', '허리를 편 채 바닥을 밀어 일어납니다. 손잡이는 몸 가까이에 둡니다.'),
    x('힙 쓰러스트', 'kg', 'train', '근력', 'ham glute', 'heavy', reps(3, null, 8), 'barbell hip thrust', '등 위쪽을 벤치에 대고, 몸통과 허벅지가 일직선이 될 때까지 엉덩이를 올립니다.'),
    x('고블릿 스쿼트', 'kg', 'train', '근력', 'ham quad groin glute knee ankle back', 'heavy', reps(3, null, 8), 'goblet squat', '무게를 가슴 앞에 붙이고, 무릎이 발끝과 같은 방향을 보게 앉습니다.'),
    x('벤치프레스', 'kg', 'train', '근력', 'shoulder', 'heavy', reps(3, null, 8), 'bench press form', '발을 바닥에 붙이고 바를 가슴까지 내렸다가 밀어 올립니다. 보조자나 안전 바를 준비합니다.'),
    x('푸시업', 'reps', 'train boost', '상체', 'shoulder', '', reps(3, 8), 'push up form', '머리부터 발목까지 곧게 유지하며 가슴을 바닥 가까이 내립니다.'),
    x('풀업', 'reps', 'train', '근력', 'shoulder', '', reps(3, 5), 'pull up form', '팔을 편 자세에서 시작해 턱이 바 위로 올라올 때까지 당깁니다.'),
    x('맨몸 스쿼트', 'reps', 'train', '근력', 'ham quad groin glute knee ankle back', '', reps(3, 10), 'bodyweight squat', '발바닥 전체로 버티며 앉고, 무릎이 발끝과 같은 방향을 보게 합니다.'),
    x('박스 점프', 'reps', 'train', '점프', 'knee calf ankle foot', 'jump', reps(3, 5), 'box jump', '반동을 주어 뛰고 발바닥 전체로 부드럽게 착지합니다. 내려올 때는 걸어서 내려옵니다.'),
    x('옆으로 점프', 'reps', 'train', '점프', 'knee groin ankle foot', 'jump', reps(3, 5), 'lateral bound exercise', '한 발로 옆으로 뛰어 반대 발로 착지하고, 멈춘 뒤 다시 뜁니다.'),
    x('20m 스프린트', 'run', 'train', '스피드', 'ham calf foot', 'jump', reps(4, 20, 3.4), '20m sprint technique', '상체를 앞으로 기울여 출발하고 점점 세웁니다.'),
    x('플랭크', 'time', 'train boost', '코어', 'shoulder', '', reps(2, 30), 'front plank', '팔꿈치를 어깨 아래에 두고 머리부터 발목까지 곧게 유지합니다.'),
    x('데드버그', 'reps', 'boost act', '코어', '', '', reps(2, 8), 'dead bug exercise', '허리를 바닥에 붙인 채 반대쪽 팔과 다리를 천천히 뻗습니다.'),
    x('밴드 팔로프 프레스', 'reps', 'boost', '코어', '', '', reps(2, 10), 'pallof press', '몸통이 돌아가지 않게 버티며 밴드를 앞으로 밉니다.'),
    x('사이드 플랭크', 'time', 'boost', '코어', 'shoulder', '', reps(2, 20), 'side plank', '팔꿈치를 어깨 아래에 두고 몸을 옆으로 곧게 버팁니다.'),
    x('코펜하겐 짧게', 'time', 'boost', '부상 예방', 'groin knee', '', reps(2, 20), 'short lever copenhagen plank', '위쪽 무릎을 벤치에 대고 옆으로 버팁니다. 발목을 대는 방법보다 쉽습니다.'),
    x('Nordic', 'reps', 'boost', '부상 예방', 'ham knee', 'eccentric', reps(2, 4), 'nordic hamstring curl', '발목을 고정하고 무릎부터 어깨까지 곧게 편 채 천천히 내려갑니다. 버티기 어려우면 손으로 짚습니다.'),
    x('카프 레이즈', 'reps', 'boost', '부상 예방', 'calf ankle foot', '', reps(2, 10), 'calf raise', '발끝으로 천천히 올라가고 천천히 내려옵니다.'),
    x('밴드 풀어파트', 'reps', 'boost', '상체', '', '', reps(2, 12), 'band pull apart', '팔을 편 채 밴드를 양옆으로 벌리며 어깨뼈를 모읍니다.'),
    x('벽 앞 무릎 밀기', 'reps', 'act', '가동성', 'calf ankle', '', reps(1, 8), 'knee to wall ankle mobility', '발을 바닥에 붙인 채 무릎을 벽 쪽으로 천천히 밉니다. 좌우 각각 합니다.'),
    x('네발 자세 흉추 회전', 'reps', 'act', '가동성', 'shoulder', '', reps(1, 6), 'quadruped thoracic rotation', '네발 자세에서 한 손을 머리 뒤에 두고 가슴을 옆으로 엽니다. 좌우 각각 합니다.'),
    x('런지 자세 몸통 돌리기', 'reps', 'act', '가동성', 'quad groin knee back', '', reps(1, 4), 'lunge with thoracic rotation', '런지 자세로 앉아 앞다리 쪽으로 몸통을 천천히 돌립니다. 좌우 각각 합니다.'),
    x('밴드 옆으로 걷기', 'reps', 'act', '활성화', 'glute knee', '', reps(2, 10), 'mini band lateral walk', '무릎을 살짝 굽히고 밴드가 느슨해지지 않게 옆으로 걷습니다. 좌우 각각 합니다.'),
    x('한 발 글루트 브리지', 'reps', 'act', '활성화', 'ham glute', '', reps(2, 6), 'single leg glute bridge', '한 발로 바닥을 밀어 엉덩이를 올립니다. 허리를 젖히지 않습니다. 좌우 각각 합니다.'),
    x('A 마치', 'reps', 'act', '활성화', 'quad calf foot', '', reps(2, 10), 'A march drill', '무릎을 골반 높이까지 올리며 걷습니다. 뛰지 않습니다. 좌우 각각 셉니다.'),
    x('가벼운 자전거', 'min', 'rest', '가벼운 유산소', 'ham quad knee calf ankle', '', reps(1, 15), 'easy recovery cycling', '옆 사람과 편하게 말할 수 있는 세기로 탑니다.'),
    x('폼롤러 허벅지 앞', 'time', 'rest', '폼롤러', 'quad', '', reps(1, 60), 'foam roll quads', '아프지 않은 세기로 천천히 굴립니다.'),
    x('폼롤러 종아리', 'time', 'rest', '폼롤러', 'calf', '', reps(1, 60), 'foam roll calves', '아프지 않은 세기로 천천히 굴립니다.'),
    x('폼롤러 엉덩이', 'time', 'rest', '폼롤러', 'glute back', '', reps(1, 60), 'foam roll glutes', '아프지 않은 세기로 천천히 굴립니다.'),
    x('고관절 앞 스트레칭', 'time', 'rest', '스트레칭', 'quad', '', reps(2, 30), 'kneeling hip flexor stretch', '한쪽 무릎을 꿇고 골반을 앞으로 보냅니다. 허리는 젖히지 않습니다.'),
    x('햄스트링 스트레칭', 'time', 'rest', '스트레칭', 'ham back', '', reps(2, 30), 'hamstring stretch', '당기는 느낌까지만 하고 반동을 주지 않습니다.'),
    x('종아리 스트레칭', 'time', 'rest', '스트레칭', 'calf ankle', '', reps(2, 30), 'calf stretch wall', '뒤꿈치를 바닥에 붙이고 벽을 밉니다.'),
    x('고양이-소 자세', 'reps', 'rest', '요가', '', '', reps(1, 8), 'cat cow yoga', '숨을 내쉬며 등을 말고, 들이쉬며 가슴을 폅니다.'),
    x('아기 자세', 'time', 'rest', '요가', 'knee', '', reps(1, 60), 'childs pose yoga', '엉덩이를 뒤꿈치 쪽으로 보내고 편하게 호흡합니다.'),
    x('다운독 자세', 'time', 'rest', '요가', 'ham calf shoulder', '', reps(1, 30), 'downward dog yoga', '무릎을 조금 굽혀도 됩니다. 등을 길게 폅니다.'),
  ];
})(typeof window === 'undefined' ? globalThis : window);
