// SignupView.swift — 선수 앱 내 회원가입 화면.
// 흐름: 이메일/비밀번호 + 선수 정보 입력 → Supabase Auth signUp → alpha_self_register RPC → 승인 대기.

import SwiftUI

struct SignupView: View {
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
    @State private var ageGroup = ""       // resolve 결과로 자동 설정
    @State private var teamId = ""         // resolve 결과
    @State private var teamLabel = ""      // UI 표시용 (예: "U16 소집")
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

    private enum Field: CaseIterable { case email, password, code, name, english, origin, jersey }
    @FocusState private var focused: Field?

    private let positions = ["GK", "CB", "FB", "MF", "WF", "CF"]
    private let positionLabels: [String: String] = [
        "GK": "GK (골키퍼)", "CB": "CB (센터백)", "FB": "FB (풀백)",
        "MF": "MF (미드필더)", "WF": "WF (윙 포워드)", "CF": "CF (센터 포워드)"
    ]

    private var canSubmit: Bool {
        !email.isEmpty && password.count >= 8 && !displayName.isEmpty
            && !originTeam.isEmpty && !teamId.isEmpty      // 코드 resolve 완료 필수
            && birthdate != nil
            && (Int(jerseyText) ?? 0) >= 1 && (Int(jerseyText) ?? 0) <= 99
    }

    var body: some View {
        NavigationStack {
            ThemedForm {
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

                Section(Config.isCenter ? "센터 초대 코드" : "팀 초대 코드") {
                    HStack {
                        TextField("예: TEAM-2026", text: $inviteCode, prompt: hintText("예: TEAM-2026"))
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .onChange(of: inviteCode) { _, _ in
                                if !teamId.isEmpty { theme.endPreview() }
                                teamId = ""; teamLabel = ""; codeResolveError = nil
                            }
                            .focused($focused, equals: .code)
                        if codeResolving { ProgressView() }
                        Button("확인") {
                            Task { await resolveCode() }
                        }
                        .disabled(inviteCode.isEmpty || codeResolving)
                    }
                    .id(Field.code)
                    if !teamLabel.isEmpty {
                        HStack {
                            TeamEmblem()
                            Label("\(teamLabel) 로 가입됩니다", systemImage: "checkmark.seal.fill")
                                .foregroundStyle(Theme.good).font(.subheadline)
                        }
                    }
                    if let err = codeResolveError {
                        Label(err, systemImage: "xmark.octagon.fill")
                            .foregroundStyle(Theme.danger).font(.caption)
                    }
                    Text(Config.isCenter ? "담당 코치에게 받은 센터 코드를 입력하고 '확인'을 누르세요." : "코치가 공유한 팀 코드를 입력하고 '확인'을 누르세요. 센터 회원은 앞 화면에서 \"센터\"를 먼저 골라 주세요.")
                        .font(.caption2).foregroundStyle(Theme.muted)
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
                            Text("가입 완료").frame(maxWidth: .infinity).fontWeight(.semibold)
                        }
                    }
                    .disabled(!canSubmit || isSubmitting)
                } footer: {
                    Text("가입 즉시 자동 로그인됩니다. 코치가 승인하면 알림을 받아요.")
                        .font(.caption)
                }
            }
            .keyboardBar($focused, Field.allCases)
            .navigationTitle("회원가입")
            .themedBar()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소") { dismiss() }.buttonStyle(BarButtonStyle())
                }
            }
            .alert("가입 완료 ⏳", isPresented: $showSuccess) {
                Button("확인") {
                    showSuccess = false
                    dismiss()
                    auth.isSigningUp = false
                }
            } message: {
                Text("코치 승인을 기다리세요. 승인되면 푸시 알림이 와요.")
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
        .onDisappear { theme.endPreview() }   // 가입하지 않고 나가면 기본 색으로
    }

    private func start() async {
        errorMsg = nil
        isSubmitting = true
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
        errorMsg = nil
        isSubmitting = true
        auth.isSigningUp = true
        defer { isSubmitting = false }

        // 1. Auth signUp (성공 시 세션 세팅됨). 앞에서 계정까지 만들고 끊겼으면 그 계정으로 이어서 저장한다
        let ok: Bool
        if let made = auth.session, made.email.lowercased() == email.trimmingCharacters(in: .whitespaces).lowercased() { ok = true }
        else { ok = await auth.signUp(email: email, password: password) }
        if !ok || auth.session == nil {
            errorMsg = auth.errorMessage ?? "가입하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
            return
        }

        // 2. alpha_self_register RPC (p_code=nil, p_team_id 직접 지정)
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
            "p_code": NSNull(),
            "p_display_name": displayName.trimmingCharacters(in: .whitespaces),
            "p_origin_team": originTeam.trimmingCharacters(in: .whitespaces),
            "p_age_group": ageGroup,
            "p_jersey": Int(jerseyText) ?? 0,
            "p_position": position,
            "p_birthdate": birthdate.map(Birthdate.iso) ?? "",
            "p_team_id": teamId,              // resolve 결과 사용 (invite code 로 결정됨)
            "p_name_english": nameEnglish.trimmingCharacters(in: .whitespaces)
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                errorMsg = "선수 정보를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let ok = json["ok"] as? Bool, ok {
                    // 성공 → RoleService 재조회 (team_members 신규 매핑 반영)
                    await roleService.reload()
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

    // 팀 초대 코드 검증 — 성공 시 team_id / age_group 세팅, 실패 시 에러 표시
    private func resolveCode() async {
        codeResolving = true
        codeResolveError = nil
        defer { codeResolving = false }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/resolve_invite_code") else {
            codeResolveError = UserText.load; return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue(Config.anonKey, forHTTPHeaderField: "Authorization")   // anon 가능 (가입 전)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "p_code": inviteCode.uppercased().trimmingCharacters(in: .whitespaces)
        ])
        do {
            let (data, _) = try await URLSession.shared.data(for: req)
            guard let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                codeResolveError = UserText.load; return
            }
            if let ok = j["ok"] as? Bool, ok {
                teamId = (j["team_id"] as? String) ?? ""
                ageGroup = (j["age_group"] as? String) ?? ""
                let brand = (j["brand_name"] as? String) ?? (j["team_name"] as? String) ?? "우리 팀"
                teamLabel = brand
                theme.preview(TeamBrand(json: j))   // 코드를 확인하는 순간 그 구단의 색과 엠블럼으로 바뀐다
            } else {
                let err = (j["error"] as? String) ?? "invalid_code"
                codeResolveError = {
                    switch err {
                    case "empty_code": return "코드를 입력하세요"
                    case "invalid_code": return "유효하지 않은 코드입니다"
                    case "expired_code": return "만료된 코드입니다"
                    case "code_exhausted": return "사용 횟수가 초과된 코드입니다"
                    case "coach_code_not_allowed": return "스태프용 코드입니다. 선수용 코드를 받아 주세요"
                    default: return "코드를 확인하지 못했어요. 다시 눌러 주세요"
                    }
                }()
            }
        } catch {
            codeResolveError = UserText.load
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
