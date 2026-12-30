// TRAINING "주간 일정 넣기": 한 주(월~일)의 일정을 유형·시작·내용·장소로 적어 한 번에 저장한다.
// 이미 저장된 일정은 보여주기만 하고 고치지 않는다. 저장은 하루·선수마다 1줄(sched-range.js 와 같은 방식).
// 시험: bun test ./frontend/tests/week-entry.test.ts
(function (root) {
  const TYPES = [['training', '훈련'], ['technical', '기술'], ['gym', '보강 (팀)'], ['recovery', '회복'], ['match_prep', '경기 준비'], ['match', '경기'], ['other', '기타'], ['rest', '휴식']];
  const NAME = { ...Object.fromEntries(TYPES), gym: '보강', boost: '개별 보강' };
  const SIDE = [['home', '홈'], ['away', '원정'], ['neutral', '중립']];
  const DOW = ['월', '화', '수', '목', '금', '토', '일'], MAX = 500;
  const add = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const week = (a) => [0, 1, 2, 3, 4, 5, 6].map((i) => add(a, i));
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const sort = (l) => [...l].sort((a, b) => (a.d + (a.time || '99')).localeCompare(b.d + (b.time || '99')));
  const ownersOf = (mode, ids) => (mode === 'all' ? [null] : [...ids]);
  // 휴식으로 채울 수 있는 빈 날: 적은 것도, 팀이나 그 선수에게 이미 저장된 것도 없는 날
  const emptyDays = ({ anchor, lines, old, mode, ids }) => week(anchor).filter((d) => !lines.some((s) => s.d === d) && !old.some((o) => o.d === d && (o.who == null || (mode !== 'all' && ids.includes(o.who)))));

  // 저장을 막을 이유. 없으면 null. old: 저장된 일정 { d, type, who }
  function problem(q) {
    const { anchor, mode, ids, old, fillRest } = q, lines = q.lines.filter((s) => week(anchor).includes(s.d));
    if (mode !== 'all' && !ids.length) return '선수를 선택해 주세요.';
    const m = sort(lines).find((s) => s.type === 'match' && !s.title.trim());
    if (m) return `${md(m.d)} 경기의 상대 팀을 적어 주세요.`;
    const who = ownersOf(mode, ids);
    for (const d of week(anchor)) {
      const mine = lines.filter((s) => s.d === d); if (!mine.length) continue;
      const rests = mine.filter((s) => s.type === 'rest').length, had = old.filter((o) => o.d === d && who.includes(o.who ?? null));
      if (rests > 1 || (rests && (mine.length > rests || had.length)) || had.some((o) => o.type === 'rest')) return `${md(d)}에 휴식과 다른 일정이 함께 있습니다.`;
    }
    const n = (lines.length + (fillRest ? emptyDays({ ...q, lines }).length : 0)) * who.length;
    if (!n) return '넣을 일정을 추가해 주세요.';
    return n > MAX ? `한 번에 ${MAX}건까지 넣을 수 있습니다. (지금 ${n}건)` : null;
  }
  const all = (q) => { const lines = q.lines.filter((s) => week(q.anchor).includes(s.d)); return sort([...lines, ...(q.fillRest ? emptyDays({ ...q, lines }).map((d) => ({ d, type: 'rest', time: '', title: '', place: '' })) : [])]); };
  function summary(q, people) {
    const l = all(q), n = (f) => l.filter((s) => f(s.type)).length, g = n((t) => t === 'match'), o = n((t) => t === 'other'), r = n((t) => t === 'rest'), t = l.length - g - o - r;
    return [t && `훈련 ${t}`, g && `경기 ${g}`, o && `기타 ${o}`, r && `휴식 ${r}`, people].filter(Boolean).join(' · ') + ` → ${l.length * ownersOf(q.mode, q.ids).length}건 저장`;
  }
  // 저장할 줄. id 를 화면에서 먼저 만들어 두어야 실패하거나 취소할 때 그 줄만 지울 수 있다.
  // 한 주를 한 묶음으로 만들지 않는다: 여러 명에게 넣은 같은 줄끼리만 묶는다 ("묶음 전체" 수정이 다른 요일을 덮어쓰지 않게)
  function rows(q, { team, tz, toLocal, uuid, withPlace }) {
    const matches = [], plans = [], who = ownersOf(q.mode, q.ids);
    for (const s of all(q)) {
      const loc = s.time ? toLocal(s.d, s.time) : { date: s.d, time: null }, group_id = who.length > 1 ? uuid() : null, title = s.title.trim(), place = s.place.trim();
      for (const id of who) {
        const base = { id: uuid(), team_id: team, group_id, timezone: tz };
        if (s.type === 'match') matches.push({ ...base, owner_player_id: id, match_date: loc.date, kickoff_time: loc.time, opponent: title, home_away: s.ha || 'home', venue: place || null });
        else plans.push({ ...base, player_id: id, plan_date: loc.date, session_time: loc.time, session_type: s.type, title: title || NAME[s.type], description: withPlace('', place) || null });
      }
    }
    return { matches, plans };
  }
  // 지난주 팀 일정을 요일(dow)이나 MD(md)에 맞춰 옮긴다. 경기는 빼고, 이번 주 경기 날과 이미 일정이 있는 날은 건너뛴다
  function copy({ by, anchor, last, matchDays, busyDays, mdOf }) {
    const src = last.filter((s) => s.type !== 'match'), before = week(add(anchor, -7)), lines = [], missed = [], kept = [];
    if (!src.length) return { lines, missed, kept, none: true };
    for (const d of week(anchor)) {
      if (matchDays.includes(d)) continue;
      if (busyDays.includes(d)) { kept.push(d); continue; }
      const want = mdOf(d), from = by === 'md' ? want && before.find((x) => mdOf(x) === want) : add(d, -7), got = src.filter((s) => s.d === from);
      if (!got.length) { missed.push(d); continue; }
      for (const s of got) lines.push({ d, type: s.type === 'boost' ? 'gym' : s.type, time: s.time || '', title: s.title || '', place: s.place || '' });
    }
    return { lines, missed, kept, none: false };
  }

  // ── 화면 ──
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const $ = (id) => document.getElementById(id);
  // h: 대시보드가 넣어 주는 함수들 (coach-dashboard.html 의 StriveWeek.init)
  let h, S = null, seq = 0, key = 0;
  const inWeek = () => S.lines.filter((s) => week(S.anchor).includes(s.d));
  const query = () => ({ anchor: S.anchor, lines: S.lines, old: S.old, mode: S.mode, ids: [...S.ids], fillRest: $('weRest').checked });
  const tzNow = () => { const z = new Set(ownersOf(S.mode, S.ids).map((id) => h.tzOf(id))); return { tz: z.size === 1 ? [...z][0] : h.seoul, mixed: z.size > 1 }; };
  const matchDays = () => [...new Set([...S.old.filter((o) => o.type === 'match' && (h.personal() || o.who == null)).map((o) => o.d), ...(S.mode === 'all' || h.personal() ? S.lines.filter((s) => s.type === 'match').map((s) => s.d) : [])])];
  const mdOf = (d) => root.StriveHomeCal.mdOf(d, matchDays(), h.mdRank);
  const people = () => (S.mode === 'all' ? h.allLabel() : S.mode === 'one' ? h.nameOf([...S.ids][0]) : `선수 ${S.ids.size}명`);

  function lineHtml(s) {
    const l = `${md(s.d)} ${NAME[s.type]}`, input = (k, type, label, more = '') => `<input class="we-${k}" data-k="${k}" type="${type}" value="${esc(s[k])}" aria-label="${esc(l)} ${label}" ${more}>`;
    const pick = (k, list, label) => `<select class="we-${k}" data-k="${k}" aria-label="${esc(l)} ${label}">${list.map(([v, t]) => `<option value="${v}"${v === s[k] ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    const body = s.type === 'rest' ? '<span class="we-off">하루 쉽니다</span>'
      : input('time', 'time', '시작 시간') + (s.type === 'match' ? `<span class="we-vs">${pick('ha', SIDE, '홈 원정')}${input('title', 'text', '상대 팀', 'placeholder="상대 팀 (필수)" maxlength="80"')}</span>`
        : input('title', 'text', '내용', `placeholder="${s.type === 'other' ? '예: 이동, 미팅, 식사' : '예: SSG 4v4, 하체 근력'}" maxlength="80"`))
        + input('place', 'text', '장소', 'placeholder="장소" list="wePlaces" maxlength="80"');
    return `<div class="we-line ${s.type}" data-key="${s.key}">${pick('type', TYPES, '유형')}${body}<button type="button" class="we-del" data-del aria-label="${esc(l)} 지우기">✕</button></div>`;
  }
  const mdTag = (d) => { const m = mdOf(d); return m ? `<span class="wk-md-tag md-${m.cls}">${m.text}</span>` : ''; };
  function paint() {
    $('weTitle').textContent = `${md(S.anchor)} (월) ~ ${md(add(S.anchor, 6))} (일)`;
    $('weDays').innerHTML = week(S.anchor).map((d, i) => {
      const old = sort(S.old.filter((o) => o.d === d)), mine = sort(S.lines.filter((s) => s.d === d));
      return `<section class="we-day" data-d="${d}"><header><b class="${i === 5 ? 'sat' : i === 6 ? 'sun' : ''}">${md(d)} ${DOW[i]}</b><span class="we-md">${mdTag(d)}</span></header><div class="we-list">
        ${old.map((o) => `<div class="we-old ${esc(o.type)}">${esc([o.show, NAME[o.type] || '훈련', o.type === 'match' ? `${o.title || '상대 미정'}` : o.title === NAME[o.type] ? '' : o.title, o.place].filter(Boolean).join(' · '))} <small>저장된 일정${o.who == null ? '' : ` · ${esc(o.whoName)}`}</small></div>`).join('')}
        ${mine.map(lineHtml).join('')}<button type="button" class="we-add" data-add>+ ${old.length || mine.length ? '하나 더 추가' : '일정 추가'}</button></div></section>`;
    }).join('');
    $('wePlaces').innerHTML = [...new Set([...S.old, ...S.lines].map((s) => s.place).filter(Boolean))].map((p) => `<option value="${esc(p)}">`).join('');
    foot();
  }
  const paintMd = () => document.querySelectorAll('#weDays .we-day').forEach((el) => { el.querySelector('.we-md').innerHTML = mdTag(el.dataset.d); });
  function foot(note) {
    const q = query(), bad = S.ready ? problem(q) : S.failed ? '저장된 일정을 불러오지 못했습니다.' : '저장된 일정을 불러오는 중…', t = tzNow(), timed = inWeek().some((s) => s.time);
    if (note !== undefined) S.note = note;
    $('weSum').textContent = bad || summary(q, people()); $('weSum').classList.toggle('bad', !!bad && S.ready);
    $('weNote').textContent = [S.note, !timed ? '' : t.mixed ? '활동 지역이 다른 선수가 섞여 있어 한국 시각으로 저장합니다.' : t.tz !== h.seoul ? `한국 시각으로 적어 주세요. ${h.tzLabel(t.tz)} 시각으로 바꿔 저장합니다.` : '',
      S.mode === 'all' || h.personal() ? '' : '제목과 장소는 같은 팀 선수도 볼 수 있습니다. 병원·부상 내용은 적지 마세요.'].filter(Boolean).join('\n');
    $('weSave').disabled = !!bad || S.busy; $('weUndo').hidden = !S.last; $('weUndo').disabled = S.busy; $('weRetry').hidden = !S.failed;
    $('weClear').disabled = S.busy || !inWeek().length;
    document.querySelectorAll('#weModal :is(.we-tools,.we-nav,#weDays) :is(button,input,select)').forEach((x) => { x.disabled = S.busy; });
    if (!S.busy) document.querySelectorAll('#weCopy button').forEach((x) => { x.disabled = !S.ready; });
  }
  function paintWho() {
    document.querySelectorAll('#weMode button').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.mode === S.mode)); if (b.dataset.mode === 'all') b.textContent = h.personal() ? '모든 개인 선수' : '전체'; });
    const box = $('wePlayers'); box.hidden = S.mode === 'all';
    box.innerHTML = S.mode === 'all' ? '' : h.players().map((p) => `<label><input type="${S.mode === 'one' ? 'radio' : 'checkbox'}" name="we_player" value="${esc(p.player_id)}"${S.ids.has(p.player_id) ? ' checked' : ''}><span>${esc(p.display_name)}</span></label>`).join('');
    $('weCopy').hidden = S.mode !== 'all'; // 팀 전체 일정만 불러온다
  }
  // 앞뒤 주까지 읽는다: 지난주 불러오기와 MD 계산에 쓴다
  async function load() {
    const my = ++seq, s = S; s.ready = s.failed = false; foot();
    try {
      const old = await h.load([...new Set([-14, 0, 14].map((n) => add(s.anchor, n).slice(0, 7)))]);
      if (my !== seq || S !== s) return;
      s.old = old; s.ready = true; paint();
    } catch (e) { console.warn('[week-entry]', e); if (my === seq && S === s) { s.failed = true; foot(); } }
  }
  function open(anchor) {
    S = { anchor, mode: h.personal() ? 'one' : 'all', ids: new Set(), lines: [], old: [], ready: false, failed: false, busy: false, last: null, note: '', dirty: false };
    $('weRest').checked = false; $('weModal').hidden = false; document.body.style.overflow = 'hidden';
    paintWho(); paint(); load(); $('weModal').querySelector('.extra-modal-close').focus();
  }
  function close() {
    if (S.busy || (S.lines.length && !confirm('적은 일정을 저장하지 않고 닫을까요?'))) return;
    seq++; $('weModal').hidden = true; document.body.style.overflow = ''; if (S.dirty) h.after(S.anchor); S = null; $('weOpen').focus();
  }
  const removeIds = async (made) => { const left = []; for (const [t, ids] of made) left.push(...await h.remove(t, ids)); return left.length; };
  async function save() {
    if (S.busy || problem(query())) return;
    S.busy = true; foot('저장하는 중…');
    const { tz } = tzNow(), q = query(), saved = week(S.anchor), r = rows(q, { team: h.team(), tz, toLocal: (d, t) => h.convert(d, t, h.seoul, tz), uuid: () => crypto.randomUUID(), withPlace: root.StriveRange.withPlace });
    const made = [['match_schedule', r.matches.map((x) => x.id)], ['training_plan', r.plans.map((x) => x.id)]].filter(([, ids]) => ids.length);
    let note;
    try {
      if (r.matches.length) await h.insert('match_schedule', r.matches);
      if (r.plans.length) await h.insert('training_plan', r.plans);
      S.last = made; S.lines = S.lines.filter((s) => !saved.includes(s.d)); $('weRest').checked = false; S.dirty = true;
      note = `${r.matches.length + r.plans.length}건을 저장했습니다.`;
    } catch (e) {
      console.warn('[week-entry] 저장', e);
      // 두 표 중 하나만 들어갔거나, 저장됐는데 답을 받지 못한 경우까지 되돌린다
      let left; try { left = await removeIds(made); } catch { left = -1; }
      if (left) S.dirty = true;
      note = left ? '저장하지 못했고, 일부가 남아 있을 수 있습니다. 아래 "저장된 일정"을 확인해 주세요.' : '저장하지 못했습니다. 적은 내용은 그대로 있습니다. 잠시 뒤 다시 저장해 주세요.';
    }
    S.busy = false; S.note = note; paint(); load();
  }
  async function undo() {
    if (S.busy || !S.last) return;
    S.busy = true; foot('취소하는 중…');
    let note; try { const left = await removeIds(S.last); if (!left) S.last = null; note = left ? `${left}건을 지우지 못했습니다. 다시 눌러 주세요.` : '방금 저장한 일정을 지웠습니다.'; } catch (e) { console.warn('[week-entry] 취소', e); note = '지우지 못했습니다. 다시 눌러 주세요.'; }
    S.dirty = true; S.busy = false; S.note = note; paint(); load();
  }
  function bring(by) {
    const out = inWeek().filter((s) => s.type !== 'match');
    if (out.length && !confirm('이번 주에 적은 일정을 지난주 일정으로 바꿀까요? 적은 경기는 그대로 둡니다.')) return;
    const days = matchDays(), last = S.old.filter((o) => o.who == null && week(add(S.anchor, -7)).includes(o.d));
    const r = copy({ by, anchor: S.anchor, last, matchDays: days, busyDays: S.old.filter((o) => o.who == null).map((o) => o.d), mdOf: (d) => mdOf(d)?.text || '' });
    if (r.none) { foot('지난주에 저장된 팀 일정이 없습니다.'); return; }
    S.lines = S.lines.filter((s) => !out.includes(s)).concat(r.lines.map((s) => ({ ...s, ha: 'home', key: ++key })));
    S.note = ['지난주 일정을 불러왔습니다. 고칠 곳만 고쳐 주세요.', r.missed.length && `지난주에 맞는 날이 없어 비운 날: ${r.missed.map(md).join(', ')}`, r.kept.length && `이미 일정이 있어 그대로 둔 날: ${r.kept.map(md).join(', ')}`].filter(Boolean).join('\n');
    paint();
  }
  function init(hooks) {
    h = hooks;
    const el = $('weModal'), lineOf = (t) => S.lines.find((s) => String(s.key) === t.closest('[data-key]')?.dataset.key);
    $('weOpen').addEventListener('click', () => { if (h.team()) open(h.monday()); });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (e.target.dataset.close !== undefined) close();
      else if (!b || !S || S.busy) return;
      else if (b.dataset.go) { S.anchor = add(S.anchor, Number(b.dataset.go)); S.note = ''; $('weRest').checked = false; paint(); load(); }
      else if (b.dataset.mode) { S.mode = b.dataset.mode; if (S.mode === 'one' && S.ids.size > 1) S.ids.clear(); S.note = ''; paintWho(); paintMd(); foot(); }
      else if (b.dataset.copy) bring(b.dataset.copy);
      else if (b.dataset.add !== undefined) {
        const d = b.closest('[data-d]').dataset.d, s = { key: ++key, d, type: 'training', time: '', title: '', place: '', ha: 'home' };
        S.lines.push(s); S.note = ''; paint(); el.querySelector(`[data-key="${s.key}"] select`).focus();
      } else if (b.dataset.del !== undefined) { const s = lineOf(b), d = s.d; S.lines = S.lines.filter((x) => x !== s); paint(); el.querySelector(`[data-d="${d}"] [data-add]`).focus(); }
      else if (b.id === 'weClear') { if (confirm('이번 주에 적은 일정을 모두 지울까요? 저장된 일정은 그대로입니다.')) { S.lines = S.lines.filter((s) => !week(S.anchor).includes(s.d)); S.note = ''; paint(); } }
      else if (b.id === 'weSave') save(); else if (b.id === 'weUndo') undo(); else if (b.id === 'weRetry') load();
    });
    $('weDays').addEventListener('input', (e) => {
      const s = lineOf(e.target), k = e.target.dataset.k; if (!s || !k) return;
      const was = s.type; s[k] = e.target.value; S.note = '';
      if (k !== 'type') { foot(); return; }
      if ((was === 'match') !== (s.type === 'match') || s.type === 'rest') s.title = '';
      if (s.type === 'rest') s.time = s.place = '';
      paint(); el.querySelector(`[data-key="${s.key}"] select`).focus();
    });
    $('wePlayers').addEventListener('change', (e) => { if (S.mode === 'one') S.ids = new Set([e.target.value]); else if (e.target.checked) S.ids.add(e.target.value); else S.ids.delete(e.target.value); foot(); });
    $('weRest').addEventListener('change', () => foot());
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S) close(); });
  }
  root.StriveWeek = { week, emptyDays, problem, summary, rows, copy, init, TYPES };
})(typeof window === 'undefined' ? globalThis : window);
