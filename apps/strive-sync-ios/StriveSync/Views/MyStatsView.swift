// MyStatsView.swift — 선수 본인 '내 상태' 화면.
// 3-섹션 아코디언 (운동/웰니스/웨어러블). 차트는 TrendCharts.swift.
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
        let today = stats.today_iso ?? DateFormatter.yyyyMMddSeoul.string(from: Date())

        AccordionSection(
            title: "운동 지표 (GPS · RPE)",
            icon: "figure.run",
            isOpen: openedSection == .workout,
            onToggle: { toggle(.workout) }
        ) {
            if days.isEmpty {
                emptyHint("최근 데이터 없음")
            } else {
                TrendSection(days: days, today: today, metrics: TrendMetric.workout)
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
                TrendSection(days: days, today: today, metrics: TrendMetric.wellness)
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
                TrendSection(days: days, today: today, metrics: TrendMetric.wearable)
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

    // MARK: - 재사용 컴포넌트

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
