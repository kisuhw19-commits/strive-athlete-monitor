// CoachTabView.swift — 코치 전용 2탭 (GPS 업로드 + 설정).
// Phase 2+ 에서 "팀 요약" 등 추가 예정.

import SwiftUI

struct CoachTabView: View {
    var body: some View {
        TabView {
            GpsUploadView()
                .tabItem {
                    Label("GPS 업로드", systemImage: "arrow.up.doc.fill")
                }
            CoachSettingsView()
                .tabItem {
                    Label("설정", systemImage: "gearshape")
                }
        }
    }
}

struct CoachSettingsView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @EnvironmentObject var roleService: RoleService

    var body: some View {
        NavigationStack {
            Form {
                Section("내 정보") {
                    LabeledContent("이메일") {
                        Text(auth.session?.email ?? "—")
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    LabeledContent("역할") {
                        Text("코치")
                            .foregroundStyle(.secondary)
                    }
                    if let team = roleService.teamId {
                        LabeledContent("팀") {
                            Text(team)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                Section("About") {
                    LabeledContent("버전") { Text("1.0 (alpha)") }
                    Text("코치 전용 모바일 앱. 훈련장에서 GPS CSV 를 바로 업로드하여 팀 데이터에 반영합니다.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section {
                    NavigationLink("비밀번호 변경") { PasswordChangeView() }
                    Button("로그아웃", role: .destructive) {
                        auth.signOut()
                    }
                }
            }
            .navigationTitle("설정")
        }
    }
}
