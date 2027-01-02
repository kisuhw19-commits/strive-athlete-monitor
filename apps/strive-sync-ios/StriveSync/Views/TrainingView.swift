// TrainingView.swift — "훈련 데이터": "오늘"의 요약 카드와 "기록" 탭에서 펼치는 내용.
// 숫자는 서버(get_my_training)가 준 그대로다. 안드로이드 ui/TrainingSection.kt 와 같은 모양·같은 동작.

import SwiftUI
import UserNotifications

/// "오늘"과 "기록"이 함께 쓰는 훈련 데이터. 기록 탭에서 펼쳐 둔 항목도 여기에 둔다 (처음에는 훈련 데이터)
@MainActor
final class TrainingModel: ObservableObject {
    @Published private(set) var today: TrainingData?
    @Published private(set) var shown: TrainingData?
    @Published private(set) var isLoading = false
    @Published private(set) var failed = false
    @Published var section: MyStatsView.SectionKey? = .training
    private var asked: String?      // nil 이면 오늘
    private var turn = 0

    /// 홈의 "자세히 보기"나 알림에서 온 것. 훈련 데이터를 펼치고 그 날짜를 보인다
    func open(_ date: String? = nil) {
        section = .training
        if asked != date { asked = date; shown = nil }
    }

    func go(_ date: String) async { asked = date == today?.today ? nil : date; await reload() }

    /// 화면이 다시 그려져도 취소되지 않게 따로 띄운다
    func reload() async { await Task { await load() }.value }
    private func load() async {
        turn += 1
        let n = turn
        isLoading = true
        let r = await TrainingService.fetch(asked)
        guard n == turn else { return }          // 화살표를 빨리 누르면 마지막 날짜만 쓴다
        isLoading = false
        failed = r == nil
        if let r { shown = r; if r.date == r.today { today = r } }
    }

    func reloadToday() async {
        if asked == nil { await reload() } else { await Task { if let r = await TrainingService.fetch(nil) { today = r } }.value }
    }
}

enum TrainingService {
    /// 못 읽으면 nil
    static func fetch(_ date: String?) async -> TrainingData? {
        guard let token = await SupabaseAuth.shared.validAccessToken(),
              let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/get_my_training") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONEncoder().encode(date.map { ["p_date": $0] } ?? [:])
        guard let (data, resp) = try? await URLSession.shared.data(for: req), (resp as? HTTPURLResponse)?.statusCode == 200,
              let r = try? JSONDecoder().decode(TrainingData.self, from: data), r.ok else { return nil }
        return r
    }
}

/// 눌러서 들어온 훈련 데이터 알림의 날짜. 선수 탭이 열고 나서 비운다
@MainActor
final class TrainingPush: ObservableObject {
    static let shared = TrainingPush()
    @Published var date: String?
}

private func periodColor(_ period: String?) -> Color {
    switch period {
    case "morning": return Theme.visible(Color(hex: TrainingRule.morning(Theme.palette.accent)))
    case "evening": return Theme.visible(Color(hex: TrainingRule.evening(Theme.palette.accent)))
    default: return Theme.accent
    }
}

private func small(_ s: String) -> some View {
    Text(s).font(.footnote).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true)
}

// MARK: - "오늘" 탭

/// 요약. GPS 가 없으면 그리지 않는다
struct TrainingTodayCard: View {
    let data: TrainingData?
    let onMore: () -> Void

    var body: some View {
        if let day = data?.day, !day.gps.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    Text("오늘 훈련 데이터").font(.headline)
                    Spacer()
                    small(TrainingRule.head(day))
                }
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(TrainingMetric.gps, id: \.self) { m in cell(m.title, TrainingRule.value(m, m.of(day))) }
                    cell("최고 속도", TrainingRule.speed(day.maxv))
                    Button(action: onMore) {
                        Text("자세히 보기").font(.subheadline).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(Theme.link)
                }
            }
            .cardBox()
        }
    }

    private func cell(_ title: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            small(title)
            Text(value).font(.title3).fontWeight(.bold).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
        .accessibilityElement(children: .combine)
    }
}

/// 팀 훈련이 있는데 아직 GPS 가 없을 때. 알림을 꺼 두었으면 알려 준다고 하지 않는다
struct TrainingWaitingCard: View {
    let data: TrainingData?
    @State private var canNotify = false

    var body: some View {
        if !Config.isCenter, let data, data.team_plan == true, data.day?.gps.isEmpty != false {
            VStack(alignment: .leading, spacing: 8) {
                Text("오늘 훈련 데이터").font(.headline)
                small("아직 업로드되지 않았어요." + (canNotify ? " 올라오면 알려 드릴게요." : ""))
            }
            .cardBox()
            .task {
                let s = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
                canNotify = s == .authorized || s == .provisional
            }
        }
    }
}

