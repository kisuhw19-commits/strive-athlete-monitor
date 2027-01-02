// 회원 한 명의 상태 계산: 컨디션, 일정, 어제 훈련, ACWR, 통증 이력. 화면 없이 시험할 수 있다.
// 컨디션 판정은 구단용 frontend/morning-check.js, ACWR 은 frontend/acwr-table.js 를 그대로 불러 쓴다. 여기서 기준을 새로 만들지 않는다.
(function (root) {
  const M = root.StriveMorning, S = root.StriveSessions, G = root.CenterSuggest;
  const CARE_DAYS = 7; // "챙길 차례" 기준: 레슨도 한마디도 없던 날 수 (예시 기준, 성환 확인 전)
  const DOW = ['일', '월', '화', '수', '목', '금', '토'], KR = 'Asia/Seoul';
  const add = (d, n) => M.addDays(d, n), dow = (d) => DOW[new Date(`${d}T00:00:00Z`).getUTCDay()];
  const gap = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`, kdate = (d) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
  const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
  const dayName = (d, today) => { const n = gap(today, d); return n === 0 ? '오늘' : n === 1 ? '내일' : n < 7 ? `${dow(d)}요일` : `${kdate(d)}(${dow(d)})`; };

  // daily_inputs 한 줄 → 구단용 판정이 읽는 모양 (frontend/morning-check.js 의 select 와 같다)
  const slim = (i) => { const p = i.payload || {}; return { date: i.date, injury: i.injury === true, wellness: p.wellness_self_report, whoop: p.whoop, apple_health: p.apple_health, samsung_health: p.samsung_health, garmin: p.garmin, pain: p.pain_areas, pain_detail: p.pain_detail, sessions: p.rpe_sessions }; };
  const noon = (today) => new Date(`${today}T12:00:00+09:00`);
  const assess = (m, today) => M.assess({ id: m.id, name: m.name, timezone: KR }, m.rows, noon(today), m.med);
  const answer = (rows, d) => { const r = rows.find((x) => x.date === d), w = M.wellness(r?.wellness); return w && w.fatigue != null && w.soreness != null ? { fatigue: 11 - w.fatigue, soreness: 11 - w.soreness } : null; }; // 회원이 답한 숫자 그대로 (높을수록 힘듦)
  const usualFatigue = (rows, today) => { const v = rows.filter((r) => r.date < today && gap(r.date, today) <= 28).map((r) => answer(rows, r.date)?.fatigue).filter((x) => x != null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const deviceOf = (rows, today) => M.pickDevice(rows.map((r) => ({ ...r, w: M.wellness(r.wellness) })), today);
  const sleepOf = (rows, today) => { const d = deviceOf(rows, today), r = rows.find((x) => x.date === today), v = d && r ? M.deviceValues(r[d.key]) : null; return v ? M.okSleep(v.sleep) : null; };

  // ───── 통증 ─────
  // 오늘 답, 아직 분류하지 않은 신고, 끝나지 않은 부상을 모두 본다. 서버의 확인(오늘 답과 부상)보다 넓다
  function painOf(m, today) {
    const r = m.rows.find((x) => x.date === today), list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim() && x !== '없음') : []);
    const names = [], cleared = m.med && !m.med.pending && r?.injury; // 이미 분류한 신고
    if (r?.injury && !cleared) names.push(...(list(r.pain).length ? list(r.pain) : ['부위 모름']));
    if (m.med?.pending) names.push(...(list(m.med.pending.areas).length ? m.med.pending.areas : ['부위 모름']));
    for (const i of m.med?.injuries || []) if (i.stage !== 'full') names.push(i.area);
    const areas = [...new Set(names)], detail = (r?.injury && r.pain_detail) || m.med?.pending?.detail || '';
    return { areas, codes: [...new Set(areas.map(G.areaCode))], part: areas.join(', '), quote: String(detail || '').trim() };
  }

  // 운동을 고를 때 피할 부위. 확인을 마쳤어도 신고한 당일(서버도 막는다)과 지켜보는 동안에는 뺀다
  function avoidOf(m, today) {
    const p = painOf(m, today); if (p.codes.length) return { ...p, checked: null };
    const r = m.rows.find((x) => x.date === today), w = m.med?.watch, now = r?.injury ? ((Array.isArray(r.pain) ? r.pain : []).filter((x) => x && x !== '없음')) : null;
    const areas = [...new Set([...(now ? (now.length ? now : ['부위 모름']) : []), ...(w ? (w.areas?.length ? w.areas : ['부위 모름']) : [])])];
    return { areas, codes: [...new Set(areas.map(G.areaCode))], part: areas.join(', '), quote: '', checked: !areas.length ? null : w ? 'watch' : 'fit' };
  }

  // ───── 홈 카드 ─────
  // asked: 코치가 만나서 물어본 답 { pain: 'y'|'n', area, tired: 'l'|'m'|'h' } (이 기기에만 있음)
  function status(m, today, asked) {
    const a = assess(m, today), ans = answer(m.rows, today), sleep = sleepOf(m.rows, today), say = [ans && `피로 ${ans.fatigue} · 근육통 ${ans.soreness}`, sleep != null && `수면 ${M.hm(sleep)}`].filter(Boolean).join(' · ');
    if (m.hurt) return { rank: 0, key: 'pain', tag: '통증', text: m.hurt === 'hurt' ? '보낸 운동을 하다가 아파서 멈춤' : '불편한 곳이 있다고 답함', a };
    if (a.group === 'pain') { const p = painOf(m, today); return { rank: 1, key: 'pain', tag: '통증', text: p.part ? `${p.part} 통증${p.quote ? ` · "${p.quote}"` : ''}` : a.pain[0], a }; }
    if (asked?.done) {
      if (asked.pain === 'y') return { rank: 1, key: 'pain', tag: '통증', text: `물어봄: ${G.AREAS[asked.area]} 통증`, a };
      const f = { l: '낮음', m: '보통', h: '높음' }[asked.tired];
      return asked.tired === 'h' ? { rank: 2, key: 'tired', tag: '피곤함', text: '물어봄: 통증 없음, 피로 높음', a } : { rank: 4, key: 'ok', tag: '평소와 비슷', text: `물어봄: 통증 없음, 피로 ${f}`, a };
    }
    if (a.level === 'first' || a.level === 'check') {
      const u = usualFatigue(m.rows, today), own = ans && u != null && ans.fatigue - u >= 1.5;
      return { rank: 2, key: 'tired', tag: '피곤함', text: own ? `피로 ${ans.fatigue} (평소 ${Math.round(u)})${sleep != null ? ` · 수면 ${M.hm(sleep)}` : ''}` : a.check.join(' · '), a };
    }
    if (!a.answered) { const last = [...m.rows].reverse().find((r) => r.date < today && answer(m.rows, r.date)); return { rank: 3, key: 'none', tag: '답 없음', text: last ? `마지막 답 ${kdate(last.date)}` : '답한 적 없음', a }; }
    return { rank: 4, key: 'ok', tag: m.med?.watch ? '지켜보는 중' : '평소와 비슷', text: a.level === 'note' ? `${say} · 참고: ${a.why}` : say, a };
  }
  // 컨디션 점수: 회원 앱과 같은 계산(supabase/functions/my-condition/score.ts). 80 이 그 회원의 평소다.
  // 회원 상세(91일 기록)로만 계산한다. 홈 목록의 28일로 계산하면 회원 앱과 다른 점수가 나올 수 있다. 순서를 정하거나 운동을 고르는 데 쓰지 않는다.
  const SCORE_NAME = { fatigue: '피로', soreness: '근육통', sleep: '수면', hrv: 'HRV', rhr: '안정시 심박' };
  function score(m, today) {
    if (m.hurt || painOf(m, today).codes.length) return { text: '통증 확인 먼저' };
    const r = root.CenterScore.conditionScore(m.rows, noon(today), KR, m.med);
    if (r.state === 'pain') return { text: '통증 확인 먼저' };
    if (r.state === 'no_answer') return { text: '오늘 답이 없습니다' };
    if (r.state === 'collecting') return { text: r.remaining > 0 ? `${r.remaining}일 데이터가 더 필요합니다` : '다음에 답하는 날부터 보입니다' };
    const say = (i, v) => (v == null ? '–' : i.key === 'sleep' ? M.hm(v) : G.num(v)), low = r.items.filter((i) => i.score < 70).map((i) => SCORE_NAME[i.key]);
    return { value: r.score, text: low.length ? `평소보다 안 좋음: ${low.join(', ')}` : r.score >= 90 ? '평소보다 좋습니다' : '평소와 비슷합니다', only: r.answers_only, items: r.items.map((i) => `${SCORE_NAME[i.key]} ${say(i, i.value)} (평소 ${say(i, i.usual)})`) }; // 명세 §6.2.2: 항목 값과 평소 값을 늘 함께 보여준다
  }
  const silentDays = (m, today) => { const last = [...m.rows].reverse().find((r) => r.date <= today && answer(m.rows, r.date)); return last ? gap(last.date, today) : null; };

  // 앞으로 7일. team: null 이면 회원이 일정을 넣지 않은 것, [] 와 '' 는 넣었는데 일정이 없는 것
  function week(m, today) {
    const ev = m.events || [], plan = new Set(m.plan_days || []);
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = add(today, i), on = ev.filter((e) => e.date === d), match = on.find((e) => e.kind === 'match'), team = on.find((e) => !['match', 'lesson', 'rest', 'other', 'travel'].includes(e.kind)), les = on.filter((e) => e.kind === 'lesson');
      return { date: d, label: i ? dow(d) : '오늘', type: match ? 'match' : team ? 'training' : '', known: plan.has(d) || !!match || !!team, match, team, lessons: les, others: on.filter((e) => e.kind === 'other') };
    });
    const entered = days.some((d) => d.known), i = days.findIndex((d) => d.type === 'match');
    return { days, entered, empty: entered && days.every((d) => d.known && !d.type), md: i < 0 ? undefined : i, matchText: i < 0 ? '' : i === 0 ? '오늘 경기' : i === 1 ? '내일 경기' : `${dow(days[i].date)}요일 경기` };
  }
  // 일정 칸에 적는 경기 글. 정하지 않은 상대팀("상대 미정")은 쓰지 않는다
  const matchLabel = (e) => ['경기', hhmm(e?.time), { home: '홈', away: '원정' }[e?.home_away], e?.title && e.title !== '상대 미정' && `vs ${e.title}`].filter(Boolean).join(' ');
  const nextLesson = (m, today) => (m.next_lesson ? `${gap(today, m.next_lesson.date) === 0 ? '오늘' : gap(today, m.next_lesson.date) === 1 ? '내일' : `${md(m.next_lesson.date)}(${dow(m.next_lesson.date)})`} ${hhmm(m.next_lesson.time)}`.trim() : '없음');
  const lessonToday = (m, today) => (m.events || []).filter((e) => e.kind === 'lesson' && e.date === today).sort((a, b) => hhmm(a.time).localeCompare(hhmm(b.time)))[0] || null;
  const careDays = (m, today) => (m.last_care ? Math.max(0, gap(m.last_care, today)) : null);
  const careDue = (m, today) => { const n = careDays(m, today); return !lessonToday(m, today) && (n == null || n >= CARE_DAYS); };

  // ───── 어제 훈련 ─────
  function dayLoad(inputs, d) {
    const p = inputs.find((i) => i.date === d)?.payload, gps = S.counted(p?.gps_sessions);
    const l = S.list(p?.rpe_sessions, gps), t = S.day(l), n = (k, f) => { const v = gps.map((g) => Number(g?.[k])).filter((x) => x > 0); return v.length ? f(v) : null; }, sum = (v) => v.reduce((a, b) => a + b, 0);
    const min = t.duration_min ?? n('duration_min', sum);
    // sRPE = RPE × 훈련 시간(분). 두 번 훈련한 날은 시간을 모두 알 때만 더한다
    return { min, rpe: t.rpe, srpe: t.srpe ?? (l.length === 1 && min ? t.rpe * min : null), km: n('total_distance_m', sum) == null ? null : n('total_distance_m', sum) / 1000, hsr: n('hsr_distance_m', sum), top: n('max_velocity_kmh', (v) => Math.max(...v)) };
  }
  function yesterday(inputs, events, today) {
    const d = add(today, -1), x = dayLoad(inputs, d), on = (events || []).filter((e) => e.date === d), match = on.some((e) => e.kind === 'match'), lesson = on.some((e) => e.kind === 'lesson'), team = on.some((e) => !['match', 'lesson', 'rest', 'other', 'travel'].includes(e.kind));
    return { ...x, match, title: match ? '어제 경기' : '어제 훈련', what: match || x.min == null ? '' : lesson && !team ? '센터 레슨' : '소속팀', played: match && x.min >= G.PLAYED };
  }

  // ───── ACWR: 구단용과 같은 계산 (명세 §5.5 B-02, D-07, D-08) ─────
  const monday = (d) => add(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
  // 센터 규칙: 회원이 소속팀 훈련을 넣은 주에만 빈 날을 쉰 날(0)로 본다. 레슨만 있는 주는 훈련 일정을 넣지 않은 주다.
  // 회원이 "없음" 이라고 직접 고른 날은 쉰 날이다. 레슨이 있던 날에 RPE 가 없으면 쉰 날이 아니라 기록이 빠진 날이다
  function schedule(events, planDays) {
    const ev = (events || []).filter((e) => !['other', 'travel'].includes(e.kind)), weeks = new Set(ev.filter((e) => !['lesson', 'match', 'rest'].includes(e.kind)).map((e) => monday(e.date))), busy = new Set(ev.map((e) => e.date));
    return [
      ...ev.filter((e) => e.kind !== 'lesson' || weeks.has(monday(e.date))).map((e) => ({ date: e.date, type: e.kind === 'lesson' ? 'training' : e.kind, individual: true })),
      ...(planDays || []).filter((d) => !busy.has(d)).map((d) => ({ date: d, type: 'rest', individual: true })),
    ];
  }
  function acwr(m, today) {
    const lessons = new Set((m.events || []).filter((e) => e.kind === 'lesson').map((e) => e.date));
    const T = root.StriveAcwr.acwrTable(m.inputs.map((i) => ({ date: i.date, payload: i.payload, injury_reported: i.injury })), schedule(m.events, (m.plan_days || []).filter((d) => !lessons.has(d))), today, 1);
    const box = (c) => {
      const v = c.acwr;
      if (v != null) return { v, tag: v > 1.5 ? '부하 급증, 확인' : v > 1.3 ? '부하 증가, 확인' : v < 0.8 ? '저부하' : '평소 수준', tone: v > 1.5 ? 'red' : v > 1.3 ? 'amb' : '', as_of: c.as_of };
      return { v: null, why: !c.days ? '기록이 없습니다.' : c.days < root.StriveAcwr.MIN_DAYS ? `기록이 ${c.days}일입니다. ${root.StriveAcwr.MIN_DAYS}일부터 계산합니다.` : c.missing >= 3 ? `최근 7일 중 ${c.missing}일의 기록이 없습니다.` : '최근 28일에 빠진 기록이 많습니다.' };
    };
    return { rpe: box(T.srpe[0]), gps: T.total_distance[0].days ? box(T.total_distance[0]) : null };
  }

  // ───── 통증 이력 (최근 3개월) ─────
  function painHistory(inputs, today) {
    const out = [];
    for (const i of [...inputs].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      if (i.date > today || gap(i.date, today) > 91) continue;
      const p = i.payload || {}, w = p.wellness_self_report, areas = (Array.isArray(p.pain_areas) ? p.pain_areas : []).filter((x) => x && x !== '없음'), last = out[out.length - 1];
      if (i.injury) {
        const key = areas.join(', ') || '부위 모름';
        if (last && !last.end && last.area === key) last.to = i.date; else out.push({ from: i.date, to: i.date, area: key, quote: String(p.pain_detail || '').trim(), end: null });
      } else if (w && last && !last.end && (w.pain === false || Array.isArray(p.pain_areas))) last.end = i.date; // 회원이 직접 "없음" 이라고 답한 날
    }
    return out.reverse().map((x) => ({ ...x, days: x.end ? gap(x.from, x.end) : null }));
  }

  // ───── 제안에 쓰는 상태 ─────
  function context(m, today, asked) {
    const p = avoidOf(m, today), st = status(m, today), wk = week(m, today), y = yesterday(m.inputs, m.events, today), away = !lessonToday(m, today), silent = silentDays(m, today);
    const c = { away, md: wk.md, matchText: wk.matchText, pain: p.codes, part: p.part, quote: p.quote, checked: p.checked, tired: st.key === 'tired', tiredText: st.key === 'tired' ? `${st.text}입니다.` : '', played: y.played, playedMin: y.min == null ? null : Math.round(y.min), fresh: (m.lesson_count || 0) < G.FRESH, ask: !st.a.answered && !p.codes.length, silent };
    if (m.hurt && !c.pain.length) { c.pain = ['unknown']; c.checked = null; c.part = '아픈 곳을 확인하지 않은'; c.quote = m.hurt === 'hurt' ? '보낸 운동을 하다가 아파서 멈췄어요' : '불편한 곳이 있어요'; }
    if (asked?.done) { c.ask = false; c.asked = true; c.tired = asked.tired === 'h'; c.tiredText = '많이 피곤하다고 답했습니다.'; if (asked.pain === 'y') { c.pain = [...new Set([...c.pain, asked.area])]; c.checked = null; c.part = c.part || G.AREAS[asked.area]; } }
    const cond = asked?.done ? '통증이 없다고 답했습니다.' : '컨디션이 평소와 비슷합니다.';
    c.okText = c.fresh ? `${asked?.done ? '통증이 없고 ' : ''}아직 레슨을 막 시작한 회원이라 기본 운동부터 제안합니다.${wk.entered ? '' : ' 소속팀 일정을 입력하지 않아 경기 날은 알 수 없습니다.'}`
      : wk.md !== undefined ? `경기 ${wk.md}일 전입니다. ${cond}` : wk.entered ? `이번 주에 등록된 경기가 없습니다. ${cond}` : `${cond} 소속팀 일정을 입력하지 않아 경기 날은 알 수 없습니다.`;
    return c;
  }

  root.CenterMember = { CARE_DAYS, score, add, gap, dow, md, kdate, hhmm, dayName, slim, assess, answer, usualFatigue, deviceOf, sleepOf, painOf, avoidOf, status, silentDays, week, matchLabel, nextLesson, lessonToday, careDays, careDue, dayLoad, yesterday, schedule, acwr, painHistory, context };
})(typeof window === 'undefined' ? globalThis : window);
