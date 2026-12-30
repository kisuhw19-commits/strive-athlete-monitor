// 구단용·센터용 대시보드 공통: 앱을 다시 열 때 새 화면이 올라와 있으면 새로 불러온다
(function (root) {
  const EVERY = 60 * 1000;                       // 1분 안에 다시 확인하지 않는다
  const mine = Date.parse(document.lastModified); // 지금 보이는 화면이 서버에 올라간 시각
  let last = 0, bar = null;
  // 적는 중이거나 창이 열려 있으면 화면을 바꾸지 않는다
  const busy = () => !!document.querySelector('dialog[open], .modal-overlay.active') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || root.StriveHomeApp.isBusy?.() === true;
  // 막 올린 직후에는 서버마다 옛 화면이 나올 수 있다. 같은 버전으로는 한 번만 자동으로 새로고침하고, 그래도 옛 화면이면 띠만 보여준다
  function once(t) {
    const key = `strive-home-app:${location.pathname}`;
    try { if (sessionStorage.getItem(key) === String(t)) return false; sessionStorage.setItem(key, String(t)); return true; } catch { return false; }
  }
  async function newer() {
    const r = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' }); const t = Date.parse(r.headers.get('last-modified') || '');
    return r.ok && t && mine && t > mine + 1000 ? t : 0;
  }
  function show() {
    if (bar) return; bar = document.createElement('button'); bar.type = 'button'; bar.textContent = '새 화면이 있어요 · 눌러서 새로 열기';
    bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:100001;min-height:48px;border:0;border-radius:12px;background:#C6F432;color:#0E1016;font:700 15px system-ui;box-shadow:0 8px 24px rgba(0,0,0,.4)';
    bar.onclick = () => location.reload(); document.body.append(bar);
  }
  async function check() {
    if (document.visibilityState !== 'visible' || Date.now() - last < EVERY) return; last = Date.now();
    try { const t = await newer(); if (t) busy() || !once(t) ? show() : location.reload(); } catch { /* 인터넷이 없으면 다음에 다시 본다 */ }
  }
  root.StriveHomeApp = { check, newer, isBusy: null };
  document.addEventListener('visibilitychange', check); root.addEventListener('pageshow', check); setInterval(check, 10 * EVERY); check();
})(window);
