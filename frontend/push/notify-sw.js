// 구단 코치 화면의 운동 요청 알림만 받는 서비스 워커. 화면 파일을 저장하지 않는다(fetch 를 다루지 않는다). 그래서 옛 화면이 뜨는 일이 없다.
// 선수용 워커(sw.js)와 섞이지 않게 push/ 폴더에 따로 둔다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('push', (e) => {
  let m = {}; try { m = e.data.json(); } catch { /* 내용이 없으면 기본 글 */ }
  e.waitUntil(self.registration.showNotification(m.title || 'SH 구단', { body: m.body || '새 알림이 있습니다.', tag: m.tag || 'club', renotify: true, icon: '../icons/club-icon-192.png', data: { team: m.team || null } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const team = e.notification.data?.team, page = new URL('../coach-dashboard.html', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const c = all.find((x) => x.url.split(/[?#]/)[0] === page);
    if (!c) return self.clients.openWindow(`${page}${team ? `#ask=${encodeURIComponent(team)}` : ''}`);
    c.postMessage({ ask: team }); return c.focus(); // 열려 있는 화면은 새로 부르지 않고 그 팀의 HOME 으로만 옮긴다
  }));
});
