// 아침 컨디션 확인 (HOME) — 오늘 확인이 필요한 선수를 등급별로 보여준다.
//
// 자동 분석(daily_reports)을 기다리지 않고 daily_inputs 를 직접 읽는다.
// 쓰기는 "대신 입력" 하나뿐 — 답하지 않은 선수에게 코치가 물어보고 넣는다 (coach_submit_wellness).
// 기준은 agents/sports-science-advisor.md §6.2 와 §6.2.1. 기준을 바꿀 때는 그 문서를 먼저 고친다.
// 훈련을 결정하거나 부상을 예측하지 않는다. 먼저 물어볼 선수를 이유와 함께 보여주는 화면이다.
(function (root) {
  'use strict';
  const DAY = 86400000, SEOUL = 'Asia/Seoul';
  const BASE_DAYS = 28, BASE_MIN = 14, PAIN_DAYS = 7;
  // 기기 값은 정해진 숫자가 아니라 본인 평소와 견준다 (명세 §6.2.1, 2026-12-28 소유자)
  const DEV_Z = 1.5, FLOOR = { sleep: 0.5, rhr: 2 };          // 평소 흔들림의 몇 배면 신호인가, 흔들림의 최솟값(시간, 회)
  const FAR_DAYS = 56, FAR_MIN = 10, FAR_ANSWER = 1, FAR_SD = 1; // 한 달 전과 비교
  const LONG_FROM = 28, LONG_DAYS = 207, LONG_MIN = 28, LONG_NOW = 6, LONG_FLOOR = { sleep: 0.5, rhr: 3 }; // 지난 6개월과 비교 (28~207일 전, 최근 14일)
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
  const DAY_NO = new Map(); // 날짜 문자열 → 날 번호. 한 선수를 볼 때 같은 날짜를 수백 번 견주므로 기억해 둔다
  const dayNo = (iso) => { let n = DAY_NO.get(iso); if (n === undefined) DAY_NO.set(iso, n = Date.parse(iso + 'T00:00:00Z') / DAY); return n; };
  const gap = (a, b) => dayNo(b) - dayNo(a);
  const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  // 기기 값의 본인 평소: 평균 m 과 흔들림(표준편차) s. 나쁜 상태가 이어질 때 그 기록이 평소에 섞이지 않게
  // 최근 7일을 뺀 앞선 28일(8~35일 전)을 쓴다. 거기에 14일이 안 되면 전일까지 28일, 그것도 모자라면 null
  function usual(list, day, f, floor) {
    const side = (from, to) => list.filter((r) => { const g = gap(r.date, day); return g >= from && g <= to; }).map(f).filter((x) => x != null);
    const before = side(8, 35), vals = before.length >= BASE_MIN ? before : side(1, BASE_DAYS);
    return vals.length >= BASE_MIN ? { m: mean(vals), s: Math.max(sd(vals), floor) } : null;
  }
  const okSleep = (h) => (h != null && h >= 2 && h <= 12 ? h : null);
  const f1 = (v) => String(Math.round(v * 10) / 10);
  function hm(h) { // 7.5 → 7시간 30분
    const m = Math.round(h * 60), mm = m % 60;
    return m > 0 && m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${mm ? ` ${mm}분` : ''}`;
  }
  function dateIn(tz, now) {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || SEOUL }).format(now); }
    catch { return new Intl.DateTimeFormat('en-CA', { timeZone: SEOUL }).format(now); }
  }

  // 웰니스 저장 형식 3종 → 항목별 10점, 높을수록 좋음 (player-detail.html normalizeWellness 와 같은 규칙)
  function wellness(w) {
    if (!w || typeof w !== 'object') return null;
    const n = (k) => num(w[k]), flip = (v, max) => (v == null ? null : max + 1 - v), x2 = (v) => (v == null ? null : v * 2);
    const app = 'fatigue_1_10' in w || 'soreness_1_10' in w || 'mood_1_10' in w;
    let fatigue, soreness, max = 50;
    if (w.source === 'google_sheets_webapp' || (!app && n('total') != null)) { fatigue = n('fatigue'); soreness = n('muscle_soreness'); }
    else if (app) { fatigue = flip(n('fatigue_1_10'), 10); soreness = flip(n('soreness_1_10'), 10); if (n('sleep_hours') == null) max = 40; }
    else { fatigue = null; soreness = x2(flip(n('muscle_soreness'), 5)); }
    const total = n('total'), other = [n('sleep'), n('sleep_hours'), n('stress'), n('stress_1_10'), n('mood'), n('mood_1_10')];
    if (![fatigue, soreness, total, ...other].some((v) => v != null)) return null;
    return { fatigue, soreness, total, max, sleepHours: n('sleep_hours'), note: String(w.note || '').trim() || null };
  }

  // 기기 값. 한 선수는 한 기기만 쓴다 — 최근 7일 기록이 있는 기기 중 WHOOP → Apple → Galaxy → Garmin (명세 §4.5.6)
  const DEVICES = [['whoop', 'WHOOP'], ['apple_health', 'Apple Watch'], ['samsung_health', 'Galaxy Watch'], ['garmin', 'Garmin']];
  const okRhr = (v) => (v != null && v >= 30 && v <= 110 ? v : null); // 잘못 잰 값은 쓰지 않는다
  function deviceValues(b) {
    if (!b || typeof b !== 'object') return null;
    const v = { hrv: num(b.hrv_rmssd_ms) ?? num(b.hrv_sdnn_ms), rhr: okRhr(num(b.resting_hr_bpm)), sleep: num(b.sleep_hours), recovery: num(b.recovery_score) };
    return Object.values(v).some((x) => x != null) ? v : null;
  }
  function pickDevice(rows, today) {
    for (const [key, label] of DEVICES) {
      if (rows.some((r) => gap(r.date, today) <= 7 && deviceValues(r[key]))) return { key, label };
    }
    return null;
  }

  // 통증을 적은 메모인지. "통증 없음" 은 제외
  function painNote(t) {
    if (!t) return false;
    const s = t.replace(/(통증|부상|아픈\s*곳|아픈\s*데|불편함|불편한\s*곳|이상)\s*(은|는|이|가|도)?\s*(전혀|딱히|특별히)?\s*(없|無|x\b)[^\s,.]*/gi, ' ').replace(/안\s*아[프파픔]\S*|아프지\s*않\S*/g, ' ');
    return /통증|부상|아프|아파|아픔|아픈|뻐근|욱신|찌릿|결림|결려|삐끗|삐었|접질|당김|당겨|불편|부었|부종|타박|염좌|pain|hurt|injur|sore/i.test(s);
  }

  // HRV 낮음: 7일 ln 평균 < (전일까지 28일 평균 − 0.5 SD), 3일 연속. 명세 D-03 + §6.2
  function hrvLow(series, today) {
    const lnOn = (from, to) => series.filter((p) => p.date >= from && p.date <= to && p.v > 0).map((p) => Math.log(p.v));
    if (!series.some((p) => p.date === today)) return false;
    for (let k = 0; k < 3; k++) {
      const d = addDays(today, -k), base = lnOn(addDays(d, -28), addDays(d, -1)), wk = lnOn(addDays(d, -6), d);
      if (base.length < BASE_MIN || wk.length < 3 || !(mean(wk) < mean(base) - 0.5 * sd(base))) return false;
    }
    return true;
  }

  const SIDE = { left: '왼쪽 ', right: '오른쪽 ', both: '양쪽 ' };
  const STAGE = { treatment: '치료', indoor_rehab: '실내 재활', field_rehab: '필드 재활', partial: '일부 참가', full: '전부 참가' };

  // med: get_medical_board 의 선수 한 줄 (pending 분류 전 신고, watch, stage, injuries). undefined 면 못 읽은 것 → 최근 7일 신고로 대신한다
  function assess(player, rows, now, med) {
    const open = med === undefined ? undefined : med?.pending || null;
    const front = med?.injuries?.[0] || null, rehab = front && front.stage !== 'full' ? front : null;
    const today = dateIn(player.timezone, now);
    const list = rows.filter((r) => r.date <= today && gap(r.date, today) <= 38).sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((r) => ({ ...r, w: wellness(r.wellness) }));
    const cur = list.find((r) => r.date === today) || null;
    const past = list.filter((r) => r.date < today && gap(r.date, today) <= BASE_DAYS);
    const pain = [], info = [];

    // 1) 통증 — 오늘 신고 + 분류 전인 신고 (명세 D-06). 재활 중인 부위는 매일 올리지 않는다 (D-09)
    const areasOf = (r) => (Array.isArray(r.pain) ? r.pain.filter((x) => typeof x === 'string' && x !== '없음') : []);
    const say = (r) => [areasOf(r).join(', '), String(r.pain_detail || '').trim()].filter(Boolean).join(' — ');
    // 부상 상태를 읽었는데 분류할 신고가 없으면(null) 오늘 신고도 이미 분류했거나 재활 중인 부위
    const clearedToday = open === null && cur?.injury === true;
    const painToday = cur && !clearedToday && (cur.injury === true || areasOf(cur).length > 0);
    if (clearedToday) info.push(rehab && med.same_area?.date === today ? `오늘 통증 신고${say(cur) ? `: ${say(cur)}` : ''} · 재활 중인 부위` : '오늘 통증 신고 · 분류함');
    if (front) info.push(`${front.area} ${STAGE[front.stage]}${rehab ? '' : ' · 복귀 확인 중'}`);
    if (med?.watch) info.push(`통증 지켜보는 중${med.watch.areas?.length ? `: ${med.watch.areas.join(', ')}` : ''}`);
    if (painToday) pain.push(`오늘 통증 신고${say(cur) ? `: ${say(cur)}` : ''}`);
    if (open && open.since < today) {
      const src = list.find((r) => r.date === open.since), txt = (src && say(src)) || (open.areas || []).join(', ');
      pain.push(`${md(open.since)} 통증 신고${txt ? `: ${txt}` : ''} · 분류 전 ${gap(open.since, today) + 1}일째`);
    }
    const notesOf = (r) => [r.w?.note, ...(Array.isArray(r.sessions) ? r.sessions.map((s) => String(s?.note || '').trim()) : [])].filter(Boolean);
    if (open === undefined && !painToday) for (const r of [...list].reverse()) {
      const ago = gap(r.date, today);
      if (ago > PAIN_DAYS) break;
      if (r.injury === true || areasOf(r).length) {
        pain.push(`${md(r.date)} 통증 신고${say(r) ? `: ${say(r)}` : ''} · 이후 확인 안 됨`);
        break;
      }
      if (Array.isArray(r.pain) && r.pain.length === 0) break; // 선수가 직접 "없음"
    }
    for (const r of list.filter((x) => gap(x.date, today) <= 1)) {
      for (const n of notesOf(r).filter(painNote)) pain.push(`${r.date === today ? '오늘' : '어제'} 메모: ${n}`);
    }

    // 2) 신호 — 오늘과, "3일 이어짐" 을 보기 위한 앞의 이틀을 같은 기준으로 계산
    const w = cur?.w || null, dev = pickDevice(list, today);
    const now0 = signals(list, dev, today);
    info.push(...now0.info);
    const answers = now0.found.filter((x) => x.src === 'answer'), devs = now0.found.filter((x) => x.src === 'device');
    const kinds = new Set(now0.found.map((x) => x.kind)), only = now0.found.length === 1 ? now0.found[0] : null;
    const lasting = !!only && [1, 2].every((k) => signals(list, dev, addDays(today, -k)).raw.has(only.kind));
    const names = now0.found.map((x) => SHORT[x.kind]).join(' + ');
    // 위에서부터 처음 맞는 등급 (명세 §6.2.1)
    let level = null, why = '', ask = '';
    if (pain.length) [level, why, ask] = ['first', '통증', ASK.pain];
    else if (answers.length && devs.length) [level, why, ask] = ['first', names, ASK.both];
    else if (kinds.has('rhr') && kinds.has('hrv')) [level, why, ask] = ['first', names, ASK.ill];
    else if (devs.length >= 2) [level, why, ask] = ['check', `${w ? '응답은 괜찮음, ' : ''}기기 값 ${devs.length}개 나쁨`, ASK.device];
    else if (answers.length === 2 || answers.some((x) => x.severe)) [level, why, ask] = ['check', names, ASK.answer];
    else if (lasting) [level, why, ask] = ['check', `${names} 3일째`, only.src === 'answer' ? ASK.answer : ASK.device];
    else if (only) [level, why, ask] = ['note', names, only.src === 'answer' ? ASK.answer : ASK.device];

    // 한 달 전과 비교 — 28일 평소는 서서히 나빠지면 함께 내려가므로 따로 본다. "참고" 까지만 올리고 점수에는 쓰지 않는다
    // 지난 6개월과 비교 — 나쁜 상태가 두 달쯤 이어지면 한 달 전 값도 나빠져 있으므로 더 긴 평소와 한 번 더 견준다
    const long = rehab ? [] : longTerm(rows, dev, today), far = rehab ? [] : drift(rows, dev, today).filter((x) => !long.some((y) => y.kind === x.kind));
    if (!level && (far.length || long.length)) {
      const say = (head, xs) => (xs.length ? [`${head} ${xs.map((x) => x.short).join(' + ')}`] : []);
      [level, why, ask] = ['note', [...say('최근 2주 원래보다', long), ...say('한 달 전보다', far)].join(' · '), ASK.far];
    }
    const early = rehab ? null : earlySleep(list, dev, today);
    if (!level && early) [level, why, ask] = ['note', '이틀 연속 짧은 수면', ASK.device];
    const baseN = past.filter((r) => r.w).length;
    return {
      id: player.id, name: player.name, team: player.team, today, answered: !!w, pain, info, level, why, ask,
      check: [...now0.found.map((x) => x.text), ...long.map((x) => x.text), ...far.map((x) => x.text), ...(early ? [early] : [])],
      device: dev ? { label: dev.label, received: !!deviceValues(cur?.[dev.key]) } : null,
      note: w?.note && !painNote(w.note) ? w.note : null,
      proxy: cur?.wellness?.submitted_source === 'coach_proxy' ? { ...cur.wellness, pain_areas: areasOf(cur), pain_detail: cur.pain_detail || '' } : null,
      baseline: w && baseN < BASE_MIN ? baseN : null,
      // 부상·통증 요약 (HOME "오늘"). 단계 이름만 쓰고 진단명은 읽지 않는다
      injuries: (med?.injuries || []).map((i) => ({ area: i.area, side: SIDE[i.side] || '', stage: STAGE[i.stage], full: i.stage === 'full', expected: i.expected_return || null })),
      watch: med?.watch ? med.watch.areas || [] : null,
      rehab: rehab ? { area: rehab.area, stage: STAGE[rehab.stage], days: gap(rehab.occurred_on, today) + 1, expected: rehab.expected_return || null } : null,
      group: pain.length ? 'pain' : level || (rehab ? 'rehab' : w ? 'ok' : 'missing'),
    };
  }

  const SHORT = { fatigue: '피로 높음', soreness: '근육통 심함', sleep: '수면 부족', hrv: 'HRV 낮음', rhr: '심박 높음', recovery: 'WHOOP 회복 낮음' };
  const ASK = {
    pain: '어디가, 언제부터 아픈지 물어보세요',
    both: '어제 훈련 뒤 회복이 됐는지 물어보세요',
    ill: '열이나 목 통증 같은 몸살 증상이 있는지 물어보세요',
    device: '잠은 잘 잤는지, 별일은 없는지 물어보세요',
    answer: '특히 힘든 부위나 일이 있는지 물어보세요',
    far: '요즘 계속 힘들거나 잠을 못 자는 일이 있는지 물어보세요',
  };

  // 최근 7일 평균 ↔ 29~56일 전 평균. 기기는 그 시기 본인 흔들림(표준편차)만큼, 답은 1점 이상 나빠졌을 때
  function drift(rows, dev, today) {
    const list = rows.filter((r) => r.date <= today && gap(r.date, today) <= FAR_DAYS), out = [];
    const side = (f, from, to) => list.filter((r) => gap(r.date, today) >= from && gap(r.date, today) <= to).map(f).filter((x) => x != null);
    const cmp = (f) => { const a = side(f, 0, 6), b = side(f, BASE_DAYS + 1, FAR_DAYS); return a.length >= 3 && b.length >= FAR_MIN ? { a: mean(a), b: mean(b), s: sd(b) } : null; };
    const v = (r) => (dev ? deviceValues(r[dev.key]) : null);
    const ans = cmp((r) => { const w = wellness(r.wellness); return w?.fatigue != null && w?.soreness != null ? (w.fatigue + w.soreness) / 2 : null; });
    if (ans && ans.b - ans.a >= FAR_ANSWER) out.push({ kind: 'answer', short: '힘들다고 답함', text: `최근 7일 피로·근육통 ${f1(ans.a)}/10 (한 달 전 ${f1(ans.b)})` });
    const sl = cmp((r) => okSleep(v(r)?.sleep));
    if (sl && sl.b - sl.a >= FAR_SD * Math.max(sl.s, FLOOR.sleep)) out.push({ kind: 'sleep', short: '덜 잠', text: `최근 7일 수면 ${hm(sl.a)} (한 달 전 ${hm(sl.b)})` });
    const hr = cmp((r) => v(r)?.rhr);
    if (hr && hr.a - hr.b >= FAR_SD * Math.max(hr.s, FLOOR.rhr)) out.push({ kind: 'rhr', short: '심박 높음', text: `최근 7일 안정시 심박 ${Math.round(hr.a)} (한 달 전 ${Math.round(hr.b)})` });
    const hv = cmp((r) => { const x = v(r)?.hrv; return x > 0 ? Math.log(x) : null; });
    if (hv && hv.s > 0 && hv.b - hv.a >= FAR_SD * hv.s) out.push({ kind: 'hrv', short: 'HRV 낮음', text: `최근 7일 HRV ${Math.round(Math.exp(hv.a))}ms (한 달 전 ${Math.round(Math.exp(hv.b))})` });
    return out;
  }

  // 최근 14일 평균 ↔ 28~207일 전 중앙값. 중앙값이라 6개월 중 두 달이 나빠도 "원래" 가 거의 움직이지 않는다. 수면과 안정시 심박만 본다
  function longTerm(rows, dev, today) {
    if (!dev) return [];
    const now = { sleep: [], rhr: [] }, old = { sleep: [], rhr: [] };
    for (const r of rows) {
      const g = r.date <= today ? gap(r.date, today) : -1, to = g < 0 ? null : g < 14 ? now : g >= LONG_FROM && g <= LONG_DAYS ? old : null;
      const v = to && deviceValues(r[dev.key]);
      if (!v) continue;
      if (okSleep(v.sleep) != null) to.sleep.push(v.sleep);
      if (v.rhr != null) to.rhr.push(v.rhr);
    }
    const mid = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
    const cmp = (k) => (now[k].length >= LONG_NOW && old[k].length >= LONG_MIN ? { a: mean(now[k]), b: mid(old[k]), s: Math.max(sd(old[k]), LONG_FLOOR[k]) } : null);
    const sl = cmp('sleep'), hr = cmp('rhr'), out = [];
    if (sl && sl.b - sl.a >= FAR_SD * sl.s) out.push({ kind: 'sleep', short: '덜 잠', text: `최근 2주 수면 ${hm(sl.a)} (원래 ${hm(sl.b)})` });
    if (hr && hr.a - hr.b >= FAR_SD * hr.s) out.push({ kind: 'rhr', short: '심박 높음', text: `최근 2주 안정시 심박 ${Math.round(hr.a)} (원래 ${Math.round(hr.b)})` });
    return out;
  }

  // 임시: 본인 평소를 낼 기록(14일)이 쌓이기 전에만 이틀 연속 6시간 미만을 "참고" 로 알린다 (2026-12-28 소유자).
  // 평소가 생기면 저절로 꺼진다. 다른 신호와 합쳐 등급을 올리지 않고 점수에도 쓰지 않는다
  function earlySleep(list, dev, today) {
    const own = (r) => okSleep(r?.w?.sleepHours), byDev = (r) => (r && dev ? okSleep(deviceValues(r[dev.key])?.sleep) : null);
    const at = (n) => list.find((r) => r.date === addDays(today, -n));
    const f = byDev(at(0)) != null ? byDev : own, a = f(at(1)), b = f(at(0)); // 같은 출처끼리만
    if (a == null || b == null || a >= 6 || b >= 6 || usual(list, today, f, FLOOR.sleep)) return null;
    return `수면 이틀 연속 6시간 미만 (${hm(a)} → ${hm(b)})${f === own ? ' (직접 입력)' : ''} · 평소 기록 모으는 중`;
  }

  // 하루치 신호. found = 등급에 세는 신호, raw = 이어짐을 볼 때 쓰는 종류, info = 신호가 아닌 값
  function signals(list, dev, day) {
    const found = [], info = [], raw = new Set();
    const add = (kind, src, text, severe) => { found.push({ kind, src, text, severe: !!severe }); raw.add(kind); };
    const cur = list.find((r) => r.date === day);
    if (!cur) return { found, info, raw };
    const past = list.filter((r) => r.date < day && gap(r.date, day) <= BASE_DAYS);
    const avg = (vals) => (vals.length >= BASE_MIN ? mean(vals) : null);
    const pick = (f) => past.map(f).filter((x) => x != null);

    // 응답 — 피로·근육통
    const w = cur.w;
    for (const [k, label] of [['fatigue', '피로'], ['soreness', '근육통']]) {
      const v = w?.[k];
      if (v == null) continue;
      const b = pick((r) => r.w?.[k]), m = avg(b);
      if (v <= 3) add(k, 'answer', `${label} 심함 ${f1(v)}/10${m == null ? '' : ` (평소 ${f1(m)})`}`, true);
      else if (m != null && m - v >= 2 && m - v >= 1.5 * sd(b)) add(k, 'answer', `${label} 평소보다 나쁨 ${f1(v)}/10 (평소 ${f1(m)})`);
      else info.push(`${label} ${f1(v)}/10`);
    }
    if (w?.total != null && w.total / w.max < 0.5) info.push(`웰니스 합계 낮음 ${f1(w.total)}/${w.max}`);

    // 기기 — 수면. 기기 기록이 있으면 그 값, 없으면 직접 입력한 값
    const val = (r) => (r && dev ? deviceValues(r[dev.key]) : null);
    const devSleep = (r) => val(r)?.sleep ?? null, ownSleep = (r) => r?.w?.sleepHours ?? null;
    const s0 = devSleep(cur) ?? ownSleep(cur);
    if (s0 != null) {
      const byDevice = devSleep(cur) != null, self = byDevice ? '' : ' (직접 입력)';
      const u = usual(list, day, (r) => okSleep(byDevice ? devSleep(r) : ownSleep(r)), FLOOR.sleep); // 같은 출처끼리만 비교
      if (okSleep(s0) == null) info.push(`수면 ${hm(s0)}${self} · 값 확인`);
      else if (u && u.m - s0 >= DEV_Z * u.s) add('sleep', 'device', `수면 ${hm(s0)}, 평소보다 ${hm(u.m - s0)} 짧음${self}`);
      else info.push(`수면 ${hm(s0)}${u ? ` (평소 ${hm(u.m)})` : ''}${self}`);
    }
    // 기기 — HRV, 심박
    const v = val(cur);
    if (v?.hrv != null) {
      const low = hrvLow(list.map((r) => ({ date: r.date, v: val(r)?.hrv ?? 0 })).filter((p) => p.v > 0), day);
      if (low) add('hrv', 'device', `HRV 3일째 낮음 ${Math.round(v.hrv)}ms`); else info.push(`HRV ${Math.round(v.hrv)}ms`);
    }
    if (v?.rhr != null) {
      const u = usual(list, day, (r) => val(r)?.rhr, FLOOR.rhr);
      if (u && v.rhr - u.m >= DEV_Z * u.s) add('rhr', 'device', `안정시 심박 높음 ${Math.round(v.rhr)} (평소 ${Math.round(u.m)})`); else info.push(`심박 ${Math.round(v.rhr)}`);
    }
    // WHOOP 회복은 HRV·심박·수면으로 만든 값 → 다른 기기 신호가 없을 때만 센다
    if (v?.recovery != null) {
      const low = v.recovery < 34, text = `회복 ${low ? '낮음 ' : ''}${Math.round(v.recovery)}`;
      if (low && !found.some((x) => x.src === 'device')) add('recovery', 'device', text); else info.push(text);
      if (low) raw.add('recovery');
    }
    return { found, info, raw };
  }

  function build(players, rows, now, injuries) {
    const by = new Map();
    for (const r of rows) { if (!by.has(r.player_id)) by.set(r.player_id, []); by.get(r.player_id).push(r); }
    const all = players.map((p) => assess(p, by.get(p.id) || [], now, injuries ? injuries.get(p.id) || null : undefined)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const g = (k) => all.filter((x) => x.group === k), most = (a, b) => b.check.length - a.check.length; // 이름순은 위에서 정렬됨
    const at = (k) => all.filter((x) => x.level === k).sort((a, b) => (b.pain.length > 0) - (a.pain.length > 0) || most(a, b));
    return { all, first: at('first'), check: at('check'), note: at('note'), pain: g('pain'), ok: g('ok'), rehab: all.filter((x) => x.rehab), missing: all.filter((x) => !x.answered), answered: all.filter((x) => x.answered).length };
  }

  // HOME "오늘" 요약 — 부상·통증과 컨디션 조절 검토. 제안일 뿐 참가 여부를 정하지 않는다 (명세 §6.2.1)
  function summary(d) {
    const hurt = [];
    for (const p of d.all) {
      const out = p.injuries.filter((i) => !i.full);
      const lines = p.injuries.map((i) => ({ text: `${i.side}${i.area}`, tag: i.full ? '전부 참가 · 복귀 확인 중' : i.stage, expected: i.full ? null : i.expected }));
      if (p.watch) lines.push({ text: p.watch.join(', ') || '통증', tag: '지켜보기' });
      if (p.pain.length) lines.unshift({ text: p.pain[0], tag: '확인 전' });
      if (lines.length) hurt.push({ p, lines, rank: p.pain.length ? 0 : out.length ? 1 : 2 });
    }
    hurt.sort((a, b) => a.rank - b.rank); // 이름순은 build 에서 정렬됨
    return { hurt, adjust: [...d.first, ...d.check].filter((p) => !p.pain.length), missing: d.missing.length };
  }

  root.StriveMorning = { build, summary, assess, wellness, painNote, hrvLow, addDays, dateIn, hm, pickDevice, deviceValues, usual, okSleep, FLOOR, FAR_DAYS, LONG_DAYS };
  if (typeof document === 'undefined') return;

  // ───── 화면 ─────
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ST = { seq: 0, team: null, data: null, open: {} };

  async function get(path) {
    const res = await fetch(`${root.STRIVE_SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: root.STRIVE_SUPABASE_ANON_KEY, Authorization: `Bearer ${root.STRIVE_USER_JWT}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  async function getAll(path) { // 한 번에 1000행까지만 오므로 나눠 읽는다
    const out = [];
    for (let i = 0; i < 20; i++) {
      const page = await get(`${path}&limit=1000&offset=${i * 1000}`);
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  }

  // 선수별 통증 신고와 부상 단계. 함수가 아직 없는 DB 면 null
  async function openInjuries(team) {
    try {
      const res = await fetch(`${root.STRIVE_SUPABASE_URL}/rest/v1/rpc/get_medical_board`, {
        method: 'POST', body: JSON.stringify({ p_team_id: team }),
        headers: { apikey: root.STRIVE_SUPABASE_ANON_KEY, Authorization: `Bearer ${root.STRIVE_USER_JWT}`, 'Content-Type': 'application/json' },
      });
      const j = res.ok ? await res.json() : null;
      return Array.isArray(j?.players) ? new Map(j.players.map((p) => [p.player_id, p])) : null;
    } catch { return null; }
  }

  // 지난 6개월과 비교할 옛 기록. 수면·심박만 가볍게, 팀마다 하루 한 번 읽는다. 실패하면 이 비교만 빠진다
  async function loadOld(team, today) {
    const key = `${team} ${today}`;
    if (ST.old?.key === key) return ST.old.rows;
    const devs = DEVICES.map(([k]) => k), cols = devs.map((k) => `${k}_s:payload->${k}->sleep_hours,${k}_r:payload->${k}->resting_hr_bpm`).join(',');
    try {
      const got = await getAll(`daily_inputs?select=player_id,date,${cols},players!inner(team_id)&players.team_id=eq.${encodeURIComponent(team)}`
        + `&date=gte.${addDays(today, -(LONG_DAYS + 1))}&date=lt.${addDays(today, -(FAR_DAYS + 1))}&order=player_id,date`);
      const rows = got.map((r) => ({ player_id: r.player_id, date: r.date, ...Object.fromEntries(devs.filter((k) => r[`${k}_s`] != null || r[`${k}_r`] != null).map((k) => [k, { sleep_hours: r[`${k}_s`], resting_hr_bpm: r[`${k}_r`] }])) }));
      ST.old = { key, rows };
      return rows;
    } catch (e) { console.warn('[morning-check] 지난 6개월 기록', e); return []; }
  }

  async function load(opt = {}) {
    const card = document.getElementById('mcCard'), body = document.getElementById('mcBody');
    if (!card) return;
    const ctx = root.STRIVE_CURRENT_CONTEXT;
    if (!ctx?.teamId || !root.STRIVE_USER_JWT) { card.hidden = true; const day0 = document.getElementById('dayCard'); if (day0) day0.hidden = true; return; }
    card.hidden = false;
    const day = document.getElementById('dayCard'), people = document.getElementById('dayPeople');
    if (day) day.hidden = false;
    const team = /^personal/.test(ctx.teamId) ? 'personal' : ctx.teamId, seq = ++ST.seq;
    if (team !== ST.team) { ST.team = team; ST.data = null; body.innerHTML = '<div class="mc-empty">불러오는 중…</div>'; if (people) people.innerHTML = ''; document.getElementById('mcMeta').textContent = ''; }
    const t = encodeURIComponent(team), now = new Date(), old = loadOld(team, dateIn(SEOUL, now));
    try {
      const [ps, rows, inj] = await Promise.all([
        getAll(`players?select=id,display_name,pending_approval,player_configs(config)&team_id=eq.${t}&order=id`),
        getAll('daily_inputs?select=player_id,date,injury:injury_reported,wellness:payload->wellness_self_report,whoop:payload->whoop,apple_health:payload->apple_health,'
          + 'samsung_health:payload->samsung_health,garmin:payload->garmin,pain:payload->pain_areas,pain_detail:payload->pain_detail,sessions:payload->rpe_sessions,players!inner(team_id)'
          + `&players.team_id=eq.${t}&date=gte.${addDays(dateIn(SEOUL, now), -(FAR_DAYS + 1))}&order=player_id,date`),
        openInjuries(team),
      ]);
      if (seq !== ST.seq) return;
      const players = ps.map((p) => {
        const c = (Array.isArray(p.player_configs) ? p.player_configs[0] : p.player_configs)?.config || {};
        return { id: p.id, name: p.display_name || p.id, team, timezone: c.timezone, off: p.pending_approval === true || c.is_active === false };
      }).filter((p) => !p.off);
      ST.injuryState = !!inj;
      const show = (past) => { ST.data = build(players, past.length ? [...past, ...rows] : rows, now, inj); render(now); };
      if (ST.old?.key === `${team} ${dateIn(SEOUL, now)}`) { show(ST.old.rows); return; }
      show([]); // 옛 기록을 기다리지 않고 먼저 보여준다
      old.then((past) => { if (seq === ST.seq && past.length) show(past); });
    } catch (e) {
      if (seq !== ST.seq) return;
      console.warn('[morning-check]', e);
      if (opt.silent && ST.data) { document.getElementById('mcMeta').textContent = '⚠ 새로고침 실패 — 이전 내용입니다'; return; }
      body.innerHTML = `<div class="mc-empty">❌ 컨디션을 불러오지 못했습니다 (${esc(e.message)}). 위의 새로고침을 눌러 주세요.</div>`;
      if (people) people.innerHTML = '<div class="mc-empty">부상과 컨디션을 불러오지 못했습니다. 아래 새로고침을 눌러 주세요.</div>';
    }
  }

  const tags = (p) => (p.answered ? '' : '<span class="mc-tag miss">응답 없음</span>')
    + (p.device && !p.device.received ? `<span class="mc-tag">${esc(p.device.label)} 아직 없음</span>` : '')
    + (p.baseline != null ? `<span class="mc-tag">기준 만드는 중 ${p.baseline}/${BASE_MIN}일</span>` : '');
  // 첫 줄 = 조합 이름, 다음 줄 = 실제 값, 마지막 줄 = 물어볼 것
  const row = (p) => {
    const facts = [...p.pain, ...p.check];
    return `<div class="mc-item"><a class="mc-row" href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">
      <span class="mc-name">${esc(p.name)}</span>
      <span class="mc-why">${p.why ? `<b>${esc(p.why)}</b>` : ''}${facts.length ? `<em>${facts.map((x) => `<span>${esc(x)}</span>`).join('')}</em>` : ''}
        <i>${esc(p.info.join(' · '))}</i>${p.note ? `<i>메모: ${esc(p.note)}</i>` : ''}${p.ask ? `<u>→ ${esc(p.ask)}</u>` : ''}</span>
      <span class="mc-tags">${tags(p)}</span></a>${p.proxy ? `<button type="button" class="mc-edit" data-write data-proxy="${esc(p.id)}">코치 대신 입력 · 수정</button>` : ''}${!p.answered ? `<button type="button" class="mc-edit" data-write data-proxy="${esc(p.id)}">대신 입력</button>` : ''}</div>`;
  };
  const sec = (cls, title, items) => (items.length ? `<div class="mc-sec ${cls}"><h4>${title} <span>${items.length}명</span></h4>${items.map(row).join('')}</div>` : '');
  const fold = (cls, title, items, inner) => (items.length ? `<details class="mc-sec ${cls}" data-fold="${cls}"${ST.open[cls] ? ' open' : ''}><summary>${title} <span>${items.length}명</span></summary>${inner}</details>` : '');

  function headline(d) {
    const n = d.first.length + d.check.length;
    if (n) return `오늘 확인이 필요한 선수 <b>${n}명</b>`;
    if (!d.answered) return '아직 컨디션을 답한 선수가 없습니다';
    return '답한 선수 중 오늘 확인이 필요한 선수는 없습니다';
  }

  function renderDay(d) {
    const el = document.getElementById('dayPeople');
    if (!el) return;
    if (!d.all.length) { el.innerHTML = ''; return; }
    const s = summary(d), link = (p) => `./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}`;
    const li = (p, inner) => `<li><a href="${link(p)}"><b>${esc(p.name)}</b><span>${inner}</span></a></li>`;
    el.innerHTML = `
      <section><h4>부상·통증 <em>${s.hurt.length}명</em><button type="button" id="dayToMedical">MEDICAL에서 보기 →</button></h4>
        ${ST.injuryState ? '' : '<p>⚠ 부상 기록을 불러오지 못했습니다. 통증 신고만 표시합니다.</p>'}
        ${s.hurt.length ? `<ul>${s.hurt.map(({ p, lines }) => li(p, lines.map((l) => `<i><u class="${l.tag === '확인 전' ? 'warn' : ''}">${esc(l.tag)}</u> ${esc(l.text)}${l.expected ? ` <small>예상 복귀 ${md(l.expected)}</small>` : ''}</i>`).join(''))).join('')}</ul>` : ST.injuryState ? '<p>부상이나 통증 신고가 있는 선수가 없습니다.</p>' : ''}</section>
      <section><h4>컨디션 조절 검토 <em>${s.adjust.length}명</em></h4>
        ${s.adjust.length ? `<ul>${s.adjust.map((p) => li(p, `<i>${p.rehab ? `<u>${esc(p.rehab.stage)}</u> ` : ''}${esc(p.why)}</i>`)).join('')}</ul>` : `<p>${d.answered ? '답한 선수 중에는 없습니다.' : '아직 컨디션을 답한 선수가 없습니다.'}</p>`}
        ${s.missing ? `<details class="day-miss"${ST.open.day ? ' open' : ''}><summary>응답 없음 ${s.missing}명은 직접 확인해 주세요</summary><p>${d.missing.map((p) => `<a href="${link(p)}">${esc(p.name)}</a>`).join('')}</p></details>` : ''}</section>`;
    el.querySelector('.day-miss')?.addEventListener('toggle', (e) => { ST.open.day = e.target.open; });
    el.querySelector('#dayToMedical').addEventListener('click', () => document.querySelector('.main-nav .tab[data-section="medical"]')?.click());
  }

  function render(now) {
    const d = ST.data, body = document.getElementById('mcBody');
    renderDay(d);
    const at = new Intl.DateTimeFormat('ko-KR', { timeZone: SEOUL, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    document.getElementById('mcMeta').textContent = `${at} 기준`;
    const count = document.getElementById('mcCount'); // 휴대폰에서 접혀 있을 때 보이는 숫자
    if (count) count.textContent = `먼저 확인 ${d.first.length} · 확인 ${d.check.length} · 응답 없음 ${d.missing.length}`;
    if (!d.all.length) { body.innerHTML = `<div class="mc-empty">등록된 선수가 없습니다. 초대 코드를 선수에게 보내면 앱에서 가입할 수 있습니다.<br><button type="button" class="btn-theme" data-write style="margin-top:10px; padding:10px 16px; border-radius:8px; cursor:pointer;" onclick="document.getElementById('btnInviteCode').click()">초대 코드 발급</button></div>`; return; }
    const miss = d.missing.map((p) => `<span class="mc-chip"><a href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">${esc(p.name)}${p.device?.received ? `<i>${esc(p.device.label)} 있음</i>` : ''}</a><button type="button" data-write data-proxy="${esc(p.id)}" aria-label="${esc(p.name)} 대신 입력">대신 입력</button></span>`).join('');
    body.innerHTML = `
      <p class="mc-lead">${headline(d)} <span>응답 ${d.answered}/${d.all.length}명</span></p>
      ${sec('first', '먼저 확인', d.first)}
      ${sec('check', '확인', d.check)}
      ${fold('note', '참고', d.note, d.note.map(row).join(''))}
      ${fold('rehab', '재활 중', d.rehab, `<p>의무팀 계획에 따라 재활하는 선수입니다. 다른 부위 통증이나 몸 상태 신호가 있으면 위에도 나옵니다.</p><div class="mc-chips">${d.rehab.map((p) => `<span class="mc-chip"><a href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">${esc(p.name)}<i>${esc(p.rehab.area)} · ${esc(p.rehab.stage)} · ${p.rehab.days}일째</i></a></span>`).join('')}</div>`)}
      ${fold('ok', '이상 없음', d.ok, d.ok.map(row).join(''))}
      ${fold('miss', '응답 없음', d.missing, `<p>오늘 컨디션 답이 없습니다. 정상이 아니라 <b>정보 없음</b>이니 훈련 전에 직접 확인해 주세요. 물어본 답은 <b>대신 입력</b>으로 바로 넣을 수 있습니다. <button type="button" id="mcCopy">명단 복사</button></p><div class="mc-chips">${miss}</div>`)}
      <p class="mc-foot">먼저 물어볼 순서를 정하는 명단이며, 훈련 여부는 직접 확인한 뒤 결정해 주세요. "참고"는 신호가 하나뿐이거나 한 달 전이나 지난 6개월보다 나빠진 선수입니다. 기록이 14일 쌓이기 전에는 이틀 연속 6시간 미만으로 잔 선수도 "참고"에 넣습니다. 피로·근육통은 10점 만점이며 높을수록 좋고, 본인의 최근 28일(기록 14일 이상)과 비교합니다. 수면·심박은 정해진 숫자가 아니라 본인의 평소와 평소 흔들리는 폭으로 봅니다. ${ST.injuryState ? '통증 신고는 MEDICAL 탭에서 분류할 때까지 보여줍니다.' : '통증 신고는 7일 동안, 선수가 "없음"이라고 답할 때까지 보여줍니다.'}</p>`;
    body.querySelectorAll('details[data-fold]').forEach((x) => x.addEventListener('toggle', () => { ST.open[x.dataset.fold] = x.open; }));
    body.querySelectorAll('[data-proxy]').forEach((b) => b.addEventListener('click', () => openProxy(d.all.find((p) => p.id === b.dataset.proxy))));
    body.querySelector('#mcCopy')?.addEventListener('click', async (e) => {
      const text = `[컨디션 미입력 ${d.missing.length}명]\n${d.missing.map((p) => p.name).join(', ')}`;
      try { await navigator.clipboard.writeText(text); e.target.textContent = '복사됨'; } catch { root.prompt('복사해 주세요', text); }
      setTimeout(() => { if (e.target.isConnected) e.target.textContent = '명단 복사'; }, 2000);
    });
  }

  // ───── 코치 대신 입력 ─────
  const AREAS = ['허벅지 앞', '햄스트링', '사타구니', '엉덩이', '종아리', '무릎', '발목', '발', '허리', '어깨', '기타'];
  function openProxy(p) {
    if (!p) return;
    const v = { fatigue: p.proxy?.fatigue_1_10 ?? null, soreness: p.proxy?.soreness_1_10 ?? null, pain: p.proxy?.pain ?? null, areas: [...(p.proxy?.pain_areas || [])] };
    const dlg = document.createElement('dialog');
    dlg.className = 'mc-dlg';
    const scale = (k, label) => `<fieldset data-k="${k}"><legend>${label}</legend><div class="mc-ten">${Array.from({ length: 10 }, (_, i) => `<button type="button" data-v="${i + 1}">${i + 1}</button>`).join('')}</div></fieldset>`;
    dlg.innerHTML = `<form method="dialog"><h3>${esc(p.name)} <small>${md(p.today)} 컨디션 대신 입력</small></h3>
      ${scale('fatigue', '피로도 (1 가벼움 → 10 매우 피곤)')}
      ${scale('soreness', '근육통 (1 없음 → 10 심함)')}
      <fieldset data-k="pain"><legend>지금 통증이 있나요?</legend><div class="mc-yn"><button type="button" data-v="no">없음</button><button type="button" data-v="yes">있음</button></div></fieldset>
      <div class="mc-more" hidden><fieldset data-k="areas"><legend>아픈 부위 (여러 개 선택 가능)</legend><div class="mc-areas">${AREAS.map((a) => `<button type="button" data-v="${a}">${a}</button>`).join('')}</div></fieldset>
        <label>어떻게 아픈가요?<textarea name="detail" rows="2" maxlength="500" placeholder="예: 오른쪽, 빠르게 뛸 때 당겨요"></textarea></label></div>
      <label>메모 (선택)<textarea name="note" rows="2" maxlength="500"></textarea></label>
      <p class="mc-err" role="alert"></p>
      <div class="mc-btns"><button type="button" class="cancel">취소</button><button type="submit" class="save">저장</button></div>
      <p class="mc-hint">선수가 나중에 직접 답하면 선수 답으로 바뀝니다.</p></form>`;
    const $ = (s) => dlg.querySelector(s), detail = $('[name=detail]'), note = $('[name=note]'), save = $('.save'), err = $('.mc-err');
    detail.value = p.proxy?.pain_detail || ''; note.value = p.proxy?.note || '';
    const paint = () => {
      dlg.querySelectorAll('fieldset button').forEach((b) => {
        const k = b.closest('fieldset').dataset.k, x = b.dataset.v;
        const on = k === 'areas' ? v.areas.includes(x) : k === 'pain' ? v.pain === (x === 'yes') : v[k] === Number(x);
        b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
      });
      $('.mc-more').hidden = v.pain !== true;
      save.disabled = v.fatigue == null || v.soreness == null || v.pain == null || (v.pain && (!v.areas.length || !detail.value.trim()));
    };
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('fieldset button'); if (!b) return;
      const k = b.closest('fieldset').dataset.k, x = b.dataset.v;
      if (k === 'areas') v.areas = v.areas.includes(x) ? v.areas.filter((a) => a !== x) : [...v.areas, x];
      else v[k] = k === 'pain' ? x === 'yes' : Number(x);
      paint();
    });
    detail.addEventListener('input', paint);
    $('.cancel').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => dlg.remove());
    $('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (save.disabled) return;
      save.disabled = true; save.textContent = '저장 중…'; err.textContent = '';
      let msg = null, done = false;
      try {
        const res = await fetch(`${root.STRIVE_SUPABASE_URL}/rest/v1/rpc/coach_submit_wellness`, {
          method: 'POST', headers: { apikey: root.STRIVE_SUPABASE_ANON_KEY, Authorization: `Bearer ${root.STRIVE_USER_JWT}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_player_id: p.id, p_date: p.today, p_fatigue: v.fatigue, p_soreness: v.soreness, p_pain: v.pain, p_pain_areas: v.pain ? v.areas : null, p_pain_detail: v.pain ? detail.value : null, p_note: note.value }),
        });
        const j = await res.json().catch(() => null);
        if (res.ok && j?.ok) done = true;
        else if (res.status === 401) msg = '로그인이 만료됐습니다. 화면을 새로고침한 뒤 다시 입력해 주세요.';
        else msg = j?.ok === false && j.message ? j.message : `저장하지 못했습니다 (HTTP ${res.status}). 다시 눌러 주세요.`;
      } catch { msg = '저장하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'; }
      if (done) { dlg.close(); load({ silent: true }); return; }
      err.textContent = msg; save.textContent = '저장'; paint();
    });
    document.body.appendChild(dlg); paint(); dlg.showModal();
  }

  const visible = () => document.visibilityState === 'visible' && document.getElementById('section-team-overview')?.classList.contains('active');
  root.loadMorningCheck = load;
  document.addEventListener('DOMContentLoaded', () => document.getElementById('mcRefresh')?.addEventListener('click', () => load({ silent: true })));
  setInterval(() => { if (visible() && ST.data) load({ silent: true }); }, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (visible() && ST.data) load({ silent: true }); });
})(typeof window === 'undefined' ? globalThis : window);
