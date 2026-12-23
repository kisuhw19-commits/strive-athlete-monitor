// MyStatsView.swift — 선수 본인 '내 상태' 화면.
// 3-섹션 아코디언 (운동/웰니스/웨어러블) + 날짜별 좌우 스와이프 (DayPager).
// get_my_stats() RPC → last_7d 범위에서 날짜별 지표 조회.
// §6.2 Q8: 처방 내용은 노출 X. Tier · raw 지표만.

import SwiftUI
import Charts

struct MyStatsView: View {
    @State private var stats: PlayerStats?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var refreshToken: Int = 0
    @State private var openedSection: SectionKey? = nil

    enum SectionKey: String, Hashable { case workout, wellness, wearable }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if isLoading {
                        ProgressView("불러오는 중…").padding(.top, 40)
                    } else if let errorMessage {
                        errorCard(errorMessage)
                    } else if let stats, stats.ok {
                        profileHeader(stats.player)
                        PlayerScheduleCompactSection(refreshToken: refreshToken)

                        dataSections(stats)

                        injuriesCard(stats.injuries_30d ?? [])
                        hintCard(stats)
                    } else {
                        errorCard(stats?.error ?? "데이터 없음")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 20)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("HOME")
            .task { await reload() }
            .refreshable {
                refreshToken &+= 1
                await reload()
            }
        }
    }

    // MARK: - 3-섹션 아코디언

    @ViewBuilder
    private func dataSections(_ stats: PlayerStats) -> some View {
        let days = stats.last_7d ?? []
        let defaultIdx = max(days.count - 1, 0)

        AccordionSection(
            title: "운동 지표 (GPS · RPE)",
            icon: "figure.run",
            isOpen: openedSection == .workout,
            onToggle: { toggle(.workout) }
        ) {
            if days.isEmpty {
                emptyHint("최근 데이터 없음")
            } else {
                WorkoutTrendCharts(days: days)
            }
        }

        AccordionSection(
            title: "웰니스 (모닝)",
            icon: "heart.text.square.fill",
            isOpen: openedSection == .wellness,
            onToggle: { toggle(.wellness) }
        ) {
            if days.isEmpty {
                emptyHint("최근 데이터 없음")
            } else {
                WellnessTrendCharts(days: days)
            }
        }

        AccordionSection(
            title: "웨어러블 (HRV · RHR · 수면)",
            icon: "applewatch",
            isOpen: openedSection == .wearable,
            onToggle: { toggle(.wearable) }
        ) {
            if days.isEmpty {
                emptyHint("최근 데이터 없음")
            } else {
                WearableTrendCharts(days: days)
            }
        }
    }

    private func toggle(_ sec: SectionKey) {
        withAnimation(.easeInOut(duration: 0.2)) {
            openedSection = (openedSection == sec) ? nil : sec
        }
    }

    // MARK: - 데이터 로드

    private func reload() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let r = try await PlayerStatsService.shared.fetch()
            self.stats = r
            if !r.ok {
                errorMessage = r.error ?? "알 수 없는 오류"
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - 섹션별 날짜 카드

    @ViewBuilder
    private func workoutDayCard(_ day: DayPoint) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            metricRow("Total Distance", fmtMeters(day.total_distance_m), icon: "location.north.line.fill", color: .blue)
            metricRow("HSR (High-Speed)", fmtMeters(day.hsr_distance_m), icon: "bolt.fill", color: .orange)
            metricRow("Sprint Distance", fmtMeters(day.sprint_distance_m), icon: "flame.fill", color: .red)
            metricRow("Max Velocity", fmtKmh(day.max_velocity_kmh), icon: "speedometer", color: .purple)
            metricRow("Player Load", fmtInt(day.player_load), icon: "figure.strengthtraining.traditional", color: .indigo)
            Divider()
            metricRow("RPE", fmtDecimal(day.rpe, decimals: 1), icon: "waveform.path.ecg", color: rpeBarColor(day.rpe))
            metricRow("Duration", day.duration_min.map { "\(Int($0))분" } ?? "—", icon: "clock.fill", color: .gray)
            metricRow("Training Load (sRPE)", day.srpe_au.map { "\(Int($0)) AU" } ?? "—", icon: "chart.bar.fill", color: .mint)
            if let sp = day.session_period {
                HStack {
                    Image(systemName: "calendar.badge.clock").foregroundStyle(.secondary).font(.caption)
                    Text("세션 시점: \(sessionPeriodLabel(sp))").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                }
                .padding(.top, 2)
            }
        }
    }

    @ViewBuilder
    private func wellnessDayCard(_ day: DayPoint) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if day.wellness_total != nil { metricRow("총점", fmtDecimal(day.wellness_total, decimals: 1), icon: "star.fill", color: .yellow) }
            metricRow("체중", day.weight_kg.map { String(format: "%.1f kg", $0) } ?? "—", icon: "scalemass.fill", color: .brown)
            let hasDetail = (day.wellness_sleep ?? day.wellness_fatigue ?? day.wellness_soreness ?? day.wellness_stress ?? day.wellness_mood) != nil
            if hasDetail {
                Divider()
                Text("세부 (10점 만점, 높을수록 좋음)").font(.caption).foregroundStyle(.secondary)
                if day.wellness_sleep != nil { metricRow("수면", wellnessScore(day.wellness_sleep), icon: "moon.fill", color: .indigo) }
                metricRow("피로도", wellnessScore(day.wellness_fatigue), icon: "battery.25", color: .orange)
                metricRow("근육 통증", wellnessScore(day.wellness_soreness), icon: "bandage.fill", color: .red)
                if day.wellness_stress != nil { metricRow("스트레스", wellnessScore(day.wellness_stress), icon: "exclamationmark.triangle.fill", color: .pink) }
                if day.wellness_mood != nil { metricRow("기분", wellnessScore(day.wellness_mood), icon: "face.smiling.fill", color: .green) }
            }
        }
    }

    @ViewBuilder
    private func wearableDayCard(_ day: DayPoint) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            metricRow("HRV", day.hrv.map { String(format: "%.0f ms", $0) } ?? "—", icon: "heart.fill", color: .pink)
            metricRow("RHR (안정시 심박)", day.rhr.map { String(format: "%.0f bpm", $0) } ?? "—", icon: "heart.text.square.fill", color: .red)
            metricRow("수면", day.sleep.map(SleepText.format) ?? "—", icon: "bed.double.fill", color: .indigo)
        }
    }

    // MARK: - 재사용 컴포넌트

    @ViewBuilder
    private func metricRow(_ label: String, _ value: String, icon: String, color: Color) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).foregroundStyle(color).frame(width: 22)
            Text(label).font(.subheadline)
            Spacer()
            Text(value).font(.subheadline).fontWeight(.semibold).foregroundStyle(value == "—" ? .secondary : .primary)
        }
    }

    @ViewBuilder
    private func emptyHint(_ message: String) -> some View {
        HStack {
            Spacer()
            Text(message).font(.caption).foregroundStyle(.secondary)
            Spacer()
        }.padding(.vertical, 16)
    }

    @ViewBuilder
    private func errorCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                Text("데이터 불러오기 실패").font(.headline)
            }
            Text(message).font(.caption).foregroundStyle(.secondary)
            Button { Task { await reload() } } label: {
                Label("다시 시도", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.bordered).padding(.top, 4)
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func profileHeader(_ player: PlayerInfo?) -> some View {
        HStack(spacing: 14) {
            ZStack {
                Circle().fill(Color.accentColor.gradient).frame(width: 52, height: 52)
                Text(player?.jersey?.isEmpty == false ? "#\(player?.jersey ?? "")" : "⚽")
                    .font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(player?.display_name ?? player?.id ?? "선수")
                    .font(.title3).fontWeight(.bold)
                HStack(spacing: 6) {
                    if let pos = player?.position, !pos.isEmpty {
                        Text(pos)
                            .font(.caption).fontWeight(.semibold)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Color.secondary.opacity(0.15))
                            .cornerRadius(6)
                    }
                    if let team = player?.team_id {
                        Text(team).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Spacer()
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(14)
    }

    @ViewBuilder
    private func injuriesCard(_ injuries: [InjuryEntry]) -> some View {
        if injuries.isEmpty {
            HStack {
                Image(systemName: "checkmark.seal.fill").foregroundStyle(.green)
                Text("최근 30일 통증·부상 기록 없음").font(.subheadline)
                Spacer()
            }
            .padding()
            .background(Color(.secondarySystemGroupedBackground))
            .cornerRadius(12)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Text("최근 통증 기록 (30일)").font(.headline)
                ForEach(injuries) { inj in
                    HStack {
                        Text(shortDate(inj.date)).font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        Text((inj.pain_areas ?? []).joined(separator: " · "))
                            .font(.caption).lineLimit(1)
                    }
                }
            }
            .padding()
            .background(Color(.secondarySystemGroupedBackground))
            .cornerRadius(12)
        }
    }

    @ViewBuilder
    private func hintCard(_ stats: PlayerStats) -> some View {
        let advice = selfHint(stats)
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: advice.icon).foregroundStyle(advice.color)
                Text(advice.title).font(.headline)
            }
            Text(advice.body).font(.subheadline).foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    // MARK: - Helpers

    private func shortDate(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)) : iso
    }

    private func fmtMeters(_ v: Double?) -> String {
        guard let v else { return "—" }
        return "\(Int(v)) m"
    }
    private func fmtKmh(_ v: Double?) -> String {
        guard let v else { return "—" }
        return String(format: "%.1f km/h", v)
    }
    private func fmtInt(_ v: Double?) -> String {
        guard let v else { return "—" }
        return "\(Int(v))"
    }
    private func fmtDecimal(_ v: Double?, decimals: Int) -> String {
        guard let v else { return "—" }
        return String(format: "%.\(decimals)f", v)
    }
    private func wellnessScore(_ v: Double?) -> String {
        guard let v else { return "—" }
        return "\(Int(v)) / 10"
    }
    private func sessionPeriodLabel(_ p: String) -> String {
        switch p {
        case "morning":   return "오전"
        case "afternoon": return "오후"
        case "evening":   return "저녁"
        default:          return p
        }
    }
    private func rpeBarColor(_ rpe: Double?) -> Color {
        guard let rpe else { return .gray.opacity(0.5) }
        switch rpe {
        case ..<4:  return .green
        case 4..<7: return .mint
        case 7..<9: return .orange
        default:    return .red
        }
    }

    private func selfHint(_ stats: PlayerStats) -> (title: String, body: String, icon: String, color: Color) {
        if stats.today?.injury_reported == true {
            return ("통증 기록 있음", "오늘 통증 부위를 코치에게 공유했는지 확인해주세요.", "bandage.fill", .orange)
        }
        if let hrv = stats.today?.displayHRV, hrv < 25 {
            return ("회복 상태 확인", "오늘 HRV 가 평소보다 낮게 측정됐을 수 있어요. 수면·수분 섭취·가벼운 몸풀기를 신경써보세요.", "heart.circle.fill", .pink)
        }
        if let sleep = stats.today?.displaySleep, sleep < 6 {
            return ("수면 부족", "오늘 수면이 6시간 미만이에요. 오늘 저녁 일찍 잠자리에 드는 것을 고려해보세요.", "moon.zzz.fill", .indigo)
        }
        return ("좋은 하루", "컨디션 지표에 특이 신호 없음. 평소 루틴 유지!", "sparkles", .green)
    }
}

