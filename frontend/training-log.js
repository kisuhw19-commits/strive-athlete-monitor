// 훈련일지 사진 — 줄이기, 올리기, 크게 보기, 지우기. TRAINING 입력 창과 HOME "오늘"이 함께 쓴다.
// 사진은 비공개 버킷 training-logs 의 {team_id}/{uuid}.jpg, 경로는 training_plan.log_paths (supabase/training-log.sql).
// 올리면 그 훈련이 보이는 선수의 앱에 바로 보인다. 공개 시점·열람 확인은 두지 않는다 (2026-12-26, 소유자).
(function (root) {
  'use strict';
  const MAX = 5, SIDE = 2400, LIMIT = 5 * 1024 * 1024, BUCKET = 'training-logs';
  // 긴 변을 SIDE 이하로. 글자가 읽히도록 작은 사진은 키우지 않는다
  const fit = (w, h) => { const k = Math.min(1, SIDE / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; };
  // 훈련 하루에만 붙인다. 기간 등록이나 여러 날 묶음 수정에서는 날마다 같은 일지가 붙어 버린다
  const allowed = ({ ranged, bulk, days }) => (bulk ? days <= 1 : !ranged);
  const orphans = (paths, rows) => { const used = new Set(rows.flatMap((r) => r.log_paths || [])); return paths.filter((p) => !used.has(p)); };
  root.StriveLog = { MAX, fit, allowed, orphans };
  if (typeof document === 'undefined') return;

  const api = (path, opt = {}) => fetch(`${root.STRIVE_SUPABASE_URL}/storage/v1/object/${path}`, {
    ...opt, headers: { apikey: root.STRIVE_SUPABASE_ANON_KEY, Authorization: `Bearer ${root.STRIVE_USER_JWT}`, ...(opt.headers || {}) },
  });
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

  // 휴대폰 사진은 크고 위치 정보가 들어 있어 JPEG 로 다시 만든다
  async function shrink(file) {
    let img;
    const url = URL.createObjectURL(file);
    try {
      img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
      const { w, h } = fit(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      for (const q of [0.88, 0.7, 0.5]) {
        const b = await new Promise((r) => c.toBlob(r, 'image/jpeg', q));
        if (b && b.size <= LIMIT) return b;
      }
    } catch { /* 아래에서 안내 */ } finally { URL.revokeObjectURL(url); }
    throw new Error(`"${file.name}" 은 열 수 없는 사진입니다. JPG나 PNG로 바꿔서 올려 주세요.`);
  }

  async function upload(team, blobs) {
    const done = [];
    try {
      for (const b of blobs) {
        const path = `${team}/${crypto.randomUUID()}.jpg`;
        const res = await api(`${BUCKET}/${enc(path)}`, { method: 'POST', body: b, headers: { 'Content-Type': 'image/jpeg' } });
        if (!res.ok) throw new Error(`훈련일지 사진을 올리지 못했습니다 (HTTP ${res.status}).`);
        done.push(path);
      }
      return done;
    } catch (e) { await remove(done); throw e; }
  }
  // 지우지 못해도 일정 저장은 끝난 뒤라 멈추지 않는다
  async function remove(paths) {
    if (!paths.length) return;
    try {
      const res = await api(BUCKET, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }), headers: { 'Content-Type': 'application/json' } });
      if (!res.ok) console.warn('[training-log] 사진 정리 실패', res.status);
    } catch (e) { console.warn('[training-log]', e.message); }
  }
  async function url(path) {
    const res = await api(`authenticated/${BUCKET}/${enc(path)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return URL.createObjectURL(await res.blob());
  }

  const CSS = `
    .tl-dlg { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: rgba(8,9,12,.97); color: #F2F4F7; }
    .tl-dlg[open] { display: flex; flex-direction: column; }
    .tl-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; font-size: 15px; font-weight: 700; }
    .tl-bar button { min-width: 44px; min-height: 44px; font: inherit; background: #22252E; color: inherit; border: 0; border-radius: 10px; padding: 0 14px; cursor: pointer; }
    .tl-list { flex: 1; overflow: auto; padding: 0 16px 24px; display: flex; flex-direction: column; align-items: center; gap: 16px; }
    .tl-list img { max-width: 100%; height: auto; border-radius: 6px; background: #fff; cursor: zoom-in; } .tl-list img.big { max-width: none; cursor: zoom-out; align-self: flex-start; }
    .tl-list p { color: #A3A9B6; }
    .tl-open { font: inherit; font-size: 12.5px; font-weight: 700; background: none; border: 1px solid rgba(198,244,50,.55); color: inherit; border-radius: 7px; padding: 5px 10px; cursor: pointer; white-space: nowrap; }`;
  async function open(paths, title) {
    const dlg = document.createElement('dialog'), made = [];
    dlg.className = 'tl-dlg';
    dlg.innerHTML = '<div class="tl-bar"><span></span><button type="button">닫기</button></div><div class="tl-list"></div>';
    dlg.querySelector('span').textContent = title || '훈련일지';
    dlg.querySelector('button').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { made.forEach((u) => URL.revokeObjectURL(u)); dlg.remove(); });
    document.body.appendChild(dlg); dlg.showModal();
    const list = dlg.querySelector('.tl-list');
    const slots = paths.map((_, i) => { const p = document.createElement('p'); p.textContent = `${i + 1}번째 사진 불러오는 중…`; list.appendChild(p); return p; });
    await Promise.all(paths.map(async (path, i) => {
      try {
        const img = new Image(); img.src = await url(path); made.push(img.src);
        img.alt = `훈련일지 ${i + 1}`; img.addEventListener('click', () => img.classList.toggle('big'));
        slots[i].replaceWith(img);
      } catch (e) { slots[i].textContent = `${i + 1}번째 사진을 불러오지 못했습니다 (${e.message}).`; }
    }));
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const button = (paths, title = '') => (paths?.length ? `<button type="button" class="tl-open" data-tl="${esc(JSON.stringify(paths))}" data-tl-title="${esc(title)}">훈련일지${paths.length > 1 ? ` ${paths.length}장` : ''}</button>` : '');
  // 일정 칸을 누르면 편집 창이 열리므로 먼저 받아서 멈춘다
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('.tl-open');
    if (!b) return;
    e.stopPropagation(); e.preventDefault();
    open(JSON.parse(b.dataset.tl), b.dataset.tlTitle);
  }, true);
  document.addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); });
  Object.assign(root.StriveLog, { shrink, upload, remove, url, open, button });
})(typeof window === 'undefined' ? globalThis : window);
