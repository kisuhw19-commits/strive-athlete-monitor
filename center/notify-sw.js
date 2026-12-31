// 운동 요청 알림만 받는 서비스 워커. 화면 파일을 저장하지 않는다(fetch 를 다루지 않는다). 그래서 옛 화면이 뜨는 일이 없다.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let m = {}; try { m = e.data.json(); } catch { /* 내용이 없으면 기본 글 */ }
  e.waitUntil(self.registration.showNotification(m.title || 'SH 센터', { body: m.body || '새 알림이 있습니다.', tag: m.tag || 'center', renotify: true, icon: './icons/center-icon-192.png', data: { player: m.player || null } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.player, url = new URL(`./index.html${id ? `#m=${encodeURIComponent(id)}` : ''}`, self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
    const c = all.find((x) => x.url.startsWith(self.registration.scope) && !x.url.includes('?demo'));
    if (!c) return self.clients.openWindow(url);
    c.postMessage({ open: id }); return c.focus(); // 열려 있는 화면은 새로 부르지 않고 그 회원으로만 옮긴다
  }));
});
