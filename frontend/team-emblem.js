// 구단 엠블럼을 앱이 그릴 수 있는 PNG 로 바꾼다 (투명 배경, 한 변 512px). admin.html 이 저장할 때 쓴다.
// iPhone·안드로이드 앱은 SVG 를 그리지 못하고, 구단 홈페이지 주소를 그대로 쓰면 홈페이지가 바뀔 때 사라진다.
// 시험: bun test ./frontend/tests/team-emblem.test.ts
(function () {
  const SIZE = 512;
  /** 이미 우리 저장 공간의 PNG 면 다시 만들지 않는다 */
  const isReady = (url) => /\/storage\/v1\/object\/public\/team-logos\/[^?]+\.png(\?|$)/i.test(url || '');
  /** 비율을 지켜 가운데에. 크기를 모르는 SVG 는 정사각형으로 본다 */
  function fit(w, h) {
    if (!(w > 0 && h > 0)) return { x: 0, y: 0, w: SIZE, h: SIZE };
    const k = SIZE / Math.max(w, h), a = Math.round(w * k), b = Math.round(h * k);
    return { x: Math.round((SIZE - a) / 2), y: Math.round((SIZE - b) / 2), w: a, h: b };
  }
  async function toPng(blob) {
    const src = URL.createObjectURL(blob);
    try {
      const img = new Image();
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('이미지를 읽을 수 없습니다')); img.src = src; });
      const c = document.createElement('canvas');
      c.width = c.height = SIZE;
      const r = fit(img.naturalWidth, img.naturalHeight);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, r.x, r.y, r.w, r.h);
      return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('PNG 로 바꾸지 못했습니다'))), 'image/png'));
    } finally { URL.revokeObjectURL(src); }
  }
  /**
   * 파일이나 주소를 PNG 로 올리고 { url, note } 를 돌려준다. 주소에서 받지 못하면 원래 주소를 그대로 쓰고 note 로 알린다.
   */
  async function save(sb, teamId, file, url) {
    if (!file && (!url || isReady(url) || url.endsWith('sh-logo.png'))) return { url: url || null, note: '' };
    let blob = file;
    if (!blob) {
      try {
        const res = await fetch(url, { credentials: 'omit' });
        if (!res.ok) throw new Error(String(res.status));
        blob = await res.blob();
      } catch (_) {
        return { url, note: '엠블럼 주소에서 이미지를 받지 못해 주소만 저장했습니다. 앱에는 엠블럼이 보이지 않을 수 있습니다. 이미지를 내려받아 "로고 교체"에 올려 주세요.' };
      }
    }
    const png = await toPng(blob);
    const path = `${teamId}-emblem.png`;
    const up = await sb.storage.from('team-logos').upload(path, png, { upsert: true, contentType: 'image/png' });
    if (up.error) throw new Error('로고 업로드: ' + up.error.message);
    return { url: sb.storage.from('team-logos').getPublicUrl(path).data.publicUrl + '?t=' + Date.now(), note: '' };   // 캐시 우회
  }
  globalThis.StriveEmblem = { save, toPng, fit, isReady };
})();
