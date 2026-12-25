import { expect, test } from "bun:test";
import { build } from "../../qa/app-theme/palette.js";
const { contrast } = (globalThis as any).StriveTheme;
const rows = build();

test("두 앱이 쓰는 기준표가 계산과 같다", async () => {
  expect(await Bun.file(new URL("../../qa/fixtures/app-theme.json", import.meta.url)).json()).toEqual(JSON.parse(JSON.stringify(rows)));
});
for (const { name, palette: p, chart } of rows) test(`읽을 수 있다: ${name}`, () => {
  for (const bg of [p.card, p.page, p.input]) {
    for (const k of ["text", "muted", "link", "danger", "warn", "good", "info"] as const) expect([k, bg, contrast(p[k], bg) >= 4.5]).toEqual([k, bg, true]);
    expect(contrast(p.accent, bg)).toBeGreaterThanOrEqual(3);
  }
  expect(contrast(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(p.topbarText, p.topbar)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(p.input, p.card)).toBeGreaterThan(1.05);
  for (const c of Object.values(chart)) expect(contrast(c, p.card)).toBeGreaterThanOrEqual(3);
});
