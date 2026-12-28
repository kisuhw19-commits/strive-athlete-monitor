// SignupView.swift — 선수 앱 내 회원가입 화면.
// 초대 코드가 서버(구단용·센터용)와 팀을 정한다. 계정 만들기 → 동의 저장 → alpha_self_register → 승인 대기.
// existing: 이미 로그인한 계정(가입이 끊기거나 거절된 선수)이 이메일·비밀번호 없이 다시 신청한다.

import SwiftUI

struct SignupView: View {
    var existing = false
    @EnvironmentObject var auth: SupabaseAuth
    @Environment(\.dismiss) private var dismiss
    private let roleService = RoleService.shared
    @ObservedObject private var theme = ThemeStore.shared

    // 폼 상태
    @State private var email = ""
    @State private var password = ""
    @State private var displayName = ""
    @State private var nameEnglish = ""
    @State private var originTeam = ""
    @State private var match: InviteMatch?          // 코드로 정해진 서버와 팀
    @State private var choices: [InviteMatch] = []  // 두 서버에 같은 코드가 있을 때
    @State private var goOn = false                 // 코드를 고른 뒤 가입을 이어서 한다
    @State private var serverBefore = Config.server
    @State private var inviteCode = ""     // 선수 입력
    @State private var codeResolving = false
    @State private var codeResolveError: String?
    @State private var jerseyText = ""
    @State private var position = "CF"
    @State private var birthdate: Date?   // 직접 고를 때까지 비워 둔다. 나이로 훈련량 기준이 정해진다
    @State private var showBirthdate = false

    @State private var isSubmitting = false
    @State private var errorMsg: String?
    @State private var showSuccess = false

    // 동의: 서버에 공개된 문구가 있으면 저장하기 전에 먼저 받는다
    @State private var docs: [ConsentDoc] = []
    @State private var agreed: [String: Bool]?
    @State private var askConsent = false
    @State private var under14 = false

    private enum Field { case code, email, password, name, english, origin, jersey }
    private var fields: [Field] { [.code] + (existing ? [] : [.email, .password]) + [.name, .english, .origin, .jersey] }
    @FocusState private var focused: Field?

    private let positions = ["GK", "CB", "FB", "MF", "WF", "CF"]
    private let positionLabels: [String: String] = [
        "GK": "GK (골키퍼)", "CB": "CB (센터백)", "FB": "FB (풀백)",
        "MF": "MF (미드필더)", "WF": "WF (윙 포워드)", "CF": "CF (센터 포워드)"
    ]

