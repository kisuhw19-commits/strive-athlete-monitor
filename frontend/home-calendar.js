// HOME 오른쪽 "이번 달 일정". 날짜를 누르면 그 자리에서 펼쳐진다. 보기만 하고 저장하지 않는다.
// 데이터는 coach-dashboard.html 의 loadHomeWeekly 가 넣어 준다. 시험: bun test ./frontend/tests/home-calendar.test.ts
(function (root) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DOW = ['일', '월', '화', '수', '목', '금', '토'], SIDE = { home: '홈', away: '원정', neutral: '중립' };
  const dowOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const diff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
  // 2026-12 + 1 → 2027-01
  const addMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };
  const monthDays = (ym) => { const [y, m] = ym.split('-').map(Number); return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`); };
  const title = (ym, today) => `${ym.slice(0, 4) === today.slice(0, 4) ? '' : `${ym.slice(0, 4)}년 `}${Number(ym.slice(5))}월 일정`;

  // 그날의 MD. 가까운 경기를 고르는 규칙(rank)은 대시보드의 mdRank 를 그대로 받는다
  function mdOf(iso, matchDates, rank) {
    let off = null;
    for (const d of matchDates) { const o = diff(iso, d); if (off == null || rank(o) < rank(off)) off = o; }
    if (off == null || Math.abs(off) > 7) return null;
    return { off, text: off === 0 ? 'MD' : off < 0 ? `MD${off}` : `MD+${off}`, cls: off === 0 ? 'day' : off < 0 ? 'pre' : 'post' };
  }

  // k: { today, days, rx, personal, typeText, timeText(date, time, row, playerId), log(paths, title), mdMatches, mdRank, onDay, rxTiming, place }
  function dayHtml(iso, k) {
    const day = k.byDate.get(iso) || {}, by = (f) => (a, b) => (String(a[f] || '99')).localeCompare(String(b[f] || '99'));
    const matches = [...(day.matches || [])].sort(by('kickoff_time')), plans = [...(day.plans || [])].sort(by('session_time'));
    const team = plans.filter((p) => !p.player_id), solo = plans.filter((p) => p.player_id), rx = (k.rx || []).filter((w) => k.onDay(w, iso, k.today));
    const heads = (list, id) => new Set(list.map((x) => x[id])).size;
    const name = (p) => p.title || k.typeText(p.session_type || 'training');
    const mName = (m) => `${m.opponent || '상대 미정'}${m.owner_player_id ? ` · ${m.owner_name || m.owner_player_id}` : ''}`;
    const line = (cls, time, text) => `<span class="hc-line ${cls}">${time ? `<time>${esc(time)}</time> ` : ''}${text}</span>`;
    const short = [
      ...matches.map((m) => line('match', k.timeText(iso, m.kickoff_time, m, m.owner_player_id), `<b>경기</b> ${esc(mName(m))}`)),
      ...team.map((p) => line(esc(p.session_type || 'training'), k.timeText(iso, p.session_time, p, null), esc(name(p)))),
    ];
    const extra = [solo.length ? `개별 ${heads(solo, 'player_id')}명` : '', rx.length ? `보강 ${heads(rx, 'player_id')}명` : ''].filter(Boolean).join(' · ');
    if (extra) short.push(`<span class="hc-line hc-extra">${extra}</span>`);
    const none = '<span class="hc-line hc-none">일정 없음</span>';

    const box = (cls, head, subs, more = '') => `<div class="hc-item ${cls}"><b>${head}</b>${subs.filter(Boolean).map((s) => `<span>${esc(s)}</span>`).join('')}${more}</div>`;
    const people = (label, list, id, text) => (list.length ? `<details class="hc-people"><summary>${label} ${heads(list, id)}명</summary><ul>${list.map((x) => `<li><b>${esc(x.player_name || x[id])}</b><span>${esc(text(x))}</span></li>`).join('')}</ul></details>` : '');
    const long = matches.map((m) => box('match', `경기 · ${esc(mName(m))}`, [
      [SIDE[m.home_away], m.kickoff_time ? `킥오프 ${k.timeText(iso, m.kickoff_time, m, m.owner_player_id)}` : '킥오프 시각 미정'].filter(Boolean).join(' · '),
      m.venue && `장소 ${m.venue}`, m.competition, m.result && `결과 ${m.result}`])).join('')
      + team.map((p) => box(esc(p.session_type || 'training'), esc(name(p)), [
        [k.timeText(iso, p.session_time, p, null) || (p.session_type === 'rest' ? '' : '시각 미정'), p.duration_min ? `${p.duration_min}분` : '', p.planned_rpe != null ? `계획 RPE ${p.planned_rpe}` : ''].filter(Boolean).join(' · '),
        k.place?.(p.description) && `장소 ${k.place(p.description)}`,
        p.title && p.session_type !== 'training' && !p.title.includes(k.typeText(p.session_type)) ? k.typeText(p.session_type) : ''], k.log(p.log_paths, name(p)))).join('')
      + people('개별 일정', solo, 'player_id', (p) => [k.timeText(iso, p.session_time, p, p.player_id), name(p)].filter(Boolean).join(' · '))
      + people('보강 처방', rx, 'player_id', (w) => [k.rxTiming(w), w.title].filter(Boolean).join(' · '));

    const md = mdOf(iso, k.matchDates, k.mdRank), dow = dowOf(iso), isToday = iso === k.today, open = k.open === iso;
    return `<li class="hc-day${isToday ? ' today' : iso < k.today ? ' past' : ''}${dow === 1 ? ' week' : ''}" data-day="${iso}">
      <button type="button" class="hc-row" aria-expanded="${open}" aria-controls="hc-${iso}"${isToday ? ' aria-current="date"' : ''}>
        <span class="hc-date"><b>${Number(iso.slice(8))}</b><i class="${dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}">${DOW[dow]}</i></span>
        <span class="hc-lines">${isToday ? '<em>오늘</em>' : ''}${short.join('') || none}</span>
        ${md ? `<span class="hc-md ${md.cls}">${md.text}</span>` : '<span></span>'}<span class="hc-arrow" aria-hidden="true"></span>
      </button>
      <div class="hc-panel" id="hc-${iso}"${open ? '' : ' hidden'}>${long || '<p>등록된 일정이 없습니다.</p>'}</div></li>`;
  }

  function html(k) {
    const byDate = new Map((k.days || []).map((d) => [d.date, d]));
    const matchDates = (k.days || []).filter((d) => k.mdMatches(d.matches, k.personal).length).map((d) => d.date);
    const next = addMonth(k.ym, 1);
    return `<ul>${monthDays(k.ym).map((d) => dayHtml(d, { ...k, byDate, matchDates })).join('')}</ul>
      <button type="button" class="hc-next" data-go="1">${title(next, k.today).replace('일정', '일정 보기')}</button>`;
  }

  // ── 화면 ──
  const S = { team: null, ym: null, today: null, open: null, at: null, shown: null, load: null };
  const $ = (id) => document.getElementById(id);
  const list = () => $('hcList');
  // 목록 맨 위에 보이는 날과 어긋난 정도. 다시 그려도 보던 자리를 지키는 데 쓴다
  function remember() {
    const el = list(); if (!el.clientHeight) return;
    const row = [...el.querySelectorAll('.hc-day')].find((r) => r.offsetTop + r.offsetHeight > el.scrollTop);
    S.at = row ? { day: row.dataset.day, off: el.scrollTop - row.offsetTop } : null;
  }
  const rowOf = (day) => list().querySelector(`[data-day="${day}"]`);
  function toToday() {
    const el = list(), row = rowOf(S.today);
    el.scrollTop = row ? Math.max(0, row.offsetTop - 52) : 0; // 페이지는 움직이지 않게 목록만 옮긴다
    remember();
  }
  function begin(team, today) {
    if (S.team !== team || S.today !== today) Object.assign(S, { team, today, ym: today.slice(0, 7), open: null, at: null });
    if (S.shown !== `${team} ${S.ym}`) message('일정을 불러오는 중…'); // 이전 팀·이전 달이 남지 않게
    head();
    return S.ym;
  }
  function head() { $('hcTitle').textContent = title(S.ym, S.today); }
  function message(text, retry) {
    S.shown = null;
    list().innerHTML = `<p class="hc-msg">${esc(text)}${retry ? '<br><button type="button" data-retry>다시 불러오기</button>' : ''}</p>`;
  }
  function render(k) {
    const el = list(), key = `${S.team} ${S.ym}`, same = S.shown === key, at = S.at, focus = el.contains(document.activeElement) ? document.activeElement.closest('[data-day]')?.dataset.day : null;
    const folds = same ? [...el.querySelectorAll('.hc-panel:not([hidden]) details[open]')].map((d) => d.querySelector('summary').textContent.split(' ')[0]) : [];
    el.innerHTML = html({ ...k, ym: S.ym, today: S.today, open: S.open }) + (k.rxFailed ? '<p class="hc-msg">보강 처방은 불러오지 못했습니다.</p>' : '');
    S.shown = key;
    el.querySelectorAll('.hc-panel:not([hidden]) details').forEach((d) => { d.open = folds.includes(d.querySelector('summary').textContent.split(' ')[0]); });
    const row = at && rowOf(at.day);
    if (row) el.scrollTop = row.offsetTop + at.off;
    else if (S.ym === S.today.slice(0, 7)) toToday();
    else el.scrollTop = 0;
    if (focus) rowOf(focus)?.querySelector('.hc-row').focus({ preventScroll: true });
  }
  function toggle(day) {
    const el = list(), row = rowOf(day), y = row.offsetTop - el.scrollTop, set = (r, on) => { r.querySelector('.hc-row').setAttribute('aria-expanded', on); r.querySelector('.hc-panel').hidden = !on; };
    if (S.open && S.open !== day && rowOf(S.open)) set(rowOf(S.open), false);
    const on = S.open !== day; S.open = on ? day : null; set(row, on);
    el.scrollTop = row.offsetTop - y; // 위의 날이 접혀도 누른 줄은 제자리
    if (on) { const over = row.offsetTop + row.offsetHeight - (el.scrollTop + el.clientHeight); if (over > 0) el.scrollTop += Math.min(over, row.offsetTop - el.scrollTop); }
    remember();
  }
  function go(n) {
    if (!S.team) return;
    const ym = n === 0 ? S.today.slice(0, 7) : addMonth(S.ym, n);
    if (n === 0 && ym === S.ym) { if (S.shown) toToday(); return; }
    Object.assign(S, { ym, open: null, at: null }); head(); S.load();
  }
  function init(load) {
    S.load = load;
    list().addEventListener('scroll', remember, { passive: true });
    $('hcCard').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.go != null) { const end = b.classList.contains('hc-next'); go(Number(b.dataset.go)); if (end) list().focus({ preventScroll: true }); }
      else if (b.dataset.retry != null) load();
      else if (b.classList.contains('hc-row')) toggle(b.closest('[data-day]').dataset.day);
    });
  }
  root.StriveHomeCal = { addMonth, monthDays, title, mdOf, html, init, begin, render, message, month: () => S.ym };
})(typeof window === 'undefined' ? globalThis : window);
