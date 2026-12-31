// 가상 회원 24명 (시안의 이름과 상황). 실제 사람이 아니다. 저장 형식은 진짜 DB 와 같아서 화면의 계산을 그대로 거친다.
// 오늘은 2026-12-29 화요일로 고정한다.
(function (root) {
  const TODAY = '2026-12-29';
  const add = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const rep = (n, ...v) => Array.from({ length: n }, () => [...v]);
  const hours = (t) => { const m = /(\d+)시간(?: (\d+)분)?/.exec(t || ''); return m ? Number(m[1]) + Number(m[2] || 0) / 60 : null; };
  const day = (s) => `2026-${s.split('/').map((x) => x.padStart(2, '0')).join('-')}`;

  // wk: 오늘부터 7일. T 소속팀 훈련, G 경기, Lhh:mm 레슨. noplan: 회원이 일정을 넣지 않음
  // yes: [어제 뛴 시간, RPE], ex: [운동, 기록 방식, 날짜 순서대로 세트], fat·sore·sleep: 오늘 아침 답
  const P = [
    { id: 'a', name: '김가상', pos: 'MF', nth: 9, wk: ['L16:00', 'T', 'L16:00', 'T', 'G', '', ''], fat: 3, sore: 3, sleep: '7시간 20분', yes: [90, 6], next: '트랩바 82.5kg 시도, 착지할 때 무릎 방향 보기', dates: ['12/17', '12/22', '12/24'], ex: [['트랩바 데드리프트', 'kg', rep(3, 77.5, 5), rep(3, 80, 5), rep(3, 80, 5)], ['박스 점프', 'reps', 0, 0, rep(3, 5)], ['코펜하겐 짧게', 'time', 0, 0, rep(2, 20)], ['Nordic', 'reps', rep(2, 4), 0, 0]], hist: [['11/30', '발목', '왼쪽, 착지하다가 살짝 접질렸어요', 4]] },
    { id: 'b', name: '이예시', pos: 'WF', nth: 4, wk: ['L17:00', 'T', 'T', 'T', 'G', '', 'T'], base: 4, fat: 5, sore: 6, sleep: '6시간 40분', yes: [80, 8], pain: ['햄스트링', '오른쪽, 빠르게 뛸 때 당겨요'], next: '스프린트 자세 이어서, 30m 3회까지', dates: ['12/15', '12/22'], ex: [['20m 스프린트', 'run', 0, [[20, 3.25], [20, 3.2], [20, 3.2], [20, 3.15]]], ['힙 쓰러스트', 'kg', rep(3, 50, 8), rep(3, 60, 8)]], hist: [['12/13', '햄스트링', '오른쪽, 경기 끝나고 뻐근해요', 3], ['10/25', '햄스트링', '오른쪽, 전력으로 뛴 뒤 당겨요', 5]] },
    { id: 'c', name: '박견본', pos: 'CB', nth: 12, wk: ['L18:00', 'G', '', '', 'T', '', 'L18:00'], fat: 3, sore: 2, sleep: '7시간 50분', yes: [60, 4], nogps: 1, next: '경기 전날이면 가볍게, 상체와 가동성 위주', dates: ['12/23'], ex: [['벤치프레스', 'kg', rep(3, 60, 5)], ['고블릿 스쿼트', 'kg', rep(3, 24, 8)]] },
    { id: 'd', name: '최모의', pos: 'FB', nth: 2, wk: ['L19:00', '', '', '', 'L11:00', '', ''], noplan: 1, miss: 3, only: 1, nowatch: 1, next: '스쿼트 자세 다시 확인', dates: ['12/26'], ex: [['맨몸 스쿼트', 'reps', rep(2, 10)]] },
    { id: 'e', name: '정시안', pos: 'GK', nth: 7, wk: ['L20:00', 'T', 'T', '', 'T', 'G', ''], base: 4, fat: 8, sore: 5, sleep: '5시간 10분', yes: [100, 8], up: 1, tired: 1, next: '옆으로 뛰는 점프 이어서, 양은 그대로', dates: ['12/18', '12/22'], ex: [['풀업', 'reps', rep(3, 5), rep(3, 6)], ['옆으로 점프', 'reps', 0, rep(3, 5)]], hist: [['12/5', '어깨', '오른쪽, 다이빙하고 나서 아파요', 2]] },
    { id: 'f', name: '한샘플', pos: 'FB', nth: 6, wk: ['T', 'L17:00', 'T', 'T', 'G', '', ''], base: 3, fat: 5, sore: 4, sleep: '7시간', yes: [90, 7], pain: ['발목', '왼쪽, 어제 훈련 뒤 부었어요'], next: '한 발 착지 연습 이어서', dates: ['12/16', '12/23'], ex: [['맨몸 스쿼트', 'reps', rep(3, 10), rep(3, 12)], ['사이드 플랭크', 'time', 0, rep(2, 20)]], hist: [['11/18', '발목', '왼쪽, 방향을 바꿀 때 불안해요', 6]] },
    { id: 'g', name: '오보기', pos: 'MF', nth: 10, wk: ['', 'T', 'L18:00', 'T', '', 'G', ''], base: 3, fat: 6, sore: 6, sleep: '7시간 10분', yes: [90, 9], played: 1, next: '경기 다음 날은 회복부터', dates: ['12/17', '12/24'], ex: [['트랩바 데드리프트', 'kg', rep(3, 70, 5), rep(3, 72.5, 5)], ['플랭크', 'time', rep(2, 30), rep(2, 40)]], hist: [['12/7', '무릎', '왼쪽, 계단에서 조금 불편해요', 2]] },
    { id: 'h', name: '윤가명', pos: 'WF', nth: 3, wk: ['', '', '', '', '', '', ''], noplan: 1, miss: 5, nowatch: 1, next: '달리기 자세 다시 확인', dates: ['12/10', '12/17'], ex: [['맨몸 스쿼트', 'reps', rep(2, 10), rep(3, 10)]] },
    { id: 'i', name: '서임시', pos: 'CB', nth: 15, wk: ['T', 'T', 'L19:00', 'T', 'G', '', ''], fat: 2, sore: 3, sleep: '7시간 40분', yes: [80, 5], next: '코어 버티는 시간 늘리기', dates: ['12/12', '12/19'], ex: [['플랭크', 'time', rep(2, 40), rep(2, 45)], ['힙 쓰러스트', 'kg', rep(3, 70, 8), rep(3, 75, 8)]] },
    { id: 'j', name: '조예제', pos: 'GK', nth: 8, wk: ['T', '', 'T', '', 'T', 'G', 'L17:00'], fat: 3, sore: 3, sleep: '7시간 30분', yes: [60, 4], lessonYes: '17:00', next: '옆으로 움직이기 이어서', dates: ['12/21', '12/28'], ex: [['푸시업', 'reps', rep(3, 10), rep(3, 12)], ['데드버그', 'reps', rep(2, 8), rep(2, 10)]] },
  ];
  const more = (id, name, pos, nth, ago, wk, fat, sore, sleep, o = {}) => P.push({ id, name, pos, nth, wk, fat, sore, sleep, yes: o.noplan ? null : [80, 5], next: '지난번 운동 이어서', dates: [`12/${29 - ago}`], ex: [['플랭크', 'time', rep(2, 30)], ['맨몸 스쿼트', 'reps', rep(3, 10)]], ...o });
  more('k', '강보기', 'MF', 11, 5, ['T', 'T', 'T+L19:30', 'T', 'G', '', ''], 3, 2, '7시간 10분');
  more('l', '남가상', 'CB', 5, 6, ['T', 'T+L18:00', 'T', 'T', 'G', '', 'T'], 2, 2, '7시간 30분');
  more('m', '도예시', 'FB', 20, 4, ['', '', '', '', 'L11:00', '', ''], 3, 3, '7시간', { noplan: 1, nogps: 1 });
  more('n', '류견본', 'WF', 7, 3, ['T', 'T', 'T', '', 'T', 'G', ''], 4, 3, '6시간 50분', { later: ['2027-01-06', '17:00'] });
  more('o', '문모의', 'GK', 9, 5, ['', 'T', 'T+L20:00', 'T', 'G', '', ''], 2, 3, '7시간 40분');
  more('p', '배시안', 'MF', 13, 6, ['T', 'T', 'L17:00', '', 'G', '', ''], 7, 6, '5시간 40분', { base: 3, up: 1, tired: 1 });
  more('q', '백샘플', 'CB', 4, 4, ['G', '', 'T', 'T', 'L14:00', '', 'T'], 3, 2, '7시간 20분', { nogps: 1 });
  more('r', '성임시', 'FW', 16, 6, ['', '', 'L17:30', '', '', '', ''], 0, 0, '', { noplan: 1, miss: 2, base: 3, nowatch: 1 });
  more('s', '송가명', 'FB', 6, 5, ['T', 'T', 'L18:30', 'T', 'G', '', ''], 4, 5, '7시간', { base: 3, pain: ['종아리', '오른쪽, 계단 내려갈 때 아파요'] });
  more('t', '신예제', 'MF', 3, 4, ['T', '', 'T+L20:30', 'T', '', 'G', ''], 3, 3, '7시간 10분');
  more('u', '안가공', 'WF', 12, 9, ['', '', '', '', '', '', ''], 3, 3, '7시간 30분', { nogps: 1, yes: null, rest: 1 }); // 일정을 넣었는데 이번 주 일정이 없는 회원
  more('v', '양보기', 'CB', 8, 1, ['T', 'T', 'T', 'T', '', 'G', 'L18:00'], 3, 4, '7시간', { nogps: 1 });
  more('w', '유가상', 'MF', 18, 5, ['T', 'T+L19:00', 'T', 'T', 'G', '', ''], 2, 2, '8시간');
  more('x', '임예시', 'FW', 2, 6, ['T', 'T', '', 'T', 'G', '', 'L17:00'], 4, 3, '6시간 40분');

  const WAVE = [0, 1, 0, -1, 0, 1, 0, 0, 1, -1, 0, 1, 0, 0];
  function inputsOf(p) {
    const k = p.id.charCodeAt(0), base = p.base || p.fat || 3, hrv0 = 58 + (k % 14), rhr0 = 50 + (k % 8), dev = k % 3 ? 'whoop' : 'apple_health', out = [];
    for (let b = 91; b >= 0; b--) { // b 일 전
      const date = add(TODAY, -b), w = WAVE[b % 14], pay = {}, answered = p.only ? b === 3 : p.miss ? b >= p.miss : true;
      if (answered) {
        const f = b ? Math.max(1, base + w) : p.fat, s = b ? Math.max(1, Math.min(4, base) + (b % 5 === 0 ? 1 : 0)) : p.sore;
        pay.wellness_self_report = { fatigue_1_10: f, soreness_1_10: s, stress_1_10: null, mood_1_10: null, sleep_hours: null, total: null, pain: false, survey_version: 2, submitted_source: 'app_direct' };
        pay.pain_areas = [];
      }
      if (!p.nowatch) {
        const last = hours(p.sleep), sleep = b ? 7.2 + ((k * 3 + b * 5) % 9 - 4) / 10 : last, vit = (v, amp, end) => (b ? v + Math.round((((k * 3 + b * 7) % 5) - 2) * amp) : v + end);
        pay[dev] = { sleep_hours: Math.round(sleep * 100) / 100, resting_hr_bpm: vit(rhr0, 1, p.tired ? 7 : 0), [dev === 'whoop' ? 'hrv_rmssd_ms' : 'hrv_sdnn_ms']: vit(hrv0, 2, p.tired ? -14 : 1) };
      }
      out.push({ date, injury: false, payload: pay });
    }
    // 훈련 기록: 어제까지 62일. 일주일에 경기 1번, 쉬는 날 1번
    const past = [];
    if (p.yes) for (let b = 62; b >= 1; b--) {
      const wd = (8 - (b % 7)) % 7, jit = (((k * 7 + b * 5) % 9) - 4) / 40, last = b === 1, sc = p.up ? (b <= 7 ? 1.4 : 0.45) : 1;
      const match = last ? !!p.played : wd === 5, min = last ? p.yes[0] : wd === 6 ? 0 : match ? 90 : Math.round([80, 80, 90, 70, 60][wd] * sc * (1 + jit) / 5) * 5, rpe = last ? p.yes[1] : match ? 8 : [5, 6, 7, 5, 4][wd];
      if (!min) continue;
      const date = add(TODAY, -b), row = out[91 - b], kind = match ? 'match' : last && p.lessonYes ? 'lesson' : 'training';
      row.payload.rpe_sessions = [{ period: 'afternoon', rpe, duration_min: min }]; row.payload.internal_load = { rpe, duration_min: min };
      if (!p.nogps && kind !== 'lesson') row.payload.gps_sessions = [{ period: 'afternoon', session_type: match ? 'match' : 'training', source: 'player_manual', duration_min: min, total_distance_m: Math.round(min * (match ? 105 : 68) * (1 + jit) / 10) * 10, hsr_distance_m: Math.round(min * (match ? 8.5 : 5) * (1 + jit * 2) / 10) * 10, max_velocity_kmh: Math.round(((match ? 30 : 27.5) + jit * 12) * 10) / 10 }];
      past.push({ id: `${p.id}-p${b}`, date, kind, time: kind === 'lesson' ? `${p.lessonYes}:00` : null, title: kind === 'match' ? '상대 미정' : kind === 'lesson' ? '레슨' : '소속팀 훈련' });
    }
    const hurt = (row, area, quote) => { row.injury = true; row.payload.pain_areas = [area]; row.payload.pain_detail = quote; if (row.payload.wellness_self_report) row.payload.wellness_self_report.pain = true; };
    for (const [d, area, quote, n] of p.hist || []) for (let i = 0; i < n; i++) hurt(out.find((r) => r.date === add(day(d), i)), area, quote);
    if (p.pain) hurt(out[91], p.pain[0], p.pain[1]);
    return { inputs: out, past };
  }

  // 화면이 쓰는 저장소. api.js 의 가상 회원용이 읽고 고친다. 새로고침하면 처음으로 돌아간다
  root.centerDemo = function () {
    const lib = root.CENTER_EXERCISES.map((e, i) => ({ id: `e${i + 1}`, name: e.name, kind: e.kind, types: e.types, group: e.group, areas: e.areas, load: e.load, sets: e.sets, how_to: e.how_to, video: e.video }));
    const idOf = (n) => lib.find((e) => e.name === n).id;
    const members = P.map((p) => {
      const { inputs, past } = inputsOf(p), noplan = !!p.noplan, events = [...past];
      p.wk.forEach((w, i) => w.split('+').filter(Boolean).forEach((v) => events.push({ id: `${p.id}-${i}${v[0]}`, date: add(TODAY, i), kind: v === 'T' ? 'training' : v === 'G' ? 'match' : 'lesson', time: v[0] === 'L' ? `${v.slice(1)}:00` : null, duration_min: v[0] === 'L' ? 60 : null, title: v === 'T' ? '소속팀 훈련' : v === 'G' ? '상대 미정' : '레슨' })));
      if (p.later) events.push({ id: `${p.id}-later`, date: p.later[0], kind: 'lesson', time: `${p.later[1]}:00`, duration_min: 60, title: '레슨' });
      const lessons = p.dates.map((d, i) => ({ id: `${p.id}-w${i}`, date: day(d), channel: 'lesson', plan_id: null, updated_at: `${day(d)}T12:00:00Z`, memo: null, next_plan: i === p.dates.length - 1 ? p.next : null, message: null,
        items: p.ex.filter((x) => x[2 + i]).map((x) => ({ exercise_id: idOf(x[0]), name: x[0], kind: x[1], sets: x[2 + i], target: x[2 + i], source: 'coach' })) })).reverse();
      return { id: p.id, name: p.name, position: p.pos, inputs, events, lessons, lesson_count: Math.max(p.wk[0].startsWith('L') ? p.nth - 1 : p.nth, lessons.length), plan_days: noplan ? [] : [...(p.yes || p.rest ? Array.from({ length: 62 }, (_, i) => add(TODAY, i - 62)) : []), ...Array.from({ length: 7 }, (_, i) => add(TODAY, i))],
        acked: false, sent: null, messages: [], request: { i: { id: 'r1', body: '상체 위주로 30분 하고 싶어요', created_at: `${TODAY}T09:10:00+09:00` }, f: { id: 'r2', body: '집에서 할 수 있는 운동 부탁드려요', created_at: `${TODAY}T10:25:00+09:00` } }[p.id] || null, med: { pending: p.pain ? { since: TODAY, date: TODAY, reported_at: `${TODAY}T08:00:00+09:00`, areas: [p.pain[0]], detail: p.pain[1] } : null, injuries: [], watch: null } };
    });
    const prog = (id, name, items) => ({ id, name, by: '한코치', items: items.map(([n, sets]) => ({ exercise_id: idOf(n), name: n, kind: lib.find((e) => e.name === n).kind, sets })) });
    return { team: { id: 'demo', name: '가상 센터' }, today: TODAY, lib, members, programs: [prog('s1', '경기 이틀 전 보강', [['플랭크', rep(2, 30)], ['데드버그', rep(2, 8)], ['코펜하겐 짧게', rep(2, 20)]]), prog('s2', '하체 근력 기본', [['트랩바 데드리프트', rep(3, null, 5)], ['맨몸 스쿼트', rep(3, 10)], ['박스 점프', rep(3, 5)]])] };
  };
})(typeof window === 'undefined' ? globalThis : window);
