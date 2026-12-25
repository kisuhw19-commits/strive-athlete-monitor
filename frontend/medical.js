// MEDICAL 탭 — 통증 신고 분류, 부상 등록, 복귀 5단계 (명세 §5.5 D-06, D-09)
//
// 상태는 서버 함수 get_medical_board 가 계산하고 여기서는 보여주기만 한다. 단계를 자동으로 올리거나 복귀를 판정하지 않는다.
// 저장 버튼은 서버가 can_manage 를 준 사람(의무 트레이너, 피지컬 코치)에게만 그린다. 진단명과 메모도 그들에게만 온다.
(function (root) {
  'use strict';
  const STAGES = [
    ['treatment', '치료', '통증과 부기 조절. 훈련 없음'],
    ['indoor_rehab', '실내 재활', '실내 근력, 가동성, 유산소'],
    ['field_rehab', '필드 재활', '그라운드에서 개인 러닝, 방향 전환, 볼 훈련'],
    ['partial', '일부 참가', '팀 훈련 일부만 참가'],
    ['full', '전부 참가', '팀 훈련 전부 참가. 경기 출전은 스태프가 결정'],
  ];
  const stageName = (k) => STAGES.find((s) => s[0] === k)?.[1] || '—';
  const SIDES = [['left', '왼쪽'], ['right', '오른쪽'], ['both', '양쪽'], ['none', '해당 없음']];
  const sideName = (k) => ({ left: '왼쪽', right: '오른쪽', both: '양쪽' }[k] || '');
  const AREAS = ['머리', '목', '어깨', '팔·손', '가슴·갈비', '허리', '엉덩이', '사타구니', '허벅지 앞', '햄스트링', '무릎', '종아리', '발목', '발', '기타'];
  const DECISION = { fit: '훈련 가능', watch: '지켜보기', injury: '부상 등록' };
  const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  const nth = (from, today) => Math.max(1, gap(from, today) + 1);
  const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const where = (i) => [sideName(i.side), i.area].filter(Boolean).join(' ');

  // 한 선수는 네 칸 중 한 곳에만 센다. 재활 중이면 다른 부위 신고가 있어도 단계로 센다 (신고는 목록에 따로 나온다)
  function bucket(p) {
    const s = p.injuries?.[0]?.stage;
    if (s === 'partial') return 'partial';
    if (s && s !== 'full') return 'rehab';
    if (p.pending) return 'pending';
    return 'fit';
  }
  function summary(players) {
    const c = { total: players.length, fit: 0, partial: 0, rehab: 0, pending: 0, watch: 0, reports: 0 };
    for (const p of players) { c[bucket(p)]++; if (bucket(p) === 'fit' && p.watch) c.watch++; if (p.pending) c.reports++; }
    return c;
  }
  function returnText(i, today) {
    if (!i.expected_return) return '예상 복귀일 미정';
    const left = gap(today, i.expected_return);
    return `예상 복귀 ${md(i.expected_return)}${left > 0 ? ` (${left}일 뒤)` : left === 0 ? ' (오늘)' : ' · 예상일 지남'}`;
  }
  const lists = (players) => ({
    pending: players.filter((p) => p.pending).sort((a, b) => (a.pending.reported_at < b.pending.reported_at ? -1 : 1)),
    watch: players.filter((p) => p.watch).sort((a, b) => (a.watch.since < b.watch.since ? -1 : 1)),
    // 치료에 가까운 단계부터, 같으면 오래된 순
    injured: players.flatMap((p) => (p.injuries || []).map((i) => ({ p, i }))).sort((a, b) => a.i.rank - b.i.rank || (a.i.occurred_on < b.i.occurred_on ? -1 : 1)),
  });

  root.StriveMedical = { STAGES, AREAS, bucket, summary, returnText, lists, nth };
  if (typeof document === 'undefined') return;

  // ───── 화면 ─────
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ST = { seq: 0, team: null, data: null };
  const when = (iso) => new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  const who = (x) => [x.by_name, root.StriveStaff?.name(x.by_role)].filter(Boolean).join(' · ');
  const areasText = (a) => (a && a.length ? a.join(', ') : '부위 미입력');

  async function rpc(name, body) {
    const res = await fetch(`${root.STRIVE_SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { apikey: root.STRIVE_SUPABASE_ANON_KEY, Authorization: `Bearer ${root.STRIVE_USER_JWT}`, 'Content-Type': 'application/json' },
    });
    const j = await res.json().catch(() => null);
    if (res.status === 401) throw new Error('로그인이 만료됐습니다. 화면을 새로고침해 주세요.');
    if (!res.ok || !j || j.ok === false) throw new Error(j?.message || `서버 응답 오류 (HTTP ${res.status})`);
    return j;
  }
  const teamNow = () => { const t = root.STRIVE_CURRENT_CONTEXT?.teamId; return t ? (/^personal/.test(t) ? 'personal' : t) : null; };

  async function load(opt = {}) {
    const el = document.getElementById('mdRoot'), team = teamNow();
    if (!el || !team || !root.STRIVE_USER_JWT) return;
    const seq = ++ST.seq;
    if (team !== ST.team || !ST.data) { ST.team = team; ST.data = null; el.innerHTML = '<div class="md-empty">불러오는 중…</div>'; }
    try {
      const d = await rpc('get_medical_board', { p_team_id: team });
      if (seq !== ST.seq) return;
      ST.data = d; render();
    } catch (e) {
      if (seq !== ST.seq || (opt.silent && ST.data)) return;
      el.innerHTML = `<div class="md-empty">❌ 부상 기록을 불러오지 못했습니다 (${esc(e.message)})<br/><button type="button" class="md-btn" data-act="reload">다시 시도</button></div>`;
    }
  }

  function stageBar(stage) {
    const at = STAGES.findIndex((s) => s[0] === stage);
    return `<ol class="md-bar" aria-label="복귀 단계: ${stageName(stage)}">${STAGES.map(([, name], n) => `<li class="${n < at ? 'done' : n === at ? 'now' : ''}"${n === at ? ' aria-current="step"' : ''}><i></i><span>${name}</span></li>`).join('')}</ol>`;
  }
  const nameOf = (p) => `<b class="md-name">${esc(p.display_name)}</b>${p.jersey ? `<small>#${esc(p.jersey)}</small>` : ''}`;

  function render() {
    const el = document.getElementById('mdRoot'), d = ST.data, c = summary(d.players), l = lists(d.players), edit = d.can_manage;
    const tile = (k, label, n, sub) => `<div class="md-tile ${k}"><span>${label}</span><b>${n}</b><small>${sub || '&nbsp;'}</small></div>`;
    const btn = (act, label, id, cls = '') => `<button type="button" class="md-btn ${cls}" data-write data-act="${act}" data-id="${esc(id)}">${label}</button>`;
    el.innerHTML = `
      <div class="md-head"><h2>부상 관리 <small>${d.players.length}명</small></h2>
        <div><button type="button" class="md-btn" data-act="reload">새로고침</button>${edit ? btn('new', '+ 부상 등록', '', 'go') : ''}</div></div>
      <div class="md-tiles">
        ${tile('fit', '팀 훈련 가능', c.fit, c.watch ? `지켜보기 ${c.watch}명 포함` : '')}
        ${tile('partial', '일부 참가', c.partial)}
        ${tile('rehab', '재활·치료', c.rehab)}
        ${tile('pending', '분류 필요', c.pending, c.reports > c.pending ? `재활 중 새 신고 ${c.reports - c.pending}명` : '')}
      </div>
      ${l.pending.length ? `<section class="md-card"><h3>새 통증 신고 <em>${l.pending.length}명</em></h3>
        <p>분류하기 전까지 자동 처방은 회복으로 유지됩니다.</p>
        ${l.pending.map((p) => `<div class="md-row warn"><div class="md-main">${nameOf(p)}
          <span class="md-line">${esc(areasText(p.pending.areas))}</span>
          ${p.pending.detail ? `<q>${esc(p.pending.detail)}</q>` : ''}
          <span class="md-sub">${when(p.pending.reported_at)} 신고${p.pending.since < p.pending.date ? ` · ${md(p.pending.since)}부터 ${nth(p.pending.since, d.today)}일째` : ''}${p.pending.watched?.length ? ` · 지켜보던 부위: ${esc(p.pending.watched.join(', '))}` : ''}</span></div>
          ${edit ? `<div class="md-acts">${btn('fit', '훈련 가능', p.player_id)}${btn('watch', '지켜보기', p.player_id)}${btn('report', '부상 등록', p.player_id, 'red')}</div>` : ''}</div>`).join('')}</section>` : ''}
      ${l.watch.length ? `<section class="md-card"><h3>지켜보는 중 <em>${l.watch.length}명</em></h3>
        ${l.watch.map((p) => `<div class="md-row"><div class="md-main">${nameOf(p)}<span class="md-line">${esc(areasText(p.watch.areas))}</span>
          <span class="md-sub">${md(p.watch.since)} 신고 · ${nth(p.watch.since, d.today)}일째${who(p.watch) ? ` · ${esc(who(p.watch))}` : ''}</span></div>
          ${edit ? `<div class="md-acts">${btn('fit', '훈련 가능', p.player_id)}${btn('report', '부상 등록', p.player_id, 'red')}</div>` : ''}</div>`).join('')}</section>` : ''}
      <section class="md-card"><h3>복귀 진행 중 <em>${l.injured.length}건</em></h3>
        ${l.injured.length ? l.injured.map(({ p, i }) => `<button type="button" class="md-row md-inj" data-act="open" data-id="${esc(p.player_id)}"><div class="md-main">${nameOf(p)}
          <span class="md-line">${esc(where(i))}</span><span class="md-sub">${nth(i.occurred_on, d.today)}일째 · ${esc(returnText(i, d.today))}</span>
          ${p.same_area && i.stage !== 'full' && p.same_area.areas.includes(i.area) ? `<span class="md-sub warn">${md(p.same_area.date)} 같은 부위 통증 신고${p.same_area.detail ? `: ${esc(p.same_area.detail)}` : ''}</span>` : ''}</div>${stageBar(i.stage)}</button>`).join('')
          : '<div class="md-empty">재활 중인 선수가 없습니다.</div>'}</section>
      <details class="md-card md-help"><summary>단계 설명</summary><dl>${STAGES.map(([, n, t]) => `<dt>${n}</dt><dd>${t}</dd>`).join('')}</dl></details>
      <details class="md-card md-help"${ST.histOpen ? ' open' : ''} id="mdHist"><summary>선수별 부상 이력</summary><div class="md-chips">${d.players.map((p) => `<button type="button" class="md-btn" data-act="open" data-id="${esc(p.player_id)}">${esc(p.display_name)}</button>`).join('')}</div></details>
      <p class="md-foot">${edit ? '진단명과 의무 메모는 의무 트레이너와 피지컬 코치에게만 보입니다.' : '진단과 메모는 의무 트레이너와 피지컬 코치만 볼 수 있습니다.'} 단계는 스태프가 직접 바꾸며, 프로그램이 복귀를 판정하지 않습니다.</p>`;
    el.querySelector('#mdHist').addEventListener('toggle', (e) => { ST.histOpen = e.target.open; });
  }

  // HOME: 분류 필요 / 재활 중 인원만. 누르면 MEDICAL 로
  async function loadHome() {
    const card = document.getElementById('injuryCard'), team = teamNow();
    if (!card || !team || !root.STRIVE_USER_JWT) return;
    try {
      const d = await rpc('get_medical_board', { p_team_id: team });
      if (team !== teamNow()) return;
      const c = summary(d.players), re = c.partial + c.rehab;
      card.hidden = !(c.reports || re || c.watch);
      card.innerHTML = `<b>🩹 부상</b><span class="${c.reports ? 'warn' : ''}">분류 필요 <b>${c.reports}명</b></span><span>재활 중 <b>${re}명</b></span>${c.watch ? `<span>지켜보기 <b>${c.watch}명</b></span>` : ''}<i>MEDICAL에서 보기 →</i>`;
    } catch (e) { card.hidden = true; console.warn('[medical home]', e.message); }
  }

  // ───── 창 ─────
  function dialog(html, cls = '') {
    const dlg = document.createElement('dialog');
    dlg.className = `mc-dlg md-dlg ${cls}`; dlg.innerHTML = html;
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dlg.close(); });
    document.body.appendChild(dlg); dlg.showModal();
    return dlg;
  }
  // 저장: 버튼을 잠그고, 실패하면 창에 이유를 남긴다. 성공하면 true
  async function save(dlg, b, name, body) {
    const err = dlg.querySelector('.mc-err'), text = b.textContent;
    if (b.disabled) return false;
    b.disabled = true; b.textContent = '저장 중…'; err.textContent = '';
    try { await rpc(name, body); load({ silent: true }); return true; }
    catch (e) { err.textContent = e.message; err.scrollIntoView({ block: 'nearest' }); return false; }
    finally { b.disabled = false; b.textContent = text; }
  }
  const pick = (name, opts, cur, cls = '') => `<div class="md-pick ${cls}" role="radiogroup">${opts.map(([v, label]) => `<label><input type="radio" name="${name}" value="${esc(v)}"${v === cur ? ' checked' : ''}/><span>${esc(label)}</span></label>`).join('')}</div>`;

  // 부상 등록. src = 통증 신고나 지켜보던 통증에서 온 경우
  function openRegister(player) {
    const d = ST.data, src = player && (player.pending || player.watch), areas = src?.areas || [];
    const known = areas.filter((a) => AREAS.includes(a));
    const dlg = dialog(`<form method="dialog"><h3>부상 등록 ${player ? `<small>${esc(player.display_name)}</small>` : ''}</h3>
      ${player ? `<div class="md-src"><b>${esc(areasText(areas))}</b>${src.detail ? `<q>${esc(src.detail)}</q>` : ''}</div>` : `<label>선수<select name="player"><option value="">선택</option>${d.players.map((p) => `<option value="${esc(p.player_id)}">${esc(p.display_name)}</option>`).join('')}</select></label>`}
      <fieldset><legend>부위</legend>${pick('area', AREAS.map((a) => [a, a]), known.length === 1 ? known[0] : '')}</fieldset>
      ${areas.length > 1 ? '<p class="mc-hint">신고한 부위가 여러 곳입니다. 하나를 등록하면 이 신고는 정리됩니다. 따로 관리할 부위는 "+ 부상 등록"으로 더 넣어 주세요.</p>' : ''}
      <fieldset><legend>좌우</legend>${pick('side', SIDES, '')}</fieldset>
      <label>다친 날<input type="date" name="occurred" max="${d.today}" value="${src?.since || d.today}" required /></label>
      <fieldset><legend>지금 단계</legend>${pick('stage', STAGES, 'treatment', 'col')}</fieldset>
      <label>예상 복귀일 (선택)<input type="date" name="expected" /></label>
      <label>진단명 (선택, 의무 트레이너와 피지컬 코치만 봄)<input type="text" name="diagnosis" maxlength="500" autocomplete="off" /></label>
      <label>의무 메모 (선택, 의무 트레이너와 피지컬 코치만 봄)<textarea name="note" rows="2" maxlength="2000"></textarea></label>
      <p class="mc-err" role="alert"></p>
      <div class="mc-btns"><button type="button" data-close>취소</button><button type="submit" class="save" data-write>등록</button></div></form>`);
    const f = dlg.querySelector('form');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f)), id = player?.player_id || v.player;
      const miss = !id ? '선수를' : !v.area ? '부위를' : !v.side ? '좌우를' : !v.occurred ? '다친 날을' : null;
      if (miss) { dlg.querySelector('.mc-err').textContent = `${miss} 골라 주세요`; return; }
      if (await save(dlg, f.querySelector('.save'), 'medical_open_injury', {
        p_player_id: id, p_area: v.area, p_side: v.side, p_occurred_on: v.occurred, p_stage: v.stage, p_expected_return: v.expected || null,
        p_diagnosis: v.diagnosis || null, p_note: v.note || null, p_from_report: !!src, p_seen: player?.pending?.reported_at || null,
      })) dlg.close();
    });
  }

  const logLine = (x) => `<li><time>${md(x.on)}</time><span>${x.kind === 'stage' ? `<b>${stageName(x.stage)}</b>` : x.kind === 'close' ? '<b>복귀 완료</b>' : `예상 복귀일 ${x.expected_return ? md(x.expected_return) : '미정'}`}</span><small>${esc(who(x))}${who(x) ? ' · ' : ''}${when(x.at)} 입력</small></li>`;

  // 선수 상세: 단계 변경, 예상 복귀일, 진단명·메모, 이력
  async function openPlayer(id, dlg) {
    const p = ST.data.players.find((x) => x.player_id === id);
    if (!p) return;
    dlg = dlg || dialog(`<div class="md-dhead"><h3>${esc(p.display_name)} <small>부상 기록</small></h3><button type="button" data-close aria-label="닫기">✕</button></div><div class="md-body"><div class="md-empty">불러오는 중…</div></div><p class="mc-err" role="alert"></p>`, 'wide');
    const body = dlg.querySelector('.md-body');
    let d;
    try { d = await rpc('get_player_medical', { p_player_id: id }); }
    catch (e) { body.innerHTML = `<div class="md-empty">❌ ${esc(e.message)}</div>`; return; }
    const edit = d.can_manage, open = d.injuries.filter((i) => !i.closed_on), past = d.injuries.filter((i) => i.closed_on);
    const priv = (i) => (edit ? `<div class="md-priv"><h5>진단명 · 의무 메모 <small>의무 트레이너와 피지컬 코치만 봅니다</small></h5>
        <form data-f="diagnosis" data-id="${i.id}"><label>진단명<input type="text" name="text" maxlength="500" autocomplete="off" value="${esc(i.diagnosis?.text || '')}" /></label><button type="submit" data-write>저장</button></form>
        ${i.diagnosis ? `<small>${esc(who(i.diagnosis))} · ${when(i.diagnosis.at)}</small>` : ''}
        <form data-f="note" data-id="${i.id}"><label>메모 추가<textarea name="text" rows="2" maxlength="2000"></textarea></label><button type="submit" data-write>추가</button></form>
        ${i.notes.length ? `<ul class="md-notes">${i.notes.map((n) => `<li><p>${esc(n.text)}</p><small>${esc(who(n))}${who(n) ? ' · ' : ''}${when(n.at)}</small></li>`).join('')}</ul>` : ''}</div>` : '');
    body.innerHTML = `${open.length ? open.map((i) => `<section class="md-one"><h4>${esc(where(i))} <small>${md(i.occurred_on)} 부상 · ${nth(i.occurred_on, d.today)}일째</small></h4>${stageBar(i.stage)}
        ${edit ? `<form data-f="stage" data-id="${i.id}"><fieldset><legend>단계 바꾸기</legend>${pick(`stage`, STAGES, i.stage)}</fieldset>
            <label>바뀐 날<input type="date" name="on" value="${d.today}" min="${i.occurred_on}" max="${d.today}" required /></label><button type="submit" data-write>단계 저장</button></form>
          <form data-f="expected" data-id="${i.id}"><label>예상 복귀일 (비우면 미정)<input type="date" name="date" value="${i.expected_return || ''}" min="${i.occurred_on}" /></label><button type="submit" data-write>저장</button></form>` : `<p class="md-sub">${esc(returnText(i, d.today))}</p>`}
        ${priv(i)}
        <details class="md-log"><summary>단계 이력 ${i.log.length}건</summary><ul>${i.log.map(logLine).join('')}</ul></details>
        ${edit ? `<div class="md-end">${i.stage === 'full' ? `<button type="button" class="save" data-write data-act2="close" data-id="${i.id}">복귀 완료</button>` : ''}<button type="button" class="md-link" data-write data-act2="void" data-id="${i.id}">잘못 등록했어요</button></div>` : ''}</section>`).join('') : '<div class="md-empty">지금 관리 중인 부상이 없습니다.</div>'}
      <h4 class="md-h">지난 부상 ${past.length}건</h4>
      ${past.map((i) => `<details class="md-log"><summary>${esc(where(i))} · ${md(i.occurred_on)} ~ ${md(i.closed_on)} (${nth(i.occurred_on, i.closed_on)}일)</summary>${priv(i)}<ul>${i.log.map(logLine).join('')}</ul></details>`).join('') || '<p class="md-sub">기록이 없습니다.</p>'}
      ${d.reviews.length ? `<details class="md-log"><summary>통증 신고 분류 ${d.reviews.length}건</summary><ul>${d.reviews.map((r) => `<li><time>${r.since ? md(r.since) : ''}</time><span>${esc(areasText(r.areas))} → <b>${DECISION[r.decision]}</b></span><small>${esc(who(r))}${who(r) ? ' · ' : ''}${when(r.at)}</small></li>`).join('')}</ul></details>` : ''}`;
    body.onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, k = f.dataset.f, v = Object.fromEntries(new FormData(f)), arg = { p_injury_id: f.dataset.id };
      if (k === 'stage') Object.assign(arg, { p_stage: v.stage, p_on: v.on });
      else if (k === 'expected') Object.assign(arg, { p_set_expected: true, p_expected_return: v.date || null });
      else if (!v.text.trim()) { dlg.querySelector('.mc-err').textContent = '내용을 적어 주세요'; return; }
      else arg[k === 'note' ? 'p_note' : 'p_diagnosis'] = v.text;
      if (await save(dlg, f.querySelector('[type=submit]'), 'medical_update_injury', arg)) openPlayer(id, dlg);
    };
    body.onclick = async (e) => {
      const b = e.target.closest('[data-act2]');
      if (!b) return;
      const isVoid = b.dataset.act2 === 'void';
      if (!confirm(isVoid ? `${p.display_name} 선수의 이 부상 등록을 취소할까요?\n\n기록과 이력에서 사라지고, 통증 신고에서 등록했다면 "분류 필요"로 돌아갑니다.` : `${p.display_name} 선수의 복귀를 완료할까요?\n\n지난 부상으로 옮기고 "복귀 확인 중" 표시를 없앱니다. 경기 출전은 스태프가 결정합니다.`)) return;
      if (await save(dlg, b, 'medical_close_injury', { p_injury_id: b.dataset.id, p_void: isVoid })) openPlayer(id, dlg);
    };
  }

  // 훈련 가능 / 지켜보기
  function openReview(p, decision) {
    const src = p.pending || p.watch;
    const dlg = dialog(`<form method="dialog"><h3>${DECISION[decision]} <small>${esc(p.display_name)}</small></h3>
      <div class="md-src"><b>${esc(areasText(src.areas))}</b>${src.detail ? `<q>${esc(src.detail)}</q>` : ''}</div>
      <p>${decision === 'fit' ? '확인했고 문제가 없습니다. 이 신고를 끝내고 처방이 평소 규칙으로 돌아갑니다.' : '훈련은 하되 상태를 계속 확인합니다. 처방은 평소 규칙으로 돌아가고 "지켜보는 중"으로 남습니다. 선수가 통증을 다시 신고하면 분류를 다시 묻습니다.'}</p>
      <p class="mc-err" role="alert"></p>
      <div class="mc-btns"><button type="button" data-close>취소</button><button type="submit" class="save" data-write>${DECISION[decision]}</button></div></form>`);
    dlg.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (await save(dlg, dlg.querySelector('.save'), 'medical_review_pain', { p_player_id: p.player_id, p_decision: decision, p_seen: p.pending?.reported_at || null })) dlg.close();
    });
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('#injuryCard')) { document.querySelector('.main-nav .tab[data-section="medical"]')?.click(); return; }
    const b = e.target.closest('#mdRoot [data-act]');
    if (!b) return;
    const act = b.dataset.act, p = ST.data?.players.find((x) => x.player_id === b.dataset.id);
    if (act === 'reload') load();
    else if (act === 'new') openRegister(null);
    else if (act === 'report' && p) openRegister(p);
    else if (act === 'open') openPlayer(b.dataset.id);
    else if ((act === 'fit' || act === 'watch') && p) openReview(p, act);
  });
  const visible = () => document.visibilityState === 'visible' && document.getElementById('section-medical')?.classList.contains('active');
  setInterval(() => { if (visible() && ST.data) load({ silent: true }); }, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (visible() && ST.data) load({ silent: true }); });
  Object.assign(root.StriveMedical, { load, loadHome });
})(typeof window === 'undefined' ? globalThis : window);
