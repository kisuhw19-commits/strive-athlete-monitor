// SessionInputView.swift — 선수 "컨디션 입력" 탭.
// 상단 토글: [웰니스 입력] / [세션 입력]
//   · 웰니스: 수면·피로·근육통·스트레스·기분 + 체중 + 특이사항 → submit_my_wellness
//   · 세션:  오전/오후 · RPE 1-10 · 특이사항 + GPS 선택 → submit_my_daily_input / submit_my_gps_session

import SwiftUI
import PhotosUI

enum ConditionMode: String, CaseIterable, Identifiable {
    case wellness = "🌅 웰니스 입력"
    case session  = "🏃 세션 입력"
    var id: String { rawValue }
}

struct SessionInputView: View {
    @State private var mode: ConditionMode = .wellness

    // 세션
    @State private var period: SessionPeriod? = nil
    @State private var rpe: Int = 0           // 0 = 미선택
    @State private var note: String = ""

    // 웰니스
    @State private var wSleep: Double = 7.5
    @State private var wFatigue: Int = 0
    @State private var wSoreness: Int = 0
    @State private var wStress: Int = 0
    @State private var wMood: Int = 0
    @State private var wWeight: String = ""
    @State private var wNote: String = ""
    @State private var wPain: Bool? = nil      // nil = 미선택
    @State private var wPainAreas: Set<String> = []
    @State private var wPainDetail: String = ""