// MARK: - Accordion Section

struct AccordionSection<Content: View>: View {
    let title: String
    let icon: String
    let isOpen: Bool
    let onToggle: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            Button(action: onToggle) {
                HStack(spacing: 10) {
                    Image(systemName: icon).foregroundStyle(Color.accentColor).font(.system(size: 18))
                    Text(title).font(.headline).foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(isOpen ? 180 : 0))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 14)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isOpen {
                content()
                    .padding(.horizontal, 16)
                    .padding(.bottom, 14)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(14)
    }
}

// MARK: - Day Pager (좌우 스와이프 날짜 선택)

struct DayPagerView<Content: View>: View {
    let days: [DayPoint]
    @State private var selectedIndex: Int
    @ViewBuilder let content: (DayPoint) -> Content

    init(days: [DayPoint], initialIndex: Int, @ViewBuilder content: @escaping (DayPoint) -> Content) {
        self.days = days
        self._selectedIndex = State(initialValue: min(max(initialIndex, 0), max(days.count - 1, 0)))
        self.content = content
    }

    var body: some View {
        VStack(spacing: 10) {
            // 날짜 네비게이터
            HStack {
                Button {
                    if selectedIndex > 0 {
                        withAnimation { selectedIndex -= 1 }
                    }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(selectedIndex > 0 ? Color.accentColor : Color.secondary.opacity(0.4))
                        .frame(width: 32, height: 32)
                        .background(Color(.tertiarySystemBackground))
                        .clipShape(Circle())
                }
                .disabled(selectedIndex == 0)

                Spacer()

                VStack(spacing: 2) {
                    Text(prettyDate(days[selectedIndex].date))
                        .font(.subheadline).fontWeight(.semibold)
                    Text("\(selectedIndex + 1) / \(days.count)")
                        .font(.caption2).foregroundStyle(.secondary)
                }

                Spacer()

                Button {
                    if selectedIndex < days.count - 1 {
                        withAnimation { selectedIndex += 1 }
                    }
                } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(selectedIndex < days.count - 1 ? Color.accentColor : Color.secondary.opacity(0.4))
                        .frame(width: 32, height: 32)
                        .background(Color(.tertiarySystemBackground))
                        .clipShape(Circle())
                }
                .disabled(selectedIndex == days.count - 1)
            }

            // 스와이프 페이저
            TabView(selection: $selectedIndex) {
                ForEach(Array(days.enumerated()), id: \.offset) { idx, day in
                    content(day)
                        .padding(.vertical, 2)
                        .tag(idx)
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(minHeight: 260)
        }
    }

    private func prettyDate(_ iso: String) -> String {
        guard iso.count >= 10 else { return iso }
        let mm = iso.dropFirst(5).prefix(2)
        let dd = iso.suffix(2)
        return "\(mm)월 \(dd)일"
    }
}

// MARK: - Trend Charts (Swift Charts)

struct WorkoutTrendCharts: View {
    let days: [DayPoint]
    private var recentDays: [DayPoint] { Array(days.suffix(7)) }  // 최근 7일, 오른쪽이 오늘

