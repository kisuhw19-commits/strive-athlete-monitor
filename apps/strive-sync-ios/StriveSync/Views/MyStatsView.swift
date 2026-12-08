// MyStatsView.swift — 선수 본인 '내 상태' 화면.
// get_my_stats() RPC 호출 → 프로필 · 오늘 지표 · 7일 추세 · 최근 통증 표시.
// §6.2 Q8: 처방 내용은 노출 X. Tier · raw 지표만.

import SwiftUI

struct MyStatsView: View {
    @State private var stats: PlayerStats?
    @State private var isLoading = true
    @State private var errorMessage: String?
    @State private var refreshToken: Int = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if isLoading {
                        ProgressView("불러오는 중…")
                            .padding(.top, 40)
                    } else if let errorMessage {
                        errorCard(errorMessage)
                    } else if let stats, stats.ok {
                        profileHeader(stats.player)
                        PlayerScheduleCompactSection(refreshToken: refreshToken)
                        todayCard(stats)
                        if stats.today?.hasWellness == true {
                            wellnessTodayCard(stats)
                        }
                        if stats.today?.hasGPS == true {
                            gpsTodayCard(stats)
                        }
                        if let last7 = stats.last_7d, !last7.isEmpty {
                            trendCard(title: "최근 7일 HRV", color: .mint, values: last7.compactMap { $0.hrv }, labels: last7.map { shortDate($0.date) }, unit: "ms", format: "%.0f")
                            trendCard(title: "최근 7일 수면", color: .indigo, values: last7.compactMap { $0.sleep }, labels: last7.map { shortDate($0.date) }, unit: "h", format: "%.1f")
                            rpeCard(days: last7)
                            wellnessTrendSection(last7)
                            gpsTrendSection(last7)
                        }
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
                refreshToken &+= 1  // 임베드된 일정 섹션 함께 리로드
                await reload()
            }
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

    // MARK: - 카드들

