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
test("카드와 같은 색 버튼에만 테두리", () => {
  expect(T.buttonBorder(red)).toContain("1px solid");
  expect(T.buttonBorder({ ...red, button_bg: "#4a90d9" })).toBe("0");
});
test("테마가 없으면 아무것도 바꾸지 않는다", () => {
  expect(T.vars(null)).toEqual({});
  expect(T.vars({ topbar_bg: "#112233" })).toEqual({});
});
