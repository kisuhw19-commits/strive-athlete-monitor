// TrendCharts.swift — HOME 지표 차트.
// 가로축은 "기록이 있는 날"이 아니라 달력 날짜다. 막대·점·날짜 글자가 같은 칸(slot)의 가운데를 쓰므로 서로 어긋나지 않는다.
// 안드로이드 ui/TrendCharts.kt 와 같은 규칙·같은 모양을 유지한다.

import SwiftUI

// MARK: - 지표 정의

struct TrendMetric: Identifiable {
    enum Style { case bar, line }
    let title: String
    var note: String? = nil
    let unit: String
    let color: Color
    let style: Style
    var decimals = 0
    var fixedMax: Double? = nil      // 10점 만점처럼 최댓값이 정해진 지표
    var isDuration = false           // 시간(h) → "7:30"
    let value: (DayPoint) -> Double?
    var id: String { title }

    /// 차트 안 짧은 표기
    func short(_ v: Double) -> String {
        if isDuration {
            let m = Int((v * 60).rounded())
            return String(format: "%d:%02d", m / 60, m % 60)
        }
        return v.formatted(.number.precision(.fractionLength(decimals)).locale(Locale(identifier: "ko_KR")))
    }

    static let workout: [TrendMetric] = [
        .init(title: "총 거리", unit: "m", color: Color(red: 132/255, green: 204/255, blue: 22/255), style: .bar) { $0.total_distance_m },
        .init(title: "고속 주행 (HSR)", unit: "m", color: Color(red: 249/255, green: 115/255, blue: 22/255), style: .bar) { $0.hsr_distance_m },
        .init(title: "스프린트", unit: "m", color: Color(red: 239/255, green: 68/255, blue: 68/255), style: .bar) { $0.sprint_distance_m },
        .init(title: "최고 속도", unit: "km/h", color: Color(red: 234/255, green: 179/255, blue: 8/255), style: .line, decimals: 1) { $0.max_velocity_kmh },
        .init(title: "운동 강도 (RPE)", unit: "/10", color: Color(red: 34/255, green: 197/255, blue: 94/255), style: .bar, fixedMax: 10) { $0.rpe },
        .init(title: "훈련 부하 (sRPE)", unit: "AU", color: Color(red: 20/255, green: 184/255, blue: 166/255), style: .bar) { $0.srpe_au },
    ]

    // 서버는 모든 웰니스 항목을 "높을수록 좋음"으로 바꿔 보낸다 (get_my_stats).
    // 피로도·근육통은 선수가 답한 숫자 그대로 보이게 되돌린다 (2026-12-26, 소유자). 코치 웹은 서버 값을 쓴다
    static let wellness: [TrendMetric] = [
        .init(title: "피로도", note: "10이 매우 피곤", unit: "/10", color: Color(red: 249/255, green: 115/255, blue: 22/255), style: .bar, fixedMax: 10) { $0.wellness_fatigue.map { 11 - $0 } },
        .init(title: "근육통", note: "10이 심함", unit: "/10", color: Color(red: 239/255, green: 68/255, blue: 68/255), style: .bar, fixedMax: 10) { $0.wellness_soreness.map { 11 - $0 } },
        .init(title: "수면 점수", note: "높을수록 좋음", unit: "/10", color: Color(red: 99/255, green: 102/255, blue: 241/255), style: .bar, fixedMax: 10) { $0.wellness_sleep },
        .init(title: "스트레스 점수", note: "높을수록 좋음", unit: "/10", color: Color(red: 236/255, green: 72/255, blue: 153/255), style: .bar, fixedMax: 10) { $0.wellness_stress },
        .init(title: "기분 점수", note: "높을수록 좋음", unit: "/10", color: Color(red: 34/255, green: 197/255, blue: 94/255), style: .bar, fixedMax: 10) { $0.wellness_mood },
        .init(title: "체중", unit: "kg", color: Color(red: 180/255, green: 120/255, blue: 60/255), style: .line, decimals: 1) { $0.weight_kg },
    ]

    static let wearable: [TrendMetric] = [
        .init(title: "HRV", unit: "ms", color: Color(red: 236/255, green: 72/255, blue: 153/255), style: .line) { $0.hrv },
        .init(title: "안정시 심박", unit: "bpm", color: Color(red: 239/255, green: 68/255, blue: 68/255), style: .line) { $0.rhr },
        .init(title: "수면 시간", unit: "", color: Color(red: 99/255, green: 102/255, blue: 241/255), style: .bar, isDuration: true) { $0.sleep },
    ]
}

// MARK: - 달력 칸과 눈금 (순수 계산)