    var body: some View {
        NavigationStack {
            ThemedForm {
                // 초대 코드가 먼저다. 어디로 가입하는지가 여기서 정해진다
                Section("초대 코드") {
                    HStack {
                        TextField("예: TEAM-2026", text: $inviteCode, prompt: hintText("예: TEAM-2026"))
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .onChange(of: inviteCode) { _, _ in codeResolveError = nil; forget() }
                            .focused($focused, equals: .code)
                        if codeResolving { ProgressView() }
                        Button("확인") { focused = nil; Task { await resolveCode() } }
                            .disabled(inviteCode.isEmpty || codeResolving || isSubmitting)
                    }
                    .id(Field.code)
                    if let match {
                        HStack {
                            TeamEmblem()
                            Label(match.joins, systemImage: "checkmark.seal.fill")
                                .foregroundStyle(Theme.good).font(.subheadline)
                        }
                    } else if codeResolveError == nil {
                        Text("코치에게 받은 코드를 넣으면 어느 팀이나 센터로 가입하는지 알려드려요.")
                            .font(.footnote).foregroundStyle(Theme.muted)
                    }
                    if let err = codeResolveError {
                        Label(err, systemImage: "xmark.octagon.fill")
                            .foregroundStyle(Theme.danger).font(.footnote)
                    }
                }

                if !existing {
                    Section("계정") {
                        TextField("이메일", text: $email, prompt: hintText("이메일"))
                            .keyboardType(.emailAddress)
                            .textContentType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .typing($focused, .email)
                        SecureField("비밀번호 (8자 이상)", text: $password, prompt: hintText("비밀번호 (8자 이상)"))
                            .textContentType(.newPassword)
                            .typing($focused, .password)
                    }
                }

                Section("선수 정보") {
                    TextField("이름 (한글)", text: $displayName, prompt: hintText("이름 (한글)"))
                        .typing($focused, .name)
                    TextField("영문 이름 (예: Minjun Kim)", text: $nameEnglish, prompt: hintText("영문 이름 (예: Minjun Kim)"))
                        .textInputAutocapitalization(.words)
                        .typing($focused, .english)
                    TextField("원 소속팀 (예: 우리FC U18)", text: $originTeam, prompt: hintText("원 소속팀 (예: 우리FC U18)"))
                        .typing($focused, .origin)
                    HStack {
                        Text("등번호")
                        Spacer()
                        TextField("1~99", text: $jerseyText, prompt: hintText("1~99"))
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 80)
                            .focused($focused, equals: .jersey)
                    }
                    .id(Field.jersey)
                    Picker("포지션", selection: $position) {
                        ForEach(positions, id: \.self) { p in
                            Text(positionLabels[p] ?? p).tag(p)
                        }
                    }
                    Button {
                        Keyboard.dismiss()
                        showBirthdate = true
                    } label: {
                        HStack {
                            Text("생년월일").foregroundStyle(Theme.text)
                            Spacer()
                            Text(birthdate.map(Birthdate.label) ?? "선택해 주세요")
                                .foregroundStyle(birthdate == nil ? Theme.link : Theme.muted)
                        }
                    }
                    .sheet(isPresented: $showBirthdate) { BirthdateSheet(date: $birthdate).themed().presentationBackground(Theme.card) }
                }

                if let errorMsg {
                    Section {
                        Text(errorMsg)
                            .font(.caption)
                            .foregroundStyle(Theme.danger)
                    }
                }

                Section {
                    Button {
                        Task { await start() }
                    } label: {
                        if isSubmitting {
                            ProgressView().frame(maxWidth: .infinity)
                        } else {
                            Text(existing ? "다시 신청" : "가입 완료").frame(maxWidth: .infinity).fontWeight(.semibold)
                        }
                    }
                    .disabled(isSubmitting || codeResolving)
                } footer: {
                    Text("코치가 승인하면 알림을 받고 앱을 쓸 수 있어요.")
                        .font(.caption)
                }
            }
            .keyboardBar($focused, fields)
            .navigationTitle(existing ? "다시 신청하기" : "회원가입")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소") { dismiss() }.buttonStyle(BarButtonStyle()).disabled(isSubmitting)
                }
            }
            .alert("가입 완료 ⏳", isPresented: $showSuccess) {
                Button("확인") {
                    showSuccess = false
                    dismiss()
                    auth.isSigningUp = false
                    Task { await roleService.reload() }   // 승인 대기 화면으로 넘어간다
                }
            } message: {
                Text("코치 승인을 기다리세요. 승인되면 푸시 알림이 와요.")
            }
            .confirmationDialog("어디로 가입하나요?", isPresented: Binding(get: { !choices.isEmpty }, set: { if !$0 { choices = [] } }), titleVisibility: .visible, presenting: choices) { list in
                ForEach(list) { m in
                    Button("\(m.name) (\(m.server.label))") {
                        use(m)
                        if goOn { goOn = false; Task { await start() } }
                    }
                }
                Button("취소", role: .cancel) { goOn = false }
            } message: { _ in
                Text("같은 코드를 쓰는 곳이 두 곳이에요. 코드를 준 곳을 골라 주세요.")
            }
        }
        .id(theme.version)   // 초대 코드를 확인해 색이 바뀌면 모든 칸을 새 색으로 다시 그린다. 입력한 값은 바깥에 있어 남는다
        .themed()
        .sheet(isPresented: $askConsent) {
            ConsentView(docs: docs, existing: false, onExit: { askConsent = false }, onAgree: { on, _ in
                agreed = on
                askConsent = false
                Task { await submit(on) }
            })
            .themed().presentationBackground(Theme.page)
        }
        .sheet(isPresented: $under14) {
            Under14View(birth: birthdate, onBack: { under14 = false }, onExit: { under14 = false; dismiss() })
                .themed().presentationBackground(Theme.page)
        }
        .interactiveDismissDisabled(isSubmitting)
        .onDisappear { if !showSuccess { forget() }; theme.endPreview() }   // 가입하지 않고 나가면 기본 색과 고르던 서버로
    }

    /// 정했던 서버와 색을 되돌린다. 계정을 이미 만들었으면 그 계정의 서버를 그대로 둔다
    private func forget() {
        guard match != nil else { return }
        match = nil
        theme.endPreview()
        if auth.session == nil { Config.server = serverBefore }
    }

    private func use(_ m: InviteMatch) {
        // 동의 문구는 서버마다 다르다. 코드로 서버가 정해진 뒤에 새로 받는다
        docs = []; agreed = nil
        if auth.session == nil { Config.server = m.server }
        match = m
        theme.preview(m.brand)   // 코드를 확인하는 순간 그 구단의 색과 엠블럼으로 바뀐다
    }

    private func resolveCode() async {
        codeResolving = true
        codeResolveError = nil
        let asked = inviteCode
        let result = await InviteService.find(asked, account: auth.session == nil ? nil : Config.server)
        codeResolving = false
        guard asked == inviteCode else { return }   // 확인하는 사이 코드를 고쳤다
        switch result {
        case .found(let m): use(m)
        case .choose(let list): choices = list
        case .fail(let text): codeResolveError = text
        }
    }

    private func start() async {
        focused = nil
        errorMsg = InviteRule.missing(existing: existing, email: email, password: password, code: inviteCode, name: displayName,
                                      origin: originTeam, jersey: Int(jerseyText) ?? 0, hasBirth: birthdate != nil)
        guard errorMsg == nil else { return }
        isSubmitting = true
        // "확인"을 누르지 않았으면 먼저 확인하고 이어서 한다. 코드 확인이 동의보다 먼저다
        if match == nil {
            goOn = true
            await resolveCode()
            if match == nil {
                isSubmitting = false
                if choices.isEmpty { goOn = false; errorMsg = codeResolveError }
                return
            }
            goOn = false
        }
        let latest = try? await ConsentService.shared.docs()
        isSubmitting = false
        guard let latest else { errorMsg = UserText.load; return }
        if latest != docs { docs = latest; agreed = nil }
        if docs.isEmpty { await submit(nil) }
        else if let birthdate, ConsentRule.under14(birthdate) { under14 = true }
        else if let agreed { await submit(agreed) }   // 저장이 끊겨 다시 누른 경우
        else { askConsent = true }
    }

    private func submit(_ answers: [String: Bool]?) async {
        guard let team = match else { return }
        errorMsg = nil
        isSubmitting = true
        if !existing { auth.isSigningUp = true }
        defer { isSubmitting = false }

        // 1. Auth signUp (성공 시 세션 세팅됨). 앞에서 계정까지 만들고 끊겼으면 그 계정으로 이어서 저장한다
        let ok: Bool
        if existing { ok = auth.session != nil }
        else if let made = auth.session, made.email.lowercased() == email.trimmingCharacters(in: .whitespaces).lowercased() { ok = true }
        else { ok = await auth.signUp(email: email, password: password) }
        if !ok || auth.session == nil {
            errorMsg = auth.errorMessage ?? "가입하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
            return
        }

        // 2. 초대 코드와 함께 선수 정보를 저장한다. 서버가 코드의 기한과 인원을 다시 확인한다
        guard let token = await auth.validAccessToken() else {
            errorMsg = "로그인이 만료됐어요. 다시 로그인해 주세요."
            return
        }
        // 선수 정보를 저장하기 전에 동의부터 저장한다
        if let answers, let fail = await ConsentService.shared.give(docs, answers, birth: birthdate) {
            errorMsg = fail.text
            agreed = nil
            return
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/alpha_self_register") else {
            errorMsg = UserText.save
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let body: [String: Any] = [
            "p_code": inviteCode.trimmingCharacters(in: .whitespaces),
            "p_display_name": displayName.trimmingCharacters(in: .whitespaces),
            "p_origin_team": originTeam.trimmingCharacters(in: .whitespaces),
            "p_age_group": team.ageGroup,
            "p_jersey": Int(jerseyText) ?? 0,
            "p_position": position,
            "p_birthdate": birthdate.map(Birthdate.iso) ?? "",
            "p_team_id": team.teamId,
            "p_name_english": nameEnglish.trimmingCharacters(in: .whitespaces)
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMsg = UserText.clean(String(data: data, encoding: .utf8), "선수 정보를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.")
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let ok = json["ok"] as? Bool, ok {
                    showSuccess = true
                } else {
                    let known = json["error"] as? String == "already_registered" ? "이미 가입된 계정이에요. 로그인해 주세요." : nil
                    errorMsg = known ?? UserText.clean(json["hint"] as? String, "선수 정보를 저장하지 못했어요. 입력한 내용을 확인하고 다시 눌러 주세요.")
                }
            } else {
                errorMsg = UserText.save
            }
        } catch {
            errorMsg = UserText.save
        }
    }
}

