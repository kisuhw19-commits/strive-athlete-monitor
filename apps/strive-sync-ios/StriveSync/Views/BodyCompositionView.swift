// BodyCompositionView.swift — 체성분 입력 + 최근 이력.

import SwiftUI

struct BodyCompositionView: View {
    @State private var weightKg: String = ""
    @State private var heightCm: String = ""
    @State private var fatMassKg: String = ""
    @State private var fatPct: String = ""
    @State private var skeletalMuscleKg: String = ""
    @State private var note: String = ""

    @State private var isSubmitting = false
    @State private var resultMsg: String?
    @State private var showSuccess = false

    @State private var history: [BodyCompositionEntry] = []
    @State private var isLoadingHistory = false

    @FocusState private var focused: Field?
    private enum Field { case weight, height, fatMass, fatPct, muscle, note }

    private var canSubmit: Bool {
        let anyFilled = !weightKg.isEmpty || !heightCm.isEmpty || !fatMassKg.isEmpty
            || !fatPct.isEmpty || !skeletalMuscleKg.isEmpty
        return anyFilled && !isSubmitting
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    headerCard
                    inputCard
                    submitButton
                    if let r = resultMsg, !showSuccess {
                        Text(r).font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
                    }
                    historyCard
                }
                .padding(16)
            }
            .background(Color(.systemGroupedBackground))
            .keyboardDismissable()
            .navigationTitle("신체")
            .task { await loadHistory() }
            .refreshable { await loadHistory() }
            .alert("저장 완료", isPresented: $showSuccess) {
                Button("확인") {
                    resetForm()
                    Task { await loadHistory() }
                }
            } message: {
                Text("체성분이 기록됐어요.")
            }
            .onTapGesture { focused = nil }
        }
    }

    @ViewBuilder
    private var headerCard: some View {
        HStack(spacing: 12) {
            Image(systemName: "figure.stand")
                .font(.system(size: 28))
                .foregroundStyle(Color.accentColor)
            VStack(alignment: .leading, spacing: 2) {
                Text("체성분 기록").font(.headline)
                Text("Inbody 측정 후 수치만 입력. 매일 안 해도 OK.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(14)
    }

    @ViewBuilder
    private var inputCard: some View {
        VStack(spacing: 14) {
            inputRow(label: "체중", unit: "kg", text: $weightKg, field: .weight, decimal: true)
            inputRow(label: "신장", unit: "cm", text: $heightCm, field: .height, decimal: true)
            inputRow(label: "체지방량", unit: "kg", text: $fatMassKg, field: .fatMass, decimal: true)
            inputRow(label: "체지방률", unit: "%",  text: $fatPct, field: .fatPct, decimal: true)
            inputRow(label: "골격근량", unit: "kg", text: $skeletalMuscleKg, field: .muscle, decimal: true)

            Divider()
            VStack(alignment: .leading, spacing: 6) {
                Text("특이사항 (선택)")
                    .font(.caption).foregroundStyle(.secondary)
                TextField("", text: $note, prompt: Text("측정 시각·조건 등").foregroundStyle(.secondary.opacity(0.6)), axis: .vertical)
                    .lineLimit(2...4)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
                    .focused($focused, equals: .note)
            }
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(14)
    }

    @ViewBuilder
    private func inputRow(label: String, unit: String, text: Binding<String>, field: Field, decimal: Bool) -> some View {
        HStack {
            Text(label).font(.subheadline).frame(width: 80, alignment: .leading)
            Spacer()
            TextField("", text: text)
                .keyboardType(decimal ? .decimalPad : .numberPad)
                .multilineTextAlignment(.trailing)
                .frame(maxWidth: 120)
                .padding(.vertical, 8).padding(.horizontal, 10)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
                .focused($focused, equals: field)
            Text(unit).font(.caption).foregroundStyle(.secondary).frame(width: 30, alignment: .leading)
        }
    }

    @ViewBuilder
    private var submitButton: some View {
        Button {
            focused = nil
            Task { await submit() }
        } label: {
            HStack {
                if isSubmitting {
                    ProgressView().tint(.white)
                    Spacer().frame(width: 6)
                }
                Text(isSubmitting ? "저장 중…" : "✓ 저장")
                    .font(.headline).fontWeight(.bold)
                    .foregroundStyle(.white)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(RoundedRectangle(cornerRadius: 12)
                .fill(canSubmit ? Color.accentColor : Color.gray.opacity(0.4)))
        }
        .disabled(!canSubmit)
    }

    @ViewBuilder
    private var historyCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("최근 기록").font(.headline)
                Spacer()
                if isLoadingHistory { ProgressView().scaleEffect(0.8) }
            }
            if history.isEmpty && !isLoadingHistory {
                Text("아직 기록이 없어요")
                    .font(.caption).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 12)
            } else {
                ForEach(history) { e in
                    historyRow(e)
                    if e.id != history.last?.id { Divider() }
                }
            }
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground))
        .cornerRadius(14)
    }

    @ViewBuilder
    private func historyRow(_ e: BodyCompositionEntry) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(e.date.suffix(5).replacingOccurrences(of: "-", with: "."))
                .font(.caption).fontWeight(.semibold).foregroundStyle(.secondary)
            HStack(spacing: 10) {
                if let v = e.weight_kg          { metricChip("체중", "\(String(format: "%.1f", v))kg") }
                if let v = e.fat_pct            { metricChip("체지방", "\(String(format: "%.1f", v))%") }
                if let v = e.skeletal_muscle_kg { metricChip("골격근", "\(String(format: "%.1f", v))kg") }
            }
            if let note = e.note, !note.isEmpty {
                Text(note).font(.caption2).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private func metricChip(_ label: String, _ value: String) -> some View {
        HStack(spacing: 4) {
            Text(label).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.caption).fontWeight(.semibold)
        }
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(RoundedRectangle(cornerRadius: 6).fill(Color.accentColor.opacity(0.12)))
    }

    // MARK: - Actions

    private func submit() async {
        isSubmitting = true
        resultMsg = nil
        defer { isSubmitting = false }
        do {
            let resp = try await BodyCompositionService.shared.submit(
                date: Date(),
                weightKg: Double(weightKg),
                heightCm: Double(heightCm),
                fatMassKg: Double(fatMassKg),
                fatPct: Double(fatPct),
                skeletalMuscleKg: Double(skeletalMuscleKg),
                note: note.isEmpty ? nil : note
            )
            if resp.ok {
                resultMsg = "✓ 저장됨"
                showSuccess = true
            } else {
                resultMsg = "❌ \(UserText.clean(resp.message, UserText.save))"
            }
        } catch {
            resultMsg = "❌ \(UserText.failure(error, UserText.save))"
        }
    }

    private func resetForm() {
        weightKg = ""; heightCm = ""; fatMassKg = ""
        fatPct = ""; skeletalMuscleKg = ""; note = ""
    }

    private func loadHistory() async {
        isLoadingHistory = true
        defer { isLoadingHistory = false }
        do {
            history = try await BodyCompositionService.shared.history(limit: 20)
        } catch {
            // 조용히 유지
        }
    }
}
