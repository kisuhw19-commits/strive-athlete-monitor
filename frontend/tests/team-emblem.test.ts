import { expect, test } from "bun:test";
import "../team-emblem.js";
const E = (globalThis as any).StriveEmblem;

test("비율을 지켜 512 안에 가운데로", () => {
  expect(E.fit(200, 100)).toEqual({ x: 0, y: 128, w: 512, h: 256 });
  expect(E.fit(30, 60)).toEqual({ x: 128, y: 0, w: 256, h: 512 });
  expect(E.fit(0, 0)).toEqual({ x: 0, y: 0, w: 512, h: 512 });
});
test("이미 바꾼 엠블럼과 빈 칸은 그대로", async () => {
  const done = "https://x.supabase.co/storage/v1/object/public/team-logos/vt-emblem.png?t=1";
  expect(E.isReady(done)).toBe(true);
  expect(E.isReady("https://club.example/logo.svg")).toBe(false);
  expect(await E.save(null, "vt", null, done)).toEqual({ url: done, note: "" });
  expect(await E.save(null, "vt", null, "")).toEqual({ url: null, note: "" });
});
test("주소에서 받지 못하면 주소를 남기고 알린다", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("CORS"); }) as any;
  const r = await E.save(null, "vt", null, "https://club.example/logo.svg");
  globalThis.fetch = real;
  expect(r.url).toBe("https://club.example/logo.svg");
  expect(r.note).toContain("로고 교체");
});
