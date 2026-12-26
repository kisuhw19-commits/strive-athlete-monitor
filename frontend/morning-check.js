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
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
  const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
  const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  const f1 = (v) => String(Math.round(v * 10) / 10);
  function hm(h) { // 7.5 → 7시간 30분
    const m = Math.round(h * 60), mm = m % 60;
    return `${Math.floor(m / 60)}시간${mm ? ` ${mm}분` : ''}`;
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
  function deviceValues(b) {
    if (!b || typeof b !== 'object') return null;
    const v = { hrv: num(b.hrv_rmssd_ms) ?? num(b.hrv_sdnn_ms), rhr: num(b.resting_hr_bpm), sleep: num(b.sleep_hours), recovery: num(b.recovery_score) };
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
    const list = rows.filter((r) => r.date <= today && gap(r.date, today) <= 35).sort((a, b) => (a.date < b.date ? -1 : 1))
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

    const baseN = past.filter((r) => r.w).length;
    return {
      id: player.id, name: player.name, team: player.team, today, answered: !!w, pain, info, level, why, ask,
      check: now0.found.map((x) => x.text),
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
  };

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
    const okSleep = (h) => (h != null && h >= 2 && h <= 12 ? h : null);
    const s0 = devSleep(cur) ?? ownSleep(cur), y = list.find((r) => r.date === addDays(day, -1));
    if (s0 != null) {
      const byDevice = devSleep(cur) != null, self = byDevice ? '' : ' (직접 입력)';
      const s1 = okSleep(devSleep(y) ?? ownSleep(y));
      const m = avg(pick((r) => okSleep(byDevice ? devSleep(r) : ownSleep(r)))); // 같은 출처끼리만 비교
      if (okSleep(s0) == null) info.push(`수면 ${hm(s0)}${self} · 값 확인`);
      else if (s0 < 6 && s1 != null && s1 < 6) add('sleep', 'device', `수면 이틀 연속 6시간 미만 (${hm(s1)} → ${hm(s0)})${self}`);
      else if (m != null && m - s0 >= 1.5) add('sleep', 'device', `수면 ${hm(s0)}, 평소보다 ${hm(m - s0)} 짧음${self}`);
      else info.push(`수면 ${hm(s0)}${self}`);
    }
    // 기기 — HRV, 심박
    const v = val(cur);
    if (v?.hrv != null) {
      const low = hrvLow(list.map((r) => ({ date: r.date, v: val(r)?.hrv ?? 0 })).filter((p) => p.v > 0), day);
      if (low) add('hrv', 'device', `HRV 3일째 낮음 ${Math.round(v.hrv)}ms`); else info.push(`HRV ${Math.round(v.hrv)}ms`);
    }
    if (v?.rhr != null) {
      const m = avg(pick((r) => val(r)?.rhr));
      if (m != null && v.rhr > m + 7) add('rhr', 'device', `안정시 심박 높음 ${Math.round(v.rhr)} (평소 ${Math.round(m)})`); else info.push(`심박 ${Math.round(v.rhr)}`);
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

  root.StriveMorning = { build, summary, assess, wellness, painNote, hrvLow, addDays, dateIn, hm, pickDevice, deviceValues };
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
    const t = encodeURIComponent(team), now = new Date();
    try {
      const [ps, rows, inj] = await Promise.all([
        getAll(`players?select=id,display_name,pending_approval,player_configs(config)&team_id=eq.${t}&order=id`),
        getAll('daily_inputs?select=player_id,date,injury:injury_reported,wellness:payload->wellness_self_report,whoop:payload->whoop,apple_health:payload->apple_health,'
          + 'samsung_health:payload->samsung_health,garmin:payload->garmin,pain:payload->pain_areas,pain_detail:payload->pain_detail,sessions:payload->rpe_sessions,players!inner(team_id)'
          + `&players.team_id=eq.${t}&date=gte.${addDays(dateIn(SEOUL, now), -36)}&order=player_id,date`),
        openInjuries(team),
      ]);
      if (seq !== ST.seq) return;
      const players = ps.map((p) => {
        const c = (Array.isArray(p.player_configs) ? p.player_configs[0] : p.player_configs)?.config || {};
        return { id: p.id, name: p.display_name || p.id, team, timezone: c.timezone, off: p.pending_approval === true || c.is_active === false };
      }).filter((p) => !p.off);
      ST.data = build(players, rows, now, inj);
      ST.injuryState = !!inj;
      render(now);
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
        ${s.missing ? `<p class="miss">응답 없음 ${s.missing}명은 직접 확인해 주세요.</p>` : ''}</section>`;
    el.querySelector('#dayToMedical').addEventListener('click', () => document.querySelector('.main-nav .tab[data-section="medical"]')?.click());
  }

  function render(now) {
    const d = ST.data, body = document.getElementById('mcBody');
    renderDay(d);
    const at = new Intl.DateTimeFormat('ko-KR', { timeZone: SEOUL, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    document.getElementById('mcMeta').textContent = `${at} 기준`;
    if (!d.all.length) { body.innerHTML = '<div class="mc-empty">등록된 선수가 없습니다.</div>'; return; }
    const miss = d.missing.map((p) => `<span class="mc-chip"><a href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">${esc(p.name)}${p.device?.received ? `<i>${esc(p.device.label)} 있음</i>` : ''}</a><button type="button" data-write data-proxy="${esc(p.id)}" aria-label="${esc(p.name)} 대신 입력">대신 입력</button></span>`).join('');
    body.innerHTML = `
      <p class="mc-lead">${headline(d)} <span>응답 ${d.answered}/${d.all.length}명</span></p>
      ${sec('first', '먼저 확인', d.first)}
      ${sec('check', '확인', d.check)}
      ${fold('note', '참고', d.note, d.note.map(row).join(''))}
      ${fold('rehab', '재활 중', d.rehab, `<p>의무팀 계획에 따라 재활하는 선수입니다. 다른 부위 통증이나 몸 상태 신호가 있으면 위에도 나옵니다.</p><div class="mc-chips">${d.rehab.map((p) => `<span class="mc-chip"><a href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">${esc(p.name)}<i>${esc(p.rehab.area)} · ${esc(p.rehab.stage)} · ${p.rehab.days}일째</i></a></span>`).join('')}</div>`)}
      ${fold('ok', '이상 없음', d.ok, d.ok.map(row).join(''))}
      ${fold('miss', '응답 없음', d.missing, `<p>오늘 컨디션 답이 없습니다. 정상이 아니라 <b>정보 없음</b>이니 훈련 전에 직접 확인해 주세요. 물어본 답은 <b>대신 입력</b>으로 바로 넣을 수 있습니다. <button type="button" id="mcCopy">명단 복사</button></p><div class="mc-chips">${miss}</div>`)}
      <p class="mc-foot">먼저 물어볼 순서를 정하는 명단이며, 훈련 여부는 직접 확인한 뒤 결정해 주세요. "참고"는 신호가 하나뿐인 선수입니다. 피로·근육통은 10점 만점이며 높을수록 좋고, 본인의 최근 28일(기록 14일 이상)과 비교합니다. ${ST.injuryState ? '통증 신고는 MEDICAL 탭에서 분류할 때까지 보여줍니다.' : '통증 신고는 7일 동안, 선수가 "없음"이라고 답할 때까지 보여줍니다.'}</p>`;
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