// MARK: - "기록" 탭

struct TrainingSection: View {
    @ObservedObject var model: TrainingModel
    let onInput: () -> Void

    var body: some View {
        if let d = model.shown {
            content(d)
        } else if model.failed {
            VStack(alignment: .leading, spacing: 4) {
                small("훈련 데이터를 불러오지 못했어요.")
                Button { Task { await model.reload() } } label: { Text("다시 시도").frame(minHeight: 44) }.foregroundStyle(Theme.link)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            ProgressView().frame(maxWidth: .infinity).padding(24)
        }
    }

    private func content(_ d: TrainingData) -> some View {
        let day = d.day.flatMap { $0.isEmpty ? nil : $0 }
        let isToday = d.date == d.today
        let showGps = !Config.isCenter || (d.week ?? []).contains { $0.day?.gps.isEmpty == false }   // 센터는 코치 GPS 가 없다
        return VStack(alignment: .leading, spacing: 16) {
            if model.failed { small("새로 불러오지 못했어요. 마지막으로 불러온 기록입니다.") }
            dateBar(d, day, isToday)
            if day == nil { small(d.plan == "rest" ? "휴식" : "기록 없음").frame(maxWidth: .infinity).padding(.vertical, 8) }
            if showGps, day != nil || (isToday && d.team_plan == true && !Config.isCenter) {
                if let day, !day.gps.isEmpty { gps(d, day) } else { small(isToday ? "GPS는 아직 업로드되지 않았어요" : "GPS 기록 없음") }
            }
            if let day {
                rpe(day, isToday)
                srpe(d, day, isToday)
                if (d.matches ?? 0) < 3, !day.gps.isEmpty || day.srpe != nil, !Config.isCenter { small("경기 기록이 3번 쌓이면 내 경기와 비교해 드려요") }
                if let n = d.matches, n >= 3 { small("%는 60분 이상 뛴 내 최근 \(n)경기 평균과 비교한 값이에요") }
            }
            rule
            TrainingChart(data: d, metrics: showGps ? TrainingMetric.allCases : [.rpe, .srpe])
            rule
            totals(d, showGps ? TrainingMetric.gps + [.srpe] : [.srpe])
        }
    }

    private var rule: some View { Rectangle().fill(Theme.input).frame(height: 1) }

    private func dateBar(_ d: TrainingData, _ day: TrainingDay?, _ isToday: Bool) -> some View {
        HStack {
            arrow("chevron.left", "전날", d.date > d.first) { await model.go(TrainingRule.move(d.date, -1)) }
            VStack(spacing: 2) {
                Text(dateText(d.date) + (isToday ? " · 오늘" : "")).font(.callout).fontWeight(.bold)
                if let t = day.map(TrainingRule.head), !t.isEmpty { small(t) }
            }
            .frame(maxWidth: .infinity)
            arrow("chevron.right", "다음 날", !isToday) { await model.go(TrainingRule.move(d.date, 1)) }
        }
    }
    private func arrow(_ icon: String, _ label: String, _ on: Bool, _ go: @escaping () async -> Void) -> some View {
        Button { Task { await go() } } label: {
            Image(systemName: icon).font(.system(size: 16, weight: .semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .foregroundStyle(Theme.link).disabled(!on || model.isLoading).opacity(on ? 1 : 0.3).accessibilityLabel(label)
    }
    private func dateText(_ iso: String) -> String {
        let p = iso.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? "\(p[1])월 \(p[2])일 (\(TrendMath.weekday(iso)))" : iso
    }

    @ViewBuilder private func gps(_ d: TrainingData, _ day: TrainingDay) -> some View {
        let periods = TrainingRule.periods(day.gps.map(\.period))
        if periods.count > 1, !day.gps.contains(where: { $0.period == nil }) { TrainingLegend(periods: periods) }
        ForEach(TrainingMetric.gps, id: \.self) { m in
            TrainingCompare(title: m.title, value: TrainingRule.value(m, m.of(day)), pct: m.of(d.match_pct), parts: m.parts(day), note: m == .act ? "가속 + 감속 횟수" : nil)
        }
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("최고 속도").font(.subheadline)
            Spacer()
            Text(TrainingRule.speed(day.maxv)).font(.body).fontWeight(.bold).monospacedDigit()
            if d.maxv_best == true { small("최근 최고 기록") } else if let p = d.maxv_pct { small("최고의 \(Int(p))%") }
        }
        .accessibilityElement(children: .combine)
    }

    private func rpe(_ day: TrainingDay, _ isToday: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text("운동 강도 (RPE)").font(.subheadline).fontWeight(.semibold)
                small("내가 느낀 강도 · 10이 최대로 힘듦")
            }
            ForEach(day.rpe.indices, id: \.self) { i in
                let r = day.rpe[i]
                HStack(spacing: 8) {
                    small(TrainingRule.name(r.period)).frame(width: 36, alignment: .leading)
                    TrainingBar(fill: r.rpe / 10, parts: [TrainingPart(period: day.rpe.count > 1 ? r.period : nil, value: 1)])
                    Text(TrainingRule.rpe(r.rpe)).font(.body).fontWeight(.bold).monospacedDigit().frame(minWidth: 36, alignment: .trailing)
                }
                .accessibilityElement(children: .combine)
            }
            ForEach(Array((day.no_rpe ?? []).enumerated()), id: \.offset) { _, p in
                HStack(spacing: 8) {
                    small(TrainingRule.name(p)).frame(width: 36, alignment: .leading)
                    if isToday {
                        Button(action: onInput) {
                            Text("RPE 입력하기").font(.subheadline).fontWeight(.semibold).padding(.horizontal, 16).frame(minHeight: 44)
                                .background(RoundedRectangle(cornerRadius: 12).fill(Theme.input))
                        }
                        .buttonStyle(.plain)
                    } else { small("RPE 기록 없음") }
                }
            }
        }
    }

    @ViewBuilder private func srpe(_ d: TrainingData, _ day: TrainingDay, _ isToday: Bool) -> some View {
        TrainingCompare(title: "훈련 부하 (sRPE)", value: TrainingRule.value(.srpe, day.srpe), pct: d.match_pct?.srpe, parts: TrainingMetric.srpe.parts(day), note: "RPE × 훈련 시간(분)")
        if day.srpe == nil, !day.rpe.isEmpty { small(isToday && day.gps.isEmpty ? "GPS가 올라오면 계산돼요" : "훈련 시간을 몰라 계산하지 못했어요") }
    }

    private func totals(_ d: TrainingData, _ metrics: [TrainingMetric]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(d.hasThisWeek ? "이번 주 총 누적" : "그 주 총 누적").font(.callout).fontWeight(.bold)
                small("월요일부터 \(d.date == d.today ? "오늘" : TrendMath.monthDay(d.date))까지 · 지난 4주의 같은 요일까지 평균과 비교")
            }
            ForEach(metrics, id: \.self) { m in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m == .srpe ? "훈련 부하 (sRPE)" : m.title).font(.subheadline)
                        if m == .srpe, let n = d.total_no_rpe, n > 0 { small("RPE 없는 훈련 \(n)번") }
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(TrainingRule.value(m, m.of(d.total))).font(.body).fontWeight(.bold).monospacedDigit()
                        if let t = TrainingRule.versus(m.of(d.vs)) { small(t) }
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}

// MARK: - 조각

private struct TrainingLegend: View {
    let periods: [String]
    var body: some View {
        HStack(spacing: 14) {
            ForEach(periods, id: \.self) { p in
                HStack(spacing: 5) { RoundedRectangle(cornerRadius: 3).fill(periodColor(p)).frame(width: 10, height: 10); small(TrainingRule.name(p)) }
            }
        }
    }
}

/// 가로 막대. 두 번 훈련한 날은 두 색. 1을 넘으면 끝까지만 채운다
private struct TrainingBar: View {
    let fill: Double
    let parts: [TrainingPart]
    var body: some View {
        GeometryReader { g in
            let sum = parts.reduce(0) { $0 + $1.value }, width = g.size.width * CGFloat(min(max(fill, 0), 1))
            HStack(spacing: 0) {
                ForEach(parts.indices, id: \.self) { i in
                    Rectangle().fill(periodColor(parts[i].period))
                        .frame(width: sum > 0 ? width * CGFloat(parts[i].value / sum) : 0)
                }
                Spacer(minLength: 0)
            }
            .background(Theme.input)
            .clipShape(Capsule())
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }
}

/// 값, 내 경기 평균 대비 %, 막대
private struct TrainingCompare: View {
    let title: String
    let value: String
    let pct: Double?
    let parts: [TrainingPart]
    let note: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline)
                    if let note { small(note) }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 2) {
                    Text(value).font(.body).fontWeight(.bold).monospacedDigit()
                    if let t = TrainingRule.split(parts) { small(t) }
                }
                if let pct {
                    Text("\(Int(pct))%").font(.subheadline).foregroundStyle(Theme.muted).monospacedDigit().frame(minWidth: 46, alignment: .trailing)
                        .accessibilityLabel("내 경기 평균의 \(Int(pct))퍼센트")
                }
            }
            if let pct { TrainingBar(fill: pct / 100, parts: parts.count > 1 ? parts : parts.map { TrainingPart(period: nil, value: $0.value) }) }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TrainingChart: View {
    struct Bar { let label: String; let sub: String; let strong: Bool; let parts: [TrainingPart]; let total: Double? }
    let data: TrainingData
    let metrics: [TrainingMetric]
    @State private var weeks = false
    @State private var picked = TrainingMetric.td
    private var m: TrainingMetric { metrics.contains(picked) ? picked : metrics[0] }

    private var bars: [Bar] {
        if weeks {
            let all = data.weeks ?? []
            return all.enumerated().map { i, w in
                let v = m.of(w), last = i == all.count - 1
                return Bar(label: last && data.hasThisWeek ? "이번 주" : TrendMath.monthDay(w.start) + "~", sub: "", strong: last, parts: v.map { [TrainingPart(period: nil, value: $0)] } ?? [], total: v)
            }
        }
        return (data.week ?? []).map { w in
            Bar(label: TrendMath.weekday(w.date), sub: TrendMath.monthDay(w.date), strong: w.date == data.date, parts: m.parts(w.day), total: m.of(w.day))
        }
    }

    var body: some View {
        let bars = self.bars
        let two = weeks ? [] : TrainingRule.periods(bars.filter { $0.parts.count > 1 }.flatMap { $0.parts.map(\.period) })
        VStack(alignment: .leading, spacing: 12) {
            Picker("기간", selection: $weeks) {
                Text(data.hasThisWeek ? "이번 주" : "한 주").tag(false)
                Text("4주").tag(true)
            }
            .pickerStyle(.segmented)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(metrics, id: \.self) { x in
                        let on = x == m
                        Button { picked = x } label: {
                            Text(x.title).font(.subheadline).fontWeight(on ? .bold : .regular).foregroundStyle(on ? Theme.onAccent : Theme.text)
                                .padding(.horizontal, 14).frame(minHeight: 40).background(Capsule().fill(on ? Theme.accent : Theme.input))
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
            }
            if bars.allSatisfy({ $0.parts.isEmpty }) {
                small("이 기간에는 기록이 없어요").frame(maxWidth: .infinity).padding(.vertical, 24)
            } else {
                plot(bars)
            }
            small(caption)
            if two.count > 1 { TrainingLegend(periods: two) }
        }
    }

    private var caption: String {
        if weeks { return m == .rpe ? "한 주 평균" : "한 주 합계" + (m.unit.isEmpty ? "" : " (\(m.unit))") }
        return m.unit.isEmpty ? "하루 값" : "하루 합계 (\(m.unit))"
    }

    /// 두 번 훈련한 날만 나눠 쌓고, RPE 는 더할 수 없어 나란히 세운다
    private func plot(_ bars: [Bar]) -> some View {
        let side = m == .rpe && !weeks
        let top = m == .rpe ? 10 : max(bars.compactMap(\.total).max() ?? 1, 1)
        let tall = { (v: Double) -> CGFloat in max(120 * CGFloat(min(max(v / top, 0), 1)), 2) }
        return HStack(alignment: .bottom, spacing: 0) {
            ForEach(bars.indices, id: \.self) { i in
                let b = bars[i], two = b.parts.count > 1
                let one = b.strong ? Theme.accent : Theme.muted.opacity(0.55)
                let text = side ? b.parts.map { TrainingRule.rpe($0.value) }.joined(separator: "·")
                    : b.total.map { m == .rpe ? TrainingRule.rpe($0) : TrainingRule.number($0) } ?? ""
                VStack(spacing: 0) {
                    Text(text).font(.system(size: 11, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.6).padding(.bottom, 3)
                    if side {
                        HStack(alignment: .bottom, spacing: 2) {
                            ForEach(b.parts.indices, id: \.self) { k in
                                UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4).fill(two ? periodColor(b.parts[k].period) : one)
                                    .frame(width: two ? 12 : 24, height: tall(b.parts[k].value))
                            }
                        }
                    } else {
                        VStack(spacing: 0) {
                            ForEach(Array(b.parts.indices.reversed()), id: \.self) { k in
                                if b.parts[k].value > 0 || !two { Rectangle().fill(two ? periodColor(b.parts[k].period) : one).frame(height: tall(b.parts[k].value)) }
                            }
                        }
                        .frame(width: bars.count > 4 ? 24 : 36)
                        .clipShape(UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4))
                    }
                    Rectangle().fill(Theme.muted.opacity(0.35)).frame(height: 1).padding(.bottom, 5)
                    Text(b.label).font(.system(size: 12, weight: b.strong ? .bold : .regular)).foregroundStyle(b.strong ? Theme.text : Theme.muted).lineLimit(1)
                    if !b.sub.isEmpty { Text(b.sub).font(.system(size: 10)).foregroundStyle(Theme.muted).lineLimit(1) }
                }
                .frame(maxWidth: .infinity)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(b.label) \(m.title) \(text.isEmpty ? "기록 없음" : text)")
            }
        }
    }
}
