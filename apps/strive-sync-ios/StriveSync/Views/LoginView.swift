// LoginView.swift — 선수 로그인 화면.

import SwiftUI

struct LoginView: View {
    @ObservedObject private var theme = ThemeStore.shared
    @EnvironmentObject var auth: SupabaseAuth
    @State private var email = ""
    @State private var password = ""
    @State private var showSignup = false
    @State private var server = Config.server
    private enum Field: CaseIterable { case email, password }
    @FocusState private var focused: Field?

    var body: some View {
        GeometryReader { g in
            ScrollView { form.frame(maxWidth: .infinity, minHeight: g.size.height) }
                .keyboardBar($focused, Field.allCases)
        }
        .background(Theme.page.ignoresSafeArea())
        .sheet(isPresented: $showSignup, onDismiss: { auth.isSigningUp = false }) {
            SignupView()
                .environmentObject(auth)
        }
    }

    private var form: some View {
        VStack(spacing: 24) {
            Spacer()

            VStack(spacing: 12) {
                if let uiImage = UIImage(named: "AppIcon") {
                    Image(uiImage: uiImage)
                        .resizable()
                        .frame(width: 80, height: 80)
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                } else {
                    Image(systemName: "figure.run.circle.fill")
                        .resizable()
                        .frame(width: 80, height: 80)
                        .foregroundStyle(Theme.info)
                }

                Text("SH PERFORMANCE LAB")
                    .font(.title).bold()
                    .multilineTextAlignment(.center)
                Text("매일의 컨디션과 훈련을 기록하세요")
                    .foregroundStyle(Theme.muted)
                    .font(.subheadline)
            }

            VStack(spacing: 12) {
                VStack(spacing: 6) {
                    Picker("소속", selection: $server) {
                        ForEach(Server.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .disabled(auth.isAuthenticating)
                    Text(server.hint).font(.caption).foregroundStyle(Theme.muted)
                }
                .onChange(of: server) { _, new in Config.server = new; auth.errorMessage = nil }

                TextField("선수 이메일", text: $email, prompt: hintText("이메일"))
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding()
                    .background(Theme.input)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .typing($focused, .email)

                SecureField("비밀번호", text: $password, prompt: hintText("비밀번호"))
                    .textContentType(.password)
                    .padding()
                    .background(Theme.input)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .typing($focused, .password)
            }

            Text("비밀번호를 잊었다면 담당 코치에게 초기화를 요청해 주세요.")
                .font(.caption)
                .foregroundStyle(Theme.muted)

            if let notice = auth.notice, auth.errorMessage == nil {
                Text(notice).font(.subheadline).foregroundStyle(Theme.good).multilineTextAlignment(.center)
            }
            if let error = auth.errorMessage {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(Theme.danger)
                    .multilineTextAlignment(.center)
            }

            Button {
                Task { await auth.signIn(email: email, password: password) }
            } label: {
                if auth.isAuthenticating {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    Text("로그인").frame(maxWidth: .infinity)
                }
            }
            .buttonStyle(ThemeButtonStyle())
            .disabled(email.isEmpty || password.isEmpty || auth.isAuthenticating)

            Button {
                showSignup = true
            } label: {
                HStack(spacing: 4) {
                    Text("처음 사용하시나요?")
                        .foregroundStyle(Theme.muted)
                    Text("회원가입")
                        .fontWeight(.semibold)
                }
                .font(.subheadline)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
            }

            Spacer()
        }
        .padding(24)
    }
}

// MARK: - 비밀번호 변경

struct PasswordChangeView: View {
    /// 임시 비밀번호로 로그인한 경우. 새 비밀번호를 정하기 전에는 앱을 쓸 수 없다.
    var forced = false

    @EnvironmentObject var auth: SupabaseAuth
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var new = ""
    @State private var confirm = ""
    @State private var error: String?
    @State private var saving = false
    @State private var done = false
    private enum Field { case current, new, confirm }
    @FocusState private var focused: Field?

    var body: some View {
        ThemedForm {
            Section {
                if !forced {
                    SecureField("현재 비밀번호", text: $current, prompt: hintText("현재 비밀번호")).textContentType(.password).typing($focused, .current)
                }
                SecureField("새 비밀번호 (8자 이상)", text: $new, prompt: hintText("새 비밀번호 (8자 이상)")).textContentType(.newPassword).typing($focused, .new)
                SecureField("새 비밀번호 확인", text: $confirm, prompt: hintText("새 비밀번호 확인")).textContentType(.newPassword).typing($focused, .confirm)
            } footer: {
                Text(forced ? "임시 비밀번호로 로그인했습니다. 앞으로 쓸 비밀번호를 정해 주세요."
                            : "바꾸면 다른 기기에서는 로그아웃됩니다. 현재 비밀번호를 잊었다면 담당 코치에게 초기화를 요청해 주세요.")
            }
            if let error {
                Text(error).font(.footnote).foregroundStyle(Theme.danger)
            }
            Section {
                Button {
                    Task { await save() }
                } label: {
                    if saving { ProgressView().frame(maxWidth: .infinity) }
                    else { Text("변경").fontWeight(.semibold).frame(maxWidth: .infinity) }
                }
                .disabled(saving || new.isEmpty || confirm.isEmpty || (!forced && current.isEmpty))
                if forced {
                    LogoutButton { auth.signOut() }.disabled(saving)
                }
            }
        }
        .keyboardBar($focused, forced ? [.new, .confirm] : [.current, .new, .confirm])
        .navigationTitle(forced ? "새 비밀번호 정하기" : "비밀번호 변경")
        .themedBar()
        .navigationBarTitleDisplayMode(.inline)
        .alert("비밀번호를 바꿨습니다", isPresented: $done) { Button("확인") { dismiss() } }
    }

    private func save() async {
        guard new.count >= 8 else { error = "새 비밀번호는 8자 이상이어야 합니다."; return }
        guard new == confirm else { error = "새 비밀번호 두 개가 서로 다릅니다."; return }
        Keyboard.dismiss()
        saving = true
        error = await auth.changePassword(current: forced ? nil : current, new: new)
        saving = false
        if error == nil && !forced { done = true }   // 임시 비밀번호였다면 화면이 저절로 앱으로 넘어간다
    }
}
