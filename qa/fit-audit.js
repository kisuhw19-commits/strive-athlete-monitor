// 화면에서 잘리거나 안 보이거나 읽을 수 없는 곳을 찾는다. 자동 시험(Playwright)에서 page.evaluate(require("./fit-audit.js")) 로 부른다. 빈 목록이면 통과
module.exports = () => { const out = []; const W = document.documentElement.clientWidth, H = innerHeight;
  const vis = (e) => { if (e.checkVisibility && !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const name = (e) => { const c = (e.id ? '#' + e.id : '.' + String(e.className?.baseVal ?? e.className ?? '').split(' ')[0]) || e.tagName; return c === '.' ? e.tagName.toLowerCase() : c; };
  if (document.documentElement.scrollWidth > W + 1) out.push(['페이지가 옆으로 넘침', document.documentElement.scrollWidth - W + 'px']);
  const dlg = [...document.querySelectorAll('dialog[open],.modal-overlay.active,.veil')].filter(vis).pop(); const root = dlg || document.body;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const seen = new Set();
  while (w.nextNode()) { const n = w.currentNode, t = n.textContent.trim(), e = n.parentElement; if (!t || !e || /SCRIPT|STYLE|OPTION|NOSCRIPT|TITLE/.test(e.tagName) || !vis(e)) continue;
    const g = document.createRange(); g.selectNodeContents(n); const rs = [...g.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5); if (!rs.length) continue; const r = { l: Math.min(...rs.map((x) => x.left)), r: Math.max(...rs.map((x) => x.right)), t: Math.min(...rs.map((x) => x.top)), b: Math.max(...rs.map((x) => x.bottom)) };
    const cs = getComputedStyle(e); if (cs.clip !== 'auto' && cs.position === 'absolute' && e.offsetWidth <= 1) continue; const say = (k, more) => { const key = k + name(e) + (e.closest('[id]')?.id || ''); if (seen.has(key)) return; seen.add(key); out.push([k, `${e.closest('[id]') ? '#' + e.closest('[id]').id + ' ' : ''}${name(e)} "${t.slice(0, 18)}"${more ? ' ' + more : ''}`]); };
    // 가려짐: 스크롤할 수 없는 조상 밖으로 나간 글
    let scrollX = false, scrollY = false, fixed = false; for (let p = e; p && p !== document.documentElement; p = p.parentElement) { const s = getComputedStyle(p), b = p.getBoundingClientRect(); if (s.position === 'fixed') fixed = true; const sx = /auto|scroll/.test(s.overflowX) && p.scrollWidth > p.clientWidth, sy = /auto|scroll/.test(s.overflowY) && p.scrollHeight > p.clientHeight; if (sx) scrollX = true; if (sy) scrollY = true;
      if (/hidden|clip/.test(s.overflowX) && !scrollX && (r.r > b.right + 2 || r.l < b.left - 2)) { say(s.textOverflow === 'ellipsis' ? '말줄임' : '옆이 잘림'); break; }
      if (/hidden|clip/.test(s.overflowY) && !scrollY && r.b > b.bottom + 3 && p.scrollHeight > p.clientHeight + 3) { say('아래가 잘림'); break; } }
    if (!scrollX && (r.r > W + 2 || r.l < -2) && !/hidden|clip/.test(getComputedStyle(document.body).overflowX)) say('화면 밖');
    if (fixed && !scrollY && r.b > H + 2) say('창이 화면보다 김');
    if (!e.closest('svg') && t.length <= 4 && !/\s/.test(t) && new Set(rs.map((x) => Math.round(x.top))).size > 1) say('짧은 말이 두 줄로 끊김');
    if (!e.closest('svg') && t.length >= 3 && r.r - r.l < parseFloat(cs.fontSize) * 1.7 && rs.length >= 3 && cs.writingMode === 'horizontal-tb') say('글자가 세로로 쌓임');
    const f = parseFloat(cs.fontSize) * (e.closest('svg') ? e.getScreenCTM().a : 1); if (f < 10.4) say('글자가 너무 작음', f.toFixed(1) + 'px'); }
  root.querySelectorAll('svg').forEach((g) => { if (!vis(g)) return; const ts = [...g.querySelectorAll('text')].filter((x) => vis(x) && x.textContent.trim()).map((x) => ({ x, r: x.getBoundingClientRect() })); let n = 0, ex = ''; for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) { const a = ts[i].r, b = ts[j].r, ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (ox > 3 && oy > 5) { n++; ex ||= ts[i].x.textContent + '/' + ts[j].x.textContent; } } if (n) out.push(['그래프 글자가 겹침', `${g.closest('[id]') ? '#' + g.closest('[id]').id : name(g)} ${n}곳 ${ex}`]); });
  let small = 0; if (matchMedia('(pointer: coarse)').matches) root.querySelectorAll('button,select,summary,input:not([type=checkbox]):not([type=radio]):not([type=hidden]),a[href]').forEach((e) => { if (!vis(e)) return; const r = e.getBoundingClientRect(); if (r.height < 43.5 && getComputedStyle(e).display !== 'inline') { small++; const k = '작은 버튼' + name(e); if (!seen.has(k)) { seen.add(k); out.push(['작은 버튼', `${name(e)} ${Math.round(r.height)}px`]); } } });
  // 아래 고정 막대가 창이나 마지막 내용을 가리는지
  return out; };
