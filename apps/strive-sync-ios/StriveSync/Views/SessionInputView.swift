// SessionInputView.swift — 선수 매일 세션 입력 (3가지만, 30초 이내).
// ① 오전/오후 · ② 운동 강도 1-10 · ③ 특이사항
// + (선택) GPS 데이터 — 수치 입력 또는 스크린샷 이미지 업로드

import SwiftUI
import PhotosUI

struct SessionInputView: View {
    @State private var period: SessionPeriod? = nil
    @State private var rpe: Int = 0           // 0 = 미선택
    @State private var note: String = ""

    @State private var isSubmitting = false
    @State private var submitResult: String?
    @State private var showSuccess = false

    // GPS 섹션 상태
    @State private var gpsOpen = false
    @State private var gpsMode: GpsInputMode = .manual
    @State private var gpsDurText = ""
    @State private var gpsTdText = ""
    @State private var gpsHsrText = ""
    @State private var gpsSprintText = ""
    @State private var gpsAccText = ""
    @State private var gpsDecText = ""
    @State private var gpsMaxVText = ""
    @State private var gpsPhotoItem: PhotosPickerItem? = nil
    @State private var gpsImage: UIImage? = nil
    @State private var gpsUploading = false
    @State private var gpsResult: String? = nil

    @FocusState private var noteFocused: Bool

    private var canSubmit: Bool { period != nil && rpe > 0 && !isSubmitting }

    enum GpsInputMode: String, CaseIterable, Identifiable {
        case manual = "수치 입력"
        case image = "이미지 업로드"
        var id: String { rawValue }
    }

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

                    // ──────────── ③ 특이사항 ────────────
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

                    // ──────────── ④ GPS 데이터 (선택) ────────────
                    gpsSection()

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

    // MARK: - GPS 섹션 (선택 입력)

