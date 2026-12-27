// 실행: bun test ./frontend/tests/session-hr.test.ts   (모두 가상 값)
import { describe, expect, it } from "bun:test";
import "../session-hr.js";
const H = (globalThis as any).StriveSessionHr;
const row = (o: object = {}) => ({ source: "whoop", date: "2030-01-07", period: "morning", local_start: "10:00:00", started_at: "2030-01-07T01:00:00Z", ended_at: "2030-01-07T02:37:00Z", sport: "soccer", zone_sec: [300, 840, 1320, 1620, 1200, 540], avg_hr: 148, max_hr: 189, recorded_pct: 98, ...o });

describe("세션 후 심박 강도 표시", () => {
  it("4~5구간 합계와 비율", () => expect(H.view(row())).toMatchObject({ length: 97, high: 29, highPct: 30, period: "오전", sport: "축구", start: "10:00", low: false }));
  it("기록이 없거나 깨진 값은 0분이 아니라 기록 없음", () => {
    for (const r of [[], null, [row({ zone_sec: null })], [row({ zone_sec: [0, 0, 0, 0, 0, 0] })], [row({ zone_sec: [1, 2] })]]) expect(H.html(r)).toContain("기록 없음");
  });
  it("최근 날짜 먼저, 같은 날은 오전 먼저", () => {
    const l = H.list([row({ date: "2030-01-05" }), row({ period: "afternoon", local_start: "16:00" }), row()]);
    expect(l.map((v: any) => v.date.slice(8) + v.period)).toEqual(["07오전", "07오후", "05오전"]);
  });
  it("심박이 80% 미만으로 잡히면 참고용, 비율을 모르면 표시하지 않는다", () => {
    expect(H.html([row({ recorded_pct: 79 })])).toContain("참고용");
    expect(H.html([row({ recorded_pct: 80 })])).not.toContain("참고용");
    expect(H.view(row({ recorded_pct: null })).low).toBe(false);
  });
  it("기기에서 온 글자는 그대로 표시", () => expect(H.html([row({ sport: "<img src=x>" })])).not.toContain("<img"));
  const cells = (h: string) => h.split("<tr").slice(1).filter((r) => !r.includes("data-hr-fold")).map((r) => [...r.matchAll(/<td class="n[^>]*>(.*?)<\/td>/g)].map((x) => x[1].replace(/<[^>]+>/g, "")));
  it("PERSONAL DATA 표: ZONE 5 → 1, 분과 초", () => {
    const h = H.tableRows(["2030-01-07"], [row({ zone_sec: [300, 845, 1320, 3725, 5, 0] })], "2030-01-08");
    expect([...h.matchAll(/ZONE (\d)/g)].map((x) => x[1])).toEqual(["5", "4", "3", "2", "1"]);
    expect(cells(h)).toEqual([["0'00\""], ["0'05\""], ["62'05\""], ["22'00\""], ["14'05\""]]);
  });
  it("하루 두 번은 합계, 걷기는 제외, 기록 없는 날은 —, 덜 잡힌 날은 *", () => {
    const h = H.tableRows(["2030-01-05", "2030-01-06", "2030-01-07"], [row(), row({ period: "afternoon", local_start: "16:00", recorded_pct: 70 }), row({ sport: "walking" }), row({ date: "2030-01-06", sport: "walking" })], "2030-01-07");
    expect(cells(h)[0]).toEqual(["—", "—", "18'00\"*"]);
  });
  it("기록이 하나도 없으면 한 줄, 조회 실패는 다르게 표시", () => {
    expect(H.tableRows(["2030-01-07"], [], "x")).toContain("기록 없음");
    expect(H.tableRows(["2030-01-07"], null, "x")).toContain("불러오지 못했습니다");
    expect(H.tableRows(["2030-01-07"], [], "x").match(/<tr/g)).toHaveLength(1);
  });
  it("접으면 ZONE 줄과 설명만 숨고 제목 줄은 남는다. 다시 그려도 유지", () => {
    const draw = () => H.tableRows(["2030-01-07"], [row({ recorded_pct: 70 })], "x");
    expect(draw()).not.toContain(" hidden");
    H.setFolded(true);
    expect(draw().match(/ hidden>/g)).toHaveLength(6); // ZONE 5줄 + 설명 1줄
    expect(draw()).toContain('aria-expanded="false"');
    H.setFolded(false);
    expect(draw()).not.toContain(" hidden");
  });
});

it("훈련이 아닌 활동 목록이 예약(morning-schedule.sql)과 같다", async () => {
  const js = (await Bun.file(new URL("../session-hr.js", import.meta.url)).text()).match(/NOT_TRAINING = new Set\(\[([^\]]+)\]/)![1];
  const sql = (await Bun.file(new URL("../../supabase/morning-schedule.sql", import.meta.url)).text()).match(/lower\(coalesce\(h\.sport, ''\)\) not in \(([^)]+)\)/)![1];
  const names = (s: string) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  expect(names(sql)).toEqual(names(js));
});