// MARK: - 생년월일

enum Birthdate {
    private static func format(_ pattern: String, _ d: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = pattern
        return f.string(from: d)
    }
    static func iso(_ d: Date) -> String { format("yyyy-MM-dd", d) }
    static func label(_ d: Date) -> String { format("yyyy년 M월 d일", d) }
}

/// 확인을 눌러야 입력된다. 돌림판의 시작 날짜는 답으로 치지 않는다.
struct BirthdateSheet: View {
    @Binding var date: Date?
    @Environment(\.dismiss) private var dismiss
    @State private var draft: Date

    init(date: Binding<Date?>) {
        _date = date
        _draft = State(initialValue: date.wrappedValue
            ?? Calendar(identifier: .gregorian).date(from: DateComponents(year: 2005, month: 1, day: 1)) ?? Date())
    }

    var body: some View {
        NavigationStack {
            DatePicker("생년월일", selection: $draft, in: ...Date(), displayedComponents: .date)
                .datePickerStyle(.wheel)
                .labelsHidden()
                .environment(\.locale, Locale(identifier: "ko_KR"))
                .navigationTitle("생년월일")
                .themedBar()
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() }.buttonStyle(BarButtonStyle()) }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("확인") { date = draft; dismiss() }.buttonStyle(BarButtonStyle(strong: true))
                    }
                }
        }
        .presentationDetents([.height(340)])
    }
}