    @ViewBuilder
    private func gpsSection() -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeInOut(duration: 0.18)) { gpsOpen.toggle() }
            } label: {
                HStack {
                    Image(systemName: "figure.run")
                    Text("GPS 데이터 (선택)")
                        .font(.subheadline).fontWeight(.semibold)
                    Spacer()
                    Image(systemName: gpsOpen ? "chevron.up" : "chevron.down")
                        .font(.caption).foregroundStyle(.secondary)
                }
                .foregroundStyle(.primary)
                .padding(16)
            }
            .buttonStyle(.plain)

            if gpsOpen {
                VStack(spacing: 14) {
                    Picker("", selection: $gpsMode) {
                        ForEach(GpsInputMode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)

                    if gpsMode == .manual {
                        gpsManualForm()
                    } else {
                        gpsImageForm()
                    }

                    Button {
                        Task { await submitGps() }
                    } label: {
                        HStack {
                            if gpsUploading { ProgressView().tint(.white).padding(.trailing, 4) }
                            Text(gpsUploading ? "업로드 중…" : "GPS 저장")
                                .font(.subheadline).fontWeight(.bold).foregroundStyle(.white)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 10)
                                .fill(canSubmitGps ? Color.accentColor : Color.gray.opacity(0.4))
                        )
                    }
                    .disabled(!canSubmitGps)

                    if let r = gpsResult {
                        Text(r).font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 16)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(Color(.secondarySystemGroupedBackground))
        )
    }

    private var canSubmitGps: Bool {
        guard !gpsUploading else { return false }
        if gpsMode == .manual {
            return !(gpsDurText.isEmpty && gpsTdText.isEmpty && gpsHsrText.isEmpty && gpsSprintText.isEmpty
                     && gpsAccText.isEmpty && gpsDecText.isEmpty && gpsMaxVText.isEmpty)
        } else {
            return gpsImage != nil
        }
    }

    @ViewBuilder
    private func gpsManualForm() -> some View {
        VStack(spacing: 10) {
            gpsMetricRow(label: "Duration", unit: "분",    text: $gpsDurText,    keyboard: .decimalPad)
            gpsMetricRow(label: "TD",       unit: "m",     text: $gpsTdText,     keyboard: .decimalPad)
            gpsMetricRow(label: "HSR",      unit: "m",     text: $gpsHsrText,    keyboard: .decimalPad)
            gpsMetricRow(label: "Sprint",   unit: "m",     text: $gpsSprintText, keyboard: .decimalPad)
            gpsMetricRow(label: "ACC",      unit: "회",    text: $gpsAccText,    keyboard: .numberPad)
            gpsMetricRow(label: "DEC",      unit: "회",    text: $gpsDecText,    keyboard: .numberPad)
            gpsMetricRow(label: "Max.V",    unit: "km/h",  text: $gpsMaxVText,   keyboard: .decimalPad)
        }
    }

    @ViewBuilder
    private func gpsMetricRow(label: String, unit: String, text: Binding<String>, keyboard: UIKeyboardType) -> some View {
        HStack {
            Text(label)
                .font(.subheadline).fontWeight(.semibold)
                .frame(width: 60, alignment: .leading)
            TextField("", text: text)
                .keyboardType(keyboard)
                .multilineTextAlignment(.trailing)
                .padding(.vertical, 8).padding(.horizontal, 10)
                .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
            Text(unit).font(.caption).foregroundStyle(.secondary)
                .frame(width: 40, alignment: .leading)
        }
    }

    @ViewBuilder
    private func gpsImageForm() -> some View {
        VStack(spacing: 12) {
            if let img = gpsImage {
                Image(uiImage: img)
                    .resizable().scaledToFit()
                    .frame(maxHeight: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                HStack(spacing: 8) {
                    Button(role: .destructive) {
                        gpsImage = nil
                        gpsPhotoItem = nil
                    } label: {
                        Label("이미지 제거", systemImage: "xmark.circle")
                            .font(.caption)
                    }
                    Spacer()
                    PhotosPicker(selection: $gpsPhotoItem, matching: .images) {
                        Label("다시 선택", systemImage: "photo").font(.caption)
                    }
                }
            } else {
                PhotosPicker(selection: $gpsPhotoItem, matching: .images) {
                    VStack(spacing: 8) {
                        Image(systemName: "photo.on.rectangle.angled").font(.system(size: 36))
                        Text("GPS 결과 스크린샷 선택")
                            .font(.subheadline).fontWeight(.semibold)
                        Text("Catapult / Playertek / Apex 등")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 140)
                    .background(
                        RoundedRectangle(cornerRadius: 10)
                            .strokeBorder(Color.secondary.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [4]))
                    )
                }
            }
        }
        .onChange(of: gpsPhotoItem) { _, newItem in
            guard let newItem else { return }
            Task {
                if let data = try? await newItem.loadTransferable(type: Data.self),
                   let img = UIImage(data: data) {
                    gpsImage = img
                }
            }
        }
    }

    private func submitGps() async {
        guard let p = period else {
            gpsResult = "⚠ 먼저 오전/오후를 선택하세요"
            return
        }
        gpsUploading = true
        gpsResult = nil
        defer { gpsUploading = false }
        let metrics = PlayerGpsMetrics(
            td_m:        Double(gpsTdText),
            hsr_m:       Double(gpsHsrText),
            sprint_m:    Double(gpsSprintText),
            acc_count:   Int(gpsAccText),
            dec_count:   Int(gpsDecText),
            max_v_kph:   Double(gpsMaxVText),
            duration_min: Double(gpsDurText)
        )
        do {
            if gpsMode == .image, let img = gpsImage {
                _ = try await PlayerGpsService.shared.submitImage(
                    date: Date(), period: p, image: img, metrics: metrics
                )
                gpsResult = "✓ 이미지 + 수치 저장됨 (코치 확인 후 반영)"
            } else {
                _ = try await PlayerGpsService.shared.submitMetrics(
                    date: Date(), period: p, metrics: metrics
                )
                gpsResult = "✓ GPS 수치 저장됨"
            }
            // 입력 초기화
            gpsDurText = ""; gpsTdText = ""; gpsHsrText = ""; gpsSprintText = ""
            gpsAccText = ""; gpsDecText = ""; gpsMaxVText = ""
            gpsImage = nil; gpsPhotoItem = nil
        } catch {
            gpsResult = "❌ \(error.localizedDescription)"
        }
    }
}
