// 센터 코치 화면. 홈(전체 회원 카드) → 회원 차트. 계산은 member.js·suggest.js, 읽기·저장은 api.js 에 있다.
(function () {
  const { h, draw } = window.CenterUI, C = window.CenterMember, G = window.CenterSuggest, M = window.StriveMorning;
  const box = document.getElementById('app'), api = window.CenterApi.create(window.CENTER_CONFIG, new URLSearchParams(location.search).has('demo'));
  const PLAN_ASK = '이번 주 소속팀 훈련과 경기를 앱에 입력해 주세요. 경기 날에 맞춰 운동을 준비할게요.';
  const S = { me: null, home: null, lib: null, view: 'home', id: null, m: null, who: 'all', sort: 'need', card: null, scores: {}, fact: null, tab: 'write', open: null, sel: null, raw: null, picks: false, media: null, peek: false, sure: null, lesson: null, busy: null, msg: null, drafts: {}, fatal: null, login: null, invite: null, bell: null, notify: null };
  window.CenterApp = { S, api, draw: () => paint() }; // 시험에서 쓴다
  const set = (o) => { Object.assign(S, o); paint(); };
  const today = () => api.today(), tell = (t, bad, act) => ({ msg: t ? { t, bad: !!bad, act: act || null } : null });
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // ───── 입력 중인 내용: 화면이 새로 열려도 남는다. 태블릿을 여럿이 쓰므로 이 창에만 두고 로그아웃하면 지운다 ─────
  const KEY = 'center:draft:', keyOf = (id) => `${KEY}${api.mode}:${S.me.team.id}:${S.me.email || ''}:${today()}:${id}`;
  const fresh = () => ({ ex: [], memo: '', next: '', msg: '', rec: null, saved: false, dirty: false, asked: null, seen: false, sug: null, meta: null });
  function keep(id) { try { sessionStorage.setItem(keyOf(id), JSON.stringify(S.drafts[id])); } catch { /* 저장 공간이 없으면 화면에만 남는다 */ } }
  function stored(id) { try { return JSON.parse(sessionStorage.getItem(keyOf(id))); } catch { return null; } }
  function wipe() { try { for (const k of Object.keys(sessionStorage)) if (k.startsWith(KEY)) sessionStorage.removeItem(k); } catch { /* 없음 */ } S.drafts = {}; }
  const D = () => S.drafts[S.id];
  const edit = (fn, more) => { fn(D()); keep(S.id); set({ msg: null, ...(more || {}) }); };
  const setSug = (o, more) => edit((d) => { d.sug = o ? { ...(d.sug || {}), ...o } : null; }, more);

  // ───── 읽기와 저장 ─────
  async function run(name, fn, done) { // 저장 중에는 다시 누를 수 없다. 실패하면 입력한 내용을 그대로 두고 이유를 보여준다
    if (S.busy) return false;
    set({ busy: name, msg: null });
    try { const r = await fn(); S.busy = null; if (done) await done(r); paint(); return true; } catch (e) {
      S.busy = null;
      const act = e.code === 'stale' ? { l: '새로 불러오기', go: () => askSure('새로 불러오면 이 화면에 적은 내용은 지워지고, 다른 기기에서 저장한 기록이 보입니다.', '새로 불러오기', () => reload(true)) } : e.code === 'auth' && api.mode === 'live' ? { l: '다시 로그인', go: () => location.reload() } : null;
      set(tell(e.message || '처리하지 못했습니다. 다시 눌러 주세요.', true, act)); return false;
    }
  }
  // ───── 회원 초대와 가입 승인 ─────
  async function openInvite() { set({ invite: S.invite || {}, msg: null }); try { const r = await api.invites(); if (S.invite) set({ invite: r }); } catch (e) { if (S.invite) set({ invite: { err: e.message } }); } }
  const inviteDo = (name, fn, ok) => run(name, fn, async () => { await openInvite(); loadHome(true); if (ok) Object.assign(S, tell(ok)); });
  const inviteText = (code) => `[SH PERFORMANCE LAB 센터 가입]\n1. 앱에서 "회원가입"을 누르세요.\n2. 초대 코드에 ${code} 를 넣고 "확인"을 누르세요.\n3. 가입하면 코치가 승인합니다.`;
  const askSure = (t, yes, go) => set({ sure: { t, yes, go } });
  let homeSeq = 0;
  async function loadHome(quiet) {
    const seq = ++homeSeq;
    try { const r = await api.home(); if (seq === homeSeq) { set({ home: r, homeErr: null }); if (S.view === 'home' && S.card) loadScore(S.card); } } catch (e) { if (seq === homeSeq) set(quiet && S.home ? {} : { homeErr: e.message }); }
  }
  async function loadMember(id, fromServer) {
    try {
      const [m, lib] = await Promise.all([api.member(id), S.lib || api.library()]);
      if (S.id !== id) return;
      S.lib = lib; S.m = m;
      const saved = !fromServer && (S.drafts[id] || stored(id)), rec = record(m);
      if (saved) { S.drafts[id] = { ...fresh(), ...saved }; if (!saved.dirty && rec) S.drafts[id] = { ...fromRecord(rec), asked: saved.asked, seen: saved.seen, sug: saved.sug }; } else S.drafts[id] = rec ? fromRecord(rec) : fresh();
      keep(id); set({ memErr: null });
    } catch (e) { if (S.id === id) set({ memErr: e.message }); }
  }
  const reload = (fromServer) => { set({ msg: null, open: null, sel: null, raw: null }); return Promise.all([loadMember(S.id, fromServer), loadHome(true)]); };
  // 오늘 레슨과 그 기록. 하루에 레슨이 두 번이면 아직 기록하지 않은 것부터
  function planOf(m) { const ls = m.events.filter((e) => e.kind === 'lesson' && e.date === today()).sort((a, b) => C.hhmm(a.time).localeCompare(C.hhmm(b.time))); return ls.find((e) => !m.lessons.some((l) => l.plan_id === e.id)) || ls[ls.length - 1] || null; }
  function record(m) { const p = planOf(m); return m.lessons.find((l) => l.date === today() && (!p || l.plan_id === p.id)) || null; }
  const fromRecord = (r) => ({ ...fresh(), rec: { id: r.id, updated_at: r.updated_at, plan_id: r.plan_id }, saved: true, memo: r.memo || '', next: r.next_plan || '', msg: r.message || '', ex: r.items.map((x) => ({ id: x.exercise_id, n: x.name, k: x.kind, was: null, sets: x.sets.map((s) => s.slice(0, G.KIND[x.kind].length)), target: x.target, done: true, source: x.source || 'coach', first: x.suggested_sets || null, conf: !!x.risk })) });

  function go(view, id, more) {
    const same = id === S.id;
    Object.assign(S, { view, fact: null, tab: 'write', open: null, sel: null, raw: null, picks: false, peek: false, media: null, lesson: null, msg: null, ...(id && !same ? { id, m: null, memErr: null } : {}), ...(more || {}) });
    const hash = view === 'home' ? '' : `#m=${encodeURIComponent(S.id)}`;
    if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
    paint();
    if (view === 'detail' && S.id) loadMember(S.id);
    if (view === 'home') loadHome(true);
  }
  function fromHash() { const id = /^#m=(.+)$/.exec(location.hash)?.[1]; return id ? decodeURIComponent(id) : null; }
  window.addEventListener('popstate', () => { const id = fromHash(); go(id ? 'detail' : 'home', id || undefined); });

  // ───── 회원 한 명의 계산 (한 번 그릴 때 한 번) ─────
  function calc() {
    const m = S.m, d = D(), t = today(); if (!m || !d) return null;
    const c = C.context(m, t, d.asked), st = C.status(m, t, d.asked), wk = C.week(m, t), rec = d.rec, old = m.lessons.filter((l) => !rec || l.id !== rec.id);
    const last = (n) => { for (const l of old) { const x = l.items.find((i) => i.name === n && i.sets?.length); if (x) return x.sets.map((s) => s.slice(0, G.KIND[x.kind].length)); } return null; };
    const past = { last, aim: (n) => { const w = last(n), e = S.lib.exercises.find((x) => x.name === n); return e?.kind === 'kg' ? G.aimFrom(old[0]?.next_plan, n, w) : null; } };
    return { m, d, t, c, st, wk, old, past, plan: planOf(m), edit: m.can_edit, find: (id, n) => S.lib.exercises.find((e) => (id ? e.id === id : e.name === n)) || null };
  }
  function sugItems(x) {
    const s = x.d.sug, extra = s.extra || [], mod = s.mod || {}, have = x.d.ex.map((e) => e.n);
    const auto = s.step === 'list' ? G.suggest(S.lib.exercises, x.past, x.c, s.type, s.on || G.groupsFor(x.c, s.type), [...(s.off || []), ...have, ...extra.map((e) => e.n)]) : [];
    return [...auto, ...extra].map((e) => (mod[e.n] ? { ...e, sets: mod[e.n], mod: true } : e));
  }
  const stepOf = (x) => (x.c.pain.length && !x.c.checked && !x.d.seen && !x.d.asked ? 'pain' : x.c.ask ? 'ask' : null);
  const newSug = (x) => ({ step: x.c.pain.length && !x.c.checked && !x.d.seen && !x.d.asked ? 'pain' : x.c.ask ? 'ask' : 'list', type: G.advise(x.c), on: null, off: [], extra: [], mod: {} });
  const riskyOf = (x, items) => items.filter((e) => !e.conf && G.check(x.find(e.id, e.n), e.n, x.c)?.pain);
  // 서버도 같은 확인을 한다. 코치가 확인하지 않은 운동이 있으면 저장하기 전에 한 번 묻는다
  function guard(x, items, then) {
    const r = riskyOf(x, items); if (!r.length) return then(items);
    askSure(`${x.c.part} 통증이 있습니다. ${r.map((e) => e.n).join(', ')} 운동은 부담이 갈 수 있습니다. 그래도 저장할까요?`, '그래도 저장', () => then(items.map((e) => (r.includes(e) ? { ...e, conf: true } : e))));
  }
  const payItem = (e, lesson) => ({ ...(e.id ? { exercise_id: e.id } : { name: e.n, kind: e.k }), source: e.source, done: lesson ? !!e.done : undefined, suggested_sets: e.first || null, risk_confirmed: !!e.conf, sets: e.sets.map((r, i) => (lesson ? { t1: e.target?.[i]?.[0] ?? null, t2: e.target?.[i]?.[1] ?? null, a1: r[0] ?? null, a2: r[1] ?? null } : { t1: r[0] ?? null, t2: r[1] ?? null })) });
  const metaOf = (x) => { const s = x.d.sug, on = s.on || G.groupsFor(x.c, s.type); return s.ai ? { made: 'ai', request: s.ai.ask || null, say: s.ai.say || null, reason: s.ai.reason, cut: s.ai.cut } : s.step !== 'list' ? { made: 'coach' } : { made: 'rule', type: s.type, recommended: G.advise(x.c), groups: on, dropped: s.off || [], cut: G.cutList(S.lib.exercises, x.past, x.c, s.type, on), state: { pain: x.c.pain, tired: x.c.tired, md: x.c.md ?? null, played: x.c.played, fresh: x.c.fresh, away: x.c.away, asked: x.d.asked || null } }; };

  function saveLesson(x) {
    const did = x.d.ex.filter((e) => e.done);
    if (!did.length && !x.d.memo.trim()) return set(tell('한 운동에 "했음"을 누르거나 메모를 적어 주세요.', true));
    guard(x, did, (items) => run('save', () => api.saveWorkout({ id: x.d.rec?.id, updated_at: x.d.rec?.updated_at, player_id: S.id, date: today(), channel: 'lesson', plan_id: x.d.rec ? x.d.rec.plan_id : x.plan?.id || null, memo: x.d.memo, next_plan: x.d.next, message: x.d.msg, suggestion: x.d.meta, items: items.map((e) => payItem(e, true)) }), async (r) => {
      const d = D(); d.rec = { ...r, plan_id: d.rec ? d.rec.plan_id : x.plan?.id || null }; d.saved = true; d.dirty = d.ex.some((e) => !e.done); d.ex.forEach((e) => { if (items.some((i) => i.n === e.n && i.conf)) e.conf = true; }); keep(S.id);
      S.lib = null; await loadMember(S.id); loadHome(true); Object.assign(S, { open: null, sel: null }, tell(did.length ? `저장했습니다. 운동 ${did.length}개` : '저장했습니다. 메모만 기록'));
    }));
  }
  function sendWorkout(x, items, note) {
    const s = x.d.sug;
    guard(x, items, (list) => run('send', () => api.saveWorkout({ id: s.redo?.id, updated_at: s.redo?.updated_at, player_id: S.id, date: today(), channel: 'sent', message: note, memo: x.d.memo, suggestion: metaOf(x), items: list.map((e) => payItem(e, false)) }), async () => { edit((d) => { d.sug = null; d.memo = ''; }); S.lib = null; await loadMember(S.id); loadHome(true); Object.assign(S, tell(api.mode === 'demo' ? '보냈습니다. (가상 회원이라 실제로 가지 않습니다)' : '회원 앱으로 보냈습니다.')); }));
  }
  // AI 초안: 만들기만 한다. 코치가 고치고 "회원 앱으로 보내기"를 눌러야 간다
  function aiDraft(x) {
    const s = x.d.sug, id = S.id, say = (s.say || '').trim();
    run('ai', () => api.aiDraft({ player_id: id, say, asked: x.d.asked?.done ? x.d.asked : null }), (r) => {
      if (S.id !== id || !D()) return;
      const have = D().ex.map((e) => e.n);
      setSug({ step: 'make', type: r.type, on: null, off: [], mod: {}, adder: null, note: null, extra: r.items.filter((e) => !have.includes(e.name)).map((e) => ({ id: e.id, n: e.name, k: e.kind, g: e.group || 'AI', was: e.was || null, sets: e.sets, source: 'suggested', first: clone(e.sets) })), ai: { ask: x.m.request?.body || '', say, reason: r.reason || '', cut: r.cut || [] } });
    });
  }
  const askAI = (x) => () => edit((q) => { q.sug = { step: stepOf(x) || 'ai', goal: 'ai', type: 'boost', on: null, off: [], extra: [], mod: {} }; }, { picks: false, open: null, sel: null });
  const clock = (t) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
  const when = (t) => { const d = M.dateIn('Asia/Seoul', new Date(t)); return `${d === today() ? '오늘' : C.kdate(d)} ${clock(t)}`; };
  function requestBox(x) {
    const r = x.m.request; if (!r || !x.edit) return null;
    return h('div', { cls: 'box req', role: 'region', 'aria-label': '운동 요청' }, h('div', { cls: 'hdr' }, h('h3', {}, '운동 요청'), h('p', { cls: 'sub' }, when(r.created_at))), h('p', { cls: 'says' }, r.body),
      !x.d.sug && btn('AI 초안 만들기', askAI(x), 'dark big'), !x.c.away && h('p', { cls: 'sub' }, '오늘 레슨이 있는 회원입니다. 초안은 오늘 차트에 들어가고, 레슨에서 하면 됩니다.'),
      btn('운동 없이 끝내기', () => askSure('요청을 끝냅니다. 회원 앱에는 "코치가 요청을 확인했어요"라고만 보입니다. 따로 할 말이 있으면 한마디를 보내 주세요.', '요청 끝내기', () => run('req', () => api.closeRequest(S.id, r.id), async () => { await loadMember(S.id); await loadHome(true); Object.assign(S, tell('요청을 끝냈습니다.')); })), 'quiet'));
  }

  // ───── 휴대폰 알림 ─────
  const NOTIFY = window.StriveNotify({ sw: './notify-sw.js', scope: './', app: 'SH 센터' });
  const bellState = async () => { try { S.bell = api.mode === 'demo' ? S.bell || 'off' : await NOTIFY.state(); } catch { S.bell = 'no'; } paint(); };
  const bellDo = (fn, ok, next) => run('bell', fn, async () => { if (api.mode === 'demo') S.bell = next || S.bell; else await bellState(); Object.assign(S, tell(ok)); });
  function bellView() {
    const st = S.bell, close = () => set({ notify: null, msg: null }), live = api.mode === 'live', p = (t) => h('p', {}, t);
    return [h('div', { cls: 'hdr' }, h('h2', {}, '운동 요청 알림'), txt('닫기', close, { 'data-first': '1' })), S.msg && h('p', { cls: S.msg.bad ? 'badbox' : 'warnbox', role: 'status' }, S.msg.t),
      p('회원이 앱에서 운동을 요청하면 이 기기로 알려 드립니다. 알림에는 회원 이름만 보이고 요청 내용은 보이지 않습니다.'),
      st === 'on' ? [btn(S.busy === 'bell' ? '보내는 중…' : '시험 알림 받아 보기', () => bellDo(() => api.testPush(), '시험 알림을 보냈습니다. 몇 초 안에 와야 합니다.'), 'dark big'), btn('이 기기에서 알림 끄기', () => bellDo(() => (live ? NOTIFY.off(api) : null), '알림을 껐습니다.', 'off'), 'quiet')]
        : st === 'off' ? btn(S.busy === 'bell' ? '켜는 중…' : '이 기기에서 알림 켜기', () => bellDo(() => (live ? NOTIFY.on(api) : null), '알림을 켰습니다. 시험 알림을 받아 보세요.', 'on'), 'dark big')
          : st === 'home' ? h('div', { cls: 'warnbox' }, 'iPhone과 iPad는 홈 화면에 저장한 "SH 센터" 아이콘으로 열어야 알림을 켤 수 있습니다. Safari에서 공유 버튼 → "홈 화면에 추가"를 누른 뒤 그 아이콘으로 열어 주세요.')
            : st === 'denied' ? h('div', { cls: 'warnbox' }, '이 기기의 설정에서 알림이 꺼져 있습니다. 휴대폰 설정 → 알림 → SH 센터에서 "알림 허용"을 켠 뒤 다시 열어 주세요.') : h('div', { cls: 'warnbox' }, '이 브라우저에서는 알림을 받을 수 없습니다. 휴대폰을 최신 버전으로 올리거나 Safari, Chrome에서 열어 주세요.')];
  }
  const sendNote = (id, kind, body, after) => run('send', () => api.sendMessage(id, kind, body), async () => { if (after) await after(); if (S.view === 'detail') await loadMember(S.id); await loadHome(true); Object.assign(S, tell(kind === 'plan_request' ? '일정 입력을 부탁했습니다.' : '한마디를 보냈습니다.')); });

  // 통증 확인: 코치가 물어보거나 살펴본 뒤 누른다. 실수로 누르지 않게 한 번 더 묻는다
  function reviewPain(m, decision) {
    const src = m.med?.pending || m.med?.watch, part = (src?.areas || []).join(', ') || '부위 모름', seen = m.med?.pending?.reported_at || null, id = m.id;
    askSure(decision === 'fit' ? `${m.name} 회원의 ${part} 통증을 확인했고 괜찮나요? 통증 표시가 없어집니다.` : `${m.name} 회원의 ${part} 통증을 지켜볼까요? 끝낼 때까지 그 부위에 부담이 가는 운동은 제안에서 뺍니다.`, decision === 'fit' ? '괜찮아요, 확인했습니다' : '지켜볼게요',
      () => run(`pain:${id}`, () => api.reviewPain(id, decision, seen), async () => {
        const d = S.drafts[id] || stored(id); if (d?.asked?.pain === 'y') { d.asked = null; S.drafts[id] = d; keep(id); } // 물어본 답 "통증 있음"도 이 확인으로 끝난다
        if (S.view === 'detail' && S.id === id) await loadMember(id); await loadHome(true); Object.assign(S, tell(decision === 'fit' ? `${m.name}: 통증을 확인했습니다.` : `${m.name}: 통증을 지켜봅니다.`));
      }));
  }
  function painButtons(m, can) {
    const p = m.med?.pending, w = m.med?.watch; if (!can || (!p && !w)) return null;
    const busy = S.busy === `pain:${m.id}`;
    return h('div', { cls: `pa${p ? '' : ' w'}`, role: 'group', 'aria-label': `${m.name} 통증 확인` },
      h('p', {}, p ? '회원에게 물어보거나 살펴본 뒤 눌러 주세요.' : `${(w.areas || []).join(', ') || '통증'} 지켜보는 중${w.on ? ` · ${C.kdate(w.on)}부터` : ''}`),
      h('div', { cls: p ? 'two' : '' }, btn(busy ? '저장하는 중' : '괜찮아요, 확인했습니다', () => reviewPain(m, 'fit'), ''), p && btn('지켜볼게요', () => reviewPain(m, 'watch'), '')));
  }

  // ───── 작은 조각 ─────
  const btn = (l, onClick, cls, more) => h('button', { type: 'button', cls: `b ${cls || ''}`, onClick, disabled: !!S.busy, ...(more || {}) }, l);
  const txt = (l, onClick, more) => h('button', { type: 'button', cls: 'txt', onClick, ...(more || {}) }, l);
  const arrow = (up) => h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', stroke: '#4A5260', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: up ? 'M5 12.5l5-5 5 5' : 'M5 7.5l5 5 5-5' }));
  const area = (id, label, hint, value, onInput, ph, rows) => h('div', {}, h('label', { for: id }, label, hint && h('small', {}, ` ${hint}`)), h('textarea', { id, rows: rows || 2, value, placeholder: ph, onInput: (e) => onInput(e.target.value) }));
  // 숫자 칸: 82.5 를 82 와 5 로 나눠 읽거나 825 로 읽지 않는다. 쉼표는 소수점으로 본다
  const typed = (v) => { const t = v.replace(',', '.').replace(/[^0-9.]/g, '').replace(/^(\d*\.\d*)\..*$/, '$1'), n = parseFloat(t); return { t, n: Number.isNaN(n) ? null : n }; };
  const round = (v) => Math.max(0, Math.round(v * 100) / 100);
  const barChart = (title, xs, days, max, tall, sub) => h('div', {}, h('h4', {}, title), sub && h('p', { cls: 'note' }, sub),
    h('div', { cls: `bars${tall ? ' tall' : ''}`, role: 'img', 'aria-label': `${title}. ${xs.map((v, i) => `${days[i]}일 ${v == null ? '기록 없음' : G.num(v)}`).join(', ')}` }, xs.map((v) => h('div', {}, h('span', {}, v ? G.num(v) : ''), h('i', { style: `height:${v ? Math.max(3, Math.round(v / Math.max(max, ...xs.map((z) => z || 0)) * (tall ? 84 : 68))) : 0}px` })))),
    h('div', { cls: 'axis', 'aria-hidden': 'true' }, days.map((d) => h('span', {}, d))));

  // ───── 홈 ─────
  function stateText(m) {
    const r = m.hurt || m.message?.reply, asked = (S.drafts[m.id] || stored(m.id))?.asked;
    if (r) return { t: { done: '✓ 했다고 답함', ok: '✓ 괜찮다고 답함', hurt: '아프다고 답함', bad: '불편하다고 답함' }[r], bad: ['hurt', 'bad'].includes(r) };
    if (m.recorded) return { t: '✓ 기록함' };
    if (m.message?.kind === 'plan_request') return { t: C.week(m, today()).entered ? '✓ 일정 입력함' : '✓ 일정 부탁함' };
    if (m.message) return { t: m.message.kind === 'workout' ? '✓ 운동 보냄' : '✓ 한마디 보냄' };
    if (asked?.done) return { t: '✓ 물어봄' };
    return m.acked ? { t: '✓ 확인 보냄' } : null;
  }
  const askedOf = (id) => (S.drafts[id] || stored(id))?.asked || null;
  const FILTERS = [['all', '전체', () => true], ['need', '확인 필요', (y) => y.st.rank < 4], ['today', '오늘 레슨', (y) => y.les], ['care', '챙길 차례', (y) => y.due], ['noplan', '일정 입력 안 함', (y) => !y.wk.entered]];
  function homeList() {
    const t = today(), far = (m) => (m.next_lesson ? `${m.next_lesson.date} ${m.next_lesson.time || '99'}` : '9'), byName = (a, b) => a.m.name.localeCompare(b.m.name, 'ko');
    const all = S.home.members.map((m) => ({ m, st: C.status(m, t, askedOf(m.id)), wk: C.week(m, t), les: C.lessonToday(m, t), due: C.careDue(m, t) }));
    const order = { need: (a, b) => a.st.rank - b.st.rank || far(a.m).localeCompare(far(b.m)) || byName(a, b), lesson: (a, b) => far(a.m).localeCompare(far(b.m)) || byName(a, b), name: byName }[S.sort];
    return { all, shown: all.filter(FILTERS.find((f) => f[0] === S.who)[2]).sort(order) };
  }
  function dayStrip(wk) {
    const head = wk.days.map((d, i) => h('span', { cls: i ? '' : 'd0' }, d.label)), bars = wk.days.map((d) => h('span', { cls: `l${d.lessons.length ? ' on' : ''}` }));
    const mid = !wk.entered ? h('span', { cls: 'wide no' }, '소속팀 일정 입력 안 함') : wk.empty ? h('span', { cls: 'wide' }, '이번 주 소속팀 일정 없음')
      : wk.days.map((d) => h('span', { cls: `c ${d.type || (d.known ? '' : 'unknown')}` }, d.type === 'match' ? '경기' : d.type === 'training' ? '훈련' : d.others.length ? '기타' : ''));
    return h('span', { cls: 'days' }, head, mid, bars);
  }
  // 회원 한 줄: 이름, 포지션, 상태만. 누르면 그 자리에서 펼쳐진다. 한 번에 한 명만 펼친다 (2026-12-31, 소유자)
  const fitCard = (id) => { // 펼친 내용이 아래로 넘어가면 보이는 만큼만 올린다. 이름 줄은 늘 화면 안에 둔다
    const hm = document.querySelector('[data-home]'), el = document.querySelector(`[data-card="${CSS.escape(id)}"]`); if (!hm || !el) return;
    const a = el.getBoundingClientRect(), b = hm.getBoundingClientRect(); if (a.bottom > b.bottom - 8) hm.scrollTop += Math.max(0, Math.min(a.bottom - b.bottom + 12, a.top - b.top - 8));
  };
  function toggleCard(id) {
    const row = () => document.querySelector(`[data-card="${CSS.escape(id)}"]`), before = row()?.getBoundingClientRect().top;
    set({ card: S.card === id ? null : id });
    const hm = document.querySelector('[data-home]'), el = row(); // 위에서 펼쳐져 있던 회원이 접혀도 누른 줄은 제자리에 둔다
    if (hm && el && before != null) hm.scrollTop += el.getBoundingClientRect().top - before;
    if (S.card === id) { fitCard(id); loadScore(id).then(() => { if (S.card === id && S.view === 'home') fitCard(id); }); }
  }
  async function loadScore(id) { // 점수에는 91일 기록이 필요해 펼친 회원 한 명만 읽는다
    const old = S.scores[id]; if (old?.busy) return; if (!old) S.scores[id] = { busy: true, text: '계산하는 중…' }; else old.busy = true; paint();
    try { S.scores[id] = C.score(await api.member(id), today()); } catch { S.scores[id] = { text: '불러오지 못했습니다', again: true }; }
    paint();
  }
  function card(y) {
    const { m, st, wk, les, due } = y, open = S.card === m.id, id = `card-${m.id}`;
    const head = h('button', { type: 'button', cls: 'row', 'aria-expanded': String(open), 'aria-controls': open ? id : null, onClick: () => toggleCard(m.id) }, h('b', {}, m.name), h('i', {}, m.position || ''), h('span', {}, st.tag), arrow(open));
    if (!open) return h('article', { cls: `card ${st.key}`, key: m.id, 'data-card': m.id }, head);
    const done = stateText(m), can = S.home.canEdit, sc = S.scores[m.id] || { text: '계산하는 중…' };
    const act = !can || done ? '' : S.who === 'noplan' ? '일정 부탁' : les ? '기록하기' : st.key === 'pain' ? '' : st.key === 'none' ? '물어보기' : m.rows.find((r) => r.date === today())?.injury ? '' : '확인했어요'; // 통증을 신고한 날에는 서버가 "확인했어요"를 받지 않는다
    const care = due && st.rank === 4 ? (C.careDays(m, today()) == null ? ' · 아직 챙긴 기록 없음' : ` · ${C.careDays(m, today())}일째 레슨도 한마디도 없음`) : '';
    const press = act === '확인했어요' ? () => run(`ack:${m.id}`, () => api.ack(m.id), async () => { m.acked = true; await loadHome(true); }) : act === '일정 부탁' ? () => sendNote(m.id, 'plan_request', PLAN_ASK)
      : () => { go('detail', m.id); if (act === '물어보기') later(() => { const x = calc(); if (x?.c.ask) setSug({ step: 'note', type: 'boost', note: null }); }); };
    return h('article', { cls: `card open ${st.key}`, key: m.id, 'data-card': m.id }, head,
      h('div', { cls: 'more', id }, h('dl', {},
        h('div', {}, h('dt', {}, '상태'), h('dd', {}, st.text + care)),
        h('div', { cls: 'scr', 'aria-live': 'polite' }, h('dt', {}, '컨디션 점수'), h('dd', { cls: 'sc' }, sc.value != null && h('strong', { cls: 'num' }, String(sc.value)), h('span', {}, sc.text, sc.value != null && h('small', {}, `80점 = 본인 평소${sc.only ? ' · 답 기준' : ''}`)), sc.again && txt('다시', () => { delete S.scores[m.id]; loadScore(m.id); })), sc.items && h('dd', { cls: 'its' }, sc.items.map((t) => h('span', {}, t)))),
        h('div', { cls: 'wkr' }, h('dt', {}, '일정'), h('dd', {}, dayStrip(wk))),
        h('div', {}, h('dt', {}, '다음 레슨'), h('dd', { cls: 'nx' }, C.nextLesson(m, today())))),
        painButtons(m, can), done && h('p', { cls: `st${done.bad ? ' bad' : ''}` }, done.t),
        h('div', { cls: 'acts' }, act && btn(S.busy === `ack:${m.id}` ? '보내는 중' : act, press, '', { 'aria-label': `${m.name} ${act}` }), btn('살펴보기', () => go('detail', m.id), 'dark', { 'aria-label': `${m.name} 살펴보기` }))));
  }
  function later(fn) { const id = S.id, end = Date.now() + 8000, tick = () => { if (S.id !== id || Date.now() > end) return; if (S.m && D()) fn(); else setTimeout(tick, 40); }; tick(); }
  function homeView() {
    if (!S.home) return h('main', { cls: 'home' }, h('p', { cls: 'boot' }, S.homeErr || '회원을 불러오는 중…'), S.homeErr && btn('다시 불러오기', () => { set({ homeErr: null }); loadHome(); }, 'dark'));
    const { all, shown } = homeList(), reqs = S.home.members.filter((m) => m.request).sort((a, b) => a.request.created_at.localeCompare(b.request.created_at));
    return h('main', { cls: 'home', key: 'home', 'data-home': '1', 'aria-label': '전체 회원' },
      h('div', { cls: 'bar' }, h('h2', {}, `회원 ${all.length}명`), h('p', { cls: 'cnt' }, `아침 답 ${all.filter((y) => y.st.a.answered).length}/${all.length}명`),
        S.home.canEdit && btn(S.home.pending ? `가입 승인 ${S.home.pending}` : '회원 초대', openInvite, S.home.pending ? 'dark' : ''),
        S.home.canEdit && S.bell && btn(S.bell === 'on' ? '알림 켜짐' : '알림 켜기', () => { set({ notify: true, msg: null }); bellState(); }, S.bell === 'on' ? 'quiet' : ''),
        h('select', { 'aria-label': '순서', value: S.sort, onChange: (e) => set({ sort: e.target.value }) }, h('option', { value: 'need' }, '확인 필요한 순'), h('option', { value: 'lesson' }, '다음 레슨 빠른 순'), h('option', { value: 'name' }, '이름 순')),
        h('div', { cls: 'chips', role: 'group', 'aria-label': '골라 보기' }, FILTERS.map(([k, l, f]) => h('button', { type: 'button', cls: 'chip', 'aria-pressed': String(S.who === k), onClick: () => set({ who: k }) }, `${l} ${all.filter(f).length}`)))),
      S.msg && h('p', { cls: S.msg.bad ? 'badbox' : 'warnbox', role: 'status' }, S.msg.t),
      S.home.canEdit && reqs.length > 0 && h('section', { cls: 'reqs', 'aria-label': '운동 요청' }, h('h3', {}, `운동 요청 ${reqs.length}`), reqs.map((m) => h('button', { type: 'button', key: m.id, onClick: () => go('detail', m.id) }, h('span', {}, h('b', {}, m.name), h('small', {}, when(m.request.created_at))), h('span', { cls: 'tx' }, m.request.body), h('i', {}, '보기')))),
      h('div', { cls: 'grid' }, shown.map(card)), !shown.length && h('p', { cls: 'lead' }, S.home.members.length ? '해당하는 회원이 없습니다.' : '아직 등록된 회원이 없습니다.'),
      h('p', { cls: 'legend' }, '회원을 누르면 일정과 컨디션이 펼쳐집니다. 일정에서 검은 칸은 경기, 회색 칸은 소속팀 훈련(회원이 입력), 연두색 줄은 레슨입니다.'));
  }

  // ───── 회원 차트: 위쪽 카드 4개와 상세 ─────
  function facts(x) {
    const { m, t, c, st, wk, d } = x, a = C.answer(m.rows, t), sl = C.sleepOf(m.rows, t), y = C.yesterday(m.inputs, m.events, t), nx = wk.md === undefined ? null : wk.days[wk.md], as = d.asked?.done ? d.asked : null;
    const p = C.painOf(m, t);
    return [
      ['통증', c.pain.length ? (m.hurt && !p.codes.length && !as ? '확인 필요' : c.part) : st.a.answered || as ? '없음' : '답 없음', as ? '오늘 물어봄' : p.codes.length ? '확인할 통증' : c.checked ? (c.checked === 'watch' ? '지켜보는 중' : '확인함') : st.a.answered ? '오늘 아침 답' : '물어보기'],
      ['컨디션', as ? `피로 ${{ l: '낮음', m: '보통', h: '높음' }[as.tired]}` : a ? `피로 ${a.fatigue} · 근육통 ${a.soreness}` : '답 없음', as ? '오늘 물어봄' : sl != null ? `수면 ${M.hm(sl)}` : C.deviceOf(m.rows, t) ? '오늘 수면 기록 없음' : '연결된 시계 없음'],
      [y.title, y.min == null ? (y.rpe == null ? '기록 없음' : `RPE ${G.num(Math.round(y.rpe * 10) / 10)}`) : `${y.what ? `${y.what} ` : ''}${Math.round(y.min)}분`, y.min == null ? (y.rpe == null ? '쉬었는지 물어보기' : '훈련 시간 없음') : y.rpe == null ? 'RPE 없음' : `RPE ${G.num(Math.round(y.rpe * 10) / 10)}${y.srpe == null ? '' : ` · sRPE ${Math.round(y.srpe)}`}`],
      ['다음 경기', !nx ? '등록 없음' : wk.md === 0 ? '오늘' : wk.md === 1 ? '내일' : `${wk.md}일 뒤`, nx ? `${C.md(nx.date)}(${C.dow(nx.date)})` : wk.entered ? '이번 주 경기 없음' : '일정 입력 안 함'],
    ];
  }
  function detail(x) {
    const { m, t, c, wk, d } = x, close = txt('닫기', () => set({ fact: null, lesson: null })), days = (n, to) => Array.from({ length: n }, (_, i) => C.add(to, i - n + 1)), dn = (xs) => xs.map((z) => Number(z.slice(8)));
    const wrap = (title, ...k) => h('section', { cls: 'det', 'aria-label': title }, h('div', { cls: 'hdr' }, h('h3', {}, title), close), k);
    if (S.fact === 0) {
      const hist = C.painHistory(m.inputs, t), now = hist.find((z) => !z.end), n = now ? hist.filter((z) => z.area === now.area).length : 0;
      return wrap('통증 이력', h('p', { cls: 'lead' }, n > 1 ? `${now.area} 통증은 최근 3개월에 ${n}번째입니다.` : !hist.length ? '최근 3개월 동안 통증 신고가 없습니다.' : !now ? (x.st.a.answered ? '지금은 통증이 없습니다.' : '오늘은 아직 답이 없습니다.') : ''),
        m.hurt && h('div', { cls: 'pn' }, h('p', {}, h('span', {}, '오늘'), h('b', {}, '부위 확인 필요'), h('i', { cls: 'now' }, '확인 전')), h('p', { cls: 'q' }, m.hurt === 'hurt' ? '보낸 운동을 하다가 아파서 멈췄어요' : '불편한 곳이 있어요')),
        hist.map((z) => h('div', { cls: 'pn' }, h('p', {}, h('span', {}, z.from === t ? '오늘' : C.kdate(z.from)), h('b', {}, z.area), h('i', { cls: z.end ? '' : 'now' }, z.end ? `${z.days}일 뒤 없어짐` : d.seen || d.asked || (m.med && !m.med.pending) ? '확인함' : '확인 전')), z.quote && h('p', { cls: 'q' }, `선수 메모: ${z.quote}`))),
        painButtons(m, x.edit), h('p', { cls: 'note' }, '선수가 앱에서 직접 남긴 내용입니다.'));
    }
    if (S.fact === 1) {
      const A = C.acwr(m, t), dev = C.deviceOf(m.rows, t), D10 = days(10, t), v = (k) => D10.map((z) => { const r = m.rows.find((q) => q.date === z), o = dev && r ? M.deviceValues(r[dev.key]) : null; return o?.[k] ?? null; });
      const cell = (name, a, ref) => h('div', { cls: ref ? 'ref' : a.tone }, h('small', {}, name), a.v == null ? h('p', {}, a.why) : h('p', {}, h('span', { cls: 'num' }, a.v.toFixed(2)), a.tag));
      return wrap('컨디션', h('p', { cls: 'lead' }, [dev ? '' : '연결된 시계가 없습니다.', A.gps ? '' : '올린 GPS가 없어 RPE로만 계산합니다.'].filter(Boolean).join(' ')),
        h('div', { cls: 'loads' }, cell('ACWR (RPE × 훈련 시간)', A.rpe), A.gps && cell('참고: GPS 총 거리로 계산', A.gps, true)),
        dev && h('div', { cls: 'charts' }, barChart('수면 (시간)', v('sleep').map((z) => (z == null ? null : Math.round(z * 10) / 10)), dn(D10), 9), barChart('HRV (ms)', v('hrv').map((z) => (z == null ? null : Math.round(z))), dn(D10), 90), barChart('안정시 심박 (회/분)', v('rhr').map((z) => (z == null ? null : Math.round(z))), dn(D10), 80)),
        h('p', { cls: 'note' }, 'ACWR은 최근 7일 부하를 28일 부하와 비교한 값입니다. 오늘 기록 전에는 어제까지로 계산합니다. 부상을 예측하는 값이 아니며, 훈련을 조절할지는 코치가 정합니다.'));
    }
    if (S.fact === 2) {
      const D10 = days(10, C.add(t, -1)), L = D10.map((z) => C.dayLoad(m.inputs, z)), y = C.yesterday(m.inputs, m.events, t), gps = L.some((z) => z.km != null), any = L.some((z) => z.min != null), r = (k, f) => L.map((z) => (z[k] == null ? null : Math.round(z[k] * f) / f));
      return wrap('훈련 시간과 부하', h('p', { cls: 'lead' }, y.min == null && y.rpe != null ? `${y.title} RPE ${G.num(Math.round(y.rpe * 10) / 10)} · 훈련 시간이 없어 sRPE를 계산하지 못했습니다.` : !any ? '최근 훈련 기록이 없습니다. 선수가 앱에서 훈련 시간과 RPE를 넣으면 보입니다.' : y.min == null ? '어제 기록이 없습니다.' : [`${y.title} ${Math.round(y.min)}분`, y.rpe != null && `RPE ${G.num(Math.round(y.rpe * 10) / 10)}`, y.srpe != null && `sRPE ${Math.round(y.srpe)}`, y.km != null && `${G.num(Math.round(y.km * 10) / 10)}km`, y.hsr != null && `고속 주행 ${Math.round(y.hsr)}m`].filter(Boolean).join(' · ')),
        any && h('div', { cls: 'charts' }, barChart('훈련 시간 (분)', r('min', 1), dn(D10), 120), barChart('sRPE (RPE × 분)', r('srpe', 1), dn(D10), 900), gps && barChart('총 거리 (km)', r('km', 10), dn(D10), 11), gps && barChart('고속 주행 (m)', r('hsr', 1), dn(D10), 900), gps && barChart('최고 속도 (km/h)', r('top', 10), dn(D10), 36)),
        any && h('p', { cls: 'note' }, `${gps ? 'GPS는 선수가 앱에 올린 기록입니다.' : '올린 GPS가 없어 훈련 시간과 sRPE만 보입니다.'} 막대가 없는 날은 쉬었거나 기록이 없는 날입니다.`));
    }
    const gi = wk.days.map((z, i) => (z.type === 'match' ? i : -1)).filter((i) => i >= 0), L = S.lesson;
    const lessonForm = L && h('div', { cls: 'adder' }, h('div', { cls: 'hdr' }, h('h4', {}, L.id ? '레슨 바꾸기' : '레슨 추가'), txt('접기', () => set({ lesson: null, msg: null }))),
      h('div', { cls: 'form' }, h('div', {}, h('label', { for: 'ld' }, '날짜'), h('input', { id: 'ld', type: 'date', min: t, value: L.date, onInput: (e) => { L.date = e.target.value; } })), h('div', {}, h('label', { for: 'lt' }, '시각'), h('input', { id: 'lt', type: 'time', value: L.time, onInput: (e) => { L.time = e.target.value; } })), h('div', {}, h('label', { for: 'lm' }, '시간(분)'), h('input', { id: 'lm', inputmode: 'numeric', value: L.min, onInput: (e) => { L.min = e.target.value; } }))),
      h('div', { cls: 'two' }, btn('저장', () => { const n = Number(L.min); if (!L.date || !L.time) return set(tell('레슨 날짜와 시각을 넣어 주세요.', true)); if (L.min !== '' && !(n >= 10 && n <= 300)) return set(tell('레슨 시간은 10분부터 300분까지 넣을 수 있습니다.', true)); run('lesson', () => api.saveLesson({ id: L.id, player_id: S.id, date: L.date, time: L.time, duration_min: L.min === '' ? null : n }), async () => { S.lesson = null; await reload(); Object.assign(S, tell('레슨 일정을 저장했습니다.')); }); }, 'dark'),
        L.id ? btn('레슨 지우기', () => askSure('이 레슨 일정을 지울까요?', '지우기', () => run('lesson', () => api.deleteLesson(S.id, L.id), async () => { S.lesson = null; await reload(); Object.assign(S, tell('레슨 일정을 지웠습니다.')); })), 'danger') : btn('취소', () => set({ lesson: null }), 'quiet')), S.msg && h('p', { cls: 'badbox' }, S.msg.t));
    return wrap('이번 주 일정', !wk.entered && h('p', { cls: 'lead' }, '소속팀 일정을 아직 입력하지 않았습니다. 지금은 레슨만 보입니다.'),
      h('div', {}, wk.days.map((z, i) => { const g = gi.find((k) => k >= i); return h('div', { cls: 'wk' }, h('b', {}, `${z.label} `, h('span', {}, C.md(z.date))), h('i', {}, g === i ? '경기 날' : g > i ? `경기 ${g - i}일 전` : i && wk.days[i - 1].type === 'match' ? '경기 다음 날' : wk.entered && !z.known ? '입력 안 함' : ''),
        z.type && h('span', { cls: `pill ${z.type}` }, z.match ? C.matchLabel(z.match) : `훈련${z.team?.time ? ` ${C.hhmm(z.team.time)}` : ''}`), z.others.map((e) => h('span', { cls: 'pill' }, `기타: ${e.title || '내용 없음'}`)), z.lessons.map((e) => h('span', { cls: 'pill lesson' }, `레슨 ${C.hhmm(e.time)}`))); })),
      h('p', { cls: 'note' }, '훈련, 경기, 기타는 선수가, 레슨은 코치가 넣습니다.'),
      x.edit && h('div', {}, (m.coming_lessons || []).map((e) => h('div', { cls: 'row' }, h('div', {}, h('b', {}, `레슨 ${C.md(e.date)}(${C.dow(e.date)}) ${C.hhmm(e.time)}`), h('small', {}, [e.duration_min && `${e.duration_min}분`, e.recorded && '기록함'].filter(Boolean).join(' · '))), !e.recorded && btn('바꾸기', () => set({ lesson: { id: e.id, date: e.date, time: C.hhmm(e.time), min: String(e.duration_min || '') }, msg: null }), 'sm', { 'aria-label': `${C.md(e.date)} 레슨 바꾸기` })))),
      x.edit && (lessonForm || btn('+ 레슨 추가', () => set({ lesson: { id: null, date: t, time: '', min: '60' }, msg: null }))));
  }
  function alertText(x) {
    const { c, st, wk, d } = x, q = c.quote ? ` "${c.quote}"` : '';
    if (c.checked) return ['none', c.checked === 'watch' ? `${c.part} 통증을 지켜보는 중입니다. 그 부위에 부담이 가는 운동은 뺍니다.` : `${c.part} 통증을 확인했습니다. 오늘은 그 부위에 부담이 가는 운동을 뺍니다.`];
    if (c.pain.length) return ['pain', d.asked?.done && d.asked.pain === 'y' ? `${c.part} 통증이 있다고 답했습니다.` : `${c.part} 통증을 먼저 확인하세요.${q}`];
    if (c.ask) return ['none', c.silent == null ? '아직 컨디션을 답한 적이 없습니다. 통증부터 물어보세요.' : c.silent > 1 ? `${c.silent}일째 답이 없습니다. 통증부터 물어보세요.` : '오늘 컨디션 답이 없습니다. 통증부터 물어보세요.'];
    if (c.tired) return ['tired', `${st.text}. 상태를 물어보세요.`];
    if (c.played) return ['tired', `어제 경기에서 ${c.playedMin}분 뛰었습니다.`];
    if (wk.md === 0 || wk.md === 1) return ['tired', `${wk.md ? '내일' : '오늘'} 경기입니다. 액티베이션 정도만 하고, 몸이 무거워 보이면 회복으로 바꾸세요.`];
    return null;
  }

  // ───── 제안, 직접 만들기, 저장한 프로그램, 한마디 ─────
  function sugView(x) {
    const { m, d, c, past } = x, s = d.sug, away = c.away, title = { pain: '통증을 먼저 확인하세요', ask: '먼저 물어보세요', note: '한마디 보내기', saved: '저장한 프로그램', make: s.redo ? '고쳐서 다시 보내기' : '직접 만들기', list: '오늘 프로그램 제안', ai: 'AI 처방' }[s.step], ai = s.goal === 'ai' && s.step !== 'make', made = s.step === 'make' && s.ai;
    const why = { pain: `${c.part} 통증이 있습니다.${c.quote ? ` "${c.quote}"` : ''} ${away ? '전화나 메시지로 확인한 뒤 고르세요.' : '확인한 뒤 고르세요.'}`, ask: `${c.silent > 1 ? `${c.silent}일째 답이 없습니다.` : '오늘 컨디션 답이 없습니다.'} ${away ? '전화나 메시지로 물어본 뒤 고르세요.' : '제안하기 전에 물어보고 골라 주세요.'}`, note: s.plan ? '회원에게 이번 주 일정을 넣어 달라고 보냅니다.' : '운동 없이 안부나 질문만 보냅니다.', saved: S.lib.programs.length ? '불러온 뒤 이 회원에게 맞게 고칠 수 있습니다.' : '저장한 프로그램이 없습니다.', make: c.pain.length ? `${c.part} 통증이 있습니다. 확인하고 고르세요.` : c.ask ? '오늘 답이 없습니다. 통증이 있는지 물어본 뒤 고르세요.' : '코치가 운동과 세트를 직접 정합니다.', list: G.reason(c), ai: '컨디션, 통증, 일정, 지난 레슨을 보고 초안을 만듭니다. 고친 뒤에 보내세요.' }[s.step];
    const kids = [h('div', { cls: 'hdr' }, h('h3', {}, made ? 'AI 초안' : title), txt('닫기', () => setSug(null))), h('p', {}, made ? s.ai.reason || '운동을 확인하고 고친 뒤 보내세요.' : why)];
    if (made && s.ai.cut.length) kids.push(h('p', { cls: 'warnbox' }, `목록에 없어 뺀 운동: ${s.ai.cut.join(', ')}`));
    if (s.step === 'ai') kids.push(m.request && h('p', { cls: 'says' }, `회원 요청: ${m.request.body}`), area('aisay', '더 전할 말', '(선택)', s.say || '', (t) => setSug({ say: t }), '예: 상체 위주로 20분, 푸시업은 꼭 넣기'), h('p', { cls: 'note' }, 'AI에는 이름 대신 번호를 보냅니다. 무게는 지난 무게를 쓰고, 없으면 코치가 정합니다.'), btn(S.busy === 'ai' ? '만드는 중… 20초쯤 걸립니다' : '초안 만들기', () => aiDraft(x), 'dark big'));
    const askNote = () => setSug({ step: 'note', note: null, plan: false });
    if (s.step === 'pain') kids.push(btn(ai ? '아픈 부위를 빼고 AI 초안 받기' : '아픈 부위를 빼고 제안받기', () => edit((q) => { q.seen = true; q.sug = { ...q.sug, step: ai ? 'ai' : 'list', type: G.advise(c) }; }), 'dark'), !away && btn('오늘은 운동하지 않기', () => edit((q) => { q.memo = `${q.memo ? `${q.memo}\n` : ''}${c.part} 통증으로 오늘 운동하지 않음`; q.dirty = true; q.sug = null; }, tell('메모에 적었습니다. 저장을 누르세요.'))), away && btn('한마디로 먼저 물어보기', askNote));
    if (s.step === 'ask') {
      const a = d.asked || {}, opt = (k, v, l) => h('button', { type: 'button', cls: 'opt', 'aria-pressed': String(a[k] === v), onClick: () => edit((q) => { q.asked = { ...(q.asked || {}), [k]: v, done: false }; }) }, l), q = (t, ...o) => h('div', { cls: 'q3', role: 'group', 'aria-label': t }, h('p', {}, t), h('div', { cls: 'chips' }, o));
      kids.push(q('통증', opt('pain', 'n', '없음'), opt('pain', 'y', '있음')), a.pain === 'y' && q('아픈 곳', Object.entries(G.AREAS).map(([k, l]) => opt('area', k, l))), q('피로', opt('tired', 'l', '낮음'), opt('tired', 'm', '보통'), opt('tired', 'h', '높음')),
        btn(ai ? '이 답으로 AI 초안 받기' : '이 답으로 제안받기', () => { if (!a.pain || !a.tired || (a.pain === 'y' && !a.area)) return set(tell('통증과 피로를 먼저 골라 주세요.', true)); edit((z) => { z.asked.done = true; }); const y = calc(); setSug({ step: ai ? 'ai' : 'list', type: G.advise(y.c), on: null }); }, 'dark'), away && btn('한마디로 먼저 물어보기', askNote));
    }
    if (s.step === 'note') {
      const v = s.note ?? G.draft(c, 'note');
      kids.push(area('say2', '코치 한마디', '(고쳐서 보내세요)', v, (t) => setSug({ note: t }), '', 3), btn(S.busy === 'send' ? '보내는 중…' : '회원 앱으로 보내기', () => (v.trim() ? sendNote(S.id, s.plan ? 'plan_request' : 'note', v, () => { D().sug = null; keep(S.id); }) : set(tell('보낼 말을 적어 주세요.', true))), 'dark big'));
    }
    if (s.step === 'saved') kids.push(h('div', {}, S.lib.programs.map((p) => h('div', { cls: 'row' }, h('div', {}, h('b', {}, p.name), h('small', {}, `${p.by ? `${p.by} · ` : ''}${p.items.map((i) => i.name).join(', ')}`)),
      btn('불러오기', () => { const r = G.useProgram(p, S.lib.exercises, past, c, d.ex.map((e) => e.n)); setSug({ step: 'make', type: 'train', extra: r.items, off: [], mod: {}, adder: null, left: r.left.length ? `${c.part} 통증 때문에 뺀 운동: ${r.left.join(', ')}. 필요하면 "+ 운동 추가"로 넣으세요.` : '' }); }, 'sm dark', { 'aria-label': `${p.name} 불러오기` }),
      btn('지우기', () => askSure(`저장한 프로그램 "${p.name}"을 지울까요? 같은 센터 트레이너에게도 보이지 않게 됩니다.`, '지우기', () => run('prog', () => api.archiveProgram(p.id), async () => { S.lib = await api.library(); Object.assign(S, tell('지웠습니다.')); })), 'sm quiet', { 'aria-label': `${p.name} 지우기` })))));
    if (s.step === 'list' || s.step === 'make') kids.push(...programView(x));
    return h('div', { cls: 'box sug', 'data-sug': s.step }, kids);
  }
  function programView(x) {
    const { d, c, past } = x, s = d.sug, extra = s.extra || [], mod = s.mod || {}, items = sugItems(x), auto = s.step === 'list', on = s.on || G.groupsFor(c, s.type), best = G.advise(c), own = (n) => extra.some((e) => e.n === n), byCoach = !auto || extra.length > 0, out = [];
    const setSets = (n, sets, raw) => setSug({ mod: { ...mod, [n]: sets }, raw: raw || null });
    const note = s.note ?? (byCoach ? G.plain(c) : G.draft(c, s.type));
    if (auto) out.push(h('div', { cls: 'types', role: 'group', 'aria-label': '프로그램 종류' }, Object.entries(G.TYPES).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === s.type), onClick: () => setSug({ type: k, on: null, off: [], note: null }) }, l, k === best && h('small', {}, '추천')))),
      h('div', { cls: 'chips', role: 'group', 'aria-label': '넣을 것' }, Object.keys(G.GROUPS[s.type]).map((g) => h('button', { type: 'button', cls: 'chip', 'aria-pressed': String(on.includes(g)), onClick: () => setSug({ on: on.includes(g) ? on.filter((z) => z !== g) : [...on, g] }) }, (on.includes(g) ? '✓ ' : '') + g))));
    out.push(h('div', {}, items.map((e) => {
      const ex = x.find(e.id, e.n), rk = G.check(ex, e.n, c), cols = G.KIND[e.k], openIt = s.edit === e.n, mine = own(e.n);
      const dose = `${e.g} · ${G.needWeight(e) ? `${e.sets.length}세트` : G.say(e.sets, e.k)}${e.mod && !mine ? ' · 코치 수정' : mine ? '' : e.aim ? ' · 지난번에 정한 대로' : e.was ? (e.was.length === e.sets.length ? ' · 지난번과 같게' : ' · 지난번보다 적게') : ''}`;
      const warn = [G.needWeight(e) && '무게를 정해 주세요', mine && rk && rk.short].filter(Boolean).join(' · ');
      const count = (v, raw) => { const n = Math.max(1, Math.min(10, Math.round(v))); setSets(e.n, Array.from({ length: n }, (_, i) => [...(e.sets[i] || e.sets[e.sets.length - 1])]), raw); }, val = (i, fn, raw) => setSets(e.n, e.sets.map((r) => r.map((v, k) => (k === i ? round(fn(v ?? 0)) : v))), raw);
      const step = (l, key, v, minus, plus, put) => { const k = e.n + key; return h('div', { cls: 'step', role: 'group', 'aria-label': l }, h('span', {}, l), h('button', { type: 'button', onClick: minus, 'aria-label': `${l} 줄이기` }, '−'), h('input', { 'aria-label': `${e.n} ${l}`, inputmode: 'decimal', autocomplete: 'off', value: s.raw?.k === k ? s.raw.t : v == null ? '' : G.num(v), onFocus: (ev) => ev.target.select(), onInput: (ev) => { const t = typed(ev.target.value); if (t.n == null) setSug({ raw: { k, t: t.t } }); else put(t.n, { k, t: t.t }); }, onBlur: () => { if (D()?.sug?.raw) setSug({ raw: null }); } }), h('button', { type: 'button', onClick: plus, 'aria-label': `${l} 늘리기` }, '+')); };
      return h('div', { key: e.n }, h('div', { cls: 'row' }, h('div', {}, h('b', {}, e.n), h('small', {}, dose), warn && h('small', { cls: 'warn' }, warn)),
        btn(openIt ? '접기' : '고치기', () => setSug({ edit: openIt ? null : e.n, raw: null }), 'sm', { 'aria-expanded': String(openIt), 'aria-label': `${e.n} 고치기` }),
        btn('빼기', () => { const md = { ...mod }; delete md[e.n]; setSug(mine ? { extra: extra.filter((z) => z.n !== e.n), mod: md } : { off: [...(s.off || []), e.n], mod: md }); }, 'sm quiet', { 'aria-label': `${e.n} 빼기` })),
      openIt && h('div', { cls: 'steps' }, step('세트', 's', e.sets.length, () => count(e.sets.length - 1), () => count(e.sets.length + 1), count), cols.map((K, i) => step(`${K[0]} ${K[1]}`, i, e.sets[0][i], () => val(i, (v) => v - K[2]), () => val(i, (v) => v + K[2]), (v, raw) => val(i, () => v, raw)))));
    }), !items.length && h('p', { cls: 'lead' }, auto ? '맞는 운동이 없습니다. 다른 종류를 고르거나 직접 추가하세요.' : '아직 넣은 운동이 없습니다.')));
    out.push(s.adder ? adderView(x, items) : btn('+ 운동 추가', () => setSug({ adder: s.type || 'train' })));
    if (s.left) out.push(h('p', { cls: 'badbox' }, s.left));
    const risky = extra.some((e) => G.check(x.find(e.id, e.n), e.n, c)?.pain), cut = auto || risky ? G.cutText(c, s.type, risky) : '';
    if (cut) out.push(h('p', { cls: 'warnbox' }, cut));
    if (!items.length) return out;
    out.push(s.keep == null ? btn('다른 회원에게도 쓰게 저장하기', () => setSug({ keep: '' }), 'soft') : h('div', { cls: 'form' }, h('div', { style: 'flex-basis:180px' }, h('label', { for: 'pn' }, '프로그램 이름'), h('input', { id: 'pn', value: s.keep, maxlength: 40, placeholder: '예: 경기 이틀 전 보강', onInput: (e) => setSug({ keep: e.target.value }) })), btn('이름 저장', () => saveProgram(items, s.keep.trim()), 'dark')));
    if (c.away) out.push(area('say', '코치 한마디', '(고쳐서 보내세요)', note, (t) => setSug({ note: t }), '', 3), area('memo2', '메모', '(트레이너만 봄)', d.memo, (t) => edit((q) => { q.memo = t; }), '선택'));
    out.push(btn(S.busy === 'send' ? '보내는 중…' : `${c.away ? '회원 앱으로 보내기' : '차트에 넣기'} (${items.length}개)`, () => {
      if (items.some(G.needWeight)) return set(tell('무게를 정하지 않은 운동이 있습니다. "고치기"에서 정해 주세요.', true));
      if (items.some((e) => e.sets.some((r) => r[0] == null))) return set(tell('값이 비어 있는 운동이 있습니다. "고치기"에서 정해 주세요.', true));
      const list = items.map((e) => ({ id: e.id || null, n: e.n, k: e.k, was: e.was || null, sets: clone(e.sets), target: clone(e.sets), first: e.first || null, conf: !!e.conf, done: false, plan: true, source: own(e.n) ? (e.mod && e.source === 'suggested' ? 'edited' : e.source || 'coach') : e.mod ? 'edited' : 'suggested' }));
      if (c.away) return sendWorkout(x, list, note.trim());
      edit((q) => { q.meta = metaOf(x); q.ex.push(...list); q.dirty = true; q.sug = null; }, { open: null });
    }, 'dark big'));
    return out;
  }
  async function saveProgram(items, name) {
    if (!name) return set(tell('프로그램 이름을 적어 주세요.', true));
    if (S.lib.programs.some((p) => p.name === name)) return set(tell('같은 이름이 있습니다. 다른 이름을 적어 주세요.', true));
    await run('prog', async () => { // 이름만 적은 운동은 목록에 먼저 넣는다
      const list = []; for (const e of items) list.push({ exercise_id: e.id || (await api.addExercise(e.n, e.k)), sets: e.sets.map((r) => (e.k === 'kg' ? [null, r[1]] : r)) });
      await api.saveProgram(name, list); S.lib = await api.library();
    }, () => { setSug({ keep: null }); Object.assign(S, tell(`"${name}" 저장했습니다. 무게는 빼고 저장합니다.`)); });
  }
  function adderView(x, items) {
    const { d, c, past } = x, s = d.sug, cant = [...d.ex.map((e) => e.n), ...items.map((e) => e.n)], lib = S.lib.exercises.filter((e) => !cant.includes(e.name) && (e.types.includes(s.adder) || (!e.types.length && s.adder === 'train')));
    const put = (e, name, kind, ok) => { const rk = G.check(e, name, c); if (rk?.pain && !ok) return setSug({ sure: { id: e?.id || null, n: name, k: kind, t: `${rk.ask} 그래도 넣을까요?` } }); const was = past.last(name), md = { ...(s.mod || {}) }; delete md[name]; setSug({ extra: [...(s.extra || []), { id: e?.id || null, n: name, k: kind, g: '코치 추가', was, sets: G.newSets(e, kind, was), source: 'coach', conf: !!rk?.pain }], off: (s.off || []).filter((v) => v !== name), mod: md, sure: null, edit: name, raw: null, addName: '' }); };
    const bad = (e) => G.check(e, e.name, c)?.pain;
    return h('div', { cls: 'adder' }, h('div', { cls: 'hdr' }, h('h4', {}, '운동 추가'), txt('접기', () => setSug({ adder: null, sure: null }))),
      s.sure && h('div', { cls: 'sure', role: 'alert' }, h('p', {}, s.sure.t), h('div', { cls: 'two' }, btn('넣지 않기', () => setSug({ sure: null }), 'dark'), btn('그래도 넣기', () => put(x.find(s.sure.id, s.sure.n), s.sure.n, s.sure.k, true), 'danger'))),
      h('div', { cls: 'types tabs3', role: 'group', 'aria-label': '운동 종류' }, Object.entries(G.TYPES).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(s.adder === k), onClick: () => setSug({ adder: k, sure: null }) }, l))),
      h('div', { cls: 'chips' }, lib.map((e) => h('button', { type: 'button', cls: `chip${bad(e) ? ' bad' : ''}`, onClick: () => put(e, e.name, e.kind) }, e.name))),
      lib.some(bad) && h('p', { cls: 'note', style: 'color:var(--red)' }, '빨간 글씨는 아픈 부위에 부담이 갈 수 있거나 부위를 확인해야 하는 운동입니다.'),
      h('div', { cls: 'form' }, h('div', { style: 'flex-basis:140px' }, h('label', { for: 'nn' }, '목록에 없는 운동'), h('input', { id: 'nn', maxlength: 40, value: s.addName || '', placeholder: '운동 이름', onInput: (e) => setSug({ addName: e.target.value }) })),
        h('div', {}, h('label', { for: 'nk' }, '기록 방식'), h('select', { id: 'nk', value: s.addKind || 'kg', onChange: (e) => setSug({ addKind: e.target.value }) }, [['kg', '무게와 횟수'], ['reps', '횟수'], ['time', '시간(초)'], ['min', '시간(분)'], ['run', '거리와 기록']].map(([v, l]) => h('option', { value: v }, l)))),
        btn('추가', () => { const n = (s.addName || '').trim(); if (!n) return set(tell('운동 이름을 적어 주세요.', true)); if (cant.includes(n)) return set(tell('이미 있는 운동입니다.', true)); const e = x.find(null, n); put(e, n, e ? e.kind : s.addKind || 'kg'); }, 'dark')));
  }

  // ───── 오늘 차트 (레슨 기록) ─────
  function exView(x, e, i) {
    const open = S.open === i, K = G.KIND[e.k], q = (fn, more) => edit((d) => { d.dirty = true; fn(d.ex[i], d); }, more), rk = G.check(x.find(e.id, e.n), e.n, x.c), was = e.was || x.past.last(e.n);
    return h('section', { cls: `ex${open ? ' on' : ''}${e.done ? ' done' : ''}`, key: e.n, 'data-open': open ? 'on' : null },
      h('div', { cls: 'h' }, h('button', { type: 'button', cls: 'play', 'aria-label': `${e.n} 자세 보기`, onClick: () => set({ media: { id: e.id, n: e.n }, sel: null }) }, h('svg', { width: 18, height: 18, viewBox: '0 0 18 18', 'aria-hidden': 'true' }, h('path', { d: 'M5 2.6v12.8L15.4 9z', fill: 'currentColor' }))),
        h('h3', {}, h('button', { type: 'button', 'aria-expanded': String(open), onClick: () => set({ open: open ? null : i, sel: null, msg: null }) }, h('span', {}, h('b', {}, e.n), h('small', {}, `${e.done ? '오늘 ' : e.source === 'past' ? '지난번 ' : e.source === 'coach' ? '' : '제안 '}${G.say(e.sets, e.k)}`), rk?.pain && h('small', { cls: 'warn' }, rk.short)), arrow(open))),
        btn(e.done ? '✓ 했음' : '했음', () => q((z) => { z.done = !z.done; }, { sel: null, open: null }), 'sm did', { 'aria-pressed': String(!!e.done), 'aria-label': `${e.n} 했음` })),
      open && h('div', { cls: 'in' }, h('p', { cls: 'note' }, e.done ? (was ? `지난번 ${G.say(was, e.k)}` : '처음 하는 운동') : `회색은 ${e.source === 'past' ? '지난번' : '정한'} 값입니다. 다르면 칸을 눌러 고치세요.${was && e.source !== 'past' ? ` 지난번 ${G.say(was, e.k)}` : ''}`),
        h('div', { cls: 'sets', style: `grid-template-columns:34px ${'minmax(0,1fr) '.repeat(K.length)}` }, h('span', {}, '세트'), K.map((k) => h('span', {}, `${k[0]} ${k[1]}`)),
          e.sets.flatMap((r, si) => [h('span', { cls: 'no' }, si + 1), ...K.map((k, ci) => { const on = S.sel && S.sel.join() === [i, si, ci].join(), w = e.done && was?.[si] && r[ci] != null && was[si][ci] != null ? round(Math.abs(r[ci] - was[si][ci])) * Math.sign(r[ci] - was[si][ci]) : 0; return h('button', { type: 'button', cls: `cell${on ? ' on' : ''}`, 'data-sel': on ? 'on' : null, 'aria-label': `${e.n} ${si + 1}세트 ${k[0]} ${G.num(r[ci])}`, onClick: () => set({ sel: [i, si, ci], raw: null, msg: null }) }, h('span', {}, G.num(r[ci])), w ? h('small', {}, (w > 0 ? '+' : '−') + G.num(Math.abs(w))) : null); })])),
        h('div', { cls: 'three' }, btn('세트 추가', () => q((z) => { if (z.sets.length < 10) z.sets.push([...z.sets[z.sets.length - 1]]); z.done = true; }), 'sm soft'), e.sets.length > 1 && btn('세트 빼기', () => q((z) => { z.sets.pop(); z.done = true; }, { sel: null }), 'sm soft'), btn('운동 빼기', () => q((z, d) => { d.ex.splice(i, 1); }, { sel: null, open: null, ...tell(`${e.n} 뺐습니다. "운동 추가"에서 다시 넣을 수 있습니다.`) }), 'sm quiet'))));
  }
  function padView(x) {
    const [i, si, ci] = S.sel, e = x.d.ex[i], K = G.KIND[e.k], k = K[ci], v = e.sets[si][ci];
    const put = (n, raw) => edit((d) => { d.dirty = true; d.ex[i].sets[si][ci] = round(n); d.ex[i].done = true; }, { raw: raw ?? null });
    const next = () => { const w = K.length, n = si * w + ci + 1, more = n < e.sets.length * w, nx = x.d.ex[i + 1]; edit((d) => { d.dirty = true; d.ex[i].done = true; }, { raw: null, sel: more ? [i, Math.floor(n / w), n % w] : nx ? [i + 1, 0, 0] : null, open: more ? i : nx ? i + 1 : null }); };
    return h('div', { cls: 'pad' }, h('div', { cls: 'hdr' }, h('label', { for: 'val' }, `${e.n} · ${si + 1}세트 ${k[0]}(${k[1]})`), txt('완료', () => set({ sel: null, raw: null }))),
      h('div', { cls: 'n' }, h('button', { type: 'button', 'aria-label': `${k[0]} 줄이기`, onClick: () => put((v ?? 0) - k[2]) }, `−${G.num(k[2])}`), h('input', { id: 'val', key: S.sel.join(), inputmode: 'decimal', autocomplete: 'off', value: S.raw ?? (v == null ? '' : G.num(v)), onFocus: (ev) => ev.target.select(), onInput: (ev) => { const t = typed(ev.target.value); if (t.n == null) set({ raw: t.t }); else put(t.n, t.t); }, onKeydown: (ev) => { if (ev.key === 'Enter') next(); } }), h('button', { type: 'button', 'aria-label': `${k[0]} 늘리기`, onClick: () => put((v ?? 0) + k[2]) }, `+${G.num(k[2])}`)),
      h('div', { cls: 'two' }, btn('아래 세트도 같게', () => edit((d) => { d.dirty = true; const z = d.ex[i]; for (let j = si + 1; j < z.sets.length; j++) z.sets[j][ci] = z.sets[si][ci]; z.done = true; }), 'sm'), btn('다음 칸', next, 'sm dark')));
  }
  function writeView(x) {
    const { m, d, c } = x, s = d.sug, ask = () => setSug(newSug(x), { picks: false, open: null, sel: null }), start = (o) => () => edit((q) => { q.sug = { on: null, off: [], extra: [], mod: {}, type: 'train', ...o }; }, { picks: false, open: null, sel: null });
    const make = start({ step: 'make', adder: 'train' }), saved = start({ step: 'saved' }), out = [];
    out.push(requestBox(x));
    if (c.away) {
      const msg = m.messages[0], sent = m.sent;
      if (s) out.push(sugView(x)); else if (msg) {
        const items = msg.kind === 'workout' && sent ? sent.items : [], rep = { done: '✓ 했다고 답함', ok: '✓ 괜찮다고 답함', hurt: '아프다고 답함', bad: '불편하다고 답함' }[msg.reply] || (msg.kind === 'plan_request' && x.wk.entered ? '✓ 일정 입력함' : '아직 답 없음');
        out.push(h('div', { cls: 'box sent' }, h('div', { cls: 'hdr' }, h('h3', {}, msg.kind === 'plan_request' ? '일정 입력 부탁' : items.length ? `보낸 운동 ${items.length}개` : '보낸 한마디'), h('p', { cls: 'sub', style: ['hurt', 'bad'].includes(msg.reply) ? 'color:var(--red);font-weight:700' : 'font-weight:700' }, rep)), msg.body && h('p', { cls: 'says' }, msg.body),
          items.length > 0 && h('div', {}, items.map((i) => h('div', { cls: 'row' }, h('div', {}, h('b', {}, i.name)), h('span', { cls: 'sub' }, G.say(i.sets, i.kind))))),
          btn('회원이 받은 화면 보기', () => set({ peek: true }), 'dark'),
          items.length > 0 && btn('고쳐서 다시 보내기', start({ step: 'make', type: 'boost', redo: { id: sent.id, updated_at: sent.updated_at }, note: msg.body, extra: items.map((i) => ({ id: i.exercise_id, n: i.name, k: i.kind, g: '보낸 운동', was: x.past.last(i.name), sets: i.sets, source: i.source || 'coach', first: i.suggested_sets || null, conf: !!i.risk })) })),
          ['hurt', 'bad'].includes(msg.reply) && btn('한마디 보내기', start({ step: 'note' })),
          btn('보내기 취소', () => askSure('회원 앱에서 사라집니다. 보내기를 취소할까요?', '보내기 취소', () => run('cancel', () => (msg.kind === 'workout' ? api.cancelWorkout(S.id, sent.id) : api.cancelMessage(S.id, msg.id)), async () => { await reload(); Object.assign(S, tell('보내기를 취소했습니다.')); })), 'quiet')));
      } else {
        const n = C.careDays(m, x.t);
        out.push(h('div', { cls: 'box' }, h('div', {}, h('h3', {}, '운동이나 한마디 보내기'), cardAck(m) && h('p', { cls: 'sub', style: 'font-weight:700;color:var(--green)' }, '✓ 오늘 아침 답에 확인을 보냈습니다.'), h('p', { cls: 'sub' }, n == null || n >= C.CARE_DAYS ? `${n == null ? '아직 챙긴 기록이 없습니다.' : `마지막으로 챙긴 지 ${n}일 됐습니다.`} 운동이나 한마디를 보내 주세요.` : '오늘 레슨이 없는 회원입니다. 컨디션과 경기 일정을 보고 혼자 할 수 있는 운동을 제안합니다.')),
          btn('제안받기', ask, m.request ? 'big' : 'dark big'), !m.request && btn('AI 처방 받기', askAI(x)), !x.wk.entered && btn('일정 입력 부탁하기', start({ step: 'note', plan: true, note: PLAN_ASK })), btn('직접 만들기', make), btn('저장한 프로그램에서 고르기', saved, 'soft'), btn('한마디만 보내기', start({ step: 'note' }), 'soft'), cardAck(m) && btn('회원이 받은 화면 보기', () => set({ peek: true }), 'quiet'), btn('레슨 일정 넣기', () => set({ fact: 3, lesson: { id: null, date: x.t, time: '', min: '60' } }), 'quiet')));
      }
      return h('div', { cls: 'pane' }, out);
    }
    const left = [...new Map(x.old.flatMap((l) => l.items).map((i) => [i.name, i])).values()].filter((i) => !d.ex.some((e) => e.n === i.name));
    if (!d.ex.length && !s && !S.picks) out.push(h('div', { cls: 'box' }, h('div', {}, h('h3', {}, '오늘 프로그램'), h('p', { cls: 'sub' }, '컨디션, 통증, 어제 훈련, 경기까지 남은 날을 보고 제안합니다.')), btn('제안받기', ask, m.request ? 'big' : 'dark big'), !m.request && btn('AI 처방 받기', askAI(x)), h('div', { cls: 'two' }, btn('지난 운동에서 고르기', () => edit((q) => { q.sug = null; }, { picks: true }), 'soft'), btn('직접 만들기', make, 'soft')), btn('저장한 프로그램에서 고르기', saved, 'soft')));
    if (S.picks) out.push(h('div', { cls: 'box', style: 'padding:8px 14px 6px;gap:0' }, h('div', { cls: 'hdr' }, h('h3', {}, '지난 레슨 운동'), txt('닫기', () => set({ picks: false }))), (c.pain.length || c.ask) && h('p', { style: 'color:var(--red);font-weight:600;padding-bottom:8px' }, c.pain.length ? `${c.part} 통증을 확인한 뒤 고르세요.` : '통증이 있는지 물어본 뒤 고르세요.'),
      left.map((i) => { const was = x.past.last(i.name), ex = x.find(i.exercise_id, i.name), rk = G.check(ex, i.name, c), add = (conf) => edit((q) => { q.dirty = true; q.ex.push({ id: i.exercise_id, n: i.name, k: i.kind, was, sets: clone(was), target: clone(was), first: null, conf, done: false, source: 'past' }); }); return h('div', { cls: 'row' }, h('div', {}, h('b', {}, i.name), h('small', {}, `지난번 ${G.say(was, i.kind)}`), rk && h('small', { cls: 'warn' }, rk.short)), btn('넣기', () => (rk?.pain ? askSure(`${rk.ask} 그래도 넣을까요?`, '그래도 넣기', () => add(true)) : add(false)), 'sm', { 'aria-label': `${i.name} 넣기` })); }), !left.length && h('p', { cls: 'sub', style: 'padding-bottom:10px' }, '더 고를 운동이 없습니다.')));
    if (s) out.push(sugView(x));
    if (d.ex.length) out.push(h('p', { cls: 'sub' }, '오늘 할 운동입니다. 한 것만 기록하세요.'), h('div', { cls: 'exs' }, d.ex.map((e, i) => exView(x, e, i))));
    if (d.ex.length && !s && !S.picks) out.push(h('div', { cls: 'two' }, btn('+ 운동 추가', make), btn('더 제안받기', ask), btn('AI 처방 받기', askAI(x))));
    const t = (k) => (v) => edit((q) => { q[k] = v; q.dirty = true; });
    out.push(h('div', { cls: 'memos' }, area('memo', '메모', '(트레이너만 봄)', d.memo, t('memo'), '자세, 통증, 반응'), area('next', '다음에 할 것', '', d.next, t('next'), '다음 레슨 때 위에 나옵니다'), area('msg', '회원에게 보낼 말', '(선택)', d.msg, t('msg'), '회원 앱에 보입니다')));
    return h('div', { cls: 'pane' }, out);
  }
  const cardAck = (m) => S.home?.members.find((z) => z.id === m.id)?.acked;
  function pastView(x) {
    const { old, d, m } = x, shown = old.slice(0, 5), now = d.ex.filter((e) => e.done), names = [...new Map([...now.map((e) => [e.n, e.k]), ...shown.flatMap((l) => l.items).map((i) => [i.name, i.kind])]).entries()];
    const cell = (sets, k, cls) => { if (!sets?.length) return h('td', { cls }, h('b', {}, '–')); const b = G.best(sets, k), run = k === 'run' ? 1 : 0; return h('td', { cls }, h('b', {}, G.num(b[run]) + G.KIND[k][run][1]), h('small', {}, `${k === 'kg' ? `${G.num(b[1])}회 × ` : k === 'run' ? `${G.num(b[0])}m × ` : ''}${sets.length}세트`)); };
    if (!names.length) return h('div', { cls: 'pane' }, h('p', { cls: 'lead' }, '아직 저장한 레슨 기록이 없습니다.'));
    return h('div', { cls: 'pane' }, h('p', { cls: 'sub' }, '세트마다 다르면 가장 좋은 기록입니다.'), h('div', { cls: 'past', tabindex: 0, role: 'region', 'aria-label': '지난 차트' }, h('table', { style: `min-width:${130 + (shown.length + 1) * 74}px` }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, '운동'), h('th', { scope: 'col' }, '오늘'), shown.map((l) => h('th', { scope: 'col' }, C.md(l.date))))), h('tbody', {}, names.map(([n, k]) => h('tr', {}, h('th', { scope: 'row' }, n), cell(now.find((e) => e.n === n)?.sets, k, 'now'), shown.map((l) => cell(l.items.find((i) => i.name === n)?.sets, k))))))),
      x.edit && shown.some((l) => l.memo) && h('div', {}, h('h3', { style: 'font-size:16px' }, '지난 메모 (트레이너만 봄)'), shown.filter((l) => l.memo).map((l) => h('div', { cls: 'row' }, h('div', {}, h('small', {}, C.kdate(l.date)), h('p', { style: 'white-space:pre-wrap' }, l.memo))))));
  }
  function trendView(x) {
    const { m, t } = x, days = Array.from({ length: 14 }, (_, i) => C.add(t, i - 13)), dn = days.map((d) => Number(d.slice(8))), dev = C.deviceOf(m.rows, t);
    const sleep = days.map((d) => { const r = m.rows.find((q) => q.date === d), v = dev && r ? M.okSleep(M.deviceValues(r[dev.key])?.sleep) : null; return v == null ? null : Math.round(v * 10) / 10; }), tired = days.map((d) => C.answer(m.rows, d)?.fatigue ?? null), n = (a) => a.filter((v) => v != null).length;
    return h('div', { cls: 'pane charts1' }, barChart('수면 시간', sleep, dn, 9, true, `시계로 기록한 ${n(sleep)}일, 시간`), barChart('피로도', tired, dn, 10, true, `답한 ${n(tired)}일, 1 가벼움 ~ 10 매우 피곤`), h('p', { cls: 'note' }, '막대가 없는 날은 기록 없음입니다. 쉰 날이라는 뜻이 아닙니다.'));
  }
  function mainView() {
    const back = h('button', { type: 'button', cls: 'back only-phone', 'aria-label': '홈으로', onClick: () => go('home') }, h('svg', { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: '#14161C', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: 'M15 5l-7 7 7 7' })));
    const x = S.id && S.lib ? calc() : null;
    if (!x) return h('main', { cls: 'main', key: 'wait' }, h('div', { cls: 'who' }, h('div', { cls: 'nm' }, narrow() && back, h('p', { cls: 'lead' }, S.memErr || (S.id ? '불러오는 중…' : '왼쪽에서 회원을 고르세요.'))), S.memErr && btn('다시 불러오기', () => { set({ memErr: null }); loadMember(S.id); }, 'dark')));
    const { m, d, c } = x, al = alertText(x), last = x.old[0], did = d.ex.filter((e) => e.done).length, tab = !x.edit && S.tab === 'write' ? 'past' : S.tab, count = m.lesson_count + (x.plan && !d.rec ? 1 : 0);
    const tabs = [...(x.edit ? [['write', c.away ? '운동 보내기' : '오늘 차트']] : []), ['past', '지난 차트'], ['trend', '최근 2주']];
    const notice = S.msg ? S.msg.t : c.away ? '오늘 레슨이 없는 회원입니다' : !d.ex.length ? '아직 고른 운동이 없습니다' : `운동 ${d.ex.length}개 중 ${did}개 기록${d.saved && !d.dirty ? ' · 저장됨' : ''}`;
    return h('main', { cls: 'main', key: m.id }, h('div', { cls: 'scroll', 'data-scroll': '1' },
      h('div', { cls: 'who' }, h('div', { cls: 'nm' }, narrow() && back, h('h2', {}, m.name), h('p', {}, [m.position, x.plan ? `${count}번째 레슨 · 오늘 ${C.hhmm(x.plan.time)}` : `레슨 ${count}번`].filter(Boolean).join(' · '))),
        al && h('p', { cls: `alert ${al[0]}` }, al[1]),
        S.fact !== 0 && painButtons(m, x.edit),
        h('div', { cls: 'facts' }, facts(x).map((f, i) => h('button', { type: 'button', 'aria-expanded': String(S.fact === i), onClick: () => set({ fact: S.fact === i ? null : i, sel: null, lesson: null, msg: null }) }, h('span', {}, h('small', {}, f[0]), h('b', {}, f[1]), h('small', {}, f[2])), arrow(S.fact === i)))),
        S.fact != null && detail(x),
        last?.next_plan && h('div', { cls: `last${c.pain.length ? ' old' : ''}` }, h('small', {}, `지난 레슨에서 정한 것 · ${C.kdate(last.date)}${c.pain.length ? ' (통증 신고 전)' : ''}`), h('p', {}, last.next_plan))),
      h('div', { cls: 'tabs', role: 'tablist', 'aria-label': '회원 화면' }, tabs.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === k), onClick: () => set({ tab: k, sel: null, open: null }) }, l))),
      tab === 'write' ? writeView(x) : tab === 'past' ? pastView(x) : trendView(x)),
    tab === 'write' && h('div', { cls: 'foot' }, S.sel && d.ex[S.sel[0]]?.sets[S.sel[1]] ? padView(x) : h('div', { cls: 'ln' }, h('p', { cls: S.msg ? (S.msg.bad ? 'bad' : 'good') : '', role: 'status' }, notice), S.msg?.act && btn(S.msg.act.l, S.msg.act.go, 'sm'), !c.away && btn(S.busy === 'save' ? '저장 중…' : S.msg?.bad && did ? '다시 저장' : d.saved ? '고쳐서 저장' : '저장', () => saveLesson(x), 'lime'))));
  }
  function listView() {
    const { all } = homeList(), one = (y) => { const done = stateText(y.m); return h('button', { type: 'button', key: y.m.id, 'aria-pressed': String(y.m.id === S.id), onClick: () => go('detail', y.m.id) }, h('span', { cls: 'r' }, y.les && h('span', { cls: 'num' }, C.hhmm(y.les.time)), h('b', {}, y.m.name), done && h('i', { style: done.bad ? 'color:var(--red)' : null }, done.t)), h('span', { cls: 's' }, h('span', { cls: `tag ${y.st.key}` }, y.st.tag), y.wk.matchText || (y.wk.entered ? '이번 주 경기 없음' : '일정 입력 안 함'))); };
    const les = all.filter((y) => y.les).sort((a, b) => C.hhmm(a.les.time).localeCompare(C.hhmm(b.les.time))), rest = all.filter((y) => !y.les).sort((a, b) => a.st.rank - b.st.rank || a.m.name.localeCompare(b.m.name, 'ko'));
    return h('nav', { cls: 'list', key: 'list', 'aria-label': '회원 목록' }, les.length > 0 && h('h2', {}, '오늘 레슨'), les.map(one), rest.length > 0 && h('h2', {}, '떨어져 있는 회원'), rest.map(one));
  }

  // ───── 창 ─────
  function overlay() {
    const veil = (label, inner, close, cls) => h('div', { cls: 'veil', key: label, onClick: (e) => { if (e.target === e.currentTarget && close) close(); } }, h('div', { cls: cls || 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': label }, inner));
    if (S.sure) return veil('확인', [h('p', { cls: 'lead', style: 'padding-top:10px;font-size:16px' }, S.sure.t), h('div', { cls: 'two' }, btn('취소', () => set({ sure: null }), '', { 'data-first': '1', disabled: false }), btn(S.sure.yes, () => { const g = S.sure.go; S.sure = null; g(); paint(); }, 'danger', { disabled: false }))], () => set({ sure: null }));
    if (S.invite) {
      const v = S.invite, close = () => set({ invite: null, msg: null });
      return veil('회원 초대', [h('div', { cls: 'hdr' }, h('h2', {}, '회원 초대와 승인'), txt('닫기', close, { 'data-first': '1' })),
        S.msg && h('p', { cls: S.msg.bad ? 'badbox' : 'warnbox', role: 'status' }, S.msg.t),
        v.err ? [h('p', { cls: 'badbox' }, v.err), btn('다시 불러오기', openInvite)] : !v.pending ? h('p', {}, '불러오는 중…') : [
          h('h3', {}, '초대 코드'), v.code ? h('div', { cls: 'code' }, h('b', { cls: 'num' }, v.code), btn('안내 글 복사', async () => { try { await navigator.clipboard.writeText(inviteText(v.code)); set(tell('복사했습니다. 회원에게 보내 주세요.')); } catch { set(tell(`복사하지 못했습니다. 코드 ${v.code} 를 직접 알려 주세요.`, true)); } })) : btn('초대 코드 만들기', () => inviteDo('code', () => api.makeCode()), 'dark'),
          h('p', { cls: 'g' }, '회원은 앱의 회원가입에서 이 코드를 넣습니다.'),
          h('h3', {}, `승인을 기다리는 회원 ${v.pending.length}명`), !v.pending.length && h('p', { cls: 'g' }, '새로 가입한 회원이 없습니다.'),
          v.pending.map((p) => h('div', { cls: 'wait', key: p.id }, h('p', {}, h('b', {}, p.name), h('span', { cls: 'g' }, [p.position, p.birthdate, p.email].filter(Boolean).join(' · '))),
            btn('승인', () => inviteDo('approve', () => api.approve(p.id, true), `${p.name} 회원을 승인했습니다.`), 'dark'), btn('거절', () => askSure(`${p.name} 회원의 가입 신청을 거절합니다. 신청 정보는 지워지고 되돌릴 수 없습니다.`, '거절', () => inviteDo('approve', () => api.approve(p.id, false), '거절했습니다.')))))]], close);
    }
    if (S.notify) return veil('운동 요청 알림', bellView(), () => set({ notify: null, msg: null }));
    if (S.media) { const e = S.lib.exercises.find((z) => (S.media.id ? z.id === S.media.id : z.name === S.media.n)), close = () => set({ media: null }); return veil(`${S.media.n} 자세`, [h('div', { cls: 'hdr' }, h('h2', {}, S.media.n), txt('닫기', close, { 'data-first': '1' })), e?.how_to && h('p', { style: 'font-size:16px' }, e.how_to), h('a', { cls: 'b', href: `https://www.youtube.com/results?search_query=${encodeURIComponent(e?.video || S.media.n)}`, target: '_blank', rel: 'noopener noreferrer' }, '유튜브에서 영상 찾기')], close); }
    if (S.peek && S.m) {
      const m = S.m, x = calc(), msg = m.messages[0], items = msg?.kind === 'workout' && m.sent ? m.sent.items : [], close = () => set({ peek: false }), rep = (r) => { api.demoReply(S.id, r); reload(); }, a = C.answer(m.rows, today());
      return veil(`${m.name} 회원이 받은 화면`, [h('div', { cls: 'cap' }, `미리보기: ${m.name} 회원의 앱`, txt('닫기', close, { 'data-first': '1' })), h('div', { cls: 'in' }, h('div', {}, h('p', { cls: 'g' }, `${C.kdate(today())} ${C.dow(today())}요일`), h('h2', {}, '오늘')),
        msg && h('section', { cls: 'say' }, h('b', {}, '담당 코치'), h('p', {}, msg.body || '오늘 할 운동을 보냈어요.')), cardAck(m) && a && h('p', {}, `✓ 오늘 아침 답을 코치가 확인했어요. 피로도 ${a.fatigue}`),
        items.length > 0 && h('section', { cls: 'todo' }, h('h3', {}, `오늘 할 운동 ${items.length}개`), items.map((i) => h('p', {}, i.name, h('span', {}, G.say(i.sets, i.kind))))),
        msg && msg.kind !== 'plan_request' && !msg.reply && (api.mode === 'demo' ? [h('div', { cls: 'two' }, btn(items.length ? '다 했어요' : '괜찮아요', () => rep(items.length ? 'done' : 'ok')), btn(items.length ? '아파서 멈췄어요' : '불편한 곳이 있어요', () => rep(items.length ? 'hurt' : 'bad'), 'ghost')), h('p', { cls: 'g' }, '가상 회원이라 여기서 답을 눌러 볼 수 있습니다.')] : h('p', { cls: 'g' }, '회원이 아직 답하지 않았습니다.')),
        msg?.reply && h('p', { role: 'status' }, { done: '다 했다고 답했습니다.', ok: '괜찮다고 답했습니다.', hurt: '아파서 멈췄다고 답했습니다.', bad: '불편한 곳이 있다고 답했습니다.' }[msg.reply]), h('p', { cls: 'ln' }, h('span', { cls: 'g' }, '다음 레슨'), h('b', {}, C.nextLesson(m, today()) === '없음' ? '아직 없음' : C.nextLesson(m, today()))))], close, 'phone');
    }
    return null;
  }

  // ───── 그리기 ─────
  const narrow = () => window.innerWidth < 700 || window.innerHeight < 500; // 휴대폰을 옆으로 눕혀도 휴대폰 배치 (center.css 와 같은 기준)
  let was = {}, homeTop = 0, backTo = null;
  // 비밀번호는 입력칸에만 두고 화면 상태나 저장 공간에 남기지 않는다
  function loginView() {
    const L = S.login, go = async (e) => {
      e.preventDefault(); if (L.busy) return;
      const f = e.target.elements, mail = f.email.value.trim(), pw = f.password.value;
      if (!mail || !pw) return set({ login: { err: '이메일과 비밀번호를 적어 주세요.' } });
      set({ login: { busy: true } });
      try { await api.signIn(mail, pw); } catch (x) { return set({ login: { err: x.message } }); }
      start();
    };
    return h('form', { cls: 'login', key: 'login', onSubmit: go, novalidate: true }, h('h1', {}, 'SH PERFORMANCE LAB'), h('p', {}, '센터 코치 화면'),
      h('label', {}, '이메일', h('input', { name: 'email', type: 'email', autocomplete: 'username', autocapitalize: 'none' })), h('label', {}, '비밀번호', h('input', { name: 'password', type: 'password', autocomplete: 'current-password' })),
      h('p', { cls: 'err', role: 'alert' }, L.err || ''), h('button', { type: 'submit', cls: 'b dark', disabled: !!L.busy }, L.busy ? '확인하는 중…' : '로그인'), h('a', { cls: 'b', href: '?demo' }, '가상 회원으로 연습하기'));
  }
  function paint() {
    if (S.login) return draw(box, loginView());
    if (S.fatal) return draw(box, h('div', { cls: 'boot' }, h('p', {}, S.fatal), btn('다시 열기', () => location.reload(), 'dark'), api.mode === 'live' && btn('로그아웃', () => { wipe(); api.signOut(); })));
    if (!S.me) return;
    const hm = document.querySelector('[data-home]'); if (hm) homeTop = hm.scrollTop;
    const t = today(), home = S.view === 'home', over = overlay(), left = S.home ? S.home.members.filter((m) => C.lessonToday(m, t)) : [], phoneChart = narrow() && !home, active = document.activeElement;
    draw(box,
      api.mode === 'demo' && h('p', { cls: 'demo', role: 'note', key: 'demo' }, '가상 회원 · 저장되지 않음 (연습용)'),
      !phoneChart && h('header', { cls: 'top', key: 'top' }, h('h1', {}, `${C.kdate(t)} ${C.dow(t)}요일`), h('div', { cls: 'nav', role: 'group', 'aria-label': '화면' }, [['home', '홈'], ['detail', '회원 차트']].map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(S.view === k), onClick: () => go(k, k === 'detail' ? S.id || homeList().all.find((y) => y.les)?.m.id || S.home?.members[0]?.id : undefined) }, l))),
        S.me.teams.length > 1 && h('select', { 'aria-label': '센터', value: S.me.team.id, onChange: (e) => { S.me.team = S.me.teams.find((z) => z.id === e.target.value); api.useTeam(S.me.team); Object.assign(S, { card: null, scores: {}, home: null, lib: null, m: null, id: null, drafts: {}, view: 'home' }); paint(); loadHome(); } }, S.me.teams.map((z) => h('option', { value: z.id }, z.name))),
        S.home && h('p', {}, `레슨 ${left.length}`, h('em', {}, `기록 남음 ${left.filter((m) => !m.recorded).length}`)), api.mode === 'live' && h('button', { type: 'button', onClick: () => askSure('로그아웃하면 저장하지 않은 입력은 지워집니다.', '로그아웃', async () => { wipe(); try { await NOTIFY.off(api); } catch { /* 이 기기의 등록만 남는다 */ } api.signOut(); }) }, '로그아웃')),
      h('div', { cls: 'body', key: 'body', inert: !!over }, home ? homeView() : [!narrow() && S.home && listView(), mainView()]), over);
    after(!!over, active);
  }
  function after(over, active) {
    if (over && !was.over) { backTo = active; document.querySelector('[data-first]')?.focus({ preventScroll: true }); } else if (!over && was.over && backTo?.isConnected) backTo.focus({ preventScroll: true });
    if (S.view === 'home' && was.view !== 'home') { const e = document.querySelector('[data-home]'); if (e) e.scrollTop = homeTop; }
    const sg = D()?.sug, key = [S.id, S.open, S.sel, sg?.step, !!S.m].join('|');
    if (S.view === 'detail' && was.key !== key) {
      const sc = document.querySelector('[data-scroll]'), el = document.querySelector('[data-sel="on"]') || document.querySelector('[data-open="on"]') || (was.id === S.id && document.querySelector('[data-sug]'));
      if (sc && was.id !== S.id) sc.scrollTop = 0; else if (sc && el) { const a = el.getBoundingClientRect(), b = sc.getBoundingClientRect(); if (a.top < b.top + 12 || a.height > b.height) sc.scrollTop -= b.top - a.top + 12; else if (a.bottom > b.bottom - 16) sc.scrollTop += a.bottom - b.bottom + 16; }
    }
    was = { over, view: S.view, key, id: S.id };
  }
  window.addEventListener('resize', () => paint());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (S.sure || S.media || S.peek || S.invite || S.notify)) set(S.sure ? { sure: null } : S.notify ? { notify: null, msg: null } : S.invite ? { invite: null, msg: null } : S.media ? { media: null } : { peek: false }); });
  // 홈을 보고 있을 때만 3분마다, 그리고 다시 볼 때 새로 읽는다. 차트에 입력 중일 때는 건드리지 않는다
  const seen = () => document.visibilityState === 'visible' && S.view === 'home' && S.home && !S.busy && !S.sure;
  setInterval(() => { if (seen()) loadHome(true); }, 180000);
  document.addEventListener('visibilitychange', () => { if (seen()) loadHome(true); });

  // 알림을 누르면 열려 있는 화면을 그 회원으로 옮긴다. 저장하거나 입력 창을 열어 둔 중에는 옮기지 않는다 (적던 내용은 남아 있다)
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', (e) => { if (S.me && e.data?.open && !S.busy && !S.sure && !S.invite) go('detail', e.data.open); });

  async function start() {
    try { S.me = await api.init(); } catch (e) { return set(e.code === 'login' ? { login: {} } : { login: null, fatal: /[가-힣]/.test(e.message || '') ? e.message : '화면을 열지 못했습니다. 다시 열어 주세요.' }); }
    S.login = null;
    const id = fromHash(); if (id) { S.view = 'detail'; S.id = id; }
    paint(); await loadHome(); if (id) loadMember(id);
    bellState(); if (api.mode === 'live') NOTIFY.renew(api);
  }
  // 적거나 저장하는 중에는 새 화면으로 바꾸지 않는다 (home-app.js)
  if (window.StriveHomeApp) window.StriveHomeApp.isBusy = () => !!(S.busy || S.sure || S.invite || S.notify || S.media || S.peek || S.login || S.view === 'detail');
  start();
})();
