// SessionInputView.swift — "오늘" 카드에서 여는 입력 창.
// 상단 토글: [아침 컨디션] / [운동 후]
//   · 웰니스: 수면·피로·근육통·스트레스·기분 + 체중 + 특이사항 → submit_my_wellness
//   · 세션:  오전/오후/야간 · RPE 1-10 · (센터 회원·개인 선수, GPS 없을 때) 훈련 시간 · 특이사항 + GPS 선택 → submit_my_daily_input / submit_my_gps_session

import SwiftUI
import PhotosUI

enum ConditionMode: String, CaseIterable, Identifiable {
    case wellness = "🌅 아침 컨디션"
    case session  = "🏃 운동 후"
    var id: String { rawValue }
}

struct SessionInputView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State var mode: ConditionMode

    // 세션
    @State private var period: SessionPeriod? = nil
    @State private var rpe: Int = 0           // 0 = 미선택
    @State private var note: String = ""
    @State private var durationMin: Int? = nil   // nil = 미선택. 센터 회원과 개인 선수가 GPS 없이 입력할 때만 쓴다
    @State private var myTeam: String? = nil
    @State private var todayGps: [GpsPeriod]? = nil

    // 웰니스
    @State private var wSleep: Double? = nil   // 직접 고른 경우에만 저장 (기본값을 실제 답처럼 보내지 않는다)
    @State private var deviceSleep: Double? = nil
    @State private var showSleepPicker = false
    @State private var showMore = false
    @State private var wFatigue: Int = 0
    @State private var wSoreness: Int = 0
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

    private enum Field: Hashable { case painDetail, weight, wellnessNote, note, gps(String) }
    @FocusState private var focused: Field?
    private static let gpsLabels = ["시간", "총 거리", "고속 주행", "스프린트", "가속", "감속", "최고 속도"]
    /// 지금 화면에 보이는 입력칸. 위에서 아래로
    private var fields: [Field] {
        if mode == .wellness { return (wPain == true ? [.painDetail] : []) + (showMore ? [.weight, .wellnessNote] : []) }
        return [.note] + (gpsOpen && gpsMode == .manual ? Self.gpsLabels.map { .gps($0) } : [])
    }

    private var askDuration: Bool { SessionTime.shouldAsk(teamId: myTeam, center: Config.isCenter, gps: todayGps, period: period?.rawValue) }
    private var canSubmit: Bool { period != nil && rpe > 0 && (!askDuration || durationMin != nil) && !isSubmitting }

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
            .background(Theme.page)
            .keyboardBar($focused, fields)
            .task { await refreshDeviceSleep() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await refreshDeviceSleep() } }
            }
            .onChange(of: autoSync.state) { _, state in
                if state == .sent { Task { await refreshDeviceSleep() } }
            }
            .navigationTitle("입력")
            .navigationBarTitleDisplayMode(.inline)
            .themedBar()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() }.buttonStyle(BarButtonStyle()).disabled(isSubmitting || gpsUploading) }
            }
            .alert("저장 완료", isPresented: $showSuccess) {
                Button("확인") { dismiss() }
            } message: {
                Text(mode == .wellness ? "오늘 컨디션이 저장됐어요." : "운동 후 기록이 저장됐어요.")
            }
        }
    }

    // MARK: - 웰니스 폼

    @ViewBuilder
    private func wellnessForm() -> some View {
        VStack(spacing: 20) {
            watchStatus()
            sectionCard(title: "피로도 (1 가벼움 → 10 매우 피곤)") { pills($wFatigue, color: .orange) }
            sectionCard(title: "근육통 (1 없음 → 10 심함)")         { pills($wSoreness, color: .red) }
            painCard()
            sleepCard()
            moreCard()

            saveButton(label: "✓ 컨디션 저장", enabled: painAnswered && wFatigue > 0 && wSoreness > 0) {
                Task { await submitWellness() }
            }
            if wFatigue == 0 || wSoreness == 0 || !painAnswered {
                Text(missingHint)
                    .font(.caption).foregroundStyle(Theme.muted)
            }
            if let r = submitResult, !showSuccess {
                Text(r).font(.caption)
                    .foregroundStyle(r.hasPrefix("✓") ? Theme.good : Theme.danger)
            }
        }
    }

    private var missingHint: String {
        if wFatigue == 0 || wSoreness == 0 { return "피로도와 근육통을 선택해 주세요." }
        return wPain == true ? "아픈 부위와 증상을 입력하면 저장할 수 있어요." : "통증 여부를 선택하면 저장할 수 있어요."
    }

    // 수면 — 워치·WHOOP 기록이 있으면 묻지 않는다
    @ViewBuilder
    private func sleepCard() -> some View {
        if let h = deviceSleep {
            HStack {
                Label("어젯밤 수면 (기기 기록)", systemImage: "applewatch")
                    .foregroundStyle(Theme.muted)
                Spacer()
                Text(SleepText.format(h)).fontWeight(.semibold)
            }
            .font(.subheadline)
            .padding(.horizontal, 4)
        } else {
            sectionCard(title: "어젯밤 실제로 잔 시간은? (선택)") {
                Button {
                    Keyboard.dismiss()
                    showSleepPicker = true
                } label: {
                    HStack {
                        Text(wSleep.map(SleepText.format) ?? "수면 시간 선택")
                            .fontWeight(.semibold)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").foregroundStyle(Theme.muted)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .padding(.horizontal, 12)
                    .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input))
                }
                .buttonStyle(.plain)
            }
            .sheet(isPresented: $showSleepPicker) {
                SleepPickerSheet(hours: $wSleep).themed().presentationBackground(Theme.card)
            }
        }
    }

    // 체중·메모 — 필요할 때만 연다
    @ViewBuilder
    private func moreCard() -> some View {
        DisclosureGroup(isExpanded: $showMore) {
            VStack(alignment: .leading, spacing: 12) {
                Text("체중 (kg)").font(.subheadline).foregroundStyle(Theme.muted)
                TextField("예: 68.5", text: $wWeight, prompt: hintText("예: 68.5"))
                    .keyboardType(.decimalPad)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.input))
                    .typing($focused, .weight)
                Text("특이사항").font(.subheadline).foregroundStyle(Theme.muted)
                TextField("", text: $wNote,
                    prompt: Text("몸 상태에 대한 메모").foregroundStyle(Theme.muted),
                    axis: .vertical)
                    .lineLimit(2...5)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.input))
                    .typing($focused, .wellnessNote)
            }
            .padding(.top, 12)
        } label: {
            Text("더 입력하기 (체중, 특이사항)")
                .font(.subheadline).fontWeight(.semibold)
                .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
                .contentShape(Rectangle())
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 14).fill(Theme.card))
    }

    /// 오늘 기기 수면이 서버에 있는지 확인 (WHOOP 은 서버가 수집하므로 앱만으로는 알 수 없다)
    private func refreshDeviceSleep() async {
        // 실패하면 비운다 — 앱을 켜 둔 채 날짜가 바뀌었을 때 어제 값이 남지 않게
        let stats = try? await PlayerStatsService.shared.fetch()
        deviceSleep = stats?.today?.displaySleep
        todayGps = stats?.today?.gps_sessions
        if let team = stats?.player?.team_id { myTeam = team }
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
            watchLine("워치 데이터를 보내는 중…", icon: "arrow.triangle.2.circlepath", color: Theme.muted)
        case .sent:
            watchLine("오늘 워치 기록을 보냈어요.", icon: "checkmark.circle.fill", color: Theme.good)
        case .noSleep where autoSync.hasSentSleepBefore:
            watchLine("오늘 워치 수면 기록이 아직 없어요. 잠시 뒤 앱을 다시 열면 보내요.", icon: "clock", color: Theme.muted)
        case .failed:
            watchLine("워치 데이터를 보내지 못했어요. 앱을 다시 열면 재시도해요.", icon: "exclamationmark.triangle", color: Theme.warn)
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
                                .foregroundStyle(on ? Color.black : Theme.text)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(RoundedRectangle(cornerRadius: 10).fill(on ? Color.red : Theme.input))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                Text("어떻게 아픈가요?")
                    .font(.subheadline).fontWeight(.semibold)
                TextField("", text: $wPainDetail,
                    prompt: Text("예: 오른쪽, 빠르게 뛸 때 당겨요").foregroundStyle(Theme.muted),
                    axis: .vertical)
                    .lineLimit(2...5)
                    .padding(10)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Theme.input))
                    .typing($focused, .painDetail)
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
                .foregroundStyle(on ? Color.black : Theme.text)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(RoundedRectangle(cornerRadius: 10).fill(on ? color : Theme.input))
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
                .foregroundStyle(selected ? Color.black : Theme.text)   // 색 위의 글자는 검정·기본색만 (대비 4.5 이상)
                .frame(maxWidth: .infinity, minHeight: 46)
                .background(RoundedRectangle(cornerRadius: 10)
                    .fill(selected ? color : color.opacity(0.18)))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func saveButton(label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                if isSubmitting { ProgressView().tint(Theme.muted).padding(.trailing, 4) }
                Text(isSubmitting ? "저장 중…" : label)
                    .font(.headline).fontWeight(.bold).foregroundStyle(enabled && !isSubmitting ? Theme.onAccent : Theme.muted)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 14)
            .background(RoundedRectangle(cornerRadius: 12)
                .fill(enabled && !isSubmitting ? Theme.accent : Theme.input))
        }
        .disabled(!enabled || isSubmitting)
    }

    private func submitWellness() async {
        Keyboard.dismiss()
        isSubmitting = true
        submitResult = nil
        defer { isSubmitting = false }
        var input = WellnessInput()
        if deviceSleep == nil { input.sleepHours = wSleep }
        if wFatigue > 0  { input.fatigue  = wFatigue }
        if wSoreness > 0 { input.soreness = wSoreness }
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
                submitResult = "❌ \(UserText.clean(resp.message, UserText.save))"
            }
        } catch {
            submitResult = "❌ \(UserText.failure(error, UserText.save))"
        }
    }

    // MARK: - 세션 폼 (기존 로직 보존)

    @ViewBuilder
    private func sessionForm() -> some View {
        VStack(spacing: 24) {
                    // ──────────── ① 오전 / 오후 / 야간 ────────────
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
                                    .foregroundStyle(Theme.muted)
                                    .padding(.top, 2)
                            }
                        }
                    }

                    // ──────────── ③ 훈련 시간 (센터 회원·개인 선수, GPS 없을 때) ────────────
                    if askDuration {
                        durationCard()
                    }

                    // ──────────── ④ 특이사항 ────────────
                    sectionCard(title: "특이사항 (선택)") {
                        TextField("", text: $note, prompt: Text("통증 및 특이사항을 입력하세요").foregroundStyle(Theme.muted), axis: .vertical)
                            .lineLimit(3...6)
                            .padding(10)
                            .background(
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(Theme.input)
                            )
                            .typing($focused, .note)
                    }

                    // ──────────── ⑤ GPS 데이터 (선택) ────────────
                    gpsSection()

                    // ──────────── 저장 ────────────
                    VStack(spacing: 8) {
                        Button {
                            focused = nil
                            Task { await submit() }
                        } label: {
                            HStack {
                                if isSubmitting {
                                    ProgressView().tint(Theme.muted).padding(.trailing, 4)
                                }
                                Text(isSubmitting ? "저장 중…" : "✓ 저장")
                                    .font(.headline).fontWeight(.bold)
                                    .foregroundStyle(canSubmit ? Theme.onAccent : Theme.muted)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(
                                RoundedRectangle(cornerRadius: 12)
                                    .fill(canSubmit ? Theme.accent : Theme.input)
                            )
                        }
                        .disabled(!canSubmit)

                        if askDuration && rpe > 0 && durationMin == nil {
                            Text("훈련 시간을 선택해 주세요.")
                                .font(.caption).foregroundStyle(Theme.muted)
                        }

                        if let r = submitResult, !showSuccess {
                            Text(r)
                                .font(.caption)
                                .foregroundStyle(r.hasPrefix("✓") ? Theme.good : Theme.danger)
                        }
                    }
        } // VStack(spacing: 24)
    } // sessionForm

    // MARK: - 훈련 시간

    @ViewBuilder
    private func durationCard() -> some View {
        sectionCard(title: "훈련 시간 (준비운동 포함)") {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                ForEach(SessionTime.presets, id: \.self) { m in
                    let on = durationMin == m
                    Button { durationMin = m } label: {
                        Text("\(m)분")
                            .font(.headline)
                            .foregroundStyle(on ? Theme.onAccent : Theme.text)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 10).fill(on ? Theme.accent : Theme.input))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            if let d = durationMin {
                HStack {
                    durationStep("−5분", to: d - 5)
                    Text("\(d)분").font(.title3).fontWeight(.bold).monospacedDigit()
                        .frame(maxWidth: .infinity)
                    durationStep("+5분", to: d + 5)
                }
            }
            Text("GPS를 올리면 GPS에 기록된 시간을 써요.")
                .font(.caption).foregroundStyle(Theme.muted)
        }
    }

    @ViewBuilder
    private func durationStep(_ label: String, to value: Int) -> some View {
        Button { durationMin = value } label: {
            Text(label).font(.subheadline).fontWeight(.semibold)
                .frame(width: 84).frame(minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 10).fill(Theme.input))
        }
        .buttonStyle(.plain)
        .disabled(!SessionTime.range.contains(value))
    }

    // MARK: - 카드 컨테이너

    @ViewBuilder
    private func sectionCard<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.subheadline).fontWeight(.semibold)
                .foregroundStyle(Theme.muted)
            content()
        }
        .padding(16)
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(Theme.card)
        )
    }

    // MARK: - 시간대 버튼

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
            .foregroundStyle(isSelected ? Theme.onAccent : Theme.text)
            .frame(maxWidth: .infinity, minHeight: 80)
            .background(
                RoundedRectangle(cornerRadius: 12)
                    .fill(isSelected ? Theme.accent : Theme.input)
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
                .foregroundStyle(isSelected ? Color.black : Theme.text)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(
                    RoundedRectangle(cornerRadius: 10)
                        .fill(isSelected ? color : color.opacity(0.18))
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
                durationMin: askDuration ? durationMin : nil,
                note: note.isEmpty ? nil : note
            )
            if resp.ok {
                submitResult = "✓ 저장됨"
                showSuccess = true
            } else {
                submitResult = "❌ \(UserText.clean(resp.message, UserText.save))"
            }
        } catch {
            submitResult = "❌ \(UserText.failure(error, UserText.save))"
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
                        .font(.caption).foregroundStyle(Theme.muted)
                }
                .foregroundStyle(Theme.text)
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
                            if gpsUploading { ProgressView().tint(Theme.muted).padding(.trailing, 4) }
                            Text(gpsUploading ? "업로드 중…" : "GPS 저장")
                                .font(.subheadline).fontWeight(.bold).foregroundStyle(canSubmitGps ? Theme.onAccent : Theme.muted)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 12)
                        .background(
                            RoundedRectangle(cornerRadius: 10)
                                .fill(canSubmitGps ? Theme.accent : Theme.input)
                        )
                    }
                    .disabled(!canSubmitGps)

                    if let r = gpsResult {
                        Text(r).font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? Theme.good : Theme.danger)
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 16)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 14)
                .fill(Theme.card)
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
            gpsMetricRow(label: "시간",      unit: "분",    text: $gpsDurText,    keyboard: .decimalPad)
            gpsMetricRow(label: "총 거리",   unit: "m",     text: $gpsTdText,     keyboard: .decimalPad)
            gpsMetricRow(label: "고속 주행", unit: "m",     text: $gpsHsrText,    keyboard: .decimalPad)
            gpsMetricRow(label: "스프린트",  unit: "m",     text: $gpsSprintText, keyboard: .decimalPad)
            gpsMetricRow(label: "가속",      unit: "회",    text: $gpsAccText,    keyboard: .numberPad)
            gpsMetricRow(label: "감속",      unit: "회",    text: $gpsDecText,    keyboard: .numberPad)
            gpsMetricRow(label: "최고 속도", unit: "km/h",  text: $gpsMaxVText,   keyboard: .decimalPad)
        }
    }

    @ViewBuilder
    private func gpsMetricRow(label: String, unit: String, text: Binding<String>, keyboard: UIKeyboardType) -> some View {
        HStack {
            Text(label)
                .font(.subheadline).fontWeight(.semibold)
                .frame(minWidth: 72, alignment: .leading)
            TextField("", text: text)
                .keyboardType(keyboard)
                .multilineTextAlignment(.trailing)
                .padding(.vertical, 8).padding(.horizontal, 10)
                .background(RoundedRectangle(cornerRadius: 8).fill(Theme.input))
                .typing($focused, .gps(label))
            Text(unit).font(.caption).foregroundStyle(Theme.muted)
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
                            .font(.caption).foregroundStyle(Theme.muted)
                    }
                    .foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, minHeight: 140)
                    .background(
                        RoundedRectangle(cornerRadius: 10)
                            .strokeBorder(Theme.muted.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [4]))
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
            gpsResult = "⚠ 세션 시간대를 먼저 선택하세요"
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
            await refreshDeviceSleep()   // GPS 에 시간이 있으면 훈련 시간을 더 묻지 않는다
        } catch {
            gpsResult = "❌ \(UserText.failure(error, UserText.save))"
        }
    }
}

