// 팀 테마 11색에서 나머지 색(흐린 글자, 입력칸 배경, 경계선)을 만든다.
// 코치 대시보드와 관리자 미리보기가 함께 쓴다. 시험: bun test ./frontend/tests/theme-colors.test.ts
(function () {
  const rgb = (hex) => {
    const h = String(hex || '').replace('#', '');
    const f = h.length === 3 ? h.replace(/./g, '$&$&') : h;
    return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0);
  };
  // a 를 w(0~1) 만큼, 나머지는 b
  const mix = (a, b, w) => {
    const x = rgb(a), y = rgb(b);
    return '#' + x.map((v, i) => Math.round(v * w + y[i] * (1 - w)).toString(16).padStart(2, '0')).join('');
  };
  const lum = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // text 를 bg 에 섞어 흐리게 하되, 읽을 수 있는 대비(4.5)를 지킨다. text 자체가 부족하면 text 그대로
  const muted = (text, bg, w) => {
    for (; w < 1; w += 0.05) { const c = mix(text, bg, w); if (contrast(c, bg) >= 4.5) return c; }
    return mix(text, text, 1);
  };

  // 상태색 글자: 색조는 두고 밝기만 카드 위에서 읽힐 만큼 옮긴다 (빨강은 빨강 계열로 남는다)
  const ink = (hex, card, light) => {
    let c = hex;
    for (let w = 0.95; w >= 0 && contrast(c, card) < 4.5; w -= 0.05) c = mix(hex, light ? '#ffffff' : '#000000', w);
    return c;
  };

  // 대시보드 CSS 변수. 카드색과 본문 글자색이 있는 테마에만 쓴다
  function vars(theme) {
    const card = theme?.card_bg, text = theme?.body_text;
    if (!card || !text) return {};
    const lightText = lum(text) > lum(card);
    const [r, g, b] = rgb(text);
    return {
      '--slate-900': text,
      '--slate-800': muted(text, card, 0.92),
      '--slate-700': muted(text, card, 0.82),
      '--slate-600': muted(text, card, 0.82),
      '--slate-500': muted(text, card, 0.68),
      '--slate-400': muted(text, card, 0.6),
      '--slate-300': mix(text, card, 0.22),
      '--slate-200': mix(text, card, 0.16),
      '--slate-100': mix(text, card, 0.08),
      '--slate-50': card,
      '--bg-elevated': mix(card, lightText ? '#000000' : '#ffffff', 0.84), // 글자와 먼 쪽으로 — 입력칸·표 머리글
      '--bg-input': mix(card, lightText ? '#000000' : '#ffffff', 0.84),
      '--border-subtle': `rgba(${r},${g},${b},0.12)`,
      '--border-strong': `rgba(${r},${g},${b},0.24)`,
      '--th-scheme': lightText ? 'dark' : 'light', // 날짜·시각 칸의 달력·시계 그림 색
      '--th-link': contrast('#6E95FF', card) >= 4.5 ? '#6E95FF' : text,
      '--th-sat': lightText ? '#BFDBFE' : '#1D4ED8',
      '--th-sun': lightText ? '#FECACA' : '#B91C1C',
      '--th-button-border': buttonBorder(theme),
      ...todayColors(theme),
      '--blue-50': mix('#6E95FF', card, 0.14), // 선택·평균 줄 배경
      '--st-bad': ink(lightText ? '#FF5C5C' : '#DC2626', card, lightText),
      '--st-warn': ink(lightText ? '#FBBF24' : '#D97706', card, lightText),
      '--st-good': ink(lightText ? '#34D399' : '#059669', card, lightText),
      '--st-info': ink(lightText ? '#6E95FF' : '#2563EB', card, lightText),
    };
  }
  // HOME 일정의 "오늘" 줄. 버튼색이 카드와 구분되면(대비 3) 버튼색, 아니면 본문 글자색 바탕에 카드색 글자
  function todayColors(theme) {
    const { card_bg: card, body_text: text, button_bg: btn } = theme;
    const bg = btn && contrast(btn, card) >= 3 ? btn : text;
    const on = bg === text && contrast(card, text) >= 4.5 ? card : contrast('#0A0B0F', bg) >= contrast('#FFFFFF', bg) ? '#0A0B0F' : '#FFFFFF';
    return { '--th-today-bg': bg, '--th-today-on': on };
  }
  // 상단 탭. 선택 막대는 활성 탭 색 → 버튼색 가운데 탑바에서 구분되는(대비 3) 첫 색, 없으면 글자색.
  // 글자는 저장된 탑바 글자색이 읽히면(대비 4.5) 그대로, 아니면 흰색과 검은색 중 잘 보이는 쪽
  function nav({ topbar, text, active, button }) {
    const on = text && contrast(text, topbar) >= 4.5 ? text : contrast('#FFFFFF', topbar) >= contrast('#0A0B0F', topbar) ? '#FFFFFF' : '#0A0B0F';
    return { '--nav-on': on, '--nav-muted': muted(on, topbar, 0.68), '--nav-bar': [active, button].find((c) => c && contrast(c, topbar) >= 3) || on };
  }
  // 버튼색이 카드색과 거의 같으면 테두리를 둘러 버튼인 것이 보이게 한다. 고른 색은 바꾸지 않는다
  function buttonBorder(theme) {
    const btn = theme?.button_bg;
    if (!btn || !theme.card_bg || contrast(btn, theme.card_bg) >= 1.3) return '0';
    return `1px solid ${mix(lum(btn) > 0.3 ? '#0F172A' : '#F8FAFC', btn, 0.55)}`;
  }

  globalThis.StriveTheme = { vars, nav, buttonBorder, contrast, mix, muted, ink };
})();
