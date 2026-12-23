// SignupView.swift — 선수 앱 내 회원가입 화면.
// 흐름: 이메일/비밀번호 + 선수 정보 입력 → Supabase Auth signUp → alpha_self_register RPC → 승인 대기.

import SwiftUI

struct SignupView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @Environment(\.dismiss) private var dismiss
    private let roleService = RoleService.shared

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
    @State private var birthdate = Calendar.current.date(from: DateComponents(year: 2010, month: 1, day: 1))!

    @State private var isSubmitting = false
    @State private var errorMsg: String?
    @State private var showSuccess = false

    private let positions = ["GK", "CB", "FB", "MF", "WF", "CF"]
    private let positionLabels: [String: String] = [
        "GK": "GK (골키퍼)", "CB": "CB (센터백)", "FB": "FB (풀백)",
        "MF": "MF (미드필더)", "WF": "WF (윙 포워드)", "CF": "CF (센터 포워드)"
    ]

    private var canSubmit: Bool {
        !email.isEmpty && password.count >= 6 && !displayName.isEmpty
            && !originTeam.isEmpty && !teamId.isEmpty      // 코드 resolve 완료 필수
            && (Int(jerseyText) ?? 0) >= 1 && (Int(jerseyText) ?? 0) <= 99
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("계정") {
                    TextField("이메일", text: $email)
                        .keyboardType(.emailAddress)
                        .textContentType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("비밀번호 (6자 이상)", text: $password)
                        .textContentType(.newPassword)
                }

                Section("팀 초대 코드") {
                    HStack {
                        TextField("예: MU16-2026", text: $inviteCode)
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .onChange(of: inviteCode) { _, _ in
                                teamId = ""; teamLabel = ""; codeResolveError = nil
                            }
                        if codeResolving { ProgressView() }
                        Button("확인") {
                            Task { await resolveCode() }
                        }
                        .disabled(inviteCode.isEmpty || codeResolving)
                    }
                    if !teamLabel.isEmpty {
                        Label("\(teamLabel) 로 가입됩니다", systemImage: "checkmark.seal.fill")
                            .foregroundStyle(.green).font(.caption)
                    }
                    if let err = codeResolveError {
                        Label(err, systemImage: "xmark.octagon.fill")
                            .foregroundStyle(.red).font(.caption)
                    }
                    Text("코치가 공유한 팀 코드를 입력하고 '확인'을 누르세요.")
                        .font(.caption2).foregroundStyle(.secondary)
                }

                Section("선수 정보") {
                    TextField("이름 (한글)", text: $displayName)
                    TextField("영문 이름 (예: Minjun Kim)", text: $nameEnglish)
                        .textInputAutocapitalization(.words)
                    TextField("원 소속팀 (예: 울산HDU18)", text: $originTeam)
                    HStack {
                        Text("등번호")
                        Spacer()
                        TextField("1~99", text: $jerseyText)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 80)
                    }
                    Picker("포지션", selection: $position) {
                        ForEach(positions, id: \.self) { p in
                            Text(positionLabels[p] ?? p).tag(p)
                        }
                    }
                    DatePicker("생년월일", selection: $birthdate, displayedComponents: .date)
                }

                if let errorMsg {
                    Section {
                        Text(errorMsg)
                            .font(.caption)
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button {
                        Task { await submit() }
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
            .keyboardDismissable()
            .navigationTitle("회원가입")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소") { dismiss() }
                }
            }
            .alert("가입 완료 ⏳", isPresented: $showSuccess) {
                Button("확인") {
                    showSuccess = false
                    dismiss()
                }
            } message: {
                Text("코치 승인을 기다리세요. 승인되면 푸시 알림이 와요.")
            }
        }
    }

    private func submit() async {
        errorMsg = nil
        isSubmitting = true
        defer { isSubmitting = false }

        // 1. Auth signUp (성공 시 세션 세팅됨)
        let ok = await auth.signUp(email: email, password: password)
        if !ok || auth.session == nil {
            errorMsg = auth.errorMessage ?? "가입 실패"
            return
        }

        // 2. alpha_self_register RPC (p_code=nil, p_team_id 직접 지정)
        guard let token = await auth.validAccessToken() else {
            errorMsg = "세션 획득 실패"
            return
        }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/alpha_self_register") else {
            errorMsg = "RPC URL 오류"
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let birthdateStr = formatter.string(from: birthdate)

        let body: [String: Any] = [
            "p_code": NSNull(),
            "p_display_name": displayName.trimmingCharacters(in: .whitespaces),
            "p_origin_team": originTeam.trimmingCharacters(in: .whitespaces),
            "p_age_group": ageGroup,
            "p_jersey": Int(jerseyText) ?? 0,
            "p_position": position,
            "p_birthdate": birthdateStr,
            "p_team_id": teamId,              // resolve 결과 사용 (invite code 로 결정됨)
            "p_name_english": nameEnglish.trimmingCharacters(in: .whitespaces)
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                let bodyStr = String(data: data, encoding: .utf8) ?? "status error"
                errorMsg = "선수 정보 저장 실패: \(bodyStr.prefix(200))"
                return
            }
            if let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                if let ok = json["ok"] as? Bool, ok {
                    // 성공 → RoleService 재조회 (team_members 신규 매핑 반영)
                    await roleService.reload()
                    showSuccess = true
                } else {
                    let err = json["error"] as? String ?? "알 수 없는 오류"
                    let hint = json["hint"] as? String ?? ""
                    errorMsg = "가입 저장 실패: \(err) \(hint)"
                }
            } else {
                // JSON 파싱 실패 — 응답 본문 그대로 노출
                let bodyStr = String(data: data, encoding: .utf8) ?? "(응답 없음)"
                errorMsg = "응답 해석 실패: \(bodyStr.prefix(200))"
            }
        } catch {
            errorMsg = "네트워크 오류: \(error.localizedDescription)"
        }
    }

    // 팀 초대 코드 검증 — 성공 시 team_id / age_group 세팅, 실패 시 에러 표시
    private func resolveCode() async {
        codeResolving = true
        codeResolveError = nil
        defer { codeResolving = false }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/resolve_invite_code") else {
            codeResolveError = "URL 오류"; return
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
                codeResolveError = "응답 해석 실패"; return
            }
            if let ok = j["ok"] as? Bool, ok {
                teamId = (j["team_id"] as? String) ?? ""
                ageGroup = (j["age_group"] as? String) ?? ""
                let brand = (j["brand_name"] as? String) ?? (j["team_name"] as? String) ?? teamId
                teamLabel = brand
            } else {
                let err = (j["error"] as? String) ?? "invalid_code"
                codeResolveError = {
                    switch err {
                    case "empty_code": return "코드를 입력하세요"
                    case "invalid_code": return "유효하지 않은 코드입니다"
                    case "expired_code": return "만료된 코드입니다"
                    case "code_exhausted": return "사용 횟수가 초과된 코드입니다"
                    default: return err
                    }
                }()
            }
        } catch {
            codeResolveError = error.localizedDescription
        }
    }
}