    @ObservedObject private var autoSync = AutoSync.shared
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
                VStack(spacing: 20) {
                    // 상단 토글 — 웰니스 / 세션
                    Picker("", selection: $mode) {
                        ForEach(ConditionMode.allCases) { m in
                            Text(m.rawValue).tag(m)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(.top, 4)

                    if mode == .wellness {
                        wellnessForm()
                    } else {
                        sessionForm()
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .background(Color(.systemGroupedBackground))
            .keyboardDismissable()
            .navigationTitle("컨디션 입력")
            .alert("저장 완료", isPresented: $showSuccess) {
                Button("확인") {
                    if mode == .wellness {
                        wFatigue = 0; wSoreness = 0; wStress = 0; wMood = 0
                        wWeight = ""; wNote = ""
                        wPain = nil; wPainAreas = []; wPainDetail = ""
                    } else {
                        rpe = 0; note = ""; period = nil
                    }
                }
            } message: {
                Text(mode == .wellness ? "오늘 웰니스가 저장됐어요." : "오늘 세션이 저장됐어요.")
            }
        }
    }

    // MARK: - 웰니스 폼

    @ViewBuilder
    private func wellnessForm() -> some View {
        VStack(spacing: 20) {
            watchStatus()
            sectionCard(title: "수면 시간 (어제 밤)") {
                HStack {
                    Text(String(format: "%.1f h", wSleep))
                        .font(.title2).fontWeight(.bold)
                        .frame(minWidth: 80, alignment: .leading)
                    Slider(value: $wSleep, in: 3...12, step: 0.5)
                }
            }
            sectionCard(title: "피로도 (1 가벼움 → 10 매우 피곤)") { pills($wFatigue, color: .orange) }
            sectionCard(title: "근육통 (1 없음 → 10 심함)")         { pills($wSoreness, color: .red) }
            painCard()
            sectionCard(title: "스트레스 (1 낮음 → 10 매우 높음)")   { pills($wStress, color: .purple) }
            sectionCard(title: "기분 (1 매우 나쁨 → 10 매우 좋음)")  { pills($wMood, color: .green) }
            sectionCard(title: "체중 (선택 · kg)") {
                TextField("예: 68.5", text: $wWeight)
                    .keyboardType(.decimalPad)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
            }
            sectionCard(title: "특이사항 (선택)") {
                TextField("", text: $wNote,
                    prompt: Text("몸 상태에 대한 메모").foregroundStyle(.secondary.opacity(0.6)),
                    axis: .vertical)
                    .lineLimit(2...5)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
            }

            saveButton(label: "✓ 웰니스 저장", enabled: painAnswered && (wFatigue > 0 || wSoreness > 0 || wStress > 0 || wMood > 0)) {
                Task { await submitWellness() }
            }
            if !painAnswered {
                Text(wPain == true ? "아픈 부위와 증상을 입력하면 저장할 수 있어요." : "통증 여부를 선택하면 저장할 수 있어요.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if let r = submitResult, !showSuccess {
                Text(r).font(.caption)
                    .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
            }
        }
    }

    // 워치 데이터 자동 전송 상태 한 줄
    @ViewBuilder
    private func watchStatus() -> some View {
        switch autoSync.state {
        case .needsPermission:
            Button {
                Task { await autoSync.requestPermission() }
            } label: {
                Label("워치 수면·HRV 자동 전송 켜기", systemImage: "applewatch")
                    .font(.subheadline).fontWeight(.semibold)
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
        case .sending:
            watchLine("워치 데이터를 보내는 중…", icon: "arrow.triangle.2.circlepath", color: .secondary)
        case .sent:
            watchLine("오늘 워치 기록을 보냈어요.", icon: "checkmark.circle.fill", color: .green)
        case .noSleep where autoSync.hasSentSleepBefore:
            watchLine("오늘 워치 수면 기록이 아직 없어요. 잠시 뒤 앱을 다시 열면 보내요.", icon: "clock", color: .secondary)
        case .failed:
            watchLine("워치 데이터를 보내지 못했어요. 앱을 다시 열면 재시도해요.", icon: "exclamationmark.triangle", color: .orange)
        default:
            EmptyView()
        }
    }

    private func watchLine(_ text: String, icon: String, color: Color) -> some View {
        Label(text, systemImage: icon)
            .font(.caption)
            .foregroundStyle(color)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    // 통증 — "있음"일 때만 부위와 증상 입력란이 열린다
    private var painAnswered: Bool {
        guard let pain = wPain else { return false }
        return !pain || (!wPainAreas.isEmpty && !wPainDetail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    @ViewBuilder
    private func painCard() -> some View {
        sectionCard(title: "지금 통증이 있나요?") {
            HStack(spacing: 10) {
                painChoice("없음", value: false, color: .green)
                painChoice("있음", value: true, color: .red)
            }
            if wPain == true {
                Text("어느 부위가 아픈가요? (여러 개 선택 가능)")
                    .font(.subheadline).fontWeight(.semibold)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 84), spacing: 8)], spacing: 8) {
                    ForEach(WellnessInput.painAreaOptions, id: \.self) { area in
                        let on = wPainAreas.contains(area)
                        Button {
                            if on { wPainAreas.remove(area) } else { wPainAreas.insert(area) }
                        } label: {
                            Text(area)
                                .font(.subheadline).fontWeight(.semibold)
                                .foregroundStyle(on ? .white : .primary)
                                .frame(maxWidth: .infinity, minHeight: 40)
                                .background(RoundedRectangle(cornerRadius: 10).fill(on ? Color.red : Color(.systemGray5)))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                Text("어떻게 아픈가요?")
                    .font(.subheadline).fontWeight(.semibold)
                TextField("", text: $wPainDetail,
                    prompt: Text("예: 오른쪽, 빠르게 뛸 때 당겨요").foregroundStyle(.secondary.opacity(0.6)),
                    axis: .vertical)
                    .lineLimit(2...5)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color(.systemGray6)))
            }
        }
    }

    @ViewBuilder
    private func painChoice(_ label: String, value: Bool, color: Color) -> some View {
        let on = wPain == value
        Button {
            withAnimation { wPain = value }
        } label: {
            Text(label)
                .font(.headline)
                .foregroundStyle(on ? .white : .primary)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(RoundedRectangle(cornerRadius: 10).fill(on ? color : Color(.systemGray5)))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder
    private func pills(_ bind: Binding<Int>, color: Color) -> some View {
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                ForEach(1...5, id: \.self) { n in pill(n, bind: bind, color: color) }
            }
            HStack(spacing: 6) {
                ForEach(6...10, id: \.self) { n in pill(n, bind: bind, color: color) }
            }
        }
    }
    @ViewBuilder
    private func pill(_ n: Int, bind: Binding<Int>, color: Color) -> some View {
        let selected = bind.wrappedValue == n
        Button {
            bind.wrappedValue = n
        } label: {
            Text("\(n)")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(selected ? .white : color)
                .frame(maxWidth: .infinity, minHeight: 42)
                .background(RoundedRectangle(cornerRadius: 10)
                    .fill(selected ? color : color.opacity(0.15)))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func saveButton(label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                if isSubmitting { ProgressView().tint(.white).padding(.trailing, 4) }
                Text(isSubmitting ? "저장 중…" : label)
                    .font(.headline).fontWeight(.bold).foregroundStyle(.white)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 14)
            .background(RoundedRectangle(cornerRadius: 12)
                .fill(enabled && !isSubmitting ? Color.accentColor : Color.gray.opacity(0.4)))
        }
        .disabled(!enabled || isSubmitting)
    }

    private func submitWellness() async {
        Keyboard.dismiss()
        isSubmitting = true
        submitResult = nil
        defer { isSubmitting = false }
        var input = WellnessInput()
        input.sleepHours = wSleep
        if wFatigue > 0  { input.fatigue  = wFatigue }
        if wSoreness > 0 { input.soreness = wSoreness }
        if wStress > 0   { input.stress   = wStress }
        if wMood > 0     { input.mood     = wMood }
        if let w = Double(wWeight), w > 20 { input.weightKg = w }
        if !wNote.isEmpty { input.note = wNote }
        input.pain = wPain
        if wPain == true {
            input.painAreas = WellnessInput.painAreaOptions.filter { wPainAreas.contains($0) }
            input.painDetail = wPainDetail.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        do {
            let resp = try await WellnessService.shared.submit(input)
            if resp.ok {
                submitResult = "✓ 저장됨"
                showSuccess = true
                // 앱을 연 뒤에 워치 수면이 도착했을 수 있어 한 번 더 보낸다
                Task { await autoSync.run(force: true) }
            } else {
                submitResult = "❌ \(resp.error ?? "실패"): \(resp.message ?? "")"
            }
        } catch {
            submitResult = "❌ \(error.localizedDescription)"
        }
    }

    // MARK: - 세션 폼 (기존 로직 보존)

    @ViewBuilder
    private func sessionForm() -> some View {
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
        } // VStack(spacing: 24)
    } // sessionForm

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
