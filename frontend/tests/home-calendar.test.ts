import { expect, test } from "bun:test";
import "../rx-days.js";
import "../sched-range.js";
import "../theme-colors.js";
import "../home-calendar.js";
const { StriveHomeCal: C, StriveRx, StriveRange, StriveTheme } = globalThis as any;
const mdRank = (off: number) => (off >= 3 ? off + 1.5 : off > 0 ? off + 0.1 : -off); // coach-dashboard.html 의 mdRank
const K = (over = {}) => ({
  ym: "2026-12", today: "2026-12-28", open: null, days: [], rx: [], personal: false, mdRank, mdMatches: StriveRange.mdMatches, onDay: StriveRx.onDay, rxTiming: StriveRx.timingText,
  typeText: (t: string) => (({ training: "훈련", rest: "휴식", gym: "보강" }) as any)[t] || t, timeText: (_d: string, t: string) => (t || "").slice(0, 5), log: () => "", ...over,
});
const day = (html: string, d: string) => html.split(`data-day="${d}"`)[1].split("</li>\n")[0].split("<li class=\"hc-day")[0];

test("달 넘기기와 말일", () => {
  expect(C.addMonth("2026-12", 1)).toBe("2027-01"); expect(C.addMonth("2027-01", -1)).toBe("2026-12");
  expect(["2026-02", "2026-04", "2026-12", "2028-02"].map((m) => C.monthDays(m).length)).toEqual([28, 30, 31, 29]);
  expect(C.title("2027-01", "2026-12-28")).toBe("2027년 1월 일정"); expect(C.title("2026-12", "2026-12-28")).toBe("12월 일정");
});
test("MD 는 다른 달 경기도 보고, 개인 경기는 팀 MD 에 넣지 않는다", () => {
  const m = { opponent: "상대 A" };
  expect(day(C.html(K({ days: [{ date: "2027-01-01", matches: [m] }] })), "2026-12-30")).toContain(">MD-2<");
  expect(C.html(K({ days: [{ date: "2027-01-01", matches: [{ ...m, owner_player_id: "VT-01" }] }] }))).not.toContain("hc-md");
});
test("하루 두 번 훈련은 접힌 줄에 모두, 일정 없음과 휴식을 구분한다", () => {
  const h = C.html(K({ days: [{ date: "2026-12-28", plans: [{ session_type: "training", title: "오후", session_time: "16:00" }, { session_type: "training", title: "오전", session_time: "10:00" }] }, { date: "2026-12-29", plans: [{ session_type: "rest" }] }] }));
  const today = day(h, "2026-12-28");
  expect(today.indexOf("오전")).toBeLessThan(today.indexOf("오후")); expect(today).toContain("<em>오늘</em>");
  expect(day(h, "2026-12-29")).toContain("휴식"); expect(day(h, "2026-12-29")).not.toContain("일정 없음"); expect(day(h, "2026-12-30")).toContain("일정 없음");
});
test("개별·보강은 인원수로 묶고, 이름은 안전하게 넣는다", () => {
  const plans = ["a", "a", "b"].map((id) => ({ player_id: id, player_name: "<b>x</b>", session_type: "gym" }));
  const h = day(C.html(K({ open: "2026-12-28", days: [{ date: "2026-12-28", plans }], rx: [{ player_id: "a", player_name: "가", title: "보강", from_date: "2026-12-28", to_date: "2026-12-28", status: "active" }] })), "2026-12-28");
  expect(h).toContain("개별 2명 · 보강 1명"); expect(h).toContain("&lt;b&gt;x"); expect(h).not.toContain("<b>x</b>");
});
test("오늘 색은 카드와 구분되고 글자가 읽힌다", () => {
  for (const [card_bg, body_text, button_bg] of [["#a82b50", "#f2f4f7", "#a82b50"], ["#ffffff", "#0f172a", "#1d4ed8"], ["#f5e642", "#111111", "#f5e642"], ["#14161c", "#f2f4f7", undefined]]) {
    const v = StriveTheme.vars({ card_bg, body_text, button_bg });
    expect(StriveTheme.contrast(v["--th-today-bg"], card_bg)).toBeGreaterThanOrEqual(3);
    expect(StriveTheme.contrast(v["--th-today-on"], v["--th-today-bg"])).toBeGreaterThanOrEqual(4.5);
  }
});
