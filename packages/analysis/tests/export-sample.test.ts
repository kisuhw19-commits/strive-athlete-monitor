// 샘플 CoachDashboardData 를 frontend/data/sample-overview.json 로 저장.
// 테스트 통과 = 파일 갱신. 대시보드 HTML 이 이 JSON 을 inline embed 로 쓸 수 있음.

import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runDemoWithTimeseries } from "../../../demo/run-demo.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = resolve(
  __dirname,
  "../../../frontend/data/sample-overview.json",
);

describe("샘플 CoachDashboardData JSON export", () => {
  it("frontend/data/sample-overview.json 생성 (timeseries 포함)", () => {
    const data = runDemoWithTimeseries();
    writeFileSync(OUT_PATH, JSON.stringify(data, null, 2));
    expect(data.player_count).toBe(11);
    expect(data.window_days).toBe(14);
    // 각 선수에 timeseries 필드가 있어야 함
    for (const p of data.players) {
      expect(p.timeseries.dates).toHaveLength(14);
    }
  });
});
