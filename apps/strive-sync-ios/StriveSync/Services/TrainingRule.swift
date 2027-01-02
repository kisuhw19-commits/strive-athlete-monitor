// TrainingRule.swift — 선수 앱 "훈련 데이터"의 값, 글자, 색 규칙.
// 계산은 서버(get_my_training, 명세 §5.5 D-11)가 하고 앱은 보여주기만 한다.
// 안드로이드 stats/TrainingService.kt 와 같은 규칙. 시험은 qa/app-training/check.swift

import Foundation

struct TrainingData: Codable {
    let ok: Bool
    var date = "", today = "", first = ""
    var day: TrainingDay?
    var plan: String?
    var team_plan: Bool?
    var matches: Int?
    var match_avg: TrainingSum?
    var match_pct: TrainingSum?
    var maxv_pct: Double?
    var maxv_best: Bool?
    var week: [TrainingWeekDay]?
    var weeks: [TrainingWeek]?
    var total: TrainingSum?
    var total_no_rpe: Int?
    var vs: TrainingSum?

    var hasThisWeek: Bool { (week ?? []).contains { $0.date == today } }
}

/// td 총거리, hs 고속(스프린트 포함), sp 스프린트, act 고강도 액션
struct TrainingSum: Codable { var td: Double?; var hs: Double?; var sp: Double?; var act: Double?; var srpe: Double? }

struct TrainingGps: Codable {
    var period: String?
    var td: Double?; var hs: Double?; var sp: Double?; var act: Double?; var maxv: Double?; var mins: Double?
}

struct TrainingRpe: Codable { var period: String?; var rpe: Double; var mins: Double?; var srpe: Double? }

struct TrainingDay: Codable {
    var gps: [TrainingGps]
    var rpe: [TrainingRpe]
    var no_rpe: [String?]?
    var td: Double?; var hs: Double?; var sp: Double?; var act: Double?; var maxv: Double?; var mins: Double?; var srpe: Double?

    var isEmpty: Bool { gps.isEmpty && rpe.isEmpty }
}

struct TrainingWeekDay: Codable { let date: String; var plan: String?; var day: TrainingDay? }

struct TrainingWeek: Codable {
    let start: String
    var td: Double?; var hs: Double?; var sp: Double?; var act: Double?; var srpe: Double?; var rpe: Double?
}

struct TrainingPart: Equatable { let period: String?; let value: Double }

enum TrainingMetric: String, CaseIterable {
    case td = "총거리", hs = "고속", sp = "스프린트", act = "고강도 액션", rpe = "RPE", srpe = "sRPE"

    static let gps: [TrainingMetric] = [.td, .hs, .sp, .act]
    var title: String { rawValue }
    var unit: String { self == .act ? "회" : self == .rpe || self == .srpe ? "" : "m" }

    func of(_ s: TrainingSum?) -> Double? {
        switch self { case .td: return s?.td; case .hs: return s?.hs; case .sp: return s?.sp; case .act: return s?.act; case .srpe: return s?.srpe; case .rpe: return nil }
    }
    func of(_ d: TrainingDay?) -> Double? {
        switch self { case .td: return d?.td; case .hs: return d?.hs; case .sp: return d?.sp; case .act: return d?.act; case .srpe: return d?.srpe; case .rpe: return nil }
    }
    func of(_ w: TrainingWeek) -> Double? {
        switch self { case .td: return w.td; case .hs: return w.hs; case .sp: return w.sp; case .act: return w.act; case .srpe: return w.srpe; case .rpe: return w.rpe }
    }
    private func of(_ g: TrainingGps) -> Double? {
        switch self { case .td: return g.td; case .hs: return g.hs; case .sp: return g.sp; case .act: return g.act; default: return nil }
    }

