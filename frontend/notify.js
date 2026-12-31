// 구단용·센터용 공통: 이 기기에서 운동 요청 알림 켜기·끄기. iPhone 은 홈 화면에 저장한 아이콘으로 열었을 때만 알림을 받을 수 있다.
// 상태: no 받을 수 없는 브라우저 / home 홈 화면에 먼저 저장 / denied 휴대폰 설정에서 막음 / off / on
// 쓰는 법: StriveNotify({ sw: 알림 워커 파일, scope: 폴더, app: 화면 이름 }) → { state, on, off, renew }
(function (root) { root.StriveNotify = function ({ sw, scope, app }) {
  const say = (message) => Object.assign(new Error(message), { code: 'bad' });
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const text = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const saved = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // 같은 폴더에 선수용 워커가 등록돼 있을 수 있어 범위가 똑같은 것만 쓴다
  const reg = async () => { const at = new URL(scope, location.href).href, r = await navigator.serviceWorker.getRegistration(at); return r?.scope === at ? r : undefined; };
  const awake = (r) => new Promise((ok, no) => { const w = r.active || r.waiting || r.installing; if (r.active) return ok(r); w.addEventListener('statechange', () => (w.state === 'activated' ? ok(r) : w.state === 'redundant' && no(say('알림을 켜지 못했습니다. 화면을 새로 열고 다시 눌러 주세요.')))); });
  const infoOf = (s) => ({ endpoint: s.endpoint, p256dh: text(s.getKey('p256dh')), auth: text(s.getKey('auth')) });
  async function state() {
    if (apple() && !saved()) return 'home';
    if (!can()) return 'no';
    if (Notification.permission === 'denied') return 'denied';
    const r = await reg(); return Notification.permission === 'granted' && r && await r.pushManager.getSubscription() ? 'on' : 'off';
  }
  async function on(api) {
    if (await Notification.requestPermission() !== 'granted') throw say(`알림을 허용하지 않았습니다. 휴대폰 설정에서 ${app}의 알림을 켜 주세요.`);
    const key = await api.pushKey(), r = await awake(await navigator.serviceWorker.register(sw, { scope, updateViaCache: 'none' })); let s = await r.pushManager.getSubscription();
    if (s && s.options?.applicationServerKey && text(s.options.applicationServerKey) !== key) { await s.unsubscribe(); s = null; }
    try { s ||= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }); } catch { throw say('이 기기에서 알림을 켜지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'); }
    try { await api.savePush(infoOf(s)); } catch (e) { await s.unsubscribe().catch(() => {}); throw e; } // 서버에 등록되지 않았는데 켜진 것처럼 보이지 않게
  }
  async function off(api) { const s = await (await reg())?.pushManager.getSubscription(); if (!s) return; await api.deletePush(s.endpoint); await s.unsubscribe(); }
  // 화면을 열 때마다 다시 등록해 둔다. 서버에서 지워졌거나 다른 코치로 로그인한 때를 맞춘다
  async function renew(api) { try { if (await state() !== 'on') return; await api.savePush(infoOf(await (await reg()).pushManager.getSubscription())); } catch { /* 다음에 열 때 다시 */ } }
  return { state, on, off, renew };
}; })(window);
