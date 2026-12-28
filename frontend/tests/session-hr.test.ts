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
    expect(["18:59", "19:00"].map((t) => H.view(row({ period: "afternoon", local_start: t })).period)).toEqual(["오후", "야간"]);
  });
  it("심박이 80% 미만으로 잡히면 참고용, 비율을 모르면 표시하지 않는다", () => {
    expect(H.html([row({ recorded_pct: 79 })])).toContain("참고용");
    expect(H.html([row({ recorded_pct: 80 })])).not.toContain("참고용");
    expect(H.view(row({ recorded_pct: null })).low).toBe(false);
  });
  it("기기에서 온 글자는 그대로 표시", () => expect(H.html([row({ sport: "<img src=x>" })])).not.toContain("<img"));
  const cells = (h: string) => h.split("<tr").slice(1).filter((r) => r.includes("hr-zone-detail")).map((r) => [...r.matchAll(/<td class="n[^>]*>(.*?)<\/td>/g)].map((x) => x[1].replace(/<[^>]+>/g, "")));
  it("PERSONAL DATA 표: ZONE 5 → 0, 분과 초", () => {
    const h = H.tableRows(["2030-01-07"], [row({ zone_sec: [300, 845, 1320, 3725, 5, 0] })], "2030-01-08");
    expect([...h.matchAll(/ZONE (\d)/g)].map((x) => x[1])).toEqual(["5", "4", "3", "2", "1", "0"]);
    expect(cells(h)).toEqual([["0'00\" (0%)"], ["0'05\" (&lt;1%)"], ["62'05\" (60%)"], ["22'00\" (21%)"], ["14'05\" (14%)"], ["5'00\" (5%)"]]);
  });
  it("하루 두 번은 합계, 걷기는 제외, 기록 없는 날은 —, 덜 잡힌 날은 *", () => {
    const h = H.tableRows(["2030-01-05", "2030-01-06", "2030-01-07"], [row(), row({ period: "afternoon", local_start: "16:00", recorded_pct: 70 }), row({ sport: "walking" }), row({ date: "2030-01-06", sport: "walking" })], "2030-01-07");
    expect(cells(h)[0]).toEqual(["—", "—", "18'00\" (9%)*"]);
  });
  it("비율은 0구간까지 넣은 시간이 기준이고, 두 번 훈련한 날은 합쳐서 다시 계산한다", () => {
    const day = (z: any[]) => cells(H.tableRows(["2030-01-07"], z, "x")).map((c) => c[0].match(/\((.+)\)/)![1]);
    expect(day([row({ zone_sec: [600, 0, 0, 0, 0, 600] })])).toEqual(["50%", "0%", "0%", "0%", "0%", "50%"]);
    // 10분 중 100% + 90분 중 0% → 평균 50%가 아니라 10%
    expect(day([row({ zone_sec: [0, 0, 0, 0, 0, 600] }), row({ period: "afternoon", local_start: "16:00", zone_sec: [0, 5400, 0, 0, 0, 0] })])).toEqual(["10%", "0%", "0%", "0%", "90%", "0%"]);
  });
  it("기록이 하나도 없으면 한 줄, 조회 실패는 다르게 표시", () => {
    expect(H.tableRows(["2030-01-07"], [], "x")).toContain("기록 없음");
    expect(H.tableRows(["2030-01-07"], null, "x")).toContain("불러오지 못했습니다");
    expect(H.tableRows(["2030-01-07"], [], "x").match(/<tr/g)).toHaveLength(1);
  });
  it("고른 운동 하나만 보인다. 접으면 시간과 평균만 남는다", () => {
    const draw = (rows = [row(), row({ sport: "weightlifting", local_start: "19:00" })]) => H.tableRows(["2030-01-07"], rows, "x");
    const seen = (h = draw()) => h.split("<tr").filter((r) => r.includes("data-hr-group") && !/^[^>]* hidden/.test(r)).map((r) => r.match(/data-hr-group="([^"]+)"/)![1]);
    const only = (n: string, k: number) => Array(k).fill(n);
    expect(seen()).toEqual(only("축구", 7)); H.setPicked("웨이트"); expect(seen()).toEqual(only("웨이트", 7));
    expect(seen(draw([row()]))).toEqual(only("축구", 7)); // 고른 운동이 없는 선수
    H.setFolded(true); expect(seen()).toEqual(only("웨이트", 1)); H.setFolded(false); H.setPicked("축구"); expect(seen()).toEqual(only("축구", 7));
  });
  it("종류가 하나면 드롭다운이 없다", () => expect(H.tableRows(["2030-01-07"], [row()], "x")).not.toContain("<select"));
});

describe("운동 종류: WHOOP 에 적힌 것만 쓰고 추측하지 않는다", () => {
  const D = "2030-01-07", act = (sport: any, start: string, end: string, o: object = {}) => row({ sport, local_start: start, started_at: `${D}T${start}:00Z`, ended_at: `${D}T${end}:00Z`, ...o });
  const T = (rows: any[]) => H.tableRows([D], rows, "x");
  const text = (r: string) => r.replace(/^[^>]*>/, "").replace(/<[^>]+>/g, "").trim();
  const names = (h: string) => [...new Set([...h.matchAll(/data-hr-group="([^"]+)"/g)].map((m) => m[1]))];
  const head = (h: string, n: string) => h.split("<tr").find((r) => r.includes(`data-hr-group="${n}"`) && !r.includes("hr-zone-detail"))!;
  const top = (h: string, n: string) => text(head(h, n).slice(head(h, n).indexOf("</td>"))).replace(/ ?\+\d$/, "");
  const zones = (h: string, n: string) => h.split("<tr").filter((r) => r.includes(`data-hr-group="${n}"`) && r.includes("hr-zone-detail")).map((r) => text(r).replace(/ZONE \d/, ""));
  const soccer = act("soccer", "16:00", "17:30", { zone_sec: [600, 1200, 1200, 1200, 900, 300], avg_hr: 140 });
  const run = act("running", "07:00", "07:40", { zone_sec: [0, 600, 1200, 600, 0, 0], avg_hr: 135 }), gym = act("weightlifting", "19:30", "20:15", { zone_sec: [1350, 1350, 0, 0, 0, 0], avg_hr: 98 });
  it("오전 러닝 + 오후 팀훈련 + 야간 웨이트: 묶음 셋, 서로 섞이지 않는다", () => {
    const h = T([gym, soccer, run]);
    expect(names(h)).toEqual(["축구", "러닝", "웨이트"]); expect([top(h, "축구"), top(h, "러닝"), top(h, "웨이트")]).toEqual(["90분 평균 140", "40분 평균 135", "45분 평균 98"]);
    expect(head(h, "축구")).toContain("+2</span>"); expect(head(h, "축구")).toContain("이날 다른 활동: 러닝 40분, 웨이트 45분"); expect(head(h, "축구")).toContain('<option value="웨이트"'); expect(head(h, "축구")).toContain("러닝 (1일)");
    expect(zones(h, "축구")).toEqual(["5'00\" (6%)", "15'00\" (17%)", "20'00\" (22%)", "20'00\" (22%)", "20'00\" (22%)", "10'00\" (11%)"]);
    expect(zones(h, "러닝")).toEqual(["0'00\" (0%)", "0'00\" (0%)", "10'00\" (25%)", "20'00\" (50%)", "10'00\" (25%)", "0'00\" (0%)"]); expect(zones(h, "웨이트")[5]).toBe("22'30\" (50%)");
  });
  it("같은 종류 두 번은 합치고, 하나씩은 시작 시각과 함께 남는다", () => {
    const h = T([act("weightlifting", "09:00", "09:30", { avg_hr: 90, zone_sec: [1800, 0, 0, 0, 0, 0] }), act("functional fitness", "17:00", "18:30", { avg_hr: 110, zone_sec: [5400, 0, 0, 0, 0, 0] })]);
    expect(names(h)).toEqual(["웨이트"]); expect(top(h, "웨이트")).toBe("120분 평균 105"); expect(h).toContain("09:00 근력 운동 30분 · 평균 90\n17:00 체력 훈련 90분 · 평균 110");
  });
  it("종류가 비었거나 activity 면 미확인으로 맨 아래, 모르는 이름은 그 이름으로", () => {
    const h = T([act("activity", "23:38", "23:52"), act(null, "10:00", "10:30"), act("yoga", "08:00", "08:30"), soccer]); expect(names(h)).toEqual(["축구", "yoga", "종류 미확인"]); expect(top(h, "종류 미확인")).toStartWith("44분"); expect(h).toContain("종류 미확인 활동: 01/07. 선수가 WHOOP 앱에서");
    expect(names(T([act('"><img src=x>', "08:00", "08:30")]))).toHaveLength(1); expect(T([act('"><img src=x>', "08:00", "08:30")])).not.toContain("<img");
  });
  it("그 종류를 하지 않은 날은 0분이 아니라 —, 평균 심박이 없으면 시간만", () => {
    const h = H.tableRows(["2030-01-06", D], [gym, act("soccer", "10:00", "11:00", { date: "2030-01-06" })], "x"); expect(zones(h, "축구")[0]).toEndWith("—"); expect(zones(h, "웨이트")[0]).toStartWith("—");
    expect(head(h, "축구")).toContain("—  <span".replace("  ", " ")); // 축구를 안 한 날에도 웨이트가 있었다고 알린다
    expect(top(T([act("weightlifting", "09:00", "09:30", { avg_hr: null })]), "웨이트")).toBe("30분");
  });
  it("걷기만 있으면 기록 없음", () => expect(T([act("walking", "10:00", "10:30")])).toContain("기록 없음"));
  it("선수 카드는 뒤에 잡힌 짧은 활동보다 축구를 먼저", () => {
    const h = H.html([act("activity", "23:38", "23:52"), soccer]); expect(h.slice(0, h.indexOf("hr-key"))).toContain("축구"); expect(h.slice(h.indexOf("다른 활동"))).toContain("종류 미확인");
    expect(H.html([act("activity", "23:38", "23:52")])).toContain("종류 미확인");
  });
});

describe("워치 운동: 거리와 심박 (모두 가상 값)", () => {
  const D = "2030-01-07";
  const w = (o: object = {}) => row({ source: "apple", sport: "running", local_start: "07:00:00", started_at: `${D}T07:00:00Z`, ended_at: `${D}T07:42:00Z`, moving_sec: 2400, distance_m: 6200, zone_sec: [0, 300, 900, 900, 300, 0], avg_hr: 148, recorded_pct: 95, hr_max_guess: true, ...o });
  const T = (rows: any[], dates = [D]) => H.tableRows(dates, rows, "x"), plain = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  it("거리는 러닝에만, 멈춘 시간은 빼고, 접어도 거리 줄은 남는다", () => {
    const h = T([w()]); expect(plain(h)).toContain("40분 평균 148"); expect(plain(h)).toContain("거리 6.2km"); expect(h).toContain("최대 심박은 추정");
    H.setFolded(true); expect(T([w()]).split("<tr").find((r) => r.includes("6.2km"))).not.toMatch(/^[^>]* hidden/); H.setFolded(false);
    expect(T([w({ sport: "weightlifting" })])).not.toContain("거리</td>"); expect(H.html([w()])).toContain("40분 · 6.2km");
  });
  it("심박이 없어도 거리와 시간은 보여준다. 0으로 적지 않는다", () => {
    for (const z of [null, [0, 0, 0, 0, 0, 0]]) {
      const h = T([w({ zone_sec: z, avg_hr: null })]); expect(plain(h)).toContain("40분 심박 없음"); expect(plain(h)).toContain("6.2km"); expect(h).not.toContain("NaN"); expect(plain(h)).toContain("ZONE 5 —"); expect(H.html([w({ zone_sec: z, avg_hr: null })])).toContain("심박 기록 없음");
    }
  });
  it("WHOOP 과 워치를 함께 차면 한 활동: 심박은 더 잡힌 쪽, 거리는 워치", () => {
    const p = row({ sport: "running", local_start: "07:01:00", started_at: `${D}T07:01:00Z`, ended_at: `${D}T07:41:00Z`, zone_sec: [0, 0, 0, 2400, 0, 0], recorded_pct: 99 });
    const [v, ...rest] = H.list([w(), p]); expect(rest).toHaveLength(0); expect(v).toMatchObject({ source: "WHOOP", distance: 6200, distSource: "Apple Watch", length: 40 });
    expect(H.list([w({ recorded_pct: 99 }), p])[0].source).toBe("WHOOP"); expect(H.list([w({ recorded_pct: 100 }), p])[0].source).toBe("Apple Watch");
    expect(H.list([w(), row({ ...p, sport: "activity" })])[0].sport).toBe("러닝");
    expect(H.list([w(), row({ ...p, started_at: `${D}T07:30:00Z`, ended_at: `${D}T08:30:00Z` })])).toHaveLength(2); // 12분만 겹침
    expect(H.list([w(), w({ external_id: "b" })])).toHaveLength(2); // 같은 기기끼리는 합치지 않는다
  });
  it("하루 러닝 두 번은 합계, 웨이트와 섞이지 않는다", () => {
    const h = T([w(), w({ local_start: "18:00", started_at: `${D}T18:00:00Z`, ended_at: `${D}T18:30:00Z`, moving_sec: 1800, distance_m: 5000 }), w({ sport: "weightlifting", local_start: "20:00", started_at: `${D}T20:00:00Z`, ended_at: `${D}T20:45:00Z`, moving_sec: null, distance_m: null })]);
    expect(plain(h)).toContain("70분"); expect(plain(h)).toContain("11.2km"); expect(plain(h)).toContain("45분"); expect(h.match(/>거리<\/td>/g)).toHaveLength(1);
  });
  it("WHOOP 만 있으면 워치 안내와 거리 줄이 없다", () => { const h = T([row()]); expect(h).not.toContain("워치"); expect(h).not.toContain("거리</td>"); });
});

it("훈련이 아닌 활동 목록이 예약(morning-schedule.sql)과 같다", async () => {
  const js = (await Bun.file(new URL("../session-hr.js", import.meta.url)).text()).match(/NOT_TRAINING = new Set\(\[([^\]]+)\]/)![1];
  const sql = (await Bun.file(new URL("../../supabase/morning-schedule.sql", import.meta.url)).text()).match(/lower\(coalesce\(h\.sport, ''\)\) not in \(([^)]+)\)/)![1];
  const names = (s: string) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  expect(names(sql)).toEqual(names(js));
});
