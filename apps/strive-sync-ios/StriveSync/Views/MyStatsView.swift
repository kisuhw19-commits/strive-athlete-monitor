// MyStatsView.swift — 선수 본인 '내 상태' 화면.
// 3-섹션 아코디언 (운동/웰니스/웨어러블) + 날짜별 좌우 스와이프 (DayPager).
// get_my_stats() RPC → last_7d 범위에서 날짜별 지표 조회.
// §6.2 Q8: 처방 내용은 노출 X. Tier · raw 지표만.

import SwiftUI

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
                emptyHint("최근 7일 데이터 없음")
            } else {
                DayPagerView(days: days, initialIndex: defaultIdx) { day in
                    workoutDayCard(day, todayInput: isToday(day) ? stats.today : nil)
                }
            }
        }

        AccordionSection(
            title: "웰니스 (모닝)",
            icon: "heart.text.square.fill",
            isOpen: openedSection == .wellness,
            onToggle: { toggle(.wellness) }
        ) {
            if days.isEmpty {
                emptyHint("최근 7일 데이터 없음")
            } else {
                DayPagerView(days: days, initialIndex: defaultIdx) { day in
                    wellnessDayCard(day, todayInput: isToday(day) ? stats.today : nil)
                }
            }
        }

        AccordionSection(
            title: "웨어러블 (HRV · RHR · 수면)",
            icon: "applewatch",
            isOpen: openedSection == .wearable,
            onToggle: { toggle(.wearable) }
        ) {
            if days.isEmpty {
                emptyHint("최근 7일 데이터 없음")
            } else {
                DayPagerView(days: days, initialIndex: defaultIdx) { day in
                    wearableDayCard(day, todayInput: isToday(day) ? stats.today : nil)
                }
            }
        }
    }

    private func toggle(_ sec: SectionKey) {
        withAnimation(.easeInOut(duration: 0.2)) {
            openedSection = (openedSection == sec) ? nil : sec
        }
    }

    private func isToday(_ day: DayPoint) -> Bool {
        day.date == stats?.today_iso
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
    private func workoutDayCard(_ day: DayPoint, todayInput t: TodayInput?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            metricRow("Total Distance", fmtMeters(day.total_distance_m), icon: "location.north.line.fill", color: .blue)
            metricRow("HSR (High-Speed)", fmtMeters(day.hsr_distance_m), icon: "bolt.fill", color: .orange)
            metricRow("Sprint Distance", fmtMeters(day.sprint_distance_m), icon: "flame.fill", color: .red)
            metricRow("Max Velocity", fmtKmh(day.max_velocity_kmh), icon: "speedometer", color: .purple)
            metricRow("Player Load", fmtInt(day.player_load), icon: "figure.strengthtraining.traditional", color: .indigo)
            Divider()
            metricRow("RPE", fmtDecimal(day.rpe, decimals: 1), icon: "waveform.path.ecg", color: rpeBarColor(day.rpe))
            metricRow("Training Load (sRPE)", day.srpe_au.map { "\(Int($0)) AU" } ?? "—", icon: "chart.bar.fill", color: .mint)
            if let sp = t?.session_period {
                HStack {
                    Image(systemName: "clock.fill").foregroundStyle(.secondary).font(.caption)
                    Text("세션: \(sessionPeriodLabel(sp))").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                }
                .padding(.top, 2)
            }
        }
    }

    @ViewBuilder
    private func wellnessDayCard(_ day: DayPoint, todayInput t: TodayInput?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            metricRow("총점", fmtDecimal(day.wellness_total, decimals: 1), icon: "star.fill", color: .yellow)
            metricRow("체중", day.weight_kg.map { String(format: "%.1f kg", $0) } ?? "—", icon: "scalemass.fill", color: .brown)
            if let t = t, (t.wellness_sleep ?? t.wellness_fatigue ?? t.wellness_soreness ?? t.wellness_stress ?? t.wellness_mood) != nil {
                Divider()
                Text("오늘 세부").font(.caption).foregroundStyle(.secondary)
                metricRow("수면", wellnessScore(t.wellness_sleep), icon: "moon.fill", color: .indigo)
                metricRow("피로도", wellnessScore(t.wellness_fatigue), icon: "battery.25", color: .orange)
                metricRow("근육 통증", wellnessScore(t.wellness_soreness), icon: "bandage.fill", color: .red)
                metricRow("스트레스", wellnessScore(t.wellness_stress), icon: "exclamationmark.triangle.fill", color: .pink)
                metricRow("기분", wellnessScore(t.wellness_mood), icon: "face.smiling.fill", color: .green)
            }
        }
    }

    @ViewBuilder
    private func wearableDayCard(_ day: DayPoint, todayInput t: TodayInput?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            metricRow("HRV", day.hrv.map { String(format: "%.0f ms", $0) } ?? "—", icon: "heart.fill", color: .pink)
            metricRow("RHR (안정시 심박)", day.rhr.map { String(format: "%.0f bpm", $0) } ?? "—", icon: "heart.text.square.fill", color: .red)
            metricRow("수면", day.sleep.map { String(format: "%.1f h", $0) } ?? "—", icon: "bed.double.fill", color: .indigo)
            if let t = t, isToday(day) {
                if let w = t.hrv_wearable, t.hrv == nil {
                    HStack {
                        Image(systemName: "info.circle.fill").foregroundStyle(.secondary).font(.caption)
                        Text("HRV(웨어러블): \(Int(w)) ms").font(.caption).foregroundStyle(.secondary)
                        Spacer()
                    }
                }
            }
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
        return "\(Int(v)) / 5"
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
