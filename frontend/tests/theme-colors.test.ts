import { expect, test } from "bun:test";
import "../theme-colors.js";
const T = (globalThis as any).StriveTheme;
const red = { card_bg: "#a82b50", body_text: "#f2f4f7", button_bg: "#a82b50" };

test("설정한 본문 글자색은 그대로, 흐린 글자도 카드 위에서 읽힌다", () => {
  for (const t of [red, { card_bg: "#383838", body_text: "#f2f4f7" }, { card_bg: "#ffffff", body_text: "#0f172a" }, { card_bg: "#f5e642", body_text: "#111111" }]) {
    const v = T.vars(t);
    expect(v["--slate-900"]).toBe(t.body_text);
    for (const k of ["800", "700", "600", "500", "400"]) expect(T.contrast(v[`--slate-${k}`], t.card_bg)).toBeGreaterThanOrEqual(4.5);
    expect(T.contrast(v["--slate-500"], v["--bg-elevated"])).toBeGreaterThanOrEqual(4.5);
    expect(T.contrast(v["--th-link"], t.card_bg)).toBeGreaterThanOrEqual(4.5);
  }
});
test("상태색 글자는 카드 위에서 읽히고, 이미 읽히면 그대로", () => {
  for (const t of [red, { card_bg: "#ffffff", body_text: "#0f172a" }, { card_bg: "#f5e642", body_text: "#111111" }, { card_bg: "#14161c", body_text: "#f2f4f7" }]) {
    const v = T.vars(t);
    for (const k of ["bad", "warn", "good", "info"]) expect(T.contrast(v[`--st-${k}`], t.card_bg)).toBeGreaterThanOrEqual(4.5);
  }
  // 빨강·노랑·초록·파랑이 모두 흰색(검정)으로 뭉개지지 않는다
  const v = T.vars(red), ch = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  for (const k of ["bad", "warn", "good", "info"]) { const c = ch(v[`--st-${k}`]); expect(Math.max(...c) - Math.min(...c)).toBeGreaterThanOrEqual(35); }
  expect(T.ink("#6E95FF", "#14161c", true)).toBe("#6E95FF");
});
test("카드와 같은 색 버튼에만 테두리", () => {
  expect(T.buttonBorder(red)).toContain("1px solid");
  expect(T.buttonBorder({ ...red, button_bg: "#4a90d9" })).toBe("0");
});
test("테마가 없으면 아무것도 바꾸지 않는다", () => {
  expect(T.vars(null)).toEqual({});
  expect(T.vars({ topbar_bg: "#112233" })).toEqual({});
});
test("상단 탭은 어떤 구단 색에서도 읽히고 선택 막대가 묻히지 않는다", () => {
  const cases = [
    { topbar: "#7a0c1e", text: "#ffffff", active: "#1d3fbb", button: "#8a1024" },   // 막대 후보가 모두 묻히는 구단
    { topbar: "#14161c", text: undefined, active: "#c6f432", button: "#c6f432" },
    { topbar: "#ffffff", text: "#9aa4b2", active: "#ffe600", button: "#0b5fff" },   // 저장된 글자색이 흐리다
    { topbar: "#f5e642", text: "#111111", active: "#111111", button: "#d00000" },
  ];
  for (const c of cases) {
    const v = T.nav(c);
    expect(T.contrast(v["--nav-on"], c.topbar)).toBeGreaterThanOrEqual(4.5);
    expect(T.contrast(v["--nav-muted"], c.topbar)).toBeGreaterThanOrEqual(4.5);
    expect(T.contrast(v["--nav-bar"], c.topbar)).toBeGreaterThanOrEqual(3);
  }
  expect(T.nav(cases[0])["--nav-bar"]).toBe("#ffffff");
  expect(T.nav(cases[1])["--nav-bar"]).toBe("#c6f432");
  expect([T.nav(cases[2])["--nav-on"], T.nav(cases[2])["--nav-bar"]]).toEqual(["#0A0B0F", "#0b5fff"]);
});
