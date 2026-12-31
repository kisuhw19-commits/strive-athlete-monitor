// 화면이 쓰는 읽기·저장을 한 곳에 모았다. 가상 회원용(demo)과 Supabase용(live)이 같은 이름의 함수를 가진다.
// config.js 에 주소가 없으면 가상 회원용이다. 가상 회원용은 이 화면 안에서만 바뀌고 어디에도 저장하지 않는다.
// 오류는 { message, code } 로 던진다. code: stale 다른 곳에서 먼저 고침 / pain 통증 확인 필요 / auth 로그인 만료 / net 연결 실패
(function (root) {
  const M = root.StriveMorning, G = root.CenterSuggest, C = root.CenterMember;
  const fail = (message, code) => Object.assign(new Error(message), { code: code || 'bad' });
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ───── 가상 회원 ─────
  // 거절 규칙은 center/supabase 의 함수와 같게 둔다
  function demo(store) {
    const S = store, api = { mode: 'demo', role: 'coach', delay: 0, failNext: null }, all = (id) => S.members.find((m) => m.id === id);
    let n = 0, code = null; const wait = [{ id: 'new1', name: '한가입', position: 'MF', birthdate: '2008-05-02', email: 'example@example.com' }];
    const id = () => `n${++n}`, stamp = () => new Date(Date.now() + n++).toISOString();
    const step = async (write) => { if (api.delay) await new Promise((r) => setTimeout(r, api.delay)); if (api.failNext) { const e = api.failNext; api.failNext = null; throw e; } if (write && api.role !== 'coach') throw fail('이 회원을 관리할 권한이 없습니다.', 'auth'); };
    const need = (pid) => { const m = all(pid); if (!m) throw fail('회원을 찾지 못했습니다.'); return m; };
    const nextOf = (m) => m.events.filter((e) => e.kind === 'lesson' && e.date >= S.today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0] || null;
    const lastCare = (m) => [...m.lessons.map((l) => l.date), ...m.messages.filter((x) => x.kind !== 'plan_request').map(() => S.today)].sort().pop() || null;
    const common = (m) => ({ id: m.id, name: m.name, position: m.position, lesson_count: m.lesson_count, plan_days: m.plan_days, events: m.events, next_lesson: nextOf(m), acked: m.acked, last_care: lastCare(m), med: m.med, rows: m.inputs.map(C.slim), hurt: ['hurt', 'bad'].includes(m.messages[0]?.reply) ? m.messages[0].reply : null, message: m.messages[0] || null, recorded: m.lessons.some((l) => l.date === S.today), request: m.request || null });
    Object.assign(api, {
      async init() { return { teams: [S.team], team: S.team, email: null }; },
      today: () => S.today,
      async home() { await step(); return clone({ canEdit: api.role === 'coach', pending: api.role === 'coach' ? wait.length : 0, members: S.members.map(common) }); },
      async invites() { await step(true); return clone({ code, pending: wait }); },
      async makeCode() { await step(true); code = 'CENTER-7K2M'; },
      async approve(pid, ok) { await step(true); const i = wait.findIndex((x) => x.id === pid); if (i < 0) throw fail('가입 신청을 찾지 못했습니다.'); const [x] = wait.splice(i, 1); if (ok) S.members.push({ id: x.id, name: x.name, position: x.position, lesson_count: 0, plan_days: [], events: [], acked: false, med: { pending: null, injuries: [], watch: null }, inputs: [], lessons: [], sent: null, messages: [] }); },
      async member(pid) {
        await step(); const m = need(pid), out = clone({ ...common(m), can_edit: api.role === 'coach', inputs: m.inputs, lessons: m.lessons, sent: m.sent, messages: m.messages, coming_lessons: m.events.filter((e) => e.kind === 'lesson' && e.date >= S.today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).map((e) => ({ ...e, recorded: m.lessons.some((l) => l.plan_id === e.id) })) });
        if (api.role !== 'coach') for (const l of [...out.lessons, out.sent].filter(Boolean)) { delete l.memo; delete l.next_plan; }
        return out;
      },
      async library() { await step(); return clone({ can_edit: api.role === 'coach', exercises: S.lib, programs: S.programs }); },
      async ack(pid) { await step(true); const m = need(pid), r = m.inputs.find((x) => x.date === S.today); if (!r?.payload.wellness_self_report) throw fail('이 날은 회원의 아침 답이 없습니다.'); if (r.injury) throw fail('통증이 있는 회원은 먼저 살펴봐 주세요.'); m.acked = true; },
      async reviewPain(pid, decision, seen) {
        await step(true); const m = need(pid), p = m.med.pending, src = p || m.med.watch;
        if (!src || (decision === 'watch' && !p)) throw fail('이미 확인한 신고입니다. 새로 불러와 주세요.');
        if (p && seen && p.reported_at > seen) throw fail('그 사이 새 통증 신고가 들어왔습니다. 내용을 다시 확인해 주세요.');
        m.med = { ...m.med, pending: null, watch: decision === 'watch' ? { since: src.since, areas: src.areas, on: S.today } : null };
      },
      async saveWorkout(p) {
        await step(true);
        const m = need(p.player_id), lesson = p.channel === 'lesson', old = p.id ? (lesson ? m.lessons.find((l) => l.id === p.id) : m.sent) : null;
        if (p.id && !old) throw fail('고칠 기록을 찾지 못했습니다.');
        if (old && old.updated_at !== p.updated_at) throw fail('다른 곳에서 먼저 고친 기록입니다. 새로 불러온 뒤 고쳐 주세요.', 'stale');
        if (!old && lesson && p.plan_id && m.lessons.some((l) => l.plan_id === p.plan_id)) throw fail('이 레슨은 다른 기기에서 이미 기록했습니다. 새로 불러온 뒤 고쳐 주세요.', 'stale');
        const r = m.inputs.find((x) => x.date === p.date), pain = r?.injury ? (r.payload.pain_areas || []).map(G.areaCode) : [], items = [];
        for (const it of p.items.filter((x) => !lesson || x.done)) {
          let e = S.lib.find((x) => (it.exercise_id ? x.id === it.exercise_id : x.name === it.name));
          if (!e) { e = { id: id(), name: it.name, kind: it.kind, types: [], group: null, areas: null, load: null, sets: [] }; S.lib.push(e); }
          if (G.risk(pain, e.areas, e.load) && !it.risk_confirmed) throw fail(`${e.name} 운동은 통증 확인이 필요합니다.`, 'pain');
          if (!it.sets.length) throw fail(`${e.name} 운동의 세트가 없습니다.`);
          const v = (s) => (lesson ? [s.a1, s.a2 ?? null] : [s.t1, s.t2 ?? null]);
          if (e.kind === 'kg' && it.sets.some((s) => !(v(s)[0] > 0))) throw fail(`${e.name} 운동의 무게를 정해 주세요.`);
          items.push({ exercise_id: e.id, name: e.name, kind: e.kind, source: it.source, sets: it.sets.map((s) => v(s).slice(0, G.KIND[e.kind].length)), target: it.sets.map((s) => [s.t1 ?? null, s.t2 ?? null].slice(0, G.KIND[e.kind].length)) });
        }
        if (!items.length && (!lesson || !p.memo?.trim())) throw fail(lesson ? '한 운동이 없으면 메모를 적어 주세요.' : '보낼 운동이 없습니다.');
        const w = { id: old?.id || id(), date: p.date, channel: p.channel, plan_id: p.plan_id || null, updated_at: stamp(), items, memo: p.memo || null, next_plan: p.next_plan || null, message: p.message || null };
        if (lesson) { m.lessons = [w, ...m.lessons.filter((l) => l.id !== w.id)]; if (!old) m.lesson_count++; } else { m.request = null; m.sent = w; m.messages = [{ id: id(), kind: 'workout', body: p.message || '', workout_id: w.id, sent_at: stamp(), reply: null }, ...m.messages.filter((x) => x.kind !== 'workout')]; }
        if (lesson && p.message) m.messages = [{ id: id(), kind: 'note', body: p.message, workout_id: w.id, sent_at: stamp(), reply: null }, ...m.messages.filter((x) => x.workout_id !== w.id)];
        return { id: w.id, updated_at: w.updated_at };
      },
      async cancelWorkout(pid) { await step(true); const m = need(pid); m.messages = m.messages.filter((x) => x.workout_id !== m.sent?.id); m.sent = null; },
      async sendMessage(pid, kind, body) { await step(true); if (!body.trim()) throw fail('보낼 말을 적어 주세요.'); need(pid).messages.unshift({ id: id(), kind, body: body.trim(), workout_id: null, sent_at: stamp(), reply: null }); },
      async cancelMessage(pid, mid) { await step(true); const m = need(pid); m.messages = m.messages.filter((x) => x.id !== mid); },
      async saveProgram(name, items) { await step(true); if (S.programs.some((p) => p.name === name)) throw fail('같은 이름의 프로그램이 있습니다.'); S.programs.push({ id: id(), name, by: '나', items: items.map((x) => { const e = S.lib.find((l) => l.id === x.exercise_id); return { exercise_id: e.id, name: e.name, kind: e.kind, sets: x.sets.map((r) => (e.kind === 'kg' ? [null, r[1]] : r)) }; }) }); },
      async addExercise(name, kind) { await step(true); let e = S.lib.find((x) => x.name === name); if (!e) { e = { id: id(), name, kind, types: [], group: null, areas: null, load: null, sets: [] }; S.lib.push(e); } return e.id; },
      async archiveProgram(pid) { await step(true); S.programs = S.programs.filter((p) => p.id !== pid); },
      async saveLesson(p) {
        await step(true); const m = need(p.player_id); if (!p.date || !p.time) throw fail('레슨 날짜와 시각을 넣어 주세요.');
        const time = `${p.time.slice(0, 5)}:00`; if (m.events.some((e) => e.kind === 'lesson' && e.date === p.date && e.time === time && e.id !== p.id)) throw fail('같은 시각에 이미 레슨이 있습니다.');
        const e = p.id ? m.events.find((x) => x.id === p.id) : { id: id(), kind: 'lesson', title: '레슨' }; if (p.id && m.lessons.some((l) => l.plan_id === p.id)) throw fail('이미 기록을 저장한 레슨은 바꿀 수 없습니다.');
        Object.assign(e, { date: p.date, time, duration_min: p.duration_min || null }); if (!p.id) m.events.push(e);
      },
      async deleteLesson(pid, lid) { await step(true); const m = need(pid); if (m.lessons.some((l) => l.plan_id === lid)) throw fail('이미 기록을 저장한 레슨은 지울 수 없습니다.'); m.events = m.events.filter((e) => e.id !== lid); },
      demoReply(pid, reply) { const x = need(pid).messages[0]; if (x) x.reply = reply; }, // 미리보기에서만: 회원이 답한 것처럼
      async closeRequest(pid) { await step(true); need(pid).request = null; },
      // 연습용: AI 대신 규칙으로 골라 비슷하게 보여준다. 서버를 부르지 않는다
      async aiDraft({ player_id, asked }) {
        await step(true); const m = await api.member(player_id), c = C.context(m, S.today, asked), type = G.advise(c), ask = m.request?.body || '';
        if (c.pain.includes('unknown')) throw fail('아픈 부위를 정확히 알 수 없어 초안을 만들지 않았습니다. 회원에게 확인하고 직접 골라 주세요.');
        const last = (n) => { for (const l of m.lessons) { const x = l.items.find((i) => i.name === n); if (x) return x.sets; } return null; };
        const list = G.suggest(S.lib, { last, aim: () => null }, c, type, Object.keys(G.GROUPS[type]), []).filter((e) => !/상체/.test(ask) || ['상체', '코어'].includes(e.g) || type !== 'boost').slice(0, 6);
        return { type, cut: [], reason: `${ask ? `회원이 "${ask}"라고 요청했습니다. ` : ''}${G.reason(c)} (연습용이라 규칙으로 고른 예시입니다)`, items: list.map((e) => ({ id: e.id, name: e.n, kind: e.k, group: e.g, was: e.was, sets: e.sets })) };
      },
      async pushKey() { return ''; }, async savePush() {}, async deletePush() {}, async testPush() {},
      async signOut() {},
    });
    return api;
  }

  // ───── Supabase ─────
  // config.js 에 주소가 있으면 이쪽을 쓴다. 주소 끝이 ?demo 면 가상 회원으로 연다
  function live(cfg) {
    const api = { mode: 'live' }; let team = null;
    const token = async () => { const s = await root.StriveAuth.getSession(); if (!s) throw fail('로그인이 만료됐습니다. 다시 로그인해 주세요.', 'auth'); return s.access_token; };
    async function call(path, body) {
      let res; const jwt = await token();
      try { res = await fetch(`${cfg.url}/rest/v1/${path}`, { method: body ? 'POST' : 'GET', headers: { apikey: cfg.anonKey, Authorization: `Bearer ${jwt}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw fail('인터넷 연결을 확인하고 다시 시도해 주세요.', 'net'); }
      const j = await res.json().catch(() => null);
      if (res.ok) return j;
      if (res.status === 401) throw fail('로그인이 만료됐습니다. 다시 로그인해 주세요.', 'auth');
      if (j?.code === '40001') throw fail(j.message, 'stale');
      if (j?.code === '23505' && String(j.message).includes('workouts_lesson_once')) throw fail('이 레슨은 다른 기기에서 이미 기록했습니다. 새로 불러온 뒤 고쳐 주세요.', 'stale');
      if (j?.code === 'P0002') throw fail(j.message, 'pain');
      // 서버 함수가 직접 쓴 한국어 안내만 보여주고, 그 밖의 오류 원문과 영어 코드는 숨긴다
      throw fail(['P0001', '42501'].includes(j?.code) && /[가-힣]/.test(j.message || '') ? j.message : `처리하지 못했습니다 (HTTP ${res.status}). 다시 시도해 주세요.`, res.status >= 500 ? 'net' : 'bad');
    }
    const rpc = (name, args) => call(`rpc/${name}`, args || {}), q = encodeURIComponent;
    async function pages(path) { const out = []; for (let i = 0; i < 20; i++) { const p = await call(`${path}&limit=1000&offset=${i * 1000}`); out.push(...p); if (p.length < 1000) break; } return out; }
    const today = () => M.dateIn('Asia/Seoul', new Date());
    let old = null; // 지난 6개월 기록. 하루 한 번만 읽는다
    async function oldRows(t) {
      const key = `${team.id} ${t}`; if (old?.key === key) return old.rows;
      const devs = ['whoop', 'apple_health', 'samsung_health', 'garmin'], cols = devs.map((k) => `${k}_s:payload->${k}->sleep_hours,${k}_r:payload->${k}->resting_hr_bpm`).join(',');
      try {
        const got = await pages(`daily_inputs?select=player_id,date,${cols},players!inner(team_id)&players.team_id=eq.${q(team.id)}&date=gte.${M.addDays(t, -(M.LONG_DAYS + 1))}&date=lt.${M.addDays(t, -(M.FAR_DAYS + 1))}&order=player_id,date`);
        old = { key, rows: got.map((r) => ({ player_id: r.player_id, date: r.date, ...Object.fromEntries(devs.filter((k) => r[`${k}_s`] != null || r[`${k}_r`] != null).map((k) => [k, { sleep_hours: r[`${k}_s`], resting_hr_bpm: r[`${k}_r`] }])) })) };
        return old.rows;
      } catch { return []; } // 실패하면 6개월 비교만 빠진다
    }
    // 서버 함수(AI 초안, 알림). 함수가 쓴 한국어 안내를 그대로 보여준다
    async function fn(name, body) {
      let res; const jwt = await token();
      try { res = await fetch(`${cfg.url}/functions/v1/${name}`, { method: 'POST', headers: { apikey: cfg.anonKey, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw fail('인터넷 연결을 확인하고 다시 시도해 주세요.', 'net'); }
      const j = await res.json().catch(() => null); if (res.ok && j?.ok) return j;
      throw fail(/[가-힣]/.test(j?.message || '') ? j.message : `처리하지 못했습니다 (HTTP ${res.status}). 다시 시도해 주세요.`, res.status === 401 ? 'auth' : res.status >= 500 ? 'net' : 'bad');
    }
    const requests = async () => new Map((await rpc('center_requests', { p_team: team.id }).catch(() => [])).map((r) => [r.player_id, r]));
    const board = async () => { const j = await rpc('get_medical_board', { p_team_id: team.id }).catch(() => null); return Array.isArray(j?.players) ? new Map(j.players.map((p) => [p.player_id, p])) : null; };
    // 통증 신고 확인 (supabase/medical.sql). fit 괜찮음, watch 지켜보기. seen: 화면에 보인 신고 시각. 그 뒤 새 신고가 있으면 서버가 거절한다
    const reviewPain = async (pid, decision, seen) => { const j = await rpc('medical_review_pain', { p_player_id: pid, p_decision: decision, p_seen: seen || null }); if (!j?.ok) throw fail(j?.error === 'not_allowed' ? '피지컬 코치나 의무 트레이너만 확인할 수 있습니다.' : `${j?.message || '저장하지 못했습니다. 다시 눌러 주세요'}.`); };
    const dayStart = (t) => `${t}T00:00:00+09:00`;
    const hurtOf = (ms) => { const x = (ms || []).find((m) => ['hurt', 'bad'].includes(m.reply)); return x ? x.reply : null; };
    let meds = null;
    const waiting = async () => { const j = await rpc('get_pending_players', { p_team_id: team.id }); return (j?.players || []).map((p) => ({ id: p.player_id, name: p.display_name || '이름 없음', position: p.position, birthdate: p.birthdate, email: p.user_email })); };
    const done = (j, msg) => { if (!j?.ok) throw fail(j?.error === 'not_coach' || j?.error === 'not_coach_for_team' ? '코치만 할 수 있습니다.' : msg); return j; };
    Object.assign(api, {
      today, reviewPain,
      async init() {
        root.STRIVE_SUPABASE_URL = cfg.url; root.STRIVE_SUPABASE_ANON_KEY = cfg.anonKey;
        if (!root.StriveAuth) try { await import(new URL('../frontend/auth-client.js', root.location.href).href); } catch { throw fail('로그인 화면을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.', 'net'); }
        if (!(await root.StriveAuth.getSession())) throw fail('로그인이 필요합니다.', 'login');
        const s = await root.StriveAuth.ensureSession(), list = await rpc('get_coach_contexts');
        const rows = (Array.isArray(list) ? list : list?.contexts || []).filter((c) => c.team_id && !c.is_personal), teams = [...new Map(rows.map((c) => [c.team_id, { id: c.team_id, name: c.team_name || c.team_id }])).values()];
        if (!teams.length) throw fail('연결된 센터가 없습니다. 관리자에게 문의해 주세요.', 'auth');
        team = teams[0]; return { teams, team, email: s.user?.email || null };
      },
      async signIn(email, password) {
        const { error } = await root.StriveAuth.supabase.auth.signInWithPassword({ email, password });
        if (error) throw fail(error.code === 'invalid_credentials' || /invalid login/i.test(error.message) ? '이메일이나 비밀번호가 맞지 않습니다.' : error.status === 429 ? '여러 번 시도했습니다. 잠시 뒤 다시 해 주세요.' : '로그인하지 못했습니다. 인터넷 연결을 확인하고 다시 해 주세요.', 'login');
      },
      useTeam(t) { team = t; old = null; meds = null; },
      async home() {
        const t = today();
        // 카드 내용은 center_home, 컨디션 판정은 구단용과 같은 기간(57일)과 같은 열
        const [cards, rows, inj, past, rec, bad, lib, wait, reqs] = await Promise.all([
          rpc('center_home', { p_team: team.id, p_date: t }),
          pages(`daily_inputs?select=player_id,date,injury:injury_reported,wellness:payload->wellness_self_report,whoop:payload->whoop,apple_health:payload->apple_health,samsung_health:payload->samsung_health,garmin:payload->garmin,pain:payload->pain_areas,pain_detail:payload->pain_detail,sessions:payload->rpe_sessions,players!inner(team_id)&players.team_id=eq.${q(team.id)}&date=gte.${M.addDays(t, -(M.FAR_DAYS + 1))}&order=player_id,date`),
          board(), oldRows(t),
          pages(`workouts?select=player_id,players!inner(team_id)&players.team_id=eq.${q(team.id)}&channel=eq.lesson&status=eq.saved&workout_date=eq.${t}&order=player_id`),
          pages(`coach_messages?select=player_id,reply,players!inner(team_id)&players.team_id=eq.${q(team.id)}&cancelled_at=is.null&reply=in.(hurt,bad)&replied_at=gte.${q(dayStart(t))}&order=replied_at.desc`),
          rpc('center_library', { p_team: team.id }), waiting().catch(() => []), requests(),
        ]);
        meds = inj; const of = (xs, id) => xs.filter((r) => r.player_id === id);
        const out = new Set(wait.map((w) => w.id)); // 승인 전인 회원은 카드에 넣지 않는다
        return { canEdit: lib.can_edit, pending: wait.length, members: cards.filter((c) => !out.has(c.id)).map((c) => ({ id: c.id, name: c.name || c.id, position: c.position, plan_days: c.plan_days || [], events: c.events || [], next_lesson: c.next_lesson, acked: c.acked, last_care: c.last_care, message: c.message, med: inj ? inj.get(c.id) || { pending: null, injuries: [], watch: null } : undefined, rows: [...of(past, c.id), ...of(rows, c.id)], recorded: of(rec, c.id).length > 0, hurt: of(bad, c.id)[0]?.reply || null, request: reqs.get(c.id) || null })) };
      },
      async member(pid) {
        const t = today(), [m, inj, past, reqs] = await Promise.all([rpc('center_member', { p_player: pid, p_date: t }), board(), oldRows(t), requests()]);
        meds = inj || meds;
        const nl = m.coming_lessons[0] || null;
        return { ...m, name: m.name || m.id, med: meds ? meds.get(pid) || { pending: null, injuries: [], watch: null } : undefined, rows: [...past.filter((r) => r.player_id === pid), ...m.inputs.filter((i) => C.gap(i.date, t) <= M.FAR_DAYS + 1).map(C.slim)], next_lesson: nl, acked: false, hurt: hurtOf(m.messages.filter((x) => x.replied_at >= new Date(dayStart(t)).toISOString() || !x.replied_at)), message: m.messages[0] || null, recorded: m.lessons.some((l) => l.date === t), last_care: m.lessons[0]?.date || null, request: reqs.get(pid) || null };
      },
      library: () => rpc('center_library', { p_team: team.id }),
      async invites() {
        const [j, pending] = await Promise.all([rpc('coach_list_invite_codes'), waiting()]), now = Date.now();
        const c = (done(j, '초대 코드를 불러오지 못했습니다.').codes || []).find((x) => x.team_id === team.id && x.is_active && (!x.expires_at || Date.parse(x.expires_at) > now) && (x.max_uses == null || x.uses_count < x.max_uses));
        return { code: c?.code || null, pending };
      },
      makeCode: async () => { done(await rpc('coach_issue_invite_code', { p_team_id: team.id }), '초대 코드를 만들지 못했습니다. 다시 눌러 주세요.'); },
      approve: async (pid, ok) => { done(await rpc('alpha_approve_player', { p_player_id: pid, p_approve: ok }), '처리하지 못했습니다. 새로 불러온 뒤 다시 해 주세요.'); },
      ack: (pid) => rpc('center_ack', { p_player: pid, p_date: today() }),
      saveWorkout: (p) => rpc('center_save_workout', { p }),
      cancelWorkout: (pid, wid) => rpc('center_cancel_workout', { p_id: wid }),
      sendMessage: (pid, kind, body) => rpc('center_send_message', { p_player: pid, p_kind: kind, p_body: body }),
      cancelMessage: (pid, mid) => rpc('center_cancel_message', { p_id: mid }),
      saveProgram: (name, items) => rpc('center_save_program', { p_team: team.id, p_name: name, p_items: items }),
      addExercise: (name, kind) => rpc('center_save_exercise', { p_team: team.id, p: { name, kind } }),
      archiveProgram: (id) => rpc('center_archive_program', { p_id: id }),
      saveLesson: (p) => rpc('center_save_lesson', { p }),
      deleteLesson: (pid, id) => rpc('center_delete_lesson', { p_id: id }),
      closeRequest: (pid, id) => rpc('center_close_request', { p_id: id }),
      aiDraft: (p) => fn('center-prescribe', p),
      pushKey: async () => (await fn('center-notify', { action: 'key' })).key,
      savePush: (p) => rpc('center_save_push', { p }), deletePush: (endpoint) => rpc('center_delete_push', { p_endpoint: endpoint }), testPush: () => fn('center-notify', { action: 'test' }),
      signOut: () => root.StriveAuth.signOut(),
    });
    return api;
  }

  root.CenterApi = { demo, live, create: (cfg, practice) => (!practice && cfg?.url && cfg?.anonKey ? live(cfg) : demo(root.centerDemo())) };
})(typeof window === 'undefined' ? globalThis : window);
