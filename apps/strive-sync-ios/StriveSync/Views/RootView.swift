// RootView.swift — 로그인 + 역할에 따라 분기.
// 1. 로그인 X → LoginView
// 2. 로그인 O + role=coach → CoachTabView
// 3. 로그인 O + role=player → MainTabView (기존)
// 4. 그 외 (parent/medical/unknown) → 안내 화면

import SwiftUI

struct RootView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @StateObject private var roleService = RoleService.shared

    var body: some View {
        if auth.isLoggedIn {
            Group {
                switch roleService.role {
                case .coach:
                    CoachTabView()
                case .player:
                    MainTabView()
                case .parent, .medical:
                    RoleUnsupportedView(role: roleService.role.rawValue)
                case .unknown:
                    if roleService.isLoading || roleService.info == nil {
                        ProgressView("역할 확인 중…")
                            .task { await roleService.reload() }
                    } else {
                        RoleUnmappedView(onLogout: { auth.signOut() })
                    }
                }
            }
            .environmentObject(roleService)
            .onChange(of: auth.isLoggedIn) { _, loggedIn in
                if loggedIn {
                    Task { await roleService.reload() }
                } else {
                    roleService.clear()
                }
            }
        } else {
            LoginView()
                .onAppear { roleService.clear() }
        }
    }
}

/// 3탭 구조 (선수) — MyStatsView (조회) + SessionInputView (입력) + MainView (동기화)
struct MainTabView: View {
    var body: some View {
        TabView {
            MyStatsView()
                .tabItem {
                    Label("내 상태", systemImage: "chart.bar.doc.horizontal")
                }

            SessionInputView()
                .tabItem {
                    Label("세션 입력", systemImage: "square.and.pencil")
                }

            MainView()
                .tabItem {
                    Label("동기화", systemImage: "arrow.triangle.2.circlepath")
                }
        }
    }
}

/// 선수/코치 역할이 team_members 에 없을 때
struct RoleUnmappedView: View {
    let onLogout: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "person.crop.circle.badge.questionmark")
                .font(.system(size: 60))
                .foregroundStyle(.orange)
            Text("팀 매핑이 없습니다")
                .font(.title2).fontWeight(.bold)
            Text("이 계정은 아직 팀에 등록되지 않았어요.\n코치에게 등록을 요청하거나 다른 계정으로 로그인하세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            Button("로그아웃", role: .destructive) { onLogout() }
                .buttonStyle(.bordered)
                .padding(.top, 10)
        }
        .padding()
    }
}

/// 현재 지원하지 않는 역할 (parent/medical)
struct RoleUnsupportedView: View {
    let role: String
    @EnvironmentObject var auth: SupabaseAuth

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "hourglass")
                .font(.system(size: 60))
                .foregroundStyle(.blue)
            Text("아직 지원되지 않는 역할")
                .font(.title2).fontWeight(.bold)
            Text("\(role) 역할 UI 는 추후 지원 예정입니다.\n코치/선수 계정으로 로그인하세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            Button("로그아웃", role: .destructive) { auth.signOut() }
                .buttonStyle(.bordered)
                .padding(.top, 10)
        }
        .padding()
    }
}
