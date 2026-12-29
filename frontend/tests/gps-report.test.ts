import { describe, expect, it } from "bun:test";
import "../sessions.js";
import "../gps-report.js";

// 모두 가상 선수와 가상 값
const G = (globalThis as any).StriveGpsReport;
const P = [{ id: "a", display_name: "강하준", position: "CF" }, { id: "b", display_name: "서도윤(가상FC)", position: "CM" }, { id: "k", display_name: "노현우", position: "GK" }, { id: "n", display_name: "윤시우", position: null }];
const D = "2030-01-09"; // 수요일
const s = (dist: number | null, dur: number | null, o: object = {}) => ({ period: "morning", session_type: "training", total_distance_m: dist, duration_min: dur, player_load: 400, hsr_distance_m: 100, sprint_distance_m: 20, accel_b3_efforts: 4, decel_b3_efforts: 6, max_velocity_kmh: 30, ...o });
const row = (player_id: string, ...gps_sessions: any[]) => ({ player_id, date: D, gps_sessions });
const data = (o: object = {}) => ({ players: P, inputs: [], plans: [], matches: [], personal: false, ...o });

describe("평균", () => {
  it("골키퍼를 빼고, 분당 거리는 총거리 ÷ 총시간, 값이 없는 선수는 뺀다", () => {
    const { rows } = G.savedRows(P, [row("a", s(6000, 80)), row("b", s(2000, 40)), row("k", s(9000, 90)), row("n", s(null, null, { player_load: 100 }))], D, "morning");
    expect(rows.map((r: any) => r.n)).toEqual(["노현우", "강하준", "서도윤(가상FC)", "윤시우"]);
    const a = G.average(rows);
    expect(a.dist).toBe(4000); expect(a.mpm).toBeCloseTo(8000 / 120); expect(a.load).toBe(300);
    expect(rows.find((r: any) => r.n === "윤시우").known).toBe(false);
  });
  it("오전·오후를 나누고, 같은 시간대의 기록이 둘이면 합친다. 옛 형식(gps 한 건)도 읽는다", () => {
    const l = [row("a", s(3000, 40), s(1000, 10, { max_velocity_kmh: 33 }), s(500, 9, { period: "afternoon" })), { player_id: "b", date: D, gps: { total_distance_m: 700, duration_min: 10 } }];
    expect(G.periods(l, D)).toEqual(["morning", "afternoon", ""]);
    const [r] = G.savedRows(P, l, D, "morning").rows;
    expect(r.v).toMatchObject({ dist: 4000, dur: 50, mpm: 80, top: 33 });
  });
  it("하루 두 번: 더하고, 최고 속도는 최댓값, 분당 거리는 거리 합 ÷ 시간 합", () => {
    const l = [{ dist: 4000, dur: 80, top: 28, mpm: 50 }, { dist: 3000, dur: 40, top: 31, mpm: 75 }];
    expect([G.dayValue(l, "dist", "sum"), G.dayValue(l, "top", "max"), G.dayValue(l, "mpm", "mean")]).toEqual([7000, 31, 7000 / 120]);
    expect(G.dayValue([], "dist", "sum")).toBeNull();
  });
});

describe("MD", () => {
  const md = (d: string, ...m: string[]) => G.mdAuto(d, new Set(m));
  it("토요일 경기 한 주", () => {
    const days = (m: string[]) => [7, 8, 9, 10, 11, 12, 13].map((d) => md(`2030-01-${String(d).padStart(2, "0")}`, ...m));
    expect(days(["2030-01-12"])).toEqual(["MD-5", "MD-4", "MD-3", "MD-2", "MD-1", "MD", "MD+1"]);
    expect(days(["2030-01-05", "2030-01-12"]).slice(0, 3)).toEqual(["MD+2", "MD-4", "MD-3"]);
  });
  it("경기 사이 하루는 둘 다, 앞뒤 7일에 경기가 없으면 -, 해를 넘겨도 맞다", () => {
    expect(md("2030-01-09", "2030-01-08", "2030-01-10")).toBe("MD-1 / MD+1");
    expect(md("2030-01-09", "2030-01-17")).toBe("-"); expect(md("2030-01-01", "2029-12-31")).toBe("MD+1");
  });
  it("coach-dashboard.html 의 MD 규칙과 같다", async () => {
    const src = await Bun.file(new URL("../coach-dashboard.html", import.meta.url)).text();
    expect(src).toContain("function mdRank(off) { return off >= 3 ? off + 1.5 : off > 0 ? off + 0.1 : -off; }");
  });
});

