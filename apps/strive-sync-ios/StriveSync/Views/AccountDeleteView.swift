// AccountDeleteView.swift — 계정 삭제. 안드로이드 ui/AccountDeleteScreen.kt 와 같은 동작.

import SwiftUI

/// 계정 삭제 화면을 여는 줄. "내 정보"와, 앱에 들어오지 못한 선수의 화면(승인 대기·동의 전)에 둔다
struct DeleteAccountLink: View {
    @EnvironmentObject var auth: SupabaseAuth
    @State private var open = false

    var body: some View {
        Button { open = true } label: { Text("계정 삭제").foregroundStyle(Theme.danger).frame(minHeight: 44).contentShape(Rectangle()) }
            .sheet(isPresented: $open) {
                AccountDeleteView().environmentObject(auth).themed().presentationBackground(Theme.page)
            }
    }
}

struct AccountDeleteView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var error: String?
    @State private var asking = false
    @State private var deleting = false
    private enum Field { case password }
    @FocusState private var focused: Field?

    var body: some View {
        NavigationStack {
            ThemedForm {
                Section {
                    Text("\(Config.isCenter ? "센터" : "소속 팀")에서 보던 기록도 모두 지워지며 되돌릴 수 없습니다.")
                        .font(.headline).foregroundStyle(Theme.danger)
                    row("지워지는 것", "로그인 계정, 이름과 생년월일, 컨디션 답변, 통증·부상 기록, 수면·심박, 훈련·GPS 기록, 체력 측정, 운동 처방, WHOOP 연결")
                    row("지워지지 않는 것", "팀 전체 일정, 휴대폰 건강 앱의 원래 기록, 코치가 이미 내려받은 파일")
                }
                Section {
                    SecureField("비밀번호", text: $password, prompt: hintText("비밀번호")).textContentType(.password).disabled(deleting).typing($focused, .password)
                    if let error { Text(error).font(.footnote).foregroundStyle(Theme.danger) }
                } footer: {
                    Text("본인 확인을 위해 비밀번호를 입력해 주세요.")
                }
                Section {
                    Button(role: .destructive) { focused = nil; error = nil; asking = true } label: {
                        if deleting { HStack { ProgressView(); Text("삭제하는 중…") }.frame(maxWidth: .infinity) }
                        else { Text("계정과 기록 모두 삭제").fontWeight(.semibold).frame(maxWidth: .infinity) }
                    }
                    .disabled(password.isEmpty || deleting)
                }
            }
            .keyboardBar($focused, [.password])
            .navigationTitle("계정 삭제").themedBar().navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() }.buttonStyle(BarButtonStyle()).disabled(deleting) }
            }
            .alert("정말 삭제할까요?", isPresented: $asking) {
                Button("삭제", role: .destructive) { Task { await delete() } }
                Button("취소", role: .cancel) { }
            } message: {
                Text("모든 기록이 바로 지워지고 되살릴 수 없습니다.")
            }
        }
        .interactiveDismissDisabled(deleting)
    }

    private func row(_ title: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.subheadline).fontWeight(.semibold)
            Text(body).font(.subheadline).foregroundStyle(Theme.muted)
        }
    }

    private func delete() async {
        deleting = true
        if let fail = await auth.deleteAccount(password: password) { error = fail; deleting = false; return }
        dismiss()                                          // 창을 먼저 닫고 로그인 화면으로 넘어간다
        try? await Task.sleep(nanoseconds: 500_000_000)
        auth.accountDeleted()
    }
}