    // 지표별 색상 (사용자 지정)
    private var colorTD:     Color { Color(red: 132/255, green: 204/255, blue: 22/255) }  // 연두 #84CC16
    private var colorHSR:    Color { Color(red: 249/255, green: 115/255, blue: 22/255) }  // 주황 #F97316
    private var colorSprint: Color { Color(red: 239/255, green: 68/255,  blue: 68/255) }  // 빨강 #EF4444
    private var colorVelo:   Color { Color(red: 234/255, green: 179/255, blue: 8/255) }   // 노랑 #EAB308

    var body: some View {
        VStack(spacing: 14) {
            MetricTrendChart(title: "Total Distance", unit: "m", color: colorTD,
                             icon: "location.north.line.fill",
                             data: recentDays.map { ($0.date, $0.total_distance_m) }, decimals: 0)
            MetricTrendChart(title: "HSR (High-Speed)", unit: "m", color: colorHSR,
                             icon: "bolt.fill",
                             data: recentDays.map { ($0.date, $0.hsr_distance_m) }, decimals: 0)
            MetricTrendChart(title: "Sprint Distance", unit: "m", color: colorSprint,
                             icon: "flame.fill",
                             data: recentDays.map { ($0.date, $0.sprint_distance_m) }, decimals: 0)
            MetricTrendChart(title: "Max Velocity", unit: "km/h", color: colorVelo,
                             icon: "speedometer",
                             data: recentDays.map { ($0.date, $0.max_velocity_kmh) }, decimals: 1)
            CombinedRpeSrpeChart(days: recentDays)
        }
    }
}

// MARK: - RPE + sRPE 묶음 카드

struct CombinedRpeSrpeChart: View {
    let days: [DayPoint]
    private let colorRpe:  Color = .green
    private let colorSrpe: Color = .mint

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "waveform.path.ecg").foregroundStyle(colorRpe)
                Text("RPE · Training Load").font(.subheadline).fontWeight(.semibold)
                Spacer()
                HStack(spacing: 10) {
                    legendDot(color: colorRpe, label: "RPE")
                    legendDot(color: colorSrpe, label: "sRPE")
                }
            }
            InnerLineChart(title: "RPE",  color: colorRpe,
                           data: days.map { ($0.date, $0.rpe) }, decimals: 1, showAxis: false)
            InnerLineChart(title: "sRPE", color: colorSrpe,
                           data: days.map { ($0.date, $0.srpe_au) }, decimals: 0, showAxis: true)
        }
        .padding(12)
        .background(Color(.tertiarySystemBackground))
        .cornerRadius(10)
    }

    @ViewBuilder
    private func legendDot(color: Color, label: String) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 6, height: 6)
            Text(label).font(.system(size: 10)).foregroundStyle(.secondary)
        }
    }
}

