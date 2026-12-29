// PHYSICAL > GPS > REPORT: 데일리·위클리 GPS 리포트 (A4, PDF 는 브라우저 인쇄).
// 양식과 계산 규칙은 소유자의 엑셀 양식(2026-12-29 결정). 팀 GPS 만 넣고 컨디션·통증·RPE 는 넣지 않는다.
// 저장된 gps_sessions 를 읽기만 한다. 여기서 고른 CSV 는 저장하지 않고, 창에 적은 글과 지표 설정은 이 브라우저에만 기억한다(DB 저장은 다음 단계).
// 시험: bun test ./frontend/tests/gps-report.test.ts
(function (root) {
  const ok = (v) => v != null && Number.isFinite(v);
  const sum = (a) => { a = a.filter(ok); return a.length ? a.reduce((x, y) => x + y, 0) : null; };
  const mean = (a) => { a = a.filter(ok); return a.length ? sum(a) / a.length : null; };
  const max = (a) => { a = a.filter(ok); return a.length ? Math.max(...a) : null; };
  const AGG = { sum, mean, max };
  const r1 = (v) => (ok(v) ? Math.round(v * 10) / 10 : null);
  const toNum = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

  // 아는 지표: 열쇠, 이름, 저장된 칸, CSV 항목, 같은 이름 세션 합치기, 소수 자리[선수, 세션, 평균], 처음부터 표시
  const KNOWN = [
    { k: 'load', label: 'Player Load', f: 'player_load', re: /^(Total|Average) Player Load( \(Session\))?$/i, agg: 'sum', d: [0, 0, 0], on: true },
    { k: 'dur', label: '뛴 시간 (min)', f: 'duration_min', re: /^(Total|Average) Duration$/i, agg: 'sum', d: [0, 0, 1], on: true },
    { k: 'dist', label: '뛴 거리 (m)', f: 'total_distance_m', re: /^(Total|Average) Distance/i, agg: 'sum', d: [0, 0, 0], on: true },
    { k: 'mpm', label: '분당 뛴 거리 (m/min)', f: 'distance_per_min_m', re: /^Meterage Per Minute/i, agg: 'mean', d: [1, 1, 1], on: true },
    { k: 'hsr', label: 'HSR 거리 (m)', f: 'hsr_distance_m', re: /^Velocity Band 5 (Total|Average) Distance/i, agg: 'sum', d: [0, 0, 1], on: true },
    { k: 'spr', label: 'Sprint 거리 (m)', f: 'sprint_distance_m', re: /^Velocity Band 6 (Total|Average) Distance/i, agg: 'sum', d: [0, 0, 1], on: true },
    { k: 'acc', label: '고강도 가속 (회)', f: 'accel_b3_efforts', re: /^Acceleration B3 (Average )?Efforts/i, agg: 'sum', d: [0, 1, 1], on: true },
    { k: 'dec', label: '고강도 감속 (회)', f: 'decel_b3_efforts', re: /^Deceleration B3 (Average )?Efforts/i, agg: 'sum', d: [0, 1, 1], on: true },
    { k: 'top', label: '최고 속도 (km/h)', f: 'max_velocity_kmh', re: /^Maximum Velocity/i, agg: 'max', d: [1, 1, 1], on: true },
    { k: 'hs', label: 'HSR + Sprint (m)', f: 'hsr_plus_sprint_m', re: /^HSR \+ Sprint/i, agg: 'sum', d: [0, 0, 1], on: false },
    { k: 'rhie', label: '반복 고강도 액션 (회)', f: 'rhie_bouts', re: /^(RHIE Total Bouts|Average RHIE)/i, agg: 'sum', d: [0, 1, 1], on: false },
  ];
  const WEEK = [['load', 'PLAYER LOAD', 'sum', 1, '#1f5f9e'], ['dur', 'DURATION (min)', 'sum', 1, '#5b6470'], ['dist', 'TOTAL DISTANCE (m)', 'sum', 1, '#4ea72e'], ['mpm', 'M/MINUTE', 'mean', 1, '#6b4fa0'],
    ['hsr', 'HIGH SPEED DIST. (m)', 'sum', 1, '#e97132'], ['spr', 'SPRINT DISTANCE (m)', 'sum', 1, '#f00000'], ['acc', 'ACC (n)', 'sum', 1, '#0f8b8d'], ['dec', 'DEC (n)', 'sum', 1, '#b0477a'],
    ['ad', 'ACC + DEC (n)', 'sum', 0, '#ffea00'], ['hs', 'HSR + SPRINT (m)', 'sum', 0, '#c2410c'], ['rhie', 'RHIE (n)', 'sum', 0, '#475f94'], ['top', 'MAX VELOCITY (km/h)', 'max', 0, '#333333']]
    .map(([k, label, agg, on, color]) => ({ k, label, agg, on: !!on, color, d: [k === 'top' || k === 'mpm' ? 1 : 0] }));

  // ── 날짜 ──
  const add = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
  const monday = (d) => add(d, -((dow(d) + 6) % 7));
  const dot = (d) => `${d.slice(0, 4)}. ${+d.slice(5, 7)}. ${+d.slice(8)}.`;
  const span = (a) => `${dot(a)} ~ ${dot(add(a, 6))}`;
  // 경기 기준 MD. coach-dashboard.html 의 mdRank 와 같은 규칙. 어제와 내일이 모두 경기면 둘 다 적고, 앞뒤 7일에 경기가 없으면 '-'
  const rank = (o) => (o >= 3 ? o + 1.5 : o > 0 ? o + 0.1 : -o);
  function mdAuto(d, matchDates) {
    const is = (x) => matchDates.has(x);
    if (is(d)) return 'MD';
    if (is(add(d, -1)) && is(add(d, 1))) return 'MD-1 / MD+1';
    let best = null;
    for (let o = -7; o <= 7; o++) if (o && is(add(d, -o)) && (best == null || rank(o) < rank(best))) best = o;
    return best == null ? '-' : `MD${best > 0 ? '+' : ''}${best}`;
  }
  // 주를 바꾸면 앞의 날짜만 바꾸고 뒤에 적은 이름은 남긴다. 날짜를 직접 고쳤으면 그대로 둔다
  const movePeriod = (text, from, to) => (!text.trim() ? span(to) : from && text.startsWith(span(from)) ? span(to) + text.slice(span(from).length) : text);

  // ── 저장된 기록 ──
  const PER = ['morning', 'afternoon', 'evening', ''];
  const sessionsOf = (row) => { const l = root.StriveSessions.counted(Array.isArray(row.gps_sessions) && row.gps_sessions.length ? row.gps_sessions : [row.gps]); return l.filter((s) => KNOWN.some((m) => toNum(s[m.f]) != null)); };
  const perOf = (s) => (PER.includes(s.period) ? s.period : '');
  const periods = (inputs, date) => PER.filter((p) => inputs.some((r) => r.date === date && sessionsOf(r).some((s) => perOf(s) === p)));
  const isGk = (p) => /^(gk|goalkeeper|골키퍼)$/i.test(String(p?.position || '').trim());
  function values(list) {
    const v = {};
    for (const m of KNOWN) v[m.k] = m.k === 'mpm' ? null : r1(AGG[m.agg](list.map((s) => toNum(s[m.f]))));
    v.mpm = r1(list.length === 1 && toNum(list[0].distance_per_min_m) != null ? toNum(list[0].distance_per_min_m) : v.dist != null && v.dur > 0 ? v.dist / v.dur : null);
    if (v.hs == null && (v.hsr != null || v.spr != null)) v.hs = r1(sum([v.hsr, v.spr]));
    return v;
  }
  // 그날 그 시간대에 GPS 가 있는 선수마다 한 줄. type: 그 훈련의 종류(가장 많은 것)
  function savedRows(players, inputs, date, period) {
    const by = new Map(players.map((p) => [p.id, p])), types = new Map(), rows = [];
    for (const r of inputs) {
      if (r.date !== date) continue;
      const l = sessionsOf(r).filter((s) => perOf(s) === period);
      if (!l.length) continue;
      const p = by.get(r.player_id);
      for (const s of l) types.set(s.session_type || '', (types.get(s.session_type || '') || 0) + 1);
      rows.push({ n: p?.display_name || '이름 없음', gk: isGk(p), known: !!String(p?.position || '').trim(), v: values(l) });
    }
    return { rows: byDistance(rows), type: [...types].sort((a, b) => b[1] - a[1])[0]?.[0] || '' };
  }
  const byDistance = (rows) => [...rows].sort((a, b) => (b.v.dist ?? -1) - (a.v.dist ?? -1));

  // 팀 평균: 골키퍼 제외, 값이 없는 선수는 그 지표에서 뺀다. 분당 거리 = 총거리 ÷ 총시간 (둘 다 있는 선수만)
  function average(rows, keys) {
    const q = rows.filter((r) => !r.gk), out = {};
    for (const k of keys || KNOWN.map((m) => m.k)) out[k] = mean(q.map((r) => r.v[k]));
    const both = q.filter((r) => ok(r.v.dur) && ok(r.v.dist) && r.v.dur > 0);
    out.mpm = both.length ? sum(both.map((r) => r.v.dist)) / sum(both.map((r) => r.v.dur)) : null;
    return out;
  }
  // 하루 두 번이면 훈련별 평균을 더한다. 최고 속도는 최댓값, 분당 거리는 거리 합 ÷ 시간 합
  function dayValue(list, k, agg) {
    if (!list.length) return null;
    if (k === 'mpm') { const l = list.filter((v) => ok(v.dist) && v.dur > 0); return l.length ? sum(l.map((v) => v.dist)) / sum(l.map((v) => v.dur)) : null; }
    return AGG[agg](list.map((v) => v[k]));
  }

  // ── 한 주 ── 훈련·경기마다 데일리와 같은 함수로 평균을 낸다
  function week(data, mon) {
    const team = data.matches.filter((m) => data.personal || !m.owner_player_id), md = new Set(team.map((m) => m.match_date));
    return Array.from({ length: 7 }, (_, i) => add(mon, i)).map((d) => {
      const today = team.filter((m) => m.match_date === d).sort((a, b) => String(a.kickoff_time || '').localeCompare(String(b.kickoff_time || '')));
      const ps = periods(data.inputs, d);
      let at = 0;
      const ss = ps.map((p) => {
        const { rows, type } = savedRows(data.players, data.inputs, d, p), v = average(rows);
        v.ad = v.acc == null && v.dec == null ? null : sum([v.acc, v.dec]);
        const m = type === 'match' || (today.length > 0 && ps.length === 1) ? today[at++] : null;
        return { p, v, n: rows.length, match: type === 'match' || !!m,
          mt: m ? [m.competition, m.opponent && `vs ${m.opponent}`, String(m.kickoff_time || '').slice(0, 5), m.result].map((x) => String(x || '').trim()).filter(Boolean) : [] };
      });
      const rest = data.plans.some((x) => x.plan_date === d && !x.player_id && x.session_type === 'rest');
      return { d, ss, md: mdAuto(d, md), none: rest ? '휴식' : '기록 없음' };
    });
  }

  // ── CSV ── 첫 줄의 항목 이름으로 선수 파일과 세션 파일을 구분하고, 숫자로 된 항목을 모두 찾는다
  function csvRows(t) {
    const o = []; let a = [], c = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const h = t[i];
      if (q) { if (h === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += h; }
      else if (h === '"') q = true;
      else if (h === ',') { a.push(c); c = ''; }
      else if (h === '\n') { a.push(c); o.push(a); a = []; c = ''; }
      else if (h !== '\r') c += h;
    }
    if (c || a.length) { a.push(c); o.push(a); }
    return o.filter((x) => x.some((y) => y.trim()));
  }
  const csvNum = (v) => {
    v = (v ?? '').trim(); if (!v || v === '-') return null;
    const n = /^\d+(:\d+){1,2}(\.\d+)?$/.test(v) ? v.split(':').map(Number).reduce((x, y) => x * 60 + y, 0) / 60 : Number(v.replace(/,/g, '').replace(/%$/, ''));
    return Number.isFinite(n) ? n : null;
  };
  const tidy = (h) => h.replace(/\b(Total|Average)\b/gi, '').replace(/\(\s*_?Session\s*\)/gi, '').replace(/\s+/g, ' ').trim();
  function playerName(raw) {
    const m = raw.trim().match(/^[(（]([^)）]*)[)）]\s*(.+)$/); let n = m ? `${m[2]}(${m[1]})` : raw.trim();
    return /[가-힣]/.test(n) ? n.replace(/\s+/g, '') : n;
  }
  function parse(text) {
    const d = csvRows(text.replace(/^\ufeff/, '')), h = (d[0] || []).map((x) => x.trim());
    const kind = h.includes('Total Duration') ? 'p' : h.includes('Average Duration') ? 's' : '';
    if (!kind) return null;
    const body = d.slice(1).filter((x) => x[0].trim() && !/^(average|total|summary)$/i.test(x[0].trim())), used = new Set(), ms = [];
    h.forEach((raw, i) => {
      if (!i || !raw) return;
      const vals = body.map((x) => (x[i] ?? '').trim()).filter((x) => x && x !== '-'), ns = vals.map(csvNum).filter(ok);
      if (!ns.length || ns.length < vals.length) return; // 글자로 된 항목
      const m = KNOWN.find((x) => x.re.test(raw) && !used.has(x.k)); let c;
      if (m) c = { k: m.k, label: m.label, agg: m.agg, d: m.d, on: m.on };
      else {
        const l = tidy(raw) || raw; let k = 'x:' + l.toLowerCase(); const dup = used.has(k);
        if (dup) k = 'x:' + raw.toLowerCase();
        if (used.has(k)) return;
        const z = ns.every(Number.isInteger) ? 0 : max(ns.map(Math.abs)) < 10 ? 2 : 1;
        c = { k, label: dup ? raw : l, agg: /\b(max|maximum|peak)\b/i.test(raw) ? 'max' : /per min|\/\s*min|%|percent|ratio|\bavg\b|average (velocity|speed|heart)/i.test(raw) ? 'mean' : 'sum', d: [z, Math.max(z, 1), Math.max(z, 1)], on: false };
      }
      used.add(c.k); ms.push({ ...c, raw, i });
    });
    const rows = body.map((x) => ({ n: kind === 'p' ? playerName(x[0]) : /^saq$/i.test(x[0].trim()) ? 'SAQ' : x[0].trim(),
      v: Object.fromEntries(ms.map((m) => { const y = csvNum(x[m.i]); return [m.k, m.k.startsWith('x:') ? y : r1(y)]; })) }));
    return rows.length ? { kind, rows, ms } : null;
  }
  // CSV 에는 포지션이 없다. 선수 정보에서 이름으로 찾는다: "이름(소속)" → 이름만 (한 명일 때)
  function withPosition(rows, players) {
    const key = (s) => String(s || '').replace(/\s+/g, ''), base = (s) => key(s).split(/[(（]/)[0];
    return rows.map((r) => {
      const same = players.filter((p) => key(p.display_name) === key(r.n)), near = same.length ? same : players.filter((p) => base(p.display_name) === base(r.n));
      const p = near.length === 1 ? near[0] : null;
      return { ...r, gk: isGk(p), known: !!String(p?.position || '').trim() };
    });
  }
  // 세션 표: gk 는 빼고, 이름이 같은 줄을 합친다
  function mergeSessions(rows, metrics) {
    const g = new Map();
    for (const r of rows) if (r.n.toLowerCase() !== 'gk') g.set(r.n, [...(g.get(r.n) || []), r]);
    return [...g].map(([n, a]) => ({ n, v: Object.fromEntries(metrics.map((c) => [c.k, AGG[c.agg](a.map((r) => r.v[c.k]))])) }));
  }
  // Training Method: 세션 순서대로, 같은 이름은 한 번만 (대소문자·띄어쓰기 무시)
  function methods(rows) {
    const seen = new Set();
    return rows.map((r) => r.n.trim()).filter((n) => { const k = n.toLowerCase(); if (!k || k === 'gk' || seen.has(k)) return false; seen.add(k); return true; });
  }
  function fileDate(name, year) {
    const m = name.normalize('NFC').match(/(?:^|\D)(?:(20\d\d)[-_.]?)?(\d\d)[-_.]?(\d\d)(?!\d)/);
    return m && +m[2] > 0 && +m[2] < 13 && +m[3] > 0 && +m[3] < 32 ? `${m[1] || year}-${m[2]}-${m[3]}` : '';
  }

  const api = { KNOWN, WEEK, add, monday, span, mdAuto, movePeriod, periods, savedRows, average, dayValue, week, parse, withPosition, mergeSessions, methods, fileDate };
  root.StriveGpsReport = api;
  if (typeof document === 'undefined') return;

  // ───────── 화면 ─────────
  const $ = (i) => document.getElementById('gr-' + i);
  const E = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const f = (v, d) => (!ok(v) ? '-' : v.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const DAY = '일월화수목금토', short = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  const PNAME = { morning: '오전', afternoon: '오후', evening: '야간', '': '시간대 없음' }, PSIGN = { morning: 'AM', afternoon: 'PM', evening: '야간', '': '' };
  const MDS = ['-', 'MD-5', 'MD-4', 'MD-3', 'MD-2', 'MD-1', 'MD', 'MD+1', 'MD+2', 'MD-1 / MD+1'], CONS = ['Recovery', 'Activation', 'Tactics', 'Compensatory', 'Compensatory & Tactics', 'MATCH'];
  let cfg, data = null, busy = 0, mode = 'd', R = null, W = null, csv = { p: null, s: null }, touched = false, spanA = '';

  // 이 브라우저에 기억하는 것: d[날짜] = { md, s: { 시간대: { con, mt, auto, act, ven, ts, te } } }, w[월요일] = Period, cols·wcols·charts
  let mem = {}, memKey = '';
  function useTeam(team) {
    memKey = 'strive-gps-report:' + team.id;
    try { mem = JSON.parse(localStorage.getItem(memKey)) || {}; } catch { mem = {}; }
    mem.d ||= {}; mem.w ||= {};
  }
  const keep = () => { try { localStorage.setItem(memKey, JSON.stringify(mem)); } catch { /* 저장이 막힌 브라우저에서도 리포트는 나온다 */ } };
  const dayMem = (d) => (mem.d[d] ||= { s: {} });
  const sesMem = (d, p) => (dayMem(d).s[p || 'none'] ||= {});
  const matchDates = () => new Set(data.matches.filter((m) => data.personal || !m.owner_player_id).map((m) => m.match_date));
  const mdOf = (d) => mem.d[d]?.md || mdAuto(d, matchDates());
  const setMd = (d, v) => { if (!v || v === mdAuto(d, matchDates())) { if (mem.d[d]) delete mem.d[d].md; } else dayMem(d).md = v; };

  // 필요한 기간이 읽어 둔 범위를 벗어나면 다시 읽는다. MD 계산에 앞뒤 7일이 더 필요하다
  async function need(a, b) {
    if (data && data.from <= add(a, -7) && data.to >= add(b, 7)) return true;
    const seq = ++busy, team = cfg.team();
    const got = await cfg.load(add(a, -14), add(b, 14));
    if (seq !== busy || cfg.team().id !== team.id) return false; // 더 늦은 요청이 있거나 팀을 바꿨다
    data = { ...got, from: add(a, -14), to: add(b, 14) };
    return true;
  }

  // ── 지표 설정 ── 데일리와 위클리를 따로 기억한다
  const base = () => (mode === 'w' ? WEEK : KNOWN).map(({ k, label, on }) => ({ k, label, on }));
  const catalog = () => new Map((mode === 'w' ? WEEK : R?.ms || KNOWN).map((m) => [m.k, m]));
  let CFG = [], PC = new Map(), openK = '';
  function loadCfg() {
    const l = mem[mode === 'w' ? 'wcols' : 'cols'];
    CFG = Array.isArray(l) && l.length ? l.filter((x) => x && typeof x.k === 'string' && typeof x.label === 'string') : base();
    sync(catalog());
  }
  const sync = (cat) => { for (const m of cat.values()) if (!CFG.some((c) => c.k === m.k)) CFG.push({ k: m.k, label: m.label, on: m.on }); };
  const keepCfg = () => { mem[mode === 'w' ? 'wcols' : 'cols'] = CFG; keep(); };
  const columns = () => { const cat = catalog(); return CFG.filter((c) => c.on && cat.has(c.k)).map((c) => { const m = cat.get(c.k); return { ...m, agg: c.agg || m.agg, label: c.label.trim() || m.label }; }); };

  const IC = { plus: '<svg viewBox="0 0 16 16"><path d="M8 1v14M1 8h14"/></svg>', grip: '<svg viewBox="0 0 12 20" class="fill"><circle cx="3" cy="4" r="1.7"/><circle cx="9" cy="4" r="1.7"/><circle cx="3" cy="10" r="1.7"/><circle cx="9" cy="10" r="1.7"/><circle cx="3" cy="16" r="1.7"/><circle cx="9" cy="16" r="1.7"/></svg>', set: '<svg viewBox="0 0 18 18"><path d="M2 5h14M5 9h8M7.500 13h3"/></svg>', x: '<svg viewBox="0 0 18 18"><path d="M4 4l10 10M14 4L4 14"/></svg>' };
  const chosen = () => CFG.filter((c) => c.on && PC.has(c.k));
  function avail() {
    const q = $('q').value.trim().toLowerCase(), l = [...PC.keys()].map((k) => CFG.find((c) => c.k === k)).filter((c) => !c.on);
    const v = l.filter((c) => !q || `${c.label} ${PC.get(c.k).raw || ''}`.toLowerCase().includes(q));
    $('ac').textContent = `메트릭 (${l.length})`;
    $('av').innerHTML = v.map((c) => `<li><button type="button" class="gr-add" data-k="${E(c.k)}" aria-label="${E(c.label)} 추가">${IC.plus}${E(c.label)}</button></li>`).join('') || `<li class="gr-em">${l.length ? '검색 결과가 없습니다.' : '모든 지표를 골랐습니다.'}</li>`;
  }
  function selected() {
    $('sl').innerHTML = chosen().map((c) => {
      const l = E(c.label), m = PC.get(c.k), a = c.agg || m.agg, o = c.k === openK;
      return `<li data-k="${E(c.k)}"><div class="gr-rw"><button type="button" class="hd" aria-label="${l} 순서 바꾸기. 끌거나 위아래 화살표 키를 누르세요">${IC.grip}</button><span>${l}</span><button type="button" class="st" aria-expanded="${o}" aria-label="${l} 설정">${IC.set}</button><button type="button" class="rm" aria-label="${l} 빼기">${IC.x}</button></div>${o ? `<div class="gr-set"><label>표에 나올 이름<input class="nm" value="${l}"></label><label>${mode === 'w' ? '하루 두 번 훈련 합치기' : '같은 이름 세션 합치기'}<select class="ag"${c.k === 'mpm' && mode === 'w' ? ' disabled' : ''}>${[['sum', '합계'], ['mean', '평균'], ['max', '최댓값']].map(([v, t]) => `<option value="${v}"${v === a ? ' selected' : ''}>${t}</option>`).join('')}</select></label>${m.raw ? `<small>CSV 항목: ${E(m.raw)}</small>` : ''}</div>` : ''}</li>`;
    }).join('') || '<li class="gr-em">왼쪽에서 표에 넣을 지표를 고르세요.</li>';
    tell();
  }
  function tell() {
    const n = chosen().length, gone = CFG.filter((c) => c.on && !PC.has(c.k));
    $('sc').textContent = `선택한 메트릭 (${n})`;
    $('pw').textContent = (mode === 'w' ? (n > 12 ? '지표가 많으면 두 장이 될 수 있습니다. ' : '') : n > 16 ? `A4 가로에는 16개까지 맞습니다. 지금 ${n}개입니다. ` : n > 11 ? '12개부터는 A4 가로로 나옵니다. ' : '') + (gone.length ? `이 자료에 없는 지표: ${gone.map((c) => c.label).join(', ')}` : '');
  }
  const all = () => { keepCfg(); avail(); selected(); draw(); };
  const order = (ks) => { const at = CFG.map((c, i) => (c.on && PC.has(c.k) ? i : -1)).filter((i) => i >= 0), m = ks.map((k) => CFG.find((c) => c.k === k)); at.forEach((p, i) => { CFG[p] = m[i]; }); };
  function openPick(cat) { PC = cat || catalog(); sync(PC); $('q').value = ''; openK = ''; avail(); selected(); $('pick').showModal(); }

  // ── 데일리 그리기 ──
  const emblem = () => { const u = cfg.team().logo; return u ? `<img src="${E(u)}" alt="구단 엠블럼">` : ''; };
  const none = (t) => `<p class="gr-none">${t}</p>`;
  function dailyHtml() {
    const C = columns(), club = cfg.team().name;
    if (!C.length) return none('표에 넣을 지표를 하나 이상 골라 주세요.');
    const head = (n) => `<table style="min-width:${Math.max(300, 90 + C.length * 58)}px"><thead><tr><th class="name">${n}</th>${C.map((c) => `<th>${E(c.label).replace(/ (?=\([^)]*\)$)/, '\n').replace(/뛴 /g, '뛴\u00a0')}</th>`).join('')}</tr></thead>`;
    const row = (r, j) => `<tr><td class="name">${E(r.n)}</td>${C.map((c) => `<td>${f(r.v[c.k], c.d[j])}</td>`).join('')}</tr>`;
    const avg = average(R.rows, C.map((c) => c.k)), info = [['액티비티 타입', R.act], ['매치 데이 타입', R.md], ['시간', R.time], ['참여 인원', R.cnt === '' ? '' : `${R.cnt}명`], ['경기장', R.ven]];
    return `<h2>${E(club)} GPS DATA REPORT</h2>
      <div class="gr-head">${emblem()}<div><h3>${E(club)} _ ${R.day}${PSIGN[R.p] ? ` ${PSIGN[R.p]}` : ''}</h3><dl>${info.map(([k, v]) => `<div><dt>${k}</dt><dd>${E(v || '-')}</dd></div>`).join('')}</dl></div></div>
      ${R.ses.length ? `<div class="gr-scroll">${head('세션 이름')}<tbody>${mergeSessions(R.ses, C).map((r) => row(r, 1)).join('')}</tbody></table></div>` : ''}
      <div class="gr-scroll">${head('선수 이름')}<tbody>${R.rows.map((r) => row(r, 0)).join('')}</tbody><tfoot><tr><td class="name">평균</td>${C.map((c) => `<td>${f(avg[c.k], c.d[2])}</td>`).join('')}</tr></tfoot></table></div>
      <p class="gr-foot">${C.some((c) => c.k === 'mpm') ? '분당 거리 평균 = 총거리 ÷ 총시간. ' : ''}평균에서 골키퍼 제외.</p>`;
  }

  // ── 위클리 그리기 ──
  const one = (t) => `<span class="ft">${E(t)}</span>`;
  const charts = () => (Array.isArray(mem.charts) ? mem.charts : ['load', 'dist', 'hsr', 'spr', 'ad']);
  function weekView(mon) { // 자동으로 채운 값 위에 적어 둔 글을 얹는다
    return week(data, mon).map((o) => ({ ...o, md: mdOf(o.d), ss: o.ss.map((s) => { const m = mem.d[o.d]?.s[s.p || 'none'] || {}; return { ...s, con: m.con ?? (s.match ? 'MATCH' : ''), mt: m.mt ?? (s.match ? s.mt : m.auto || []) }; }) }));
  }
  function weeklyHtml() {
    const D = weekView(W.a), C = columns(), n = D.reduce((x, o) => x + (o.ss.length || 1), 0), wide = Math.max(1, ...D.map((o) => o.ss.length)) > 1;
    const top = `<div class="gr-wh">${emblem()}<h2>${E(cfg.team().name)} WEEKLY GPS DATA REPORT</h2>${emblem()}</div>`;
    if (!D.some((o) => o.ss.length)) return top + none('이 주에는 GPS 기록이 없습니다. 다른 주를 골라 주세요.');
    const day = (g, c = '') => D.map((o) => `<td class="ds ${c}" colspan="${o.ss.length || 1}">${g(o)}</td>`).join('');
    const ses = (g, c = '') => D.map((o) => (o.ss.length ? o.ss : [null]).map((s, i) => `<td class="${i ? '' : 'ds'} ${c}">${g(s, o)}</td>`).join('')).join('');
    const lines = Math.max(0, ...D.flatMap((o) => o.ss.map((s) => s.mt.length))), ch = Math.max(40, 66 - Math.max(0, lines - 6) * 3.5); // 훈련 내용이 길면 그래프를 낮춰 한 장을 지킨다
    const lw = wide ? 14.4 : 18.8, bar = `<tr class="nv"><td colspan="${n + 1}"></td></tr>`;
    const con = D.map((o) => { const s = o.ss; return s.length > 1 && s.some((x) => x.con !== s[0].con) ? s.map((x, i) => `<td class="${i ? '' : 'ds'} bo">${one(x.con || '-')}</td>`).join('') : `<td class="ds bo" colspan="${s.length || 1}">${one((s.length && s[0].con) || '-')}</td>`; }).join('');
    let h = `${top}<div class="gr-scroll" style="--ch:${ch}px"><table class="gr-wk"><colgroup><col style="width:${lw}%">${D.map((o) => { const k = o.ss.length || 1; return `<col style="width:${(100 - lw) / (7 * k)}%">`.repeat(k); }).join('')}</colgroup><tbody>
      <tr><th scope="row">Period</th><td class="l bo" colspan="${n}">${E(W.t || span(W.a))}</td></tr>${bar}
      <tr><th scope="row">DATE</th>${day((o) => short(o.d), 'bo')}</tr><tr><th scope="row">DAY</th>${day((o) => DAY[dow(o.d)], 'bo')}</tr>
      <tr><th scope="row">Periodisation</th>${day((o) => one(o.md), 'bo')}</tr><tr><th scope="row">Concept</th>${con}</tr>${bar}
      <tr><th scope="row">Training Method</th>${ses((s, o) => (s ? s.mt : [o.none]).map(one).join(''), 'mt')}</tr>${bar}`;
    h += C.map((c) => `<tr><th scope="row">${one(c.label)}</th>${ses((s) => one(s ? f(s.v[c.k], c.d[0]) : '-'))}</tr>`).join('') + (C.length ? bar : '');
    h += WEEK.filter((m) => charts().includes(m.k)).map((m) => {
      const c = CFG.find((x) => x.k === m.k), vals = D.map((o) => dayValue(o.ss.map((s) => s.v), m.k, c?.agg || m.agg)), mx = max(vals) || 1;
      return `<tr class="ch"><th scope="row">${E(c?.label.trim() || m.label).replace(/ (?=\([^)]*\)$)/, '<br>')}</th>${D.map((o, i) => `<td colspan="${o.ss.length || 1}"><div class="cb"><span>${f(vals[i], m.d[0])}</span><i style="height:${ok(vals[i]) ? Math.max(1, (vals[i] / mx) * 100) * 0.72 : 0}%;background:${m.color}"></i></div><small>${short(o.d)}</small></td>`).join('')}</tr>`;
    }).join('');
    return `${h}</tbody></table></div><p class="gr-foot">값은 필드 선수 평균입니다. 그래프는 하루 값이며, 하루에 두 번 훈련하면 합친 값입니다.</p>`;
  }
  // 긴 글은 줄을 바꾸지 않고 글씨 크기와 글자 폭을 함께 줄여 한 줄로. 7px 에 글자 폭 70% 로도 안 들어가는 글만 두 줄
  function fit(box) {
    const L = [...box.querySelectorAll('.ft')];
    for (const x of L) { x.style.cssText = ''; x.classList.remove('wr'); }
    const m = L.map((x) => { const t = x.parentElement, c = getComputedStyle(t); return [x, t.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - 0.5, x.offsetWidth, parseFloat(c.fontSize), t.tagName === 'TH']; });
    for (const [x, a, w, fs, th] of m) {
      if (!(a > 0 && w > a)) continue;
      const q = a / w; let k = Math.max(0.78, Math.sqrt(q)), z = (fs * q) / k;
      if (z < 7) { z = 7; k = (q * fs) / 7; }
      let v = a / k;
      if (k < 0.7) { k = 0.72; v = a / k; x.classList.add('wr'); x.style.width = `${v}px`; }
      x.style.fontSize = `${z}px`; x.style.transform = `scaleX(${k})`; x.style.transformOrigin = th ? 'left' : 'center'; x.style.margin = th ? `0 ${a - v}px 0 0` : `0 ${(a - v) / 2}px`;
    }
  }
  const landscape = () => mode === 'd' && columns().length > 11;
  function draw() {
    const has = mode === 'w' ? W : R, p = $('paper');
    $('print').disabled = $('pick1').disabled = !has;
    $('charts').hidden = mode !== 'w' || !has;
    p.hidden = !has; $('empty').hidden = !!has;
    if (!has) return;
    p.classList.toggle('land', landscape());
    p.innerHTML = mode === 'w' ? weeklyHtml() : dailyHtml();
    fit(p);
  }

  // ── PDF ── 종이 폭에 맞춘 사본을 만들어 그것만 인쇄한다
  async function print() {
    const land = landscape(), club = cfg.team().name.replace(/[^0-9A-Za-z가-힣]+/g, '_');
    let box = document.getElementById('grPrint');
    if (!box) { box = document.createElement('div'); box.id = 'grPrint'; document.body.append(box); }
    box.style.width = land ? '1062px' : '733px'; // A4 - 여백 8mm × 2
    box.innerHTML = `<style>@page{size:A4 ${land ? 'landscape' : 'portrait'};margin:8mm}</style><article class="gr-paper print${land ? ' land' : ''}">${mode === 'w' ? weeklyHtml() : dailyHtml()}</article>`;
    await Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => i.remove()))); // 엠블럼을 못 불러와도 리포트는 나온다
    await document.fonts?.ready;
    fit(box);
    const title = document.title, done = () => { document.body.classList.remove('gr-printing'); document.title = title; removeEventListener('afterprint', done); };
    document.title = mode === 'w' ? `${club}_WEEKLY_GPS_${W.a}` : `${club}_GPS_${R.day}${PSIGN[R.p] ? `_${PSIGN[R.p]}` : ''}`;
    document.body.classList.add('gr-printing');
    addEventListener('afterprint', done);
    window.print();
  }

  // ── 데일리 만들기 창 ──
  const dRows = () => (csv.p ? withPosition(csv.p.rows, data?.players || []) : data ? savedRows(data.players, data.inputs, $('day').value, $('per').value).rows : []);
  async function pickDay(first) { // 날짜를 바꾸면 그날의 기록과 일정으로 채운다
    const d = $('day').value, say = (t) => { $('ds').textContent = t; };
    if (!d) return say('날짜를 골라 주세요.');
    say('기록을 불러오는 중…');
    try { if (!await need(d, d)) return; } catch { return say('기록을 불러오지 못했습니다. 잠시 뒤 다시 골라 주세요.'); }
    if ($('day').value !== d) return;
    const ps = periods(data.inputs, d), was = $('per').value;
    if (!csv.p && !ps.includes(was)) $('per').value = ps[0] ?? was;
    $('per').querySelectorAll('option').forEach((o) => { o.textContent = PNAME[o.value] + (ps.includes(o.value) ? ' · 기록 있음' : ''); });
    fill(first);
  }
  function fill() {
    const d = $('day').value, p = $('per').value, m = mem.d[d]?.s[p || 'none'] || {}, hour = { morning: [0, 12], afternoon: [12, 19], evening: [19, 24] }[p];
    const inHour = (t) => t && (!hour || (+t.slice(0, 2) >= hour[0] && +t.slice(0, 2) < hour[1]));
    const match = data.matches.find((x) => x.match_date === d && (data.personal || !x.owner_player_id) && (inHour(x.kickoff_time) || !x.kickoff_time)), type = savedRows(data.players, data.inputs, d, p).type;
    const plan = data.plans.find((x) => x.plan_date === d && !x.player_id && x.session_type !== 'rest' && inHour(x.session_time)), isM = type === 'match' || (match && !plan);
    const start = String((isM ? match?.kickoff_time : plan?.session_time) || '').slice(0, 5);
    const end = !isM && start && plan?.duration_min > 0 ? (() => { const t = +start.slice(0, 2) * 60 + +start.slice(3) + plan.duration_min; return t < 1440 ? `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : ''; })() : '';
    const md = mdOf(d);
    $('md').innerHTML = [...new Set([...MDS, md])].map((x) => `<option value="${E(x)}"${x === md ? ' selected' : ''}>${x === '-' ? '해당 없음 (-)' : E(x)}</option>`).join('');
    $('act').value = m.act ?? (isM ? '경기' : '훈련'); $('ven').value = m.ven ?? ((isM && match?.venue) || ''); $('ts').value = m.ts ?? start; $('te').value = m.te ?? end;
    touched = false; count();
  }
  function count() {
    const rows = dRows(), n = rows.length, odd = rows.filter((r) => !r.known).map((r) => r.n);
    if (!touched) $('cnt').value = n || '';
    $('cn').textContent = touched && +$('cnt').value !== n ? `직접 고친 값입니다. GPS 기록은 ${n}명입니다.` : 'GPS 기록의 선수 수로 자동 입력됩니다.';
    $('ds').textContent = csv.p ? `올린 CSV 사용: 선수 ${n}명` : n ? `저장된 기록 사용: 선수 ${n}명` : '이 날짜와 시간대에 저장된 GPS 기록이 없습니다. 아래에서 선수 CSV를 고르세요.';
    $('odd').textContent = odd.length ? `포지션을 알 수 없어 필드 선수로 계산합니다: ${odd.slice(0, 6).join(', ')}${odd.length > 6 ? ` 외 ${odd.length - 6}명` : ''}. PLAYERS에서 포지션을 넣으면 골키퍼를 뺄 수 있습니다.` : '';
  }
  async function take(files) {
    csv = { p: null, s: null }; $('err').textContent = '';
    const bad = []; let dup = false, date = '';
    for (const x of files) {
      const b = await x.arrayBuffer(); let t;
      try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('euc-kr').decode(b); }
      const g = parse(t);
      if (!g) { bad.push(x.name); continue; }
      dup ||= !!csv[g.kind]; csv[g.kind] = g; date ||= fileDate(x.name, cfg.today().slice(0, 4));
    }
    if (dup) { csv = { p: null, s: null }; $('err').textContent = '같은 종류의 파일이 두 개입니다. 선수 1개, 세션 1개만 골라 주세요.'; }
    else if (bad.length) $('err').textContent = `GPS 데이터로 읽지 못한 파일: ${bad.join(', ')}`;
    $('fs').textContent = [csv.p && `선수 ${csv.p.rows.length}명, 지표 ${csv.p.ms.length}개`, csv.s && `세션 ${csv.s.rows.length}줄`, date && !dup && '파일 이름에서 날짜를 읽었습니다'].filter(Boolean).join(' · ');
    if (date && !dup) $('day').value = date;
    await pickDay();
  }
  // 지표 목록: 선수 CSV 의 항목 + 세션 CSV 에만 있는 항목. CSV 가 없으면 저장된 11개
  const csvMs = () => { const m = new Map((csv.p ? csv.p.ms : KNOWN).map((x) => [x.k, x])); for (const x of csv.s?.ms || []) if (!m.has(x.k)) m.set(x.k, x); return [...m.values()]; };
  async function openDaily() {
    csv = { p: null, s: null }; $('csv').value = ''; $('fs').textContent = $('err').textContent = $('odd').textContent = '';
    $('dlg').showModal();
    if (!$('day').value) {
      $('day').value = cfg.today(); $('ds').textContent = '기록을 불러오는 중…';
      try { if (await need(add(cfg.today(), -45), cfg.today())) $('day').value = data.inputs.filter((r) => sessionsOf(r).length && r.date <= cfg.today()).map((r) => r.date).sort().at(-1) || cfg.today(); } catch { /* pickDay 가 알린다 */ }
    }
    pickDay();
  }
  function makeDaily(e) {
    e.preventDefault();
    const no = (m) => { $('err').textContent = m; }, d = $('day').value, p = $('per').value, a = $('ts').value, b = $('te').value;
    if (!d) return no('날짜를 골라 주세요.');
    if (!data) return no('기록을 불러오지 못했습니다. 날짜를 다시 골라 주세요.');
    if (csv.s && !csv.p && !dRows().length) return no('선수 기록이 없습니다. 선수 CSV도 함께 골라 주세요.');
    const rows = byDistance(dRows());
    if (!rows.length) return no('이 날짜와 시간대에 GPS 기록이 없습니다. 날짜를 바꾸거나 선수 CSV를 골라 주세요.');
    if (a && b && b <= a) return no('끝 시간이 시작 시간보다 늦어야 합니다.');
    setMd(d, $('md').value);
    Object.assign(sesMem(d, p), { act: $('act').value.trim(), ven: $('ven').value.trim(), ts: a, te: b }, csv.s ? { auto: methods(csv.s.rows) } : {});
    keep();
    R = { day: d, p, md: mdOf(d), act: $('act').value.trim(), time: a || b ? `${a || '?'} ~ ${b || '?'}` : '', ven: $('ven').value.trim(), cnt: $('cnt').value || String(rows.length), rows, ses: csv.s?.rows || [], ms: csvMs() };
    mode = 'd'; loadCfg(); draw(); $('dlg').close(); $('paper').scrollIntoView({ block: 'start' });
  }

  // ── 위클리 만들기 창 ──
  async function pickWeek() {
    const v = $('w1').value; $('werr').textContent = '';
    if (!v) { $('wl').innerHTML = ''; $('wc').textContent = '날짜를 하나 고르면 그 주 월요일부터 일요일까지로 만듭니다.'; return; }
    const a = monday(v), saved = mem.w[a];
    $('wt').value = saved ?? movePeriod($('wt').value, spanA, a); spanA = a;
    $('wc').textContent = '기록을 불러오는 중…'; $('wl').innerHTML = '';
    try { if (!await need(a, add(a, 6))) return; } catch { $('wc').textContent = '기록을 불러오지 못했습니다. 잠시 뒤 다시 골라 주세요.'; return; }
    if (!$('w1').value || monday($('w1').value) !== a) return;
    const D = weekView(a), count = (m) => D.reduce((n, o) => n + o.ss.filter((s) => s.match === m).length, 0);
    $('wc').textContent = `${dot(a)} (월) ~ ${dot(add(a, 6))} (일) · 훈련 ${count(false)}번, 경기 ${count(true)}번`;
    $('wl').innerHTML = D.map((o) => `<li data-d="${o.d}"><b>${short(o.d)} (${DAY[dow(o.d)]})${o.ss.length ? '' : ` · ${o.none}`}</b><label>Periodisation<input class="wp" list="gr-mdl" value="${E(o.md)}"></label><div>${o.ss.map((s) => { const t = PSIGN[s.p] && o.ss.length > 1 ? ` ${PSIGN[s.p]}` : ''; return `<div data-p="${s.p}"><label>Concept${t}<input class="wo" list="gr-cnl" value="${E(s.con)}"></label><label>${s.match ? '경기 내용' : 'Training Method'}${t} (한 줄에 하나)<textarea class="wm" rows="4">${E(s.mt.join('\n'))}</textarea></label></div>`; }).join('')}</div></li>`).join('');
  }
  function openWeekly() {
    const a = W?.a || monday($('w1').value || cfg.today());
    $('w1').value = a; spanA = a; $('wt').value = mem.w[a] ?? W?.t ?? span(a);
    $('wdlg').showModal(); pickWeek();
  }
  function makeWeekly(e) {
    e.preventDefault();
    const v = $('w1').value; if (!v) { $('werr').textContent = '날짜를 골라 주세요.'; return; }
    const a = monday(v); if (!$('wl').children.length) return;
    const auto = new Map(week(data, a).map((o) => [o.d, o]));
    for (const li of $('wl').children) {
      const d = li.dataset.d; setMd(d, li.querySelector('.wp').value.trim());
      for (const x of li.querySelectorAll('[data-p]')) {
        const s = auto.get(d).ss.find((y) => y.p === x.dataset.p), m = sesMem(d, x.dataset.p), con = x.querySelector('.wo').value.trim(), mt = x.querySelector('.wm').value.split('\n').map((y) => y.trim()).filter(Boolean);
        // 자동으로 채운 값과 같으면 기억하지 않는다 (경기 결과나 세션 이름이 바뀌면 따라가게)
        if (con === (s.match ? 'MATCH' : '')) delete m.con; else m.con = con;
        if (mt.join('\n') === (s.match ? s.mt : m.auto || []).join('\n')) delete m.mt; else m.mt = mt;
      }
    }
    const t = $('wt').value.trim() || span(a); mem.w[a] = t; keep();
    W = { a, t }; mode = 'w'; loadCfg(); draw(); $('wdlg').close(); $('paper').scrollIntoView({ block: 'start' });
  }

  const FIELD = (id, label, input, cls = '') => `<div class="${cls}"><label for="gr-${id}">${label}</label>${input}</div>`;
  function build(host) {
    host.innerHTML = `
      <div class="gr-bar">
        <div class="gr-seg" role="group" aria-label="리포트 종류"><button type="button" id="gr-md-d" aria-pressed="true">데일리</button><button type="button" id="gr-md-w" aria-pressed="false">위클리</button></div>
        <button type="button" class="gr-go" id="gr-open">데일리 리포트 만들기</button>
        <button type="button" class="gr-btn" id="gr-pick1" disabled>지표 선택</button>
        <button type="button" class="gr-btn" id="gr-print" disabled>PDF로 저장·인쇄</button>
      </div>
      <fieldset class="gr-charts" id="gr-charts" hidden><legend>그래프로 볼 지표</legend>${WEEK.map((m) => `<label><input type="checkbox" value="${m.k}"><span>${m.label.replace(/ \([^)]*\)$/, '')}</span></label>`).join('')}</fieldset>
      <p class="gr-empty" id="gr-empty"></p>
      <article class="gr-paper" id="gr-paper" aria-label="GPS 리포트" hidden></article>

      <dialog class="gr-dlg" id="gr-dlg" aria-labelledby="gr-dt"><form id="gr-fm" novalidate><h2 id="gr-dt">데일리 리포트 만들기</h2><div class="gr-g">
        ${FIELD('day', '날짜', '<input id="gr-day" type="date">')}
        ${FIELD('per', '시간대', `<select id="gr-per">${PER.map((p) => `<option value="${p}">${PNAME[p]}</option>`).join('')}</select>`)}
        <p class="gr-n w" id="gr-ds" role="status"></p>
        ${FIELD('csv', 'CSV 파일 (선택)', '<input id="gr-csv" type="file" accept=".csv,text/csv" multiple><p class="gr-n">세션 CSV를 고르면 훈련 내용별 표가 추가됩니다. 선수 CSV를 고르면 저장된 기록 대신 그 파일로 만듭니다. 여기서 고른 파일은 저장하지 않습니다. 기록 저장은 UPLOAD에서 합니다.</p><p class="gr-n" id="gr-fs" role="status"></p>', 'w')}
        ${FIELD('md', '매치데이 타입', '<select id="gr-md"></select>')}
        ${FIELD('act', '액티비티 타입', '<input id="gr-act" placeholder="예: 훈련, 연습경기" maxlength="40">')}
        <div class="w"><span class="gr-l">시간</span><div class="gr-t"><input id="gr-ts" type="time" aria-label="시작 시간"><span>~</span><input id="gr-te" type="time" aria-label="끝 시간"></div></div>
        ${FIELD('ven', '경기장', '<input id="gr-ven" placeholder="예: 보조구장" maxlength="60">')}
        ${FIELD('cnt', '참여 인원', '<input id="gr-cnt" type="number" inputmode="numeric" min="0" max="99"><p class="gr-n" id="gr-cn" role="status"></p>')}
        <div class="w"><button type="button" class="gr-btn" id="gr-pick2">지표 선택</button></div>
        <p class="gr-n w" id="gr-odd"></p></div>
        <p class="gr-err" id="gr-err" role="alert"></p><div class="gr-b"><button type="button" class="gr-btn" data-close>취소</button><button class="gr-go">리포트 만들기</button></div></form></dialog>

      <dialog class="gr-dlg" id="gr-wdlg" aria-labelledby="gr-wdt"><form id="gr-wf" novalidate><h2 id="gr-wdt">위클리 리포트 만들기</h2><div class="gr-g">
        <div class="w"><label for="gr-w1">주 선택</label><div class="gr-wq"><button type="button" class="gr-btn" data-n="-7">이전 주</button><input id="gr-w1" type="date"><button type="button" class="gr-btn" data-n="7">다음 주</button></div><p class="gr-n" id="gr-wc" role="status"></p></div>
        ${FIELD('wt', 'Period', '<input id="gr-wt" maxlength="80" placeholder="비워 두면 월~일 날짜가 들어갑니다"><p class="gr-n">리포트에 그대로 나옵니다. 날짜 뒤에 전지훈련 이름을 적을 수 있습니다.</p>', 'w')}
        <div class="w"><span class="gr-l">훈련·경기 내용</span><ul id="gr-wl"></ul><p class="gr-n">Periodisation은 경기 일정으로 자동 계산합니다. Training Method는 데일리에서 세션 CSV를 고른 훈련이면 자동으로 채웁니다. 모두 고칠 수 있습니다.</p></div></div>
        <datalist id="gr-cnl">${CONS.map((x) => `<option value="${E(x)}">`).join('')}</datalist><datalist id="gr-mdl">${MDS.map((x) => `<option value="${x}">`).join('')}</datalist>
        <p class="gr-err" id="gr-werr" role="alert"></p><div class="gr-b"><button type="button" class="gr-btn" data-close>취소</button><button class="gr-go">리포트 만들기</button></div></form></dialog>

      <dialog class="gr-dlg gr-pick" id="gr-pick" aria-labelledby="gr-pt"><div class="gr-pk"><h2 id="gr-pt">지표 선택</h2>
        <div class="gr-two"><section><div class="gr-top"><h3 id="gr-ac"></h3><input id="gr-q" type="search" placeholder="검색" aria-label="지표 검색"></div><ul class="gr-box" id="gr-av"></ul></section>
        <section><div class="gr-top"><h3 id="gr-sc"></h3><button type="button" class="gr-lnk" id="gr-clr">비우기</button><button type="button" class="gr-lnk" id="gr-rst">재설정</button></div><ul class="gr-box" id="gr-sl"></ul></section></div>
        <footer><p id="gr-pw" role="status"></p><button type="button" class="gr-go" data-close>완료</button></footer></div></dialog>`;

    const swap = (m) => { mode = m; for (const x of ['d', 'w']) $('md-' + x).setAttribute('aria-pressed', String(x === m)); $('open').textContent = m === 'w' ? '위클리 리포트 만들기' : '데일리 리포트 만들기';
      $('empty').textContent = m === 'w' ? '월요일부터 일요일까지의 팀 평균과 그래프를 A4 한 장으로 만듭니다. 저장된 GPS 기록과 일정을 자동으로 불러옵니다.' : '하루 훈련의 선수별 GPS 표를 A4로 만듭니다. 저장된 GPS 기록과 일정을 자동으로 불러옵니다.'; loadCfg(); draw(); };
    api._swap = swap;
    $('md-d').onclick = () => swap('d'); $('md-w').onclick = () => swap('w');
    $('open').onclick = () => (mode === 'w' ? openWeekly() : openDaily());
    $('print').onclick = print; $('pick1').onclick = () => openPick(); $('pick2').onclick = () => openPick(new Map(csvMs().map((m) => [m.k, m])));
    host.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) e.target.closest('dialog').close(); });
    $('charts').addEventListener('change', () => { mem.charts = [...$('charts').querySelectorAll(':checked')].map((x) => x.value); keep(); draw(); });
    $('fm').onsubmit = makeDaily; $('wf').onsubmit = makeWeekly;
    $('day').onchange = pickDay; $('per').onchange = () => data && fill(); $('cnt').oninput = () => { touched = $('cnt').value !== ''; count(); };
    $('csv').onchange = () => take([...$('csv').files]).catch(() => { csv = { p: null, s: null }; $('err').textContent = '파일을 읽지 못했습니다. 다시 골라 주세요.'; });
    $('w1').onchange = pickWeek;
    host.querySelector('.gr-wq').addEventListener('click', (e) => { const b = e.target.closest('[data-n]'); if (b && $('w1').value) { $('w1').value = add(monday($('w1').value), +b.dataset.n); pickWeek(); } });
    // 지표 선택 창
    $('q').oninput = avail;
    $('clr').onclick = () => { for (const c of chosen()) c.on = false; all(); };
    $('rst').onclick = () => { CFG = base(); sync(PC); openK = ''; all(); };
    $('av').onclick = (e) => {
      const b = e.target.closest('.gr-add'); if (!b) return;
      const i = [...$('av').children].indexOf(b.parentElement), c = CFG.find((x) => x.k === b.dataset.k), y = $('av').scrollTop;
      CFG.splice(CFG.indexOf(c), 1); c.on = true; CFG.splice(CFG.findLastIndex((x) => x.on) + 1, 0, c);
      all(); $('av').scrollTop = y; $('sl').scrollTop = $('sl').scrollHeight; ($('av').children[i] || $('av').lastElementChild)?.querySelector('button')?.focus({ preventScroll: true });
    };
    const rowOf = (k) => [...$('sl').children].find((l) => l.dataset.k === k);
    $('sl').onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const k = b.closest('li').dataset.k, y = $('sl').scrollTop;
      if (b.className === 'rm') { CFG.find((c) => c.k === k).on = false; all(); } else if (b.className === 'st') { openK = openK === k ? '' : k; selected(); rowOf(k).querySelector('.st').focus({ preventScroll: true }); }
      $('sl').scrollTop = y;
    };
    $('sl').oninput = (e) => { const li = e.target.closest('li'), c = CFG.find((x) => x.k === li.dataset.k); if (e.target.className === 'nm') { c.label = e.target.value; li.querySelector('.gr-rw span').textContent = c.label; } else c.agg = e.target.value; keepCfg(); avail(); tell(); draw(); };
    $('sl').onkeydown = (e) => {
      const h = e.target.closest('.hd'), d = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!h || !d) return; e.preventDefault();
      const k = h.closest('li').dataset.k, K = chosen().map((c) => c.k), i = K.indexOf(k), j = i + d; if (j < 0 || j >= K.length) return;
      [K[i], K[j]] = [K[j], K[i]]; order(K); all(); rowOf(k).querySelector('.hd').focus();
    };
    $('sl').onpointerdown = (e) => { // 끌어서 순서 바꾸기 (마우스, 손가락)
      const h = e.target.closest('.hd'); if (!h || e.button) return; e.preventDefault();
      const li = h.closest('li'), B = $('sl'); h.setPointerCapture(e.pointerId); li.classList.add('drag');
      let py = e.clientY, raf = 0;
      const place = () => { for (const o of B.children) { if (o === li) continue; const q = o.getBoundingClientRect(), mid = q.top + q.height / 2, after = li.compareDocumentPosition(o) & 4; if (after && py > mid) o.after(li); else if (!after && py < mid) { o.before(li); break; } } };
      const roll = () => { const q = B.getBoundingClientRect(), v = py < q.top + 36 ? -8 : py > q.bottom - 36 ? 8 : 0; if (v) { B.scrollTop += v; place(); } raf = requestAnimationFrame(roll); }; raf = requestAnimationFrame(roll);
      const mv = (x) => { py = x.clientY; place(); }, up = () => { cancelAnimationFrame(raf); h.removeEventListener('pointermove', mv); h.removeEventListener('lostpointercapture', up); li.classList.remove('drag'); const y = B.scrollTop; order([...B.children].map((l) => l.dataset.k)); all(); B.scrollTop = y; };
      h.addEventListener('pointermove', mv); h.addEventListener('lostpointercapture', up);
    };
    let w = 0; new ResizeObserver(() => { const x = $('paper').clientWidth; if (x && x !== w) { w = x; fit($('paper')); } }).observe($('paper'));
  }

  // 탭을 열 때마다 부른다. 팀이 바뀌었으면 앞 팀의 리포트, 기록, 엠블럼을 모두 비운다
  let team = '';
  api.open = (host, c) => {
    cfg = c;
    if (!host.firstElementChild) build(host);
    const t = cfg.team();
    if (t.id === team) return;
    team = t.id; busy++; data = R = W = null; csv = { p: null, s: null }; $('day').value = $('w1').value = $('wt').value = '';
    for (const x of host.querySelectorAll('dialog[open]')) x.close();
    document.getElementById('grPrint')?.remove();
    useTeam(t);
    for (const x of $('charts').querySelectorAll('input')) x.checked = charts().includes(x.value);
    api._swap(mode);
  };
})(typeof window === 'undefined' ? globalThis : window);
