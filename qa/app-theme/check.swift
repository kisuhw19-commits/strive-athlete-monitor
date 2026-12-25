// iPhone 색 계산이 기준표와 같은지 본다: swiftc ThemeColors.swift main.swift 로 묶어 실행 (app-check.yml)
import Foundation
let rows = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [[String: Any]]
var bad = 0
for row in rows {
    let theme = (row["theme"] as? [String: Any])?.compactMapValues { $0 as? String }
    let p = Palette(theme: theme), want = row["palette"] as! [String: String]
    var mine: [String: String] = [:]
    for c in Mirror(reflecting: p).children { mine[c.label!] = c.value as? String }
    if mine != want { bad += 1; print("다름:", row["name"]!, mine, want) }
    for (c, w) in row["chart"] as! [String: String] where p.visible(c) != w { bad += 1; print("차트 다름:", row["name"]!, c, p.visible(c), w) }
}
print("테마 \(rows.count)개, 다른 것 \(bad)개")
exit(bad == 0 && rows.count >= 8 ? 0 : 1)
