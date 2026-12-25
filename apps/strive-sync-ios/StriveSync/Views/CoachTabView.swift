// CoachTabView.swift — 코치 전용 2탭 (GPS 업로드 + 설정).
// Phase 2+ 에서 "팀 요약" 등 추가 예정.

import SwiftUI

struct CoachTabView: View {
    @State private var tab = 0

    var body: some View {
        ThemedTabs(selection: $tab, entries: [
            .init(label: "GPS 업로드", icon: "arrow.up.doc.fill"),
            .init(label: "설정", icon: "gearshape"),
        ]) {
            GpsUploadView().tag(0)
            CoachSettingsView().tag(1)
        }
    }
}

struct CoachSettingsView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @EnvironmentObject var roleService: RoleService

    var body: some View {
        NavigationStack {
            ThemedForm {
                Section("내 정보") {
                    LabeledContent("이메일") {
                        Text(auth.session?.email ?? "—")
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                    }
                    LabeledContent("역할") {
                        Text("코치")
                            .foregroundStyle(Theme.muted)
                    }
                    if let team = roleService.teamName {
                        LabeledContent("팀") {
                            Text(team)
                                .foregroundStyle(Theme.muted)
                        }
                    }
                }

                Section("앱 정보") {
                    LabeledContent("버전") { Text(UserText.version) }
                    Text("코치 전용 모바일 앱. 훈련장에서 GPS CSV 를 바로 업로드하여 팀 데이터에 반영합니다.")
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                }

                Section {
                    NavigationLink("비밀번호 변경") { PasswordChangeView() }
                    LogoutButton { auth.signOut() }
                }
            }
            .navigationTitle("설정")
            .themedBar()
        }
    }
}
