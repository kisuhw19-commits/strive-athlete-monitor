// SessionInputView.swift — 선수 매일 세션 입력 (3가지만, 30초 이내).
// ① 오전/오후 · ② 운동 강도 1-10 · ③ 특이사항

import SwiftUI

struct SessionInputView: View {
    @State private var period: SessionPeriod? = nil
    @State private var rpe: Int = 0           // 0 = 미선택
    @State private var durationMin: Int = 90  // 기본 90분
    @State private var note: String = ""

    @State private var isSubmitting = false
    @State private var submitResult: String?
    @State private var showSuccess = false

    @FocusState private var noteFocused: Bool

    private var canSubmit: Bool { period != nil && rpe > 0 && durationMin > 0 && !isSubmitting }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 24) {
                    // ──────────── ① 오전 / 오후 ────────────
                    sectionCard(title: "세션 시간대") {
                        HStack(spacing: 12) {
                            ForEach(SessionPeriod.allCases) { p in
                                periodButton(p)
                            }
                        }
                    }

                    // ──────────── ② 운동 강도 ────────────
                    sectionCard(title: "운동 강도 (1-10)") {
                        VStack(spacing: 10) {
                            HStack(spacing: 8) {
                                ForEach(1...5, id: \.self) { rpeButton($0) }
                            }
                            HStack(spacing: 8) {
                                ForEach(6...10, id: \.self) { rpeButton($0) }
                            }
                            if rpe > 0 {
                                Text(rpeDescription(rpe))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.top, 2)
                            }
                        }
                    }

                    // ──────────── ③ 운동 시간 (분) ────────────
                    sectionCard(title: "운동 시간 (분)") {
                        VStack(spacing: 10) {
                            HStack {
                                Button {
                                    if durationMin > 10 { durationMin -= 5 }
                                } label: {
                                    Image(systemName: "minus.circle.fill")
                                        .font(.system(size: 30))
                                        .foregroundStyle(durationMin > 10 ? Color.accentColor : Color.gray.opacity(0.4))
                                }
                                Spacer()
                                VStack(spacing: 2) {
                                    Text("\(durationMin)")
                                        .font(.system(size: 36, weight: .bold))
                                        .foregroundStyle(.primary)
                                        .monospacedDigit()
                                    Text("분").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button {
                                    if durationMin < 240 { durationMin += 5 }
                                } label: {
                                    Image(systemName: "plus.circle.fill")
                                        .font(.system(size: 30))
                                        .foregroundStyle(durationMin < 240 ? Color.accentColor : Color.gray.opacity(0.4))
                                }
                            }
                            .padding(.horizontal, 8)
                            // 빠른 선택 chip
                            HStack(spacing: 8) {
                                ForEach([60, 90, 120], id: \.self) { v in
                                    Button {
                                        durationMin = v
                                    } label: {
                                        Text("\(v)분")
                                            .font(.caption).fontWeight(.semibold)
                                            .foregroundStyle(durationMin == v ? .white : .primary)
                                            .padding(.horizontal, 12).padding(.vertical, 6)
                                            .background(
                                                RoundedRectangle(cornerRadius: 8)
                                                    .fill(durationMin == v ? Color.accentColor : Color(.systemGray5))
                                            )
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }

                    // ──────────── ④ 특이사항 ────────────
                    sectionCard(title: "특이사항 (선택)") {
                        TextField("", text: $note, prompt: Text("통증 및 특이사항을 입력하세요").foregroundStyle(.secondary.opacity(0.6)), axis: .vertical)
                            .lineLimit(3...6)
                            .padding(10)
                            .background(
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(Color(.systemGray6))
                            )
                            .focused($noteFocused)
                    }

                    // ──────────── 저장 ────────────
                    VStack(spacing: 8) {
                        Button {
                            noteFocused = false
                            Task { await submit() }
                        } label: {
                            HStack {
                                if isSubmitting {
                                    ProgressView().tint(.white).padding(.trailing, 4)
                                }
                                Text(isSubmitting ? "저장 중…" : "✓ 저장")
                                    .font(.headline).fontWeight(.bold)
                                    .foregroundStyle(.white)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 12)
                                    .fill(canSubmit ? Color.accentColor : Color.gray.opacity(0.4))
                            )
                        }
                        .disabled(!canSubmit)

                        if let r = submitResult, !showSuccess {
                            Text(r)
                                .font(.caption)
                                .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("세션 입력")
            .alert("저장 완료", isPresented: $showSuccess) {
                Button("확인") {
                    // 입력 초기화 (다음 세션 입력 대비)
                    rpe = 0
                    note = ""
                    period = nil
                    durationMin = 90
                }
            } message: {
                Text("오늘 세션이 저장됐어요.")
            }
        }
    }

    // MARK: - 카드 컨테이너

    @ViewBuilder
    private func sectionCard<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.subheadline).fontWeight(.semibold)
                .foregroundStyle(.secondary)
            content()
        }
        .padding(16)
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(Color(.secondarySystemGroupedBackground))
        )
    }

    // MARK: - 오전/오후 버튼

    @ViewBuilder
    private func periodButton(_ p: SessionPeriod) -> some View {
        let isSelected = period == p
        Button {
            period = p
        } label: {
            VStack(spacing: 6) {
                Image(systemName: p.icon)
                    .font(.system(size: 26))
                Text(p.label)
                    .font(.headline).fontWeight(.semibold)
            }
            .foregroundStyle(isSelected ? .white : .primary)
            .frame(maxWidth: .infinity, minHeight: 80)
            .background(
                RoundedRectangle(cornerRadius: 12)
                    .fill(isSelected ? Color.accentColor : Color(.systemGray5))
            )
        }
        .buttonStyle(.plain)
    }

    // MARK: - RPE 버튼

    @ViewBuilder
    private func rpeButton(_ n: Int) -> some View {
        let isSelected = rpe == n
        let color = rpeColor(n)
        Button {
            rpe = n
        } label: {
            Text("\(n)")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(isSelected ? .white : color)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(
                    RoundedRectangle(cornerRadius: 10)
                        .fill(isSelected ? color : color.opacity(0.15))
                )
        }
        .buttonStyle(.plain)
    }

    private func rpeColor(_ n: Int) -> Color {
        switch n {
        case 1...3: return .green
        case 4...6: return .mint
        case 7...8: return .orange
        case 9...10: return .red
        default: return .accentColor
        }
    }

    private func rpeDescription(_ n: Int) -> String {
        switch n {
        case 1...3: return "회복·저강도"
        case 4...6: return "중강도 — 대화 가능"
        case 7...8: return "고강도 — 대화 어려움"
        case 9...10: return "최대 노력 — 지속 불가"
        default: return ""
        }
    }

    // MARK: - Submit

    private func submit() async {
        guard let p = period, rpe > 0 else { return }
        isSubmitting = true
        submitResult = nil
        defer { isSubmitting = false }
        do {
            let resp = try await SessionInputService.shared.submit(
                date: Date(),
                period: p,
                rpe: rpe,
                durationMin: durationMin,
                note: note.isEmpty ? nil : note
            )
            if resp.ok {
                submitResult = "✓ 저장됨"
                showSuccess = true
            } else {
                submitResult = "❌ \(resp.error ?? "실패"): \(resp.message ?? "")"
            }
        } catch {
            submitResult = "❌ \(error.localizedDescription)"
        }
    }
}
