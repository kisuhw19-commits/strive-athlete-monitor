// 기간·여러 선수 일정을 하루·선수마다 1줄로 펼치고, 달력에서 다시 묶어 보여주는 규칙. 화면 요소를 만지지 않는다.
// 시험: bun test ./frontend/tests/sched-range.test.ts
(function (root) {
  const DOW = ['월', '화', '수', '목', '금', '토', '일']; // 1=월 ~ 7=일 (rx-days.js 와 같음)
  const MAX_DAYS = 92, MAX_ROWS = 500;
  const DAY = 864e5, ms = (d) => Date.parse(`${d}T00:00:00Z`);
  const isoDow = (d) => new Date(ms(d)).getUTCDay() || 7;
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

  // 폼에 입력한 날짜 기준으로 고른 날. 시간대 변환은 그 다음에 한다
  function days(from, to, weekdays) {
    const out = [];
    for (let t = ms(from); t <= ms(to); t += DAY) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!weekdays || weekdays.includes(isoDow(d))) out.push(d);
      if (out.length > MAX_DAYS) break;
    }
    return out;
  }
  // 저장을 막을 이유. 없으면 null
  function problem({ from, to, mode, ids }) {
    if (!from || !to) return '날짜를 넣어 주세요.';
    if (to < from) return '종료일이 시작일보다 빠릅니다.';
    if ((ms(to) - ms(from)) / DAY >= MAX_DAYS) return `한 번에 ${MAX_DAYS}일까지 넣을 수 있습니다.`;
    if (mode !== 'all' && !ids.length) return '선수를 선택해 주세요.';
    return null;
  }
  // ids: 선수 목록. 전체는 [null]. skip(day, id) 가 참이면 그 선수의 그날은 뺀다
  function plan({ from, to, weekdays, ids, skip }) {
    const rows = [], skipped = new Set();
    for (const d of days(from, to, weekdays)) for (const id of ids) {
      if (skip?.(d, id)) skipped.add(d); else rows.push({ day: d, id });
    }
    return { rows, days: new Set(rows.map((r) => r.day)).size, skipped: skipped.size, problem: !rows.length ? '고른 조건에 맞는 날이 없습니다.' : rows.length > MAX_ROWS ? `한 번에 ${MAX_ROWS}건까지 넣을 수 있습니다. (지금 ${rows.length}건)` : null };
  }
  const span = (a, b) => (a === b ? md(a) : `${md(a)} ~ ${md(b)}`);
  function summary({ from, to, weekdays, people }, p) {
    return [span(from, to), from !== to && weekdays && weekdays.length < 7 ? weekdays.map((n) => DOW[n - 1]).join(' ') : '', `${p.days}일`, people].filter(Boolean).join(' · ') + ` → ${p.rows.length}건`;
  }
  // 묶음에서 고칠·지울 줄. scope: one | after | all
  const scoped = (rows, row, scope, dateKey) => (scope === 'all' ? rows : scope === 'after' ? rows.filter((r) => r[dateKey] >= row[dateKey]) : rows.filter((r) => r.id === row.id));
  // 같은 묶음을 여러 선수에게 넣은 날은 한 칸으로. 나머지는 그대로
  function collapse(items) {
    const out = [], at = new Map();
    for (const it of items) {
      if (!it.group_id) { out.push([it]); continue; }
      if (at.has(it.group_id)) at.get(it.group_id).push(it); else { const g = [it]; at.set(it.group_id, g); out.push(g); }
    }
    return out;
  }
  // 팀 화면의 MD 기준이 되는 경기. 몇 명만 뛰는 경기로 팀 전체 MD 가 바뀌지 않게 한다. 개인 소속 화면은 모두 본다
  const mdMatches = (matches, personal) => (matches || []).filter((m) => personal || !m.owner_player_id);
  // 훈련·기타의 장소는 설명의 "📍 장소" 줄에 저장한다 (선수 앱과 같은 방식, supabase/player-schedule-crud.sql). 나머지 줄은 그대로 둔다
  const PIN = '📍', lines = (desc) => String(desc || '').split('\n');
  const place = (desc) => lines(desc).find((l) => l.startsWith(PIN))?.slice(PIN.length).trim() || '';
  const noPlace = (desc) => lines(desc).filter((l) => !l.startsWith(PIN)).join('\n').trim();
  const withPlace = (desc, where) => [noPlace(desc), String(where || '').trim() && `${PIN} ${String(where).trim()}`].filter(Boolean).join('\n');
  root.StriveRange = { place, noPlace, withPlace, days, problem, plan, summary, scoped, collapse, mdMatches, span, MAX_ROWS };
})(typeof window === 'undefined' ? globalThis : window);