// MARK: - 수면 시간 다이얼

enum SleepText {
    /// 7.5 → "7시간 30분"
    static func format(_ hours: Double) -> String {
        let total = Int((hours * 60).rounded())
        let h = total / 60, m = total % 60
        if m == 0 { return "\(h)시간" }
        return h == 0 ? "\(m)분" : "\(h)시간 \(m)분"
    }
}

/// 시간 + 15분 단위 분. 확인을 눌러야 입력된다.
struct SleepPickerSheet: View {
    @Binding var hours: Double?
    @Environment(\.dismiss) private var dismiss
    @State private var h: Int
    @State private var m: Int

    init(hours: Binding<Double?>) {
        _hours = hours
        let total = Int(((hours.wrappedValue ?? 7) * 60).rounded())
        _h = State(initialValue: total / 60)
        _m = State(initialValue: total % 60)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 8) {
                HStack(spacing: 0) {
                    Picker("시간", selection: $h) {
                        ForEach(1...14, id: \.self) { Text("\($0)시간").tag($0) }
                    }
                    .pickerStyle(.wheel)
                    Picker("분", selection: $m) {
                        ForEach([0, 15, 30, 45], id: \.self) { Text("\($0)분").tag($0) }
                    }
                    .pickerStyle(.wheel)
                }
                if hours != nil {
                    Button("입력한 수면 시간 지우기", role: .destructive) {
                        hours = nil
                        dismiss()
                    }
                    .font(.subheadline)
                }
            }
            .padding(.horizontal, 16)
            .navigationTitle("실제로 잔 시간")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() }.buttonStyle(BarButtonStyle()) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("확인") {
                        hours = Double(h) + Double(m) / 60
                        dismiss()
                    }
                    .buttonStyle(BarButtonStyle(strong: true))
                }
            }
        }
        .presentationDetents([.height(340)])
    }
}
