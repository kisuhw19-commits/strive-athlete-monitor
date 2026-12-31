// HOME "운동 요청": 선수가 앱에서 보낸 요청을 보고, 처방을 만들거나 끝낸다. 휴대폰 알림도 여기서 켠다 (2027-01-01, 소유자)
// 요청이 와도 AI 를 부르지 않는다. 코치가 "AI 처방 만들기"를 누르고, 확인한 뒤 저장해야 선수에게 간다.
// 저장·종료·권한은 서버(supabase/workout-requests.sql)가 확인한다. 요청 글은 코치에게만 보인다. 시험: bun test ./frontend/tests/workout-requests.test.ts
(function (root) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const canSee = (staff) => !staff.readOnly(staff.role()) && !staff.medicalOnly(staff.role());
  function ago(iso, now = Date.now()) {
    const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60000));
    return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`;
  }
  const BELL = { on: '알림 켜짐', off: '알림 켜기', home: '알림 켜기', denied: '알림 꺼짐', no: '알림' };
  function view({ rows, bell, busy, failed }, now) {
    const head = `<div class="wr-head"><h3 id="wrTitle">운동 요청${rows.length ? `<em>${rows.length}</em>` : ''}</h3><button type="button" class="wr-bell" data-wr="bell" data-write>${BELL[bell] || BELL.no}</button></div>`;
    if (failed) return `${head}<p class="wr-none">운동 요청을 불러오지 못했습니다. <button type="button" data-wr="reload">다시 불러오기</button></p>`;
    if (!rows.length) return `${head}<p class="wr-none">기다리는 요청이 없습니다.</p>`;
    return `${head}<ul>${rows.map((r) => `<li><p class="wr-who"><b>${esc(r.name)}</b><small>${ago(r.created_at, now)}</small></p><p class="wr-body">${esc(r.body)}</p>
      <div class="wr-act" data-write><button type="button" class="go" data-wr="ai" data-id="${esc(r.id)}"${busy ? ' disabled' : ''}>AI 처방 만들기</button><button type="button" data-wr="self" data-id="${esc(r.id)}"${busy ? ' disabled' : ''}>직접 만들기</button><button type="button" data-wr="close" data-id="${esc(r.id)}"${busy ? ' disabled' : ''}>운동 없이 끝내기</button></div></li>`).join('')}</ul>`;
  }
  function bellText(st) {
    if (st === 'on') return '이 기기에서 알림을 받고 있습니다.';
    if (st === 'home') return 'iPhone과 iPad는 홈 화면에 저장한 "SH 구단" 아이콘으로 열어야 알림을 켤 수 있습니다. Safari에서 공유 버튼 → "홈 화면에 추가"를 누른 뒤 그 아이콘으로 열어 주세요.';
    if (st === 'denied') return '이 기기의 설정에서 알림이 꺼져 있습니다. 휴대폰 설정 → 알림 → SH 구단에서 "알림 허용"을 켠 뒤 다시 열어 주세요.';
    if (st === 'no') return '이 브라우저에서는 알림을 받을 수 없습니다. 휴대폰을 최신 버전으로 올리거나 Safari, Chrome에서 열어 주세요.';
    return '선수가 앱에서 운동을 요청하면 이 기기로 알려 드립니다. 알림에는 선수 이름만 보이고 요청 내용은 보이지 않습니다.';
  }

  // cfg: rpc(name, body), fn(body) 알림 함수, team() 지금 팀, staff, make(player, body, ai) 처방 창 열기
  function init(cfg) {
    const ST = { rows: [], team: null, bell: 'off', busy: false, failed: false, seq: 0 }, $ = (id) => document.getElementById(id);
    const notify = root.StriveNotify({ sw: './push/notify-sw.js', scope: './push/', app: 'SH 구단' });
    const api = { pushKey: async () => (await cfg.fn({ action: 'key' })).key, savePush: (p) => cfg.rpc('save_coach_push', { p }), deletePush: (endpoint) => cfg.rpc('delete_coach_push', { p_endpoint: endpoint }) };
    const paint = () => { $('wrCard').innerHTML = view(ST); $('wrCard').classList.toggle('has', !!ST.rows.length); };
    async function bell() { try { ST.bell = await notify.state(); } catch { ST.bell = 'no'; } paint(); }
    async function load({ silent } = {}) {
      const team = cfg.team(), seq = ++ST.seq, show = !!team && canSee(cfg.staff);
      if (team !== ST.team) { ST.rows = []; ST.failed = false; ST.team = team; }
      if (!show) { $('wrCard').hidden = true; return; }
      try { const r = await cfg.rpc('get_workout_requests', { p_team_id: team }); if (seq !== ST.seq) return; ST.rows = Array.isArray(r) ? r : []; ST.failed = false; }
      catch (e) { if (seq !== ST.seq) return; console.warn('[workout-requests]', e); if (silent && ST.rows.length) return; ST.failed = true; }
      $('wrCard').hidden = false; paint();
    }
    // ── 알림 창 ──
    const dlg = $('wrBell');
    const paintBell = (msg, bad) => {
      const st = ST.bell, b = (k, t, cls = '') => `<button type="button" class="${cls}" data-bell="${k}"${ST.busy ? ' disabled' : ''}>${t}</button>`;
      dlg.innerHTML = `<h3>운동 요청 알림</h3><p>${bellText(st)}</p>${msg ? `<p class="${bad ? 'bad' : 'ok'}" role="status">${esc(msg)}</p>` : ''}${ST.busy ? '<p role="status">잠시만 기다려 주세요…</p>' : ''}<div class="wr-act">${st === 'on' ? b('test', '시험 알림 받아 보기', 'go') + b('off', '이 기기에서 알림 끄기') : st === 'off' ? b('on', '이 기기에서 알림 켜기', 'go') : ''}${b('x', '닫기')}</div>`;
    };
    async function bellDo(run, done) {
      ST.busy = true; paintBell(); let msg = done, bad = false;
      try { await run(); } catch (e) { bad = true; msg = e.code === 'bad' ? e.message : e.shown || '처리하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'; }
      ST.busy = false; await bell(); paintBell(msg, bad);
    }
    dlg.addEventListener('click', (e) => {
      const k = e.target.closest('[data-bell]')?.dataset.bell; if (e.target === dlg || k === 'x') return dlg.close();
      if (k === 'on') bellDo(() => notify.on(api), '알림을 켰습니다. 시험 알림을 받아 보세요.');
      if (k === 'off') bellDo(() => notify.off(api), '알림을 껐습니다.');
      if (k === 'test') bellDo(() => cfg.fn({ action: 'test' }), '시험 알림을 보냈습니다. 몇 초 안에 와야 합니다.');
    });
    $('wrCard').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-wr]'); if (!b) return; const k = b.dataset.wr, r = ST.rows.find((x) => x.id === b.dataset.id);
      if (k === 'bell') { await bell(); paintBell(); return dlg.showModal(); }
      if (k === 'reload') return load();
      if (!r) return;
      if (k !== 'close') return cfg.make(r.player_id, r.body, k === 'ai');
      if (!root.confirm(`${r.name} 선수의 요청을 운동 없이 끝낼까요?\n선수 앱에는 "코치가 요청을 확인했어요"라고 보입니다.`)) return;
      ST.busy = true; paint();
      try { await cfg.rpc('close_workout_request', { p_id: r.id }); } catch (err) { console.warn('[workout-requests]', err); root.alert('요청을 끝내지 못했습니다. 잠시 뒤 다시 눌러 주세요.'); }
      ST.busy = false; load();
    });
    setInterval(() => { if (document.visibilityState === 'visible' && $('section-team-overview')?.classList.contains('active')) load({ silent: true }); }, 2 * 60 * 1000);
    bell();
    return { load, renew: () => { if (canSee(cfg.staff)) notify.renew(api); } };
  }
  root.StriveRequests = { init, view, ago, canSee, bellText };
})(typeof window !== 'undefined' ? window : globalThis);