    /// 오전·오후로 나눈 값. 시간대를 모르는 기록이 하나라도 있으면 나누지 않고 하루 값 하나 (시간대 nil)
    func parts(_ d: TrainingDay?) -> [TrainingPart] {
        guard let d else { return [] }
        if self == .rpe { return d.rpe.map { TrainingPart(period: $0.period, value: $0.rpe) } }   // 더하지 않고 나란히 세운다
        guard let total = of(d) else { return [] }
        let all: [(period: String?, value: Double?)] = self == .srpe ? d.rpe.map { ($0.period, $0.srpe) } : d.gps.map { ($0.period, of($0)) }
        if all.contains(where: { $0.period == nil || $0.value == nil }) { return [TrainingPart(period: nil, value: total)] }
        return all.map { TrainingPart(period: $0.period, value: $0.value ?? 0) }
    }
}

enum TrainingRule {
    static let order = ["morning", "afternoon", "evening"]
    private static let korea = Locale(identifier: "ko_KR")

    static func name(_ period: String?) -> String {
        switch period { case "morning": return "오전"; case "afternoon": return "오후"; case "evening": return "야간"; default: return "훈련" }
    }
    static func number(_ v: Double) -> String { Int(v.rounded()).formatted(.number.locale(korea)) }
    static func rpe(_ v: Double) -> String { v == v.rounded() ? "\(Int(v))" : String(format: "%.1f", v) }
    static func value(_ m: TrainingMetric, _ v: Double?) -> String {
        guard let v else { return "—" }
        return m == .rpe ? rpe(v) : number(v) + m.unit
    }
    static func speed(_ v: Double?) -> String { v.map { String(format: "%.1fkm/h", $0) } ?? "—" }

    static func periods(_ list: [String?]) -> [String] { order.filter { list.contains($0) } }
    /// "오후 · 82분", 두 번이면 "오전 + 오후 · 138분". 시간대를 모르면 시간만
    static func head(_ d: TrainingDay) -> String {
        let names = periods(d.gps.map(\.period) + d.rpe.map(\.period)).map { name($0) }.joined(separator: " + ")
        let mins = d.mins.flatMap { $0 > 0 ? "\(Int($0.rounded()))분" : nil } ?? ""
        return [names, mins].filter { !$0.isEmpty }.joined(separator: " · ")
    }
    /// "3,120 + 5,840". 한 번이면 없다
    static func split(_ parts: [TrainingPart]) -> String? {
        parts.count < 2 ? nil : parts.map { number($0.value) }.joined(separator: " + ")
    }
    static func versus(_ pct: Double?) -> String? {
        guard let p = pct.map({ Int($0.rounded()) }) else { return nil }
        return p == 0 ? "4주 평균과 같음" : "4주 평균 대비 \(p > 0 ? "⬆" : "⬇")\u{FE0E} \(abs(p))%"
    }

    /// 오전 색. 구단 강조색이 파란 계열이면 주황
    static func morning(_ accent: String) -> String { near(accent, "#3b82f6") ? "#f97316" : "#3b82f6" }
    static func evening(_ accent: String) -> String { near(accent, "#a855f7") ? "#14b8a6" : "#a855f7" }
    private static func near(_ a: String, _ b: String) -> Bool {
        func c(_ s: String) -> [Int] { let v = Int(s.dropFirst(), radix: 16) ?? 0; return [v >> 16 & 255, v >> 8 & 255, v & 255] }
        return zip(c(a), c(b)).map { ($0 - $1) * ($0 - $1) }.reduce(0, +) < 120 * 120
    }

    /// 알림에서 온 날짜. 날짜가 아니면 버린다
    static func pushDate(_ type: Any?, _ date: Any?) -> String? {
        guard type as? String == "training", let d = date as? String, d.range(of: "^\\d{4}-\\d{2}-\\d{2}$", options: .regularExpression) != nil else { return nil }
        return d
    }
    /// "2027-01-07" 에서 n 일 뒤
    static func move(_ date: String, _ n: Int) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "UTC"); f.dateFormat = "yyyy-MM-dd"
        return f.date(from: date).map { f.string(from: $0.addingTimeInterval(Double(n) * 86400)) } ?? date
    }
}