describe("위클리", () => {
  it("월~일 7일이 항상 나오고, 평균은 데일리와 같다", () => {
    const inputs = [row("a", s(6000, 80), s(3000, 40, { period: "afternoon" })), row("b", s(2000, 40)), row("k", s(9000, 90)), row("n", s(null, null))];
    const w = G.week(data({ inputs, plans: [{ plan_date: "2030-01-13", session_type: "rest", player_id: null }, { plan_date: "2030-01-12", session_type: "rest", player_id: "a" }] }), "2030-01-07");
    expect(w).toHaveLength(7); expect(w[2].ss.map((x: any) => x.p)).toEqual(["morning", "afternoon"]);
    expect(w[2].ss[0].v).toMatchObject(G.average(G.savedRows(P, inputs, D, "morning").rows)); expect(w[2].ss[0].v.ad).toBe(10);
    expect([w[5].none, w[6].none]).toEqual(["기록 없음", "휴식"]); // 한 명만 쉬는 날은 팀 휴식이 아니다
  });
  it("경기는 상대·시각·결과를 채우고, 개인 경기는 팀 MD 에 넣지 않는다", () => {
    const m = { match_date: D, kickoff_time: "15:00:00", opponent: "가상 시티", result: "2:1", competition: "연습경기", owner_player_id: null };
    const w = G.week(data({ inputs: [row("a", s(6000, 80, { period: "afternoon", session_type: "match" }))], matches: [m, { ...m, match_date: "2030-01-11", owner_player_id: "a" }] }), "2030-01-07");
    expect(w[2].ss[0]).toMatchObject({ match: true, mt: ["연습경기", "vs 가상 시티", "15:00", "2:1"] }); expect(w.map((x: any) => x.md)).toEqual(["MD-2", "MD-1", "MD", "MD+1", "MD+2", "MD+3", "MD+4"]);
  });
  it("Period: 주를 바꾸면 날짜만 바뀌고 이름은 남는다. 날짜를 직접 고쳤으면 그대로", () => {
    const a = "2030-01-07", b = "2030-01-14";
    expect(G.movePeriod(`${G.span(a)} _ 1차 전지훈련`, a, b)).toBe("2030. 1. 14. ~ 2030. 1. 20. _ 1차 전지훈련");
    expect(G.movePeriod("2030. 1. 5. ~ 소집", a, b)).toBe("2030. 1. 5. ~ 소집"); expect(G.movePeriod("", a, b)).toBe(G.span(b));
    expect(["2030-01-07", "2030-01-09", "2030-01-13"].map(G.monday)).toEqual([a, a, a]); expect(G.span("2029-12-31")).toBe("2029. 12. 31. ~ 2030. 1. 6.");
  });
});

describe("CSV", () => {
  const player = `Name,Position Name,Total Duration,Total Distance (m),Total Player Load,Meterage Per Minute,Maximum Velocity (km/h),Max Heart Rate,Odd Load\n"(가상FC)서 도윤",Mid,01:20:30,"5,012.44",400.26,62.3,30.12,190,1.5\n노 현우,GK,80,3000,200,37.5,20,-,2.5\nAverage,,80,4000,300,50,25,190,2`;
  const session = `Name,Average Duration,Average Distance (Session) (m),Meterage Per Minute,Maximum Velocity (km/h)\nwarm-up,10,800,80,20\nTransition Game,2,200,100,25\nTransition Game,3,350,120,28\ngk,40,2000,50,18\nWarm-up,5,300,60,19\nsaq,4,300,75,31`;
  it("선수 CSV: 이름을 맞추고, 시간·쉼표를 읽고, Average 줄과 글자 항목은 뺀다", () => {
    const g = G.parse("\ufeff" + player); expect(g.kind).toBe("p"); expect(g.rows).toHaveLength(2);
    expect(g.rows[0]).toMatchObject({ n: "서도윤(가상FC)", v: { dur: 80.5, dist: 5012.4, load: 400.3, top: 30.1, "x:max heart rate": 190 } });
    expect(g.ms.map((m: any) => m.label)).not.toContain("Position Name"); expect(g.ms.find((m: any) => m.k === "x:max heart rate")).toMatchObject({ agg: "max", on: false }); expect(g.rows[1].v["x:max heart rate"]).toBeNull();
    const l = G.withPosition(g.rows, P); expect(l.map((r: any) => [r.gk, r.known])).toEqual([[false, true], [true, true]]);
  });
  it("세션 CSV: 같은 이름을 합치고 gk 는 뺀다. 분당 거리는 줄 값의 평균", () => {
    const g = G.parse(session), m = G.mergeSessions(g.rows, G.KNOWN); expect(g.kind).toBe("s");
    expect(m.map((r: any) => r.n)).toEqual(["warm-up", "Transition Game", "Warm-up", "SAQ"]);
    expect(m[1].v).toMatchObject({ dur: 5, dist: 550, mpm: 110, top: 28 }); expect(G.methods(g.rows)).toEqual(["warm-up", "Transition Game", "SAQ"]);
  });
  it("GPS 가 아닌 파일은 읽지 않는다. 파일 이름에서 날짜를 읽는다", () => {
    expect(G.parse("이름,점수\n가,1")).toBeNull(); expect(G.parse("Name,Total Duration\nAverage,3")).toBeNull();
    expect([G.fileDate("1214_선수.csv", "2030"), G.fileDate("2029-12-14 세션.csv", "2030"), G.fileDate("선수.csv", "2030"), G.fileDate("9999.csv", "2030")]).toEqual(["2030-12-14", "2029-12-14", "", ""]);
  });
});
