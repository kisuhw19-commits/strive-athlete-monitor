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
        if auth.isLoggedIn && auth.mustChangePassword {
            NavigationStack { PasswordChangeView(forced: true) }
        } else if auth.isLoggedIn {
            Group {
                if roleService.isPlayerPending {
                    PendingApprovalView(
                        email: auth.session?.email ?? "",
                        onRefresh: { await roleService.reload() },
                        onLogout: { auth.signOut() }
                    )
                } else {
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

/// 가입은 완료했으나 코치 승인 대기 중인 선수용 화면.
struct PendingApprovalView: View {
    let email: String
    let onRefresh: () async -> Void
    let onLogout: () -> Void

    @State private var isChecking = false

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "clock.badge.checkmark")
                .font(.system(size: 60))
                .foregroundStyle(.orange)
            Text("코치 승인 대기 중")
                .font(.title2).fontWeight(.bold)
            Text("가입이 접수됐어요.\n코치가 승인하면 앱에 자동으로 푸시 알림이 와요.\n조금만 기다려주세요.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            if !email.isEmpty {
                Text(email)
                    .font(.caption).foregroundStyle(.tertiary)
            }
            Button {
                Task {
                    isChecking = true
                    await onRefresh()
                    isChecking = false
                }
            } label: {
                if isChecking {
                    ProgressView().frame(maxWidth: 120)
                } else {
                    Label("승인 상태 새로고침", systemImage: "arrow.clockwise")
                }
            }
            .buttonStyle(.borderedProminent)
            .padding(.top, 10)
            .disabled(isChecking)

            Button("로그아웃", role: .destructive) { onLogout() }
                .buttonStyle(.bordered)
        }
        .padding()
    }
}

/// 3탭 구조 (선수) — HOME (일정 + 내 데이터) + 세션 입력 + 동기화
struct MainTabView: View {
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        TabView {
            MyStatsView()
                .tabItem {
                    Label("HOME", systemImage: "house.fill")
                }

            SessionInputView()
                .tabItem {
                    Label("컨디션 입력", systemImage: "square.and.pencil")
                }

            BodyCompositionView()
                .tabItem {
                    Label("신체", systemImage: "figure.stand")
                }

            MainView()
                .tabItem {
                    Label("동기화", systemImage: "arrow.triangle.2.circlepath")
                }
        }
        // 선수가 앱을 열거나 다시 돌아올 때 오늘 워치 데이터를 자동으로 보낸다 (5분 간격 제한)
        .task { await AutoSync.shared.run() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await AutoSync.shared.run() } }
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

// MARK: - 키보드 닫기

enum Keyboard {
    @MainActor
    static func dismiss() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

extension View {
    /// 숫자 키패드에는 닫는 키가 없어 하단 탭을 가린다. "완료" 버튼과 화면 밀기로 닫게 한다.
    /// NavigationStack 안의 ScrollView·Form 에 화면당 한 번만 붙인다.
    func keyboardDismissable() -> some View {
        self
            .scrollDismissesKeyboard(.immediately)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("완료") { Keyboard.dismiss() }
                        .fontWeight(.semibold)
                }
            }
    }
}
