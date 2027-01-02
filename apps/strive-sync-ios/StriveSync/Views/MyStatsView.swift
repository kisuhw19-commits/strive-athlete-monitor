// MyStatsView.swift — "기록" 탭. 운동·컨디션·수면과 심박 차트, 통증 기록, 신체 기록.
// 차트는 TrendCharts.swift. get_my_stats() RPC → last_7d 범위에서 날짜별 지표 조회.
// §6.2 Q8: 처방 내용은 노출 X. Tier · raw 지표만.

import SwiftUI

struct MyStatsView: View {
    @ObservedObject var model: StatsModel
    @ObservedObject var training: TrainingModel
    @State private var input: ConditionMode?

    enum SectionKey: String, Hashable { case training, wellness, wearable }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 14) {
                    if model.isLoading && model.stats == nil {
                        ProgressView("불러오는 중…").padding(.top, 40)
                    } else if let message = model.errorMessage {
                        errorCard(message)
                    } else if let stats = model.stats, stats.ok {
                        if model.refreshFailed {
                            Text("새로고침하지 못했어요. 마지막으로 불러온 기록입니다.")
                                .font(.footnote).foregroundStyle(Theme.muted)
                        }
                        dataSections(stats)

                        injuriesCard(stats.injuries_30d ?? [])
                        if Config.isCenter { CenterLessonsLink() }
                        bodyLink
                    } else {
                        errorCard(UserText.clean(model.stats?.error, UserText.load))
                    }
                }
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 16)
                .padding(.vertical, 20)
            }
            .themedHeader("기록")
            .task { if model.stats == nil { await model.reload() } }
            .task { await training.reload() }
            .refreshable { async let a: Void = model.reload(); async let b: Void = training.reload(); _ = await (a, b) }
            .fullScreenCover(item: $input, onDismiss: { Task { await training.reload(); await model.reload() } }) { mode in
                SessionInputView(mode: mode).themed()
            }
        }
    }

    /// 매일 쓰지 않는 신체 기록은 여기서 연다
    private var bodyLink: some View {
        NavigationLink { BodyCompositionView() } label: {
            HStack(spacing: 10) {
                Image(systemName: "figure.stand").foregroundStyle(Theme.link).font(.system(size: 18))
                VStack(alignment: .leading, spacing: 2) {
                    Text("신체 기록").font(.headline).foregroundStyle(Theme.text)
                    Text("체중, 체지방, 골격근 입력").font(.footnote).foregroundStyle(Theme.muted)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .contentShape(Rectangle())
            .cardBox()
        }
        .buttonStyle(.plain)
    }

    // MARK: - 3-섹션 아코디언

    @ViewBuilder
    private func dataSections(_ stats: PlayerStats) -> some View {
        let days = stats.last_7d ?? []
        let today = stats.today_iso ?? DateFormatter.yyyyMMddSeoul.string(from: Date())

        AccordionSection(
            title: "훈련 데이터",
            detail: "GPS · RPE · 훈련 부하",
            icon: "figure.run",
            isOpen: training.section == .training,
            onToggle: { toggle(.training) }
        ) {
            TrainingSection(model: training) { input = .session }
        }

        AccordionSection(
            title: "컨디션 (피로도 · 근육통)",
            icon: "heart.text.square.fill",
            isOpen: training.section == .wellness,
            onToggle: { toggle(.wellness) }
        ) {
            if days.isEmpty {
                emptyHint("최근 데이터 없음")
            } else {
                TrendSection(days: days, today: today, metrics: TrendMetric.wellness)
            }
        }

        AccordionSection(
            title: "수면과 심박 (HRV · 안정시 심박)",
            icon: "applewatch",
            isOpen: training.section == .wearable,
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
            training.section = (training.section == sec) ? nil : sec
        }
    }

    // MARK: - 재사용 컴포넌트

    @ViewBuilder
    private func emptyHint(_ message: String) -> some View {
        HStack {
            Spacer()
            Text(message).font(.caption).foregroundStyle(Theme.muted)
            Spacer()
        }.padding(.vertical, 16)
    }

    @ViewBuilder
    private func errorCard(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.warn)
                Text("기록을 불러오지 못했어요").font(.headline)
            }
            Text(message).font(.caption).foregroundStyle(Theme.muted)
            Button { Task { await model.reload() } } label: {
                Label("다시 시도", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.bordered).padding(.top, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(Theme.card)
        .cornerRadius(12)
    }

    @ViewBuilder
    private func injuriesCard(_ injuries: [InjuryEntry]) -> some View {
        if injuries.isEmpty {
            HStack {
                Image(systemName: "checkmark.seal.fill").foregroundStyle(Theme.good)
                Text("최근 30일 통증·부상 기록 없음").font(.subheadline)
                Spacer()
            }
            .padding()
            .background(Theme.card)
            .cornerRadius(12)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Text("최근 통증 기록 (30일)").font(.headline)
                ForEach(injuries) { inj in
                    HStack {
                        Text(shortDate(inj.date)).font(.caption).foregroundStyle(Theme.muted)
                        Spacer()
                        Text((inj.pain_areas ?? []).joined(separator: " · "))
                            .font(.caption).lineLimit(1)
                    }
                }
            }
            .padding()
            .background(Theme.card)
            .cornerRadius(12)
        }
    }

    // MARK: - Helpers

    private func shortDate(_ iso: String) -> String {
        iso.count >= 10 ? String(iso.suffix(5)) : iso
    }
}

// MARK: - Accordion Section

struct AccordionSection<Content: View>: View {
    let title: String
    var detail: String? = nil
    let icon: String
    let isOpen: Bool
    let onToggle: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            Button(action: onToggle) {
                HStack(spacing: 10) {
                    Image(systemName: icon).foregroundStyle(Theme.link).font(.system(size: 18))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(title).font(.headline).foregroundStyle(Theme.text)
                        if let detail { Text(detail).font(.footnote).foregroundStyle(Theme.muted) }
                    }
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Theme.muted)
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
        .background(Theme.card)
        .cornerRadius(14)
    }
}
