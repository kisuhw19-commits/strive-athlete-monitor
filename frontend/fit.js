// 화면 크기에 맞추기: 휴대폰의 계정 펼치기, 아침 컨디션 접기, 옆으로 더 있는 표의 표시 (스타일은 fit.css)
(function () {
  const $ = (s) => document.querySelector(s);
  // 역할 표시는 staff-role.js 가 다시 그리므로 부모에 한 번만 건다
  $('#authChip')?.addEventListener('click', (e) => { if (e.target.closest('.staff-chip:not(.ro)') && matchMedia('(max-width: 700px)').matches) $('.topnav').classList.toggle('acct-open'); });
  $('#mcToggle')?.addEventListener('click', (e) => { const on = !$('#mcCard').classList.toggle('fold'); e.currentTarget.setAttribute('aria-expanded', on); });
  // 옆으로 밀 수 있는 표: 오른쪽에 더 있으면 끝을 흐리게
  const WIDE = '.gps-table-scroll, .pheat-scroll, .gacwr-scroll, .gm-table-wrap, .gper-table-scroll, #icTable, .cond-table-wrap, .extra-table-wrap';
  const mark = (el) => el.classList.toggle('more-x', el.scrollWidth - el.clientWidth - el.scrollLeft > 6 && /auto|scroll/.test(getComputedStyle(el).overflowX));
  const all = () => document.querySelectorAll(WIDE).forEach(mark);
  document.addEventListener('scroll', (e) => { if (e.target.matches?.(WIDE)) mark(e.target); }, true);
  let t = 0; const soon = () => { clearTimeout(t); t = setTimeout(all, 120); };
  new ResizeObserver(soon).observe(document.body); new MutationObserver(soon).observe(document.body, { childList: true, subtree: true });
})();
