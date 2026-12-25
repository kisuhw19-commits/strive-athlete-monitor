// 선수 앱의 구단 테마 색 계산 기준. iPhone Services/ThemeColors.swift, 안드로이드 theme/Palette.kt 가 같은 답을 내야 한다.
// 고칠 때: 여기 → `bun qa/app-theme/palette.js` (qa/fixtures/app-theme.json 다시 만들기) → 두 앱 → 시험
// 저장된 구단 색은 바꾸지 않고 앱의 어디에 쓸지만 고른다 (claude/strive-앱디자인-작업요청서.md 2부-1)
import "../../frontend/theme-colors.js";
const { contrast, mix } = globalThis.StriveTheme;

export const DEFAULTS = {
  topbar_bg: "#14161c", topbar_border: "#c6f432", brand_bar: "#c6f432", active_tab: "#c6f432", player_accent: "#c6f432",
  button_bg: "#c6f432", page_bg: "#0a0b0f", card_bg: "#14161c", topbar_text: "#f2f4f7", body_text: "#f2f4f7",
};
const hex = (v) => {
  const m = typeof v === "string" && v.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  return m ? "#" + (m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]).toLowerCase() : null;
};
const ok = (c, on, min) => on.every((b) => contrast(c, b) >= min);
const bw = (bg) => (contrast("#ffffff", bg) >= contrast("#000000", bg) ? "#ffffff" : "#000000");
const STATUS = {
  danger: ["#ef4444", "#fca5a5", "#fecaca", "#b91c1c", "#7f1d1d"], warn: ["#f97316", "#fdba74", "#fed7aa", "#c2410c", "#7c2d12"],
  good: ["#22c55e", "#86efac", "#bbf7d0", "#15803d", "#14532d"], info: ["#3b82f6", "#93c5fd", "#bfdbfe", "#1d4ed8", "#1e3a8a"],
};

export function palette(theme) {
  const t = Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, hex(theme?.[k]) ?? d]));
  const card = t.card_bg;
  const text = contrast(t.body_text, card) >= 4.5 ? t.body_text : bw(card);
  // 바탕에서 본문 글자를 읽을 수 없으면(어두운 바탕 + 흰 카드) 카드색에서 만든 바탕을 쓴다
  const page = contrast(text, t.page_bg) >= 4.5 ? t.page_bg : mix(text, card, 0.06);
  // 입력칸: 글자와 먼 쪽으로 16%. 카드와 구분되지 않으면 글자색을 9% 섞는다
  let input = mix(card, contrast(text, "#000000") > contrast(text, "#ffffff") ? "#000000" : "#ffffff", 0.84);
  if (contrast(input, card) < 1.1) input = mix(text, card, 0.09);
  const areas = [card, page, input];
  let muted = text;
  for (let w = 68; w < 100; w += 4) { const c = mix(text, card, w / 100); if (ok(c, areas, 4.5)) { muted = c; break; } }
  const topbar = t.topbar_bg;
  const topbarText = contrast(t.topbar_text, topbar) >= 4.5 ? t.topbar_text : bw(topbar);
  const accent = [t.button_bg, t.active_tab, t.player_accent, t.topbar_border, t.brand_bar].find((c) => ok(c, areas, 3)) ?? text;
  const on = [page, topbar, card].filter((c) => contrast(c, accent) >= 4.5).sort((a, b) => contrast(b, accent) - contrast(a, accent))[0];
  const status = Object.fromEntries(Object.entries(STATUS).map(([k, list]) => [k, list.find((c) => ok(c, areas, 4.5)) ?? text]));
  return {
    page, card, input, text, muted, topbar, topbarText, topbarLine: t.topbar_border,
    accent, onAccent: on ?? bw(accent), link: ok(accent, areas, 4.5) ? accent : text, ...status,
  };
}
/** 차트 색이 카드에 묻히면 글자색 쪽으로 섞는다 */
export function visible(color, p) {
  for (const w of [100, 80, 60, 40, 20]) { const c = mix(color, p.text, w / 100); if (ok(c, [p.card, p.input], 3)) return c; }
  return p.text;
}

export const CASES = {
  "테마 없음": null,
  "버튼색이 카드색과 같음": { card_bg: "#a82b50", page_bg: "#7b1d3a", body_text: "#f2f4f7", brand_bar: "#7b1d3a", button_bg: "#a82b50", topbar_bg: "#a82b50", active_tab: "#4a90d9", topbar_text: "#ffffff", player_accent: "#4a90d9", topbar_border: "#4a90d9" },
  "흰 카드": { card_bg: "#ffffff", page_bg: "#f1f5f9", body_text: "#0f172a", button_bg: "#1d4ed8", topbar_bg: "#1d4ed8", topbar_text: "#ffffff", active_tab: "#1d4ed8", player_accent: "#1d4ed8", topbar_border: "#facc15", brand_bar: "#facc15" },
  "어두운 바탕에 흰 카드": { card_bg: "#ffffff", page_bg: "#0b1020", body_text: "#111827", button_bg: "#dc2626", topbar_bg: "#0b1020", topbar_text: "#ffffff" },
  "노란 카드": { card_bg: "#f5e642", page_bg: "#fffbe0", body_text: "#111111", button_bg: "#f5e642", topbar_bg: "#111111", topbar_text: "#222222", active_tab: "#ffffff", player_accent: "#ffffff", topbar_border: "#ffffff", brand_bar: "#ffffff" },
  "읽을 수 없는 글자색": { card_bg: "#777777", page_bg: "#777777", body_text: "#888888", topbar_bg: "#808080", topbar_text: "#8a8a8a" },
  "색 일곱 개만 있는 옛 테마": { topbar_bg: "#0b3d91", topbar_border: "#ffcc00", brand_bar: "#ffcc00", section_bar: "#ffcc00", active_tab: "#ffcc00", player_accent: "#ffcc00", button_bg: "#ffcc00" },
  "잘못된 값": { card_bg: "red", page_bg: "", body_text: null, button_bg: "#12", topbar_bg: 7, topbar_text: "#ABC", active_tab: "4A90D9" },
};
export const CHART = ["#f97316", "#ef4444", "#6366f1", "#84cc16"];
export const build = () => Object.entries(CASES).map(([name, theme]) => { const p = palette(theme); return { name, theme, palette: p, chart: Object.fromEntries(CHART.map((c) => [c, visible(c, p)])) }; });
if (import.meta.main) await Bun.write(new URL("../fixtures/app-theme.json", import.meta.url), JSON.stringify(build(), null, 1) + "\n");
