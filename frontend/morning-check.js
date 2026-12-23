// 아침 컨디션 확인 (HOME) — 오늘 누구를 먼저 봐야 하는지 한 화면에 보여준다.
//
// 읽기 전용. DB 에 쓰지 않고 자동 분석(daily_reports)도 기다리지 않는다.
// 기준은 agents/sports-science-advisor.md §6.2 와 §6.2.1. 기준을 바꿀 때는 그 문서를 먼저 고친다.
// 부상을 예측하지 않는다. "확인 필요" 는 직접 물어보라는 뜻이다.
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

  // open: 코치 복귀 확인 전인 부상 {since, areas} | null. undefined 면 부상 상태를 못 읽은 것 → 최근 7일 신고로 대신한다
  function assess(player, rows, now, open) {
    const today = dateIn(player.timezone, now);
    const list = rows.filter((r) => r.date <= today && gap(r.date, today) <= 35).sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((r) => ({ ...r, w: wellness(r.wellness) }));
    const cur = list.find((r) => r.date === today) || null;
    const past = list.filter((r) => r.date < today && gap(r.date, today) <= BASE_DAYS);
    const pain = [], check = [], info = [];

    // 1) 통증 — 오늘 신고 + 코치가 복귀 확인하기 전인 부상 (명세 D-06)
    const areasOf = (r) => (Array.isArray(r.pain) ? r.pain.filter((x) => typeof x === 'string' && x !== '없음') : []);
    const say = (r) => [areasOf(r).join(', '), String(r.pain_detail || '').trim()].filter(Boolean).join(' — ');
    const painToday = cur && (cur.injury === true || areasOf(cur).length > 0);
    if (painToday) pain.push(`오늘 통증 신고${say(cur) ? `: ${say(cur)}` : ''}`);
    if (open && open.since < today) {
      const src = list.find((r) => r.date === open.since), txt = (src && say(src)) || (open.areas || []).join(', ');
      pain.push(`${md(open.since)} 통증 신고${txt ? `: ${txt}` : ''} · 복귀 확인 전 ${gap(open.since, today) + 1}일째`);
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

    // 2) 피로·근육통 — 본인 최근 28일과 비교
    const w = cur?.w || null;
    const baseN = past.filter((r) => r.w).length;
    if (w) {
      for (const [k, label] of [['fatigue', '피로'], ['soreness', '근육통']]) {
        const v = w[k];
        if (v == null) continue;
        const b = past.map((r) => r.w?.[k]).filter((x) => x != null);
        const m = b.length >= BASE_MIN ? mean(b) : null, s = m == null ? null : sd(b);
        if (v <= 3) check.push(`${label} 심함 ${f1(v)}/10${m == null ? '' : ` (평소 ${f1(m)})`}`);
        else if (m != null && m - v >= 2 && m - v >= 1.5 * s) check.push(`${label} 평소보다 나쁨 ${f1(v)}/10 (평소 ${f1(m)})`);
        else info.push(`${label} ${f1(v)}/10`);
      }
      if (w.total != null && w.total / w.max < 0.5) check.push(`웰니스 합계 낮음 ${f1(w.total)}/${w.max}`);
    }

    // 3) 기기 값
    const dev = pickDevice(list, today);
    let device = null;
    if (dev) {
      const val = (r) => (r ? deviceValues(r[dev.key]) : null);
      const v = val(cur);
      device = { label: dev.label, received: !!v };
      if (v) {
        if (v.recovery != null) (v.recovery < 34 ? check : info).push(`회복 ${v.recovery < 34 ? '낮음 ' : ''}${Math.round(v.recovery)}`);
        if (v.hrv != null) {
          const low = hrvLow(list.map((r) => ({ date: r.date, v: val(r)?.hrv ?? 0 })).filter((p) => p.v > 0), today);
          (low ? check : info).push(low ? `HRV 3일째 낮음 ${Math.round(v.hrv)}ms` : `HRV ${Math.round(v.hrv)}ms`);
        }
        if (v.rhr != null) {
          const b = past.map((r) => val(r)?.rhr).filter((x) => x != null), m = b.length >= BASE_MIN ? mean(b) : null;
          if (m != null && v.rhr > m + 7) check.push(`안정시 심박 높음 ${Math.round(v.rhr)} (평소 ${Math.round(m)})`); else info.push(`심박 ${Math.round(v.rhr)}`);
        }
      }
    }
    // 기기 기록이 있으면 그 값, 없으면 선수가 직접 입력한 값
    const devSleep = (r) => (r && dev ? deviceValues(r[dev.key])?.sleep ?? null : null);
    const sleepOf = (r) => devSleep(r) ?? r?.w?.sleepHours ?? null;
    const s0 = sleepOf(cur), s1 = sleepOf(list.find((r) => r.date === addDays(today, -1)));
    if (s0 != null) {
      const self = devSleep(cur) == null ? ' (직접 입력)' : '';
      if (s0 > 12 || s0 < 2) info.push(`수면 ${hm(s0)}${self} · 값 확인`);
      else if (s0 < 6 && s1 != null && s1 < 6 && s1 >= 2) check.push(`수면 6시간 미만 2일째 (${hm(s1)} → ${hm(s0)})${self}`);
      else info.push(`수면 ${hm(s0)}${self}`);
    }

    return {
      id: player.id, name: player.name, team: player.team, today, answered: !!w, device, pain, check, info,
      note: w?.note && !painNote(w.note) ? w.note : null,
      baseline: w && baseN < BASE_MIN ? baseN : null,
      group: pain.length ? 'pain' : check.length ? 'check' : w ? 'ok' : 'missing',
    };
  }

  function build(players, rows, now, injuries) {
    const by = new Map();
    for (const r of rows) { if (!by.has(r.player_id)) by.set(r.player_id, []); by.get(r.player_id).push(r); }
    const all = players.map((p) => assess(p, by.get(p.id) || [], now, injuries ? injuries.get(p.id) || null : undefined)).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const g = (k) => all.filter((x) => x.group === k);
    return { all, pain: g('pain'), check: g('check').sort((a, b) => b.check.length - a.check.length), ok: g('ok'), missing: all.filter((x) => !x.answered), answered: all.filter((x) => x.answered).length };
  }

  root.StriveMorning = { build, assess, wellness, painNote, hrvLow, addDays, dateIn, hm };
  if (typeof document === 'undefined') return;

  // ───── 화면 ─────
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ST = { seq: 0, team: null, data: null, okOpen: false };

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

  // 코치 복귀 확인 전인 부상. 함수가 아직 없는 DB 면 null
  async function openInjuries(team) {
    try {
      const res = await fetch(`${root.STRIVE_SUPABASE_URL}/rest/v1/rpc/get_open_injuries`, {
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
    if (!ctx?.teamId || !root.STRIVE_USER_JWT) { card.hidden = true; return; }
    card.hidden = false;
    const team = /^personal/.test(ctx.teamId) ? 'personal' : ctx.teamId, seq = ++ST.seq;
    if (team !== ST.team) { ST.team = team; ST.data = null; body.innerHTML = '<div class="mc-empty">불러오는 중…</div>'; document.getElementById('mcMeta').textContent = ''; }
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
    }
  }

  const tags = (p) => (p.answered ? '' : '<span class="mc-tag miss">미수신</span>')
    + (p.device && !p.device.received ? `<span class="mc-tag">${esc(p.device.label)} 아직 없음</span>` : '')
    + (p.baseline != null ? `<span class="mc-tag">기준 만드는 중 ${p.baseline}/${BASE_MIN}일</span>` : '');
  const row = (p) => `<a class="mc-row" href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">
      <span class="mc-name">${esc(p.name)}</span>
      <span class="mc-why">${p.pain.map((x) => `<b class="pain">${esc(x)}</b>`).join('')}${p.check.map((x) => `<b>${esc(x)}</b>`).join('')}
        <i>${esc(p.info.join(' · '))}</i>${p.note ? `<i>메모: ${esc(p.note)}</i>` : ''}</span>
      <span class="mc-tags">${tags(p)}</span></a>`;
  const sec = (cls, title, items) => (items.length ? `<div class="mc-sec ${cls}"><h4>${title} <span>${items.length}명</span></h4>${items.map(row).join('')}</div>` : '');

  function render(now) {
    const d = ST.data, body = document.getElementById('mcBody');
    const hm = new Intl.DateTimeFormat('ko-KR', { timeZone: SEOUL, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    document.getElementById('mcMeta').textContent = `${hm} 기준`;
    if (!d.all.length) { body.innerHTML = '<div class="mc-empty">등록된 선수가 없습니다.</div>'; return; }
    const miss = d.missing.map((p) => `<a class="mc-chip" href="./player-detail.html?team=${encodeURIComponent(p.team)}&player=${encodeURIComponent(p.id)}">${esc(p.name)}${p.device?.received ? `<i>${esc(p.device.label)} 있음</i>` : ''}</a>`).join('');
    body.innerHTML = `
      <div class="mc-sum">
        <div class="n pain${d.pain.length ? ' on' : ''}"><b>${d.pain.length}</b>통증</div>
        <div class="n check${d.check.length ? ' on' : ''}"><b>${d.check.length}</b>확인 필요</div>
        <div class="n miss${d.missing.length ? ' on' : ''}"><b>${d.missing.length}</b>미수신</div>
        <div class="n"><b>${d.answered}<small>/${d.all.length}</small></b>답변</div>
      </div>
      ${sec('pain', '통증', d.pain)}
      ${sec('check', '확인 필요', d.check)}
      ${d.missing.length ? `<div class="mc-sec miss"><h4>미수신 <span>${d.missing.length}명</span><button type="button" id="mcCopy">명단 복사</button></h4><p>오늘 웰니스 답이 없습니다. 정상이 아니라 <b>정보 없음</b>이니 훈련 전에 직접 확인해 주세요.</p><div class="mc-chips">${miss}</div></div>` : ''}
      ${d.ok.length ? `<details class="mc-sec ok"${ST.okOpen ? ' open' : ''}><summary>확인할 사항 없음 <span>${d.ok.length}명</span></summary>${d.ok.map(row).join('')}</details>` : ''}
      <p class="mc-foot">피로·근육통은 10점 만점이며 높을수록 좋습니다. 본인의 최근 28일(기록 14일 이상)과 비교합니다. ${ST.injuryState ? '통증 신고는 코치가 복귀 확인을 할 때까지 보여줍니다.' : '통증 신고는 7일 동안, 선수가 "없음"이라고 답할 때까지 보여줍니다.'} 훈련 여부는 직접 확인한 뒤 결정해 주세요.</p>`;
    body.querySelector('details.ok')?.addEventListener('toggle', (e) => { ST.okOpen = e.target.open; });
    body.querySelector('#mcCopy')?.addEventListener('click', async (e) => {
      const text = `[컨디션 미입력 ${d.missing.length}명]\n${d.missing.map((p) => p.name).join(', ')}`;
      try { await navigator.clipboard.writeText(text); e.target.textContent = '복사됨'; } catch { root.prompt('복사해 주세요', text); }
      setTimeout(() => { if (e.target.isConnected) e.target.textContent = '명단 복사'; }, 2000);
    });
  }

  const visible = () => document.visibilityState === 'visible' && document.getElementById('section-team-overview')?.classList.contains('active');
  root.loadMorningCheck = load;
  document.addEventListener('DOMContentLoaded', () => document.getElementById('mcRefresh')?.addEventListener('click', () => load({ silent: true })));
  setInterval(() => { if (visible() && ST.data) load({ silent: true }); }, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (visible() && ST.data) load({ silent: true }); });
})(typeof window === 'undefined' ? globalThis : window);