enum TrendMath {
    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC") ?? .current
        return c
    }()
    private static let iso: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// 오늘까지 count 일. 기록이 없는 날도 빠지지 않는다.
    static func dates(endingAt today: String, count: Int) -> [String] {
        guard let end = iso.date(from: today) else { return [] }
        return (0..<count).reversed().compactMap { calendar.date(byAdding: .day, value: -$0, to: end).map(iso.string) }
    }

    static func weekday(_ date: String) -> String {
        guard let d = iso.date(from: date) else { return "" }
        return ["일", "월", "화", "수", "목", "금", "토"][calendar.component(.weekday, from: d) - 1]
    }

    /// "2026-12-03" → "12/3"
    static func monthDay(_ date: String) -> String {
        let p = date.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? "\(p[1])/\(p[2])" : date
    }

    /// 떨어지는 숫자의 눈금 3~5개. minStep 보다 촘촘하게 나누지 않는다 (같은 숫자가 두 번 보이지 않게)
    static func ticks(_ values: [Double], fromZero: Bool, fixedMax: Double?, minStep: Double = 1) -> [Double] {
        if let fixedMax { return [0, fixedMax / 2, fixedMax] }
        guard let top = values.max(), let low = values.min() else { return [0, 1] }
        let bottom = fromZero ? 0 : low
        let span = max(top - bottom, fromZero ? 1 : max(abs(top) * 0.04, 0.5))
        let raw = max(span / 3, minStep), power = pow(10, floor(log10(raw)))
        let step = ([1, 2, 3, 4, 5, 10].first { $0 * power >= raw * 0.999 } ?? 10) * power
        let start = (bottom / step).rounded(.down)
        var end = (top / step).rounded(.up)
        if end <= start { end = start + 1 }
        return (0...Int(end - start)).map { (start + Double($0)) * step }
    }
}

// MARK: - 섹션 (기간 선택 + 카드 목록)

struct TrendSection: View {
    let days: [DayPoint]
    let today: String
    let metrics: [TrendMetric]
    @State private var range = 7

