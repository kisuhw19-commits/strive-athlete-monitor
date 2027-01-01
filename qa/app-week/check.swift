// iPhone 일정 규칙이 기준표와 같은지 본다: swiftc WeekRule.swift main.swift 로 묶어 실행 (app-check.yml)
import Foundation
let table = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
var bad = 0
let start = table["start"] as! [[Any]], days = table["day"] as! [[String: Any]]
for r in start {
    let got = WeekRule.start(today: r[0] as! String, offset: r[1] as! Int, center: r[2] as! Bool), want = r[3] as? String
    if got != want { bad += 1; print("시작 다름:", r, got ?? "없음") }
}
let months = table["month"] as! [[Any]]
for r in months {
    let got = WeekRule.month(today: r[0] as! String, offset: r[1] as! Int)
    if got?.month != r[2] as? String || got?.starts != r[3] as? [String] { bad += 1; print("한 달 다름:", r, got as Any) }
}
for r in days {
    let s = (r["sessions"] as! [[Any]]).map { (kind: $0[0] as? String, title: $0[1] as? String) }
    let d = WeekRule.Day(type: r["type"] as! String, sessions: s, center: r["center"] as? Bool ?? false)
    if [d.kind, d.label, d.read] != ["kind", "label", "read"].map({ r[$0] as! String }) { bad += 1; print("하루 다름:", r, d) }
}
print("한 주 \(start.count)개, 한 달 \(months.count)개, 하루 \(days.count)개, 다른 것 \(bad)개")
exit(bad == 0 && start.count >= 10 && months.count >= 5 && days.count >= 10 ? 0 : 1)