// MARK: - InnerLineChart (카드 wrapping 없는 raw 차트)

struct InnerLineChart: View {
    let title: String
    let color: Color
    let data: [(date: String, value: Double?)]
    let decimals: Int
    let showAxis: Bool   // 하단 x축 라벨 표시 여부

    private struct Point: Identifiable {
        let id = UUID()
        let idx: Int
        let date: String
        let value: Double
    }

    private var validPoints: [Point] {
        var arr: [Point] = []
        for (i, d) in data.enumerated() {
            if let v = d.value { arr.append(Point(idx: i, date: d.date, value: v)) }
        }
        return arr
    }

    private func fmt(_ v: Double) -> String {
        if decimals == 0 { return "\(Int(v.rounded()))" }
        return String(format: "%.\(decimals)f", v)
    }

    private var xTickIndices: [Int] {
        let n = data.count
        guard n > 0 else { return [] }
        if n == 1 { return [0] }
        let tickCount = min(4, n)
        return (0..<tickCount).map { i in
            if tickCount == 1 { return 0 }
            return (i * (n - 1)) / (tickCount - 1)
        }
    }

    var body: some View {
        if validPoints.isEmpty {
            Text("\(title) 데이터 없음")
                .font(.caption2).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, minHeight: 40)
        } else {
            Chart(validPoints) { pt in
                LineMark(x: .value("Day", pt.idx), y: .value(title, pt.value))
                    .foregroundStyle(color)
                    .interpolationMethod(.catmullRom)
                    .lineStyle(StrokeStyle(lineWidth: 2))
                AreaMark(x: .value("Day", pt.idx), y: .value(title, pt.value))
                    .foregroundStyle(color.opacity(0.12))
                    .interpolationMethod(.catmullRom)
                PointMark(x: .value("Day", pt.idx), y: .value(title, pt.value))
                    .foregroundStyle(color).symbolSize(32)
                    .annotation(position: .top, alignment: .center, spacing: 2) {
                        Text(fmt(pt.value))
                            .font(.system(size: 8, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
            }
            .chartXScale(domain: 0...(max(data.count - 1, 1)))
            .chartXAxis {
                if showAxis {
                    AxisMarks(values: xTickIndices) { v in
                        AxisGridLine().foregroundStyle(.secondary.opacity(0.15))
                        AxisValueLabel {
                            if let i = v.as(Int.self), i >= 0, i < data.count {
                                let iso = data[i].date
                                let mm = iso.count >= 10 ? String(iso.dropFirst(5).prefix(2)) : ""
                                let dd = iso.count >= 10 ? String(iso.suffix(2)) : iso
                                VStack(spacing: 0) {
                                    Text(mm); Text(dd)
                                }
                                .font(.system(size: 9))
                                .foregroundStyle(.secondary)
                            }
                        }
                    }
                } else {
                    AxisMarks(values: xTickIndices) { _ in
                        AxisGridLine().foregroundStyle(.secondary.opacity(0.15))
                    }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading) { _ in
                    AxisGridLine().foregroundStyle(.secondary.opacity(0.15))
                    AxisValueLabel().font(.system(size: 8))
                }
            }
            .frame(height: 80)
        }
    }
}

struct WellnessTrendCharts: View {
    let days: [DayPoint]
    private var recentDays: [DayPoint] { Array(days.suffix(7)) }

    var body: some View {
        VStack(spacing: 14) {
            MetricTrendChart(title: "총점", unit: "", color: .yellow, icon: "star.fill",
                data: recentDays.map { ($0.date, $0.wellness_total) }, decimals: 1)
            MetricTrendChart(title: "체중", unit: "kg", color: .brown, icon: "scalemass.fill",
                data: recentDays.map { ($0.date, $0.weight_kg) }, decimals: 1)
            MetricTrendChart(title: "수면", unit: "/10", color: .indigo, icon: "moon.fill",
                data: recentDays.map { ($0.date, $0.wellness_sleep) }, decimals: 0)
            MetricTrendChart(title: "피로도", unit: "/10", color: .orange, icon: "battery.25",
                data: recentDays.map { ($0.date, $0.wellness_fatigue) }, decimals: 0)
            MetricTrendChart(title: "근육 통증", unit: "/10", color: .red, icon: "bandage.fill",
                data: recentDays.map { ($0.date, $0.wellness_soreness) }, decimals: 0)
            MetricTrendChart(title: "스트레스", unit: "/10", color: .pink, icon: "exclamationmark.triangle.fill",
                data: recentDays.map { ($0.date, $0.wellness_stress) }, decimals: 0)
            MetricTrendChart(title: "기분", unit: "/10", color: .green, icon: "face.smiling.fill",
                data: recentDays.map { ($0.date, $0.wellness_mood) }, decimals: 0)
        }
    }
}

struct WearableTrendCharts: View {
    let days: [DayPoint]
    private var recentDays: [DayPoint] { Array(days.suffix(7)) }

    var body: some View {
        VStack(spacing: 14) {
            MetricTrendChart(title: "HRV", unit: "ms", color: .pink, icon: "heart.fill",
                data: recentDays.map { ($0.date, $0.hrv) }, decimals: 0)
            MetricTrendChart(title: "RHR", unit: "bpm", color: .red, icon: "heart.text.square.fill",
                data: recentDays.map { ($0.date, $0.rhr) }, decimals: 0)
            MetricTrendChart(title: "수면", unit: "h", color: .indigo, icon: "bed.double.fill",
                data: recentDays.map { ($0.date, $0.sleep) }, decimals: 1)
        }
    }
}

struct MetricTrendChart: View {
    let title: String
    let unit: String
    let color: Color
    let icon: String
    let data: [(date: String, value: Double?)]
    let decimals: Int

    private struct Point: Identifiable {
        let id = UUID()
        let idx: Int
        let date: String
        let value: Double
    }

    // value 있는 포인트만 (Mark 그리기용)
    private var validPoints: [Point] {
        var arr: [Point] = []
        for (i, d) in data.enumerated() {
            if let v = d.value { arr.append(Point(idx: i, date: d.date, value: v)) }
        }
        return arr
    }

    private func fmt(_ v: Double) -> String {
        if decimals == 0 { return "\(Int(v.rounded()))" }
        return String(format: "%.\(decimals)f", v)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: icon).foregroundStyle(color)
                Text(title).font(.subheadline).fontWeight(.semibold)
                Spacer()
                if let last = validPoints.last {
                    Text("\(fmt(last.value)) \(unit)")
                        .font(.caption).fontWeight(.semibold)
                        .foregroundStyle(color)
                }
            }
            if validPoints.isEmpty {
                Text("데이터 없음")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 100)
            } else {
                Chart(validPoints) { pt in
                    LineMark(
                        x: .value("Day", pt.idx),
                        y: .value(title, pt.value)
                    )
                    .foregroundStyle(color)
                    .interpolationMethod(.catmullRom)
                    .lineStyle(StrokeStyle(lineWidth: 2))

                    AreaMark(
                        x: .value("Day", pt.idx),
                        y: .value(title, pt.value)
                    )
                    .foregroundStyle(color.opacity(0.12))
                    .interpolationMethod(.catmullRom)

                    PointMark(
                        x: .value("Day", pt.idx),
                        y: .value(title, pt.value)
                    )
                    .foregroundStyle(color)
                    .symbolSize(40)
                    .annotation(position: .top, alignment: .center, spacing: 2) {
                        Text(fmt(pt.value))
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                }
                // x 축을 data 전체 범위로 고정 → 모든 차트 x축 틱 위치 일관
                .chartXScale(domain: 0...(max(data.count - 1, 1)))
                .chartXAxis {
                    AxisMarks(values: xTickIndices) { v in
                        AxisGridLine().foregroundStyle(.secondary.opacity(0.15))
                        AxisValueLabel {
                            if let i = v.as(Int.self), i >= 0, i < data.count {
                                let iso = data[i].date
                                let mm = iso.count >= 10 ? String(iso.dropFirst(5).prefix(2)) : ""
                                let dd = iso.count >= 10 ? String(iso.suffix(2)) : iso
                                VStack(spacing: 0) {
                                    Text(mm)
                                    Text(dd)
                                }
                                .font(.system(size: 9))
                                .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .chartYAxis {
                    AxisMarks(position: .leading) { _ in
                        AxisGridLine().foregroundStyle(.secondary.opacity(0.15))
                        AxisValueLabel()
                            .font(.system(size: 9))
                    }
                }
                .frame(height: 125)
            }
        }
        .padding(12)
        .background(Color(.tertiarySystemBackground))
        .cornerRadius(10)
    }

    // x 축 틱: data 전체 기준 등간격 4개 (모든 차트 동일 위치)
    private var xTickIndices: [Int] {
        let n = data.count
        guard n > 0 else { return [] }
        if n == 1 { return [0] }
        let tickCount = min(4, n)
        return (0..<tickCount).map { i in
            if tickCount == 1 { return 0 }
            return (i * (n - 1)) / (tickCount - 1)
        }
    }
}
