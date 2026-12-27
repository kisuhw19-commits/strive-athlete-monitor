// 보강 처방(EXTRA WORKOUT)이 어느 날에 해당하는지 정하는 한 곳.
// HOME 이번 달 일정, TRAINING 달력, 선수 상세가 함께 쓴다. 선수 앱은 supabase/player-week-schedule.sql 이 같은 조건으로 계산한다.
// 시험: bun test ./frontend/tests/rx-days.test.ts
(function (root) {
  const DOW = ['월', '화', '수', '목', '금', '토', '일']; // weekdays 1=월 ~ 7=일
  const TIMING = { before: '팀 훈련 전', after: '팀 훈련 후', separate: '따로' };
  const isoDow = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
  const list = (w) => (Array.isArray(w?.weekdays) && w.weekdays.length ? [...new Set(w.weekdays.map(Number))].sort() : null);

  // today: 완료한 처방은 오늘까지만 보인다
  function onDay(w, day, today) {
    if (!w || w.status === 'cancelled' || day < w.from_date || (w.to_date && day > w.to_date)) return false;
    if (w.status === 'completed' && day > today) return false;
    const days = list(w);
    return !days || days.includes(isoDow(day));
  }

  // 기간 안에 고른 요일이 하루라도 있는지. 종료일이 없으면 언젠가 온다
  function hasAnyDay(from, to, weekdays) {
    if (to && to < from) return false;
    if (!to || !weekdays?.length) return true;
    for (let i = 0, t = Date.parse(`${from}T00:00:00Z`); i < 7; i++, t += 864e5) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d > to) return false;
      if (weekdays.includes(isoDow(d))) return true;
    }
    return false;
  }

  // 12-28 ~ 01-10 · 월 수 금
  function periodText(w) {
    const md = (d) => d.slice(5), days = list(w);
    if (w.to_date === w.from_date) return md(w.from_date);
    return `${md(w.from_date)} ~${w.to_date ? ` ${md(w.to_date)}` : ''} · ${days && days.length < 7 ? days.map((n) => DOW[n - 1]).join(' ') : '매일'}`;
  }

  root.StriveRx = { onDay, hasAnyDay, periodText, timingText: (w) => TIMING[w?.timing] || '' };
})(typeof window === 'undefined' ? globalThis : window);
