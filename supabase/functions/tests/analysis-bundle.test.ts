import { expect, test } from "bun:test";
import { bundle } from "../run-daily-analysis/build.ts";

// 실패하면 packages 를 고친 뒤 다시 묶지 않은 것: bun supabase/functions/run-daily-analysis/build.ts
test("분석 함수에 묶인 코드가 packages 의 최신 코드와 같다", async () => {
  const saved = await Bun.file(new URL("../run-daily-analysis/analysis.bundle.js", import.meta.url)).text();
  expect(saved === await bundle()).toBe(true);
});
