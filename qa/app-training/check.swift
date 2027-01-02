// iPhone "훈련 데이터" 규칙 시험. 안드로이드 LogicTest 와 같은 경우를 본다. app-check.yml 이 TrainingRule.swift 와 함께 돌린다.
import Foundation

var bad = 0
func same<T: Equatable>(_ name: String, _ a: T, _ b: T) { if a != b { bad += 1; print("실패: \(name) | \(a) | \(b)") } }
let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let d = try JSONDecoder().decode(TrainingData.self, from: data)
var day = d.day!
let M = TrainingMetric.td
same("나눈 값", M.parts(day), [TrainingPart(period: "morning", value: 3120), TrainingPart(period: "afternoon", value: 5840)])
same("나눈 글자", TrainingRule.split(M.parts(day)), "3,120 + 5,840")
same("sRPE 를 나눈 글자", TrainingRule.split(TrainingMetric.srpe.parts(day)), "224 + 492")
same("머리글", TrainingRule.head(day), "오전 + 오후 · 138분")
same("RPE 는 따로", TrainingMetric.rpe.parts(day).map(\.value), [4, 6])
day.gps[0].period = nil
same("시간대를 모르면 한 색", M.parts(day), [TrainingPart(period: nil, value: 8960)])
day = d.day!; day.gps.removeLast(); day.rpe = []; day.mins = 56
same("오전만", TrainingRule.head(day), "오전 · 56분")
same("없음", TrainingRule.value(M, nil), "—"); same("0", TrainingRule.value(M, 0), "0m"); same("속도", TrainingRule.speed(29.4), "29.4km/h")
same("같음", TrainingRule.versus(0), "4주 평균과 같음"); same("많음", TrainingRule.versus(7), "4주 평균 대비 ⬆\u{FE0E} 7%"); same("적음", TrainingRule.versus(-12), "4주 평균 대비 ⬇\u{FE0E} 12%"); same("비교 없음", TrainingRule.versus(nil), nil)
same("라임 구단", TrainingRule.morning("#a3e635"), "#3b82f6"); same("파란 구단", TrainingRule.morning("#2563eb"), "#f97316"); same("보라 구단", TrainingRule.evening("#9333ea"), "#14b8a6")
same("알림 날짜", TrainingRule.pushDate("training", "2027-01-02"), "2027-01-02"); same("다른 알림", TrainingRule.pushDate("workout", "2027-01-02"), nil); same("날짜가 아님", TrainingRule.pushDate("training", "어제"), nil)
same("전날", TrainingRule.move("2027-01-01", -1), "2026-12-31"); same("한 주", d.week?.count, 7); same("4주", d.weeks?.count, 4); same("이번 주", d.hasThisWeek, true)
// 기록이 없는 선수에게 오는 답도 읽힌다
let none = try JSONDecoder().decode(TrainingData.self, from: Data(#"{"ok":true,"date":"2027-01-07","today":"2027-01-07","first":"2026-10-09","day":null,"matches":0,"match_pct":null}"#.utf8))
same("빈 기록", none.day == nil && none.week == nil, true)
print(bad == 0 ? "훈련 데이터 규칙: 모두 통과" : "실패 \(bad)")
exit(bad == 0 ? 0 : 1)