    @ViewBuilder
    private func errorCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                Text("데이터 불러오기 실패")
                    .font(.headline)
            }
            Text(message)
                .font(.caption)
                .foregroundStyle(.secondary)
            Button {
                Task { await reload() }
            } label: {
                Label("다시 시도", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.bordered)
            .padding(.top, 4)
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
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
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
                    if let team = player?.team_id, !team.isEmpty {
                        Text(team)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            Spacer()
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func todayCard(_ stats: PlayerStats) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("오늘 (\(stats.today_iso ?? ""))")
                    .font(.headline)
                Spacer()
                if let tier = stats.report_today?.tier {
                    Text("Tier \(tier)")
                        .font(.caption).fontWeight(.bold)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(tierColor(tier).opacity(0.2))
                        .foregroundStyle(tierColor(tier))
                        .cornerRadius(6)
                }
            }
            HStack(spacing: 10) {
                statPill("HRV", value: stats.today?.displayHRV, format: "%.0f", unit: "ms", color: .mint)
                statPill("RHR", value: stats.today?.displayRHR, format: "%.0f", unit: "bpm", color: .pink)
                statPill("수면", value: stats.today?.displaySleep, format: "%.1f", unit: "h", color: .indigo)
            }
            if let rpe = stats.today?.rpe {
                Divider()
                HStack {
                    Image(systemName: "figure.run")
                    Text("오늘 세션: RPE \(Int(rpe))")
                    if let dur = stats.today?.duration_min {
                        Text("· \(Int(dur))분")
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    if let srpe = stats.today?.srpe_au {
                        Text("sRPE \(Int(srpe))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .font(.subheadline)
            }
            if stats.today?.displayHRV == nil && stats.today?.displayRHR == nil && stats.today?.displaySleep == nil {
                HStack {
                    Image(systemName: "info.circle")
                    Text("오늘 측정값 없음 — Apple Watch 동기화하거나 수동 입력해주세요.")
                        .font(.caption)
                }
                .foregroundStyle(.secondary)
            }
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func statPill(_ label: String, value: Double?, format: String, unit: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                if let v = value {
                    Text(String(format: format, v))
                        .font(.title3).fontWeight(.bold)
                    Text(unit)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                } else {
                    Text("—")
                        .font(.title3).foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(color.opacity(0.1))
        .cornerRadius(10)
    }

    @ViewBuilder
    private func trendCard(title: String, color: Color, values: [Double], labels: [String], unit: String, format: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(title).font(.headline)
                Spacer()
                if let last = values.last {
                    Text(String(format: "최근 " + format + " " + unit, last))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            SparklineView(values: values, color: color)
                .frame(height: 60)
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func wellnessTodayCard(_ stats: PlayerStats) -> some View {
        let t = stats.today
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "sun.max.fill")
                    .foregroundStyle(.yellow)
                Text("오늘 모닝 웰니스").font(.headline)
                Spacer()
                if let total = t?.wellness_total {
                    Text("\(Int(total)) / 50")
                        .font(.caption).fontWeight(.bold)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(wellnessTotalColor(total).opacity(0.2))
                        .foregroundStyle(wellnessTotalColor(total))
                        .cornerRadius(6)
                }
            }
            HStack(spacing: 10) {
                wellnessPill("수면",   value: t?.wellness_sleep,    color: .indigo)
                wellnessPill("피로",   value: t?.wellness_fatigue,  color: .teal)
                wellnessPill("근육통", value: t?.wellness_soreness, color: .pink)
            }
            HStack(spacing: 10) {
                wellnessPill("스트레스", value: t?.wellness_stress, color: .purple)
                wellnessPill("기분",     value: t?.wellness_mood,   color: .orange)
                if let w = t?.weight_kg {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("체중").font(.caption).foregroundStyle(.secondary)
                        HStack(alignment: .firstTextBaseline, spacing: 2) {
                            Text(String(format: "%.1f", w))
                                .font(.title3).fontWeight(.bold)
                            Text("kg").font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(Color.brown.opacity(0.1))
                    .cornerRadius(10)
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("체중").font(.caption).foregroundStyle(.secondary)
                        Text("—").font(.title3).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(Color.brown.opacity(0.05))
                    .cornerRadius(10)
                }
            }
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func wellnessPill(_ label: String, value: Double?, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                if let v = value {
                    Text("\(Int(v))").font(.title3).fontWeight(.bold)
                    Text("/10").font(.caption2).foregroundStyle(.secondary)
                } else {
                    Text("—").font(.title3).foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(color.opacity(0.1))
        .cornerRadius(10)
    }

    private func wellnessTotalColor(_ total: Double) -> Color {
        switch total {
        case 40...: return .green
        case 30..<40: return .mint
        case 20..<30: return .orange
        default: return .red
        }
    }

    @ViewBuilder
    private func wellnessTrendSection(_ days: [DayPoint]) -> some View {
        let totals  = days.compactMap { $0.wellness_total }
        let weights = days.compactMap { $0.weight_kg }
        if !totals.isEmpty {
            trendCard(
                title: "최근 7일 웰니스 합계",
                color: .yellow,
                values: days.map { $0.wellness_total ?? 0 },
                labels: days.map { shortDate($0.date) },
                unit: "/ 50",
                format: "%.0f"
            )
        }
        if !weights.isEmpty {
            trendCard(
                title: "최근 7일 체중",
                color: .brown,
                values: days.map { $0.weight_kg ?? 0 },
                labels: days.map { shortDate($0.date) },
                unit: "kg",
                format: "%.1f"
            )
        }
    }

    @ViewBuilder
    private func gpsTodayCard(_ stats: PlayerStats) -> some View {
        let t = stats.today
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "location.fill.viewfinder")
                    .foregroundStyle(.cyan)
                Text("오늘 GPS").font(.headline)
                Spacer()
                Text("Catapult")
                    .font(.caption2).foregroundStyle(.secondary)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(Color.secondary.opacity(0.12))
                    .cornerRadius(4)
            }
            HStack(spacing: 10) {
                statPill("총 거리", value: t?.total_distance_m.map { $0 / 1000 }, format: "%.2f", unit: "km", color: .cyan)
                statPill("고속주행", value: t?.hsr_distance_m, format: "%.0f", unit: "m", color: .orange)
                statPill("스프린트", value: t?.sprint_distance_m, format: "%.0f", unit: "m", color: .red)
            }
            HStack(spacing: 10) {
                statPill("최고속도", value: t?.max_velocity_kmh, format: "%.1f", unit: "km/h", color: .pink)
                statPill("Player Load", value: t?.player_load, format: "%.0f", unit: "AU", color: .purple)
                statPill("분당 거리", value: t?.distance_per_min_m, format: "%.0f", unit: "m/min", color: .teal)
            }
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func gpsTrendSection(_ days: [DayPoint]) -> some View {
        let dist = days.compactMap { $0.total_distance_m }
        let hsr  = days.compactMap { $0.hsr_distance_m }
        let load = days.compactMap { $0.player_load }
        if !dist.isEmpty || !hsr.isEmpty || !load.isEmpty {
            if !dist.isEmpty {
                trendCard(
                    title: "최근 7일 총 거리",
                    color: .cyan,
                    values: days.map { ($0.total_distance_m ?? 0) / 1000 },
                    labels: days.map { shortDate($0.date) },
                    unit: "km",
                    format: "%.2f"
                )
            }
            if !hsr.isEmpty {
                trendCard(
                    title: "최근 7일 고속주행 거리",
                    color: .orange,
                    values: days.map { $0.hsr_distance_m ?? 0 },
                    labels: days.map { shortDate($0.date) },
                    unit: "m",
                    format: "%.0f"
                )
            }
            if !load.isEmpty {
                trendCard(
                    title: "최근 7일 Player Load",
                    color: .purple,
                    values: days.map { $0.player_load ?? 0 },
                    labels: days.map { shortDate($0.date) },
                    unit: "AU",
                    format: "%.0f"
                )
            }
        }
    }

    @ViewBuilder
    private func rpeCard(days: [DayPoint]) -> some View {
        let rpes = days.compactMap { $0.rpe }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("최근 7일 훈련 부하 (RPE)").font(.headline)
                Spacer()
                let count = rpes.count
                Text("\(count)회 세션")
                    .font(.caption).foregroundStyle(.secondary)
            }
            HStack(alignment: .bottom, spacing: 6) {
                ForEach(days) { d in
                    VStack(spacing: 4) {
                        let h = CGFloat(d.rpe ?? 0) * 6
                        RoundedRectangle(cornerRadius: 3)
                            .fill(rpeBarColor(d.rpe).gradient)
                            .frame(height: max(h, 2))
                        Text(shortDay(d.date))
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: 80)
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    @ViewBuilder
    private func injuriesCard(_ injuries: [InjuryEntry]) -> some View {
        if injuries.isEmpty {
            HStack {
                Image(systemName: "checkmark.seal.fill").foregroundStyle(.green)
                Text("최근 30일 통증·부상 기록 없음")
                    .font(.subheadline)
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
                        Text(shortDate(inj.date))
                            .font(.caption).foregroundStyle(.secondary)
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
        // §6.2 Q8: 처방 내용은 노출 X. 가벼운 셀프 리플렉션 유도만.
        let advice = selfHint(stats)
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: advice.icon).foregroundStyle(advice.color)
                Text(advice.title).font(.headline)
            }
            Text(advice.body)
                .font(.subheadline).foregroundStyle(.secondary)
        }
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    // MARK: - Helpers

    private func shortDate(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)) : iso  // "MM-DD"
    }

    private func shortDay(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(2)) : iso  // "DD"
    }

    private func tierColor(_ tier: String) -> Color {
        switch tier {
        case "T0": return .gray
        case "T1": return .green
        case "T2": return .mint
        case "T3": return .orange
        case "T4": return .red
        default: return .accentColor
        }
    }

    private func rpeBarColor(_ rpe: Double?) -> Color {
        guard let rpe else { return .gray.opacity(0.3) }
        switch rpe {
        case ..<4: return .green
        case 4..<7: return .mint
        case 7..<9: return .orange
        default: return .red
        }
    }

    private func selfHint(_ stats: PlayerStats) -> (title: String, body: String, icon: String, color: Color) {
        // 매우 보수적 — 처방 X. 일반적 리플렉션 질문만.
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

// MARK: - Sparkline

struct SparklineView: View {
    let values: [Double]
    let color: Color

    var body: some View {
        GeometryReader { geo in
            if values.count < 2 {
                Text("데이터 2일 이상 필요")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                let w = geo.size.width
                let h = geo.size.height
                let minV = values.min() ?? 0
                let maxV = values.max() ?? 1
                let range = max(maxV - minV, 0.01)
                let step = values.count > 1 ? w / CGFloat(values.count - 1) : w

                ZStack {
                    // area
                    Path { p in
                        p.move(to: CGPoint(x: 0, y: h))
                        for (i, v) in values.enumerated() {
                            let x = CGFloat(i) * step
                            let y = h - (CGFloat((v - minV) / range)) * h
                            p.addLine(to: CGPoint(x: x, y: y))
                        }
                        p.addLine(to: CGPoint(x: w, y: h))
                        p.closeSubpath()
                    }
                    .fill(color.opacity(0.18))

                    // line
                    Path { p in
                        for (i, v) in values.enumerated() {
                            let x = CGFloat(i) * step
                            let y = h - (CGFloat((v - minV) / range)) * h
                            if i == 0 { p.move(to: CGPoint(x: x, y: y)) }
                            else { p.addLine(to: CGPoint(x: x, y: y)) }
                        }
                    }
                    .stroke(color, lineWidth: 2)

                    // dots
                    ForEach(Array(values.enumerated()), id: \.offset) { i, v in
                        let x = CGFloat(i) * step
                        let y = h - (CGFloat((v - minV) / range)) * h
                        Circle().fill(color)
                            .frame(width: 5, height: 5)
                            .position(x: x, y: y)
                    }
                }
            }
        }
    }
}
