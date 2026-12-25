// MyStatsView.swift — 선수 본인 '내 상태' 화면.
// 3-섹션 아코디언 (운동/웰니스/웨어러블). 차트는 TrendCharts.swift.
// get_my_stats() RPC → last_7d 범위에서 날짜별 지표 조회.
// §6.2 Q8: 처방 내용은 노출 X. Tier · raw 지표만.

import SwiftUI

struct MyStatsView: View {
    var onInput: () -> Void = {}          // "컨디션 입력" 탭으로 간다
    @ObservedObject private var roleService = RoleService.shared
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
                        errorCard(UserText.clean(stats?.error, UserText.load))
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
                errorMessage = UserText.clean(r.error, UserText.load)
            }
        } catch {
            errorMessage = UserText.failure(error, UserText.load)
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
                Text("기록을 불러오지 못했어요").font(.headline)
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
                Text(player?.display_name ?? "선수")
                    .font(.title3).fontWeight(.bold)
                HStack(spacing: 6) {
                    if let pos = player?.position, !pos.isEmpty {
                        Text(pos)
                            .font(.caption).fontWeight(.semibold)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Color.secondary.opacity(0.15))
                            .cornerRadius(6)
                    }
                    if let team = roleService.teamName {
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
            if advice.needsInput {
                Button(action: onInput) {
                    Text("컨디션 입력하기").fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 32)
                }
                .buttonStyle(.borderedProminent)
                .padding(.top, 6)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(12)
    }

    // MARK: - Helpers

    private func shortDate(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)) : iso
    }

    /// 오늘 답이 없으면 상태를 말하지 않는다. 미입력은 "이상 없음"이 아니라 정보 없음이다. 안드로이드 selfHint 와 같은 규칙.
    private func selfHint(_ stats: PlayerStats) -> (title: String, body: String, icon: String, color: Color, needsInput: Bool) {
        if stats.today?.wellness_fatigue == nil && stats.today?.wellness_soreness == nil {
            return ("아직 오늘 컨디션을 입력하지 않았어요", "피로도, 근육통, 통증 세 가지만 답하면 됩니다.", "square.and.pencil", .accentColor, true)
        }
        if stats.today?.injury_reported == true {
            return ("통증 기록 있음", "오늘 통증 부위를 코치에게 공유했는지 확인해주세요.", "bandage.fill", .orange, false)
        }
        if let sleep = stats.today?.displaySleep, sleep < 6 {
            return ("수면 부족", "오늘 수면이 6시간 미만이에요. 오늘 저녁 일찍 잠자리에 드는 것을 고려해보세요.", "moon.zzz.fill", .indigo, false)
        }
        return ("오늘 입력 완료", "코치가 오늘 컨디션을 확인할 수 있어요.", "checkmark.circle.fill", .green, false)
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
