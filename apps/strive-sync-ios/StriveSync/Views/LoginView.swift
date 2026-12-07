// LoginView.swift — 선수 로그인 화면.

import SwiftUI

struct LoginView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @State private var email = ""
    @State private var password = ""
    @State private var showSignup = false

    var body: some View {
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
                        .foregroundStyle(.blue)
                }

                Text("KFA_MU16")
                    .font(.largeTitle).bold()
                Text("U16 소집 선수 모니터")
                    .foregroundStyle(.secondary)
                    .font(.subheadline)
            }

            VStack(spacing: 12) {
                TextField("선수 이메일", text: $email)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding()
                    .background(Color(.systemGray6))
                    .clipShape(RoundedRectangle(cornerRadius: 10))

                SecureField("비밀번호", text: $password)
                    .textContentType(.password)
                    .padding()
                    .background(Color(.systemGray6))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            if let error = auth.errorMessage {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(.red)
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
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(email.isEmpty || password.isEmpty || auth.isAuthenticating)

            Button {
                showSignup = true
            } label: {
                HStack(spacing: 4) {
                    Text("처음 사용하시나요?")
                        .foregroundStyle(.secondary)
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
        .sheet(isPresented: $showSignup) {
            SignupView()
                .environmentObject(auth)
        }
    }
}