    var body: some View {
        let dates = TrendMath.dates(endingAt: today, count: range)
        let byDate = Dictionary(days.map { ($0.date, $0) }, uniquingKeysWith: { _, b in b })
        let series = metrics.map { m in (metric: m, values: dates.map { d in byDate[d].flatMap(m.value) }) }
        let empty = series.filter { s in s.values.allSatisfy { $0 == nil } }.map(\.metric.title)

        VStack(alignment: .leading, spacing: 12) {
            Picker("기간", selection: $range) {
                Text("7일").tag(7)
                Text("28일").tag(28)
            }
            .pickerStyle(.segmented)
            ForEach(series.filter { !empty.contains($0.metric.title) }, id: \.metric.id) { s in
                TrendCard(metric: s.metric, dates: dates, values: s.values)
                    .id("\(s.metric.id)-\(range)")
            }
            if !empty.isEmpty {
                Text("최근 \(range)일 기록 없음: \(empty.joined(separator: ", "))")
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
    }
}

// MARK: - 카드

struct TrendCard: View {
    let metric: TrendMetric
    let dates: [String]
    let values: [Double?]
    @State private var selected: Int?
    private var tone: Color { Theme.visible(metric.color) }

    private var isWeek: Bool { dates.count <= 7 }
    private var shown: Int { selected ?? values.lastIndex { $0 != nil } ?? dates.count - 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 7) {
                        Circle().fill(tone).frame(width: 8, height: 8)
                        Text(metric.title).font(.subheadline).fontWeight(.semibold)
                    }
                    if let note = metric.note {
                        Text(note).font(.caption2).foregroundStyle(Theme.muted).padding(.leading, 15)
                    }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 1) {
                    headline
                    Text(when(shown)).font(.caption2).foregroundStyle(Theme.muted)
                }
            }
            plot.frame(height: isWeek ? 140 : 128)
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(metric.title), \(when(shown)), \(values[shown].map { metric.short($0) + metric.unit } ?? "기록 없음")")
    }

    @ViewBuilder private var headline: some View {
        if let v = values[shown] {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                Text(metric.isDuration ? SleepText.format(v) : metric.short(v)).font(.title3).fontWeight(.bold)
                if !metric.unit.isEmpty { Text(metric.unit).font(.caption).foregroundStyle(Theme.muted) }
            }
        } else {
            Text("기록 없음").font(.subheadline).foregroundStyle(Theme.muted)
        }
    }

    private func when(_ i: Int) -> String {
        i == dates.count - 1 ? "오늘" : "\(TrendMath.monthDay(dates[i])) (\(TrendMath.weekday(dates[i])))"
    }

    private var plot: some View {
        GeometryReader { geo in
            let ticks = TrendMath.ticks(values.compactMap { $0 }, fromZero: metric.style == .bar, fixedMax: metric.fixedMax, minStep: pow(10, -Double(metric.decimals)))
            let lo = ticks.first ?? 0, hi = ticks.last ?? 1
            let gutter: CGFloat = isWeek ? 0 : 40            // 28일은 점마다 값을 쓰지 않으므로 오른쪽에 눈금 값을 둔다
            let top: CGFloat = isWeek ? 18 : 8, axis = geo.size.height - (isWeek ? 34 : 20)
            let bottom = axis - (isWeek && metric.style == .line ? 14 : 0)   // 선 아래쪽 값 글자 자리
            let slot = (geo.size.width - gutter) / CGFloat(dates.count)
            let x = { (i: Int) in slot * (CGFloat(i) + 0.5) }
            let y = { (v: Double) in bottom - (bottom - top) * CGFloat((v - lo) / (hi - lo)) }

            ZStack(alignment: .topLeading) {
                // 고른 날
                if let s = selected {
                    RoundedRectangle(cornerRadius: 6).fill(Theme.muted.opacity(0.14))
                        .frame(width: max(slot - 2, 6), height: geo.size.height).position(x: x(s), y: geo.size.height / 2)
                }
                // 눈금선
                ForEach(ticks, id: \.self) { t in
                    Rectangle().fill(Theme.muted.opacity(t == lo ? 0.35 : 0.14))
                        .frame(width: geo.size.width - gutter, height: 1).position(x: (geo.size.width - gutter) / 2, y: y(t))
                    if !isWeek {
                        Text(metric.short(t)).font(.system(size: 10)).foregroundStyle(Theme.muted)
                            .lineLimit(1).minimumScaleFactor(0.7)
                            .frame(width: gutter - 6, alignment: .leading)
                            .position(x: geo.size.width - gutter / 2 + 3, y: y(t))
                    }
                }
                if metric.style == .bar { bars(slot: slot, x: x, y: y, bottom: bottom) } else { line(x: x, y: y) }
                // 값과 날짜 — 막대·점과 같은 칸 가운데
                ForEach(dates.indices, id: \.self) { i in
                    if isWeek, let v = values[i] {
                        Text(metric.short(v)).font(.system(size: 11, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                            .frame(width: slot).position(x: x(i), y: y(v) + (isValley(i) ? 12 : -11))
                    }
                    dateLabel(i, slot: slot).position(x: x(i), y: isWeek ? axis + 19 : axis + 12)
                }
                // 누르는 영역
                HStack(spacing: 0) {
                    ForEach(dates.indices, id: \.self) { i in
                        Color.clear.contentShape(Rectangle()).frame(width: slot)
                            .onTapGesture { selected = selected == i ? nil : i }
                    }
                }
            }
        }
    }

    /// 앞뒤 기록보다 낮은 점은 선이 위로 지나가므로 값을 아래에 쓴다
    private func isValley(_ i: Int) -> Bool {
        guard metric.style == .line, let v = values[i] else { return false }
        let near = [values[..<i].last { $0 != nil } ?? nil, values[(i + 1)...].first { $0 != nil } ?? nil].compactMap { $0 }
        return !near.isEmpty && near.allSatisfy { $0 > v }
    }

    private func bars(slot: CGFloat, x: @escaping (Int) -> CGFloat, y: @escaping (Double) -> CGFloat, bottom: CGFloat) -> some View {
        ForEach(dates.indices, id: \.self) { i in
            if let v = values[i] {
                let h = max(bottom - y(v), 2)
                UnevenRoundedRectangle(topLeadingRadius: min(4, h), topTrailingRadius: min(4, h))
                    .fill(tone)
                    .frame(width: min(24, max(slot - 3, 3)), height: h)
                    .position(x: x(i), y: bottom - h / 2)
            }
        }
    }

    @ViewBuilder
    private func line(x: @escaping (Int) -> CGFloat, y: @escaping (Double) -> CGFloat) -> some View {
        let points = values.indices.compactMap { i in values[i].map { (i: i, v: $0) } }
        Path { p in
            for (k, pt) in points.enumerated() {
                let at = CGPoint(x: x(pt.i), y: y(pt.v))
                // 3일 넘게 비면 선을 끊어 "기록 없음"을 드러낸다
                if k > 0 && pt.i - points[k - 1].i <= 3 { p.addLine(to: at) } else { p.move(to: at) }
            }
        }
        .stroke(tone, style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
        ForEach(points, id: \.i) { pt in
            Circle().fill(tone).frame(width: isWeek ? 8 : 5, height: isWeek ? 8 : 5).position(x: x(pt.i), y: y(pt.v))
        }
    }

    @ViewBuilder
    private func dateLabel(_ i: Int, slot: CGFloat) -> some View {
        let isToday = i == dates.count - 1
        if isWeek {
            VStack(spacing: 1) {
                Text(isToday ? "오늘" : TrendMath.weekday(dates[i])).font(.system(size: 11, weight: isToday ? .bold : .regular))
                Text(TrendMath.monthDay(dates[i])).font(.system(size: 10))
            }
            .foregroundStyle(isToday ? AnyShapeStyle(Theme.text) : AnyShapeStyle(Theme.muted))
            .lineLimit(1).fixedSize()
        } else if (dates.count - 1 - i) % 7 == 0 {
            Text(isToday ? "오늘" : TrendMath.monthDay(dates[i]))
                .font(.system(size: 10, weight: isToday ? .bold : .regular))
                .foregroundStyle(isToday ? AnyShapeStyle(Theme.text) : AnyShapeStyle(Theme.muted))
                .lineLimit(1).fixedSize()
        }
    }
}
