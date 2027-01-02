// RootView.swift — 로그인 + 역할에 따라 분기.
// 1. 로그인 X → LoginView
// 2. 로그인 O + role=coach → CoachTabView
// 3. 로그인 O + role=player → MainTabView (기존)
// 4. 의무 트레이너·구단 관계자 → 웹 화면 안내, 그 외 → 안내 화면

import SwiftUI

struct RootView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @StateObject private var roleService = RoleService.shared
    @ObservedObject private var theme = ThemeStore.shared
    @ObservedObject private var consent = ConsentService.shared
    @State private var reapply = false

    var body: some View {
        content
            .themed()
            .background(Theme.page.ignoresSafeArea())
            // 코드를 확인하면 색이 바뀌며 아래 화면을 다시 그린다. 창이 닫히지 않게 바깥에 둔다
            .sheet(isPresented: $reapply) { SignupView(existing: true).environmentObject(auth) }
    }

    @ViewBuilder private var content: some View {
        // 가입 중에는 맨 아래 LoginView(가입 창)를 그대로 둔다
        if auth.isLoggedIn && !auth.isSigningUp && auth.mustChangePassword {
            NavigationStack { PasswordChangeView(forced: true) }
        } else if auth.isLoggedIn && !auth.isSigningUp {
            Group {
                if roleService.role == .player && consent.gate != .ok {
                    // 선수는 동의가 먼저다. 스태프에게는 묻지 않는다
                    switch consent.gate {
                    case .needed: ConsentGateView()
                    case .failed: ConsentRetryView(message: "인터넷 연결을 확인하고 다시 시도해 주세요.") { await consent.reload() }
                    default: ProgressView("계정 확인 중…")
                    }
                } else if roleService.isPlayerPending {
                    PendingApprovalView(
                        email: auth.session?.email ?? "",
                        onRefresh: { await roleService.reload() },
                        onLogout: { auth.signOut() }
                    )
                } else {
                    switch roleService.role {
                    case .coach where Config.isCenter:
                        RoleUnsupportedView(title: "웹에서 사용해 주세요", message: "센터 코치 화면은 휴대폰과 태블릿의 웹에서 사용합니다.", showsWeb: true)
                    case .coach:
                        CoachTabView()
                    case .player:
                        MainTabView()
                    case .medical, .official:
                        RoleUnsupportedView(title: "컴퓨터에서 사용해 주세요", message: "이 계정은 컴퓨터 웹 화면에서 사용합니다.", showsWeb: true)
                    case .parent:
                        RoleUnsupportedView(title: "앱을 사용할 수 없는 계정입니다", message: "담당 코치에게 문의하거나 다른 계정으로 로그인해 주세요.", showsWeb: false)
                    case .unknown:
                        if roleService.isLoading || roleService.info == nil {
                            ProgressView("계정 확인 중…")
                                .task { await roleService.reload() }
                        } else {
                            RoleUnmappedView(onApply: { reapply = true }, onLogout: { auth.signOut() })
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .id(theme.version)      // 색이 바뀌면 띠와 탭까지 새 색으로 다시 그린다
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
                .foregroundStyle(Theme.warn)
            Text("코치 승인 대기 중")
                .font(.title2).fontWeight(.bold)
            Text("가입이 접수됐어요.\n코치가 승인하면 앱에 자동으로 푸시 알림이 와요.\n조금만 기다려주세요.")
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            if !email.isEmpty {
                Text(email)
                    .font(.caption).foregroundStyle(Theme.muted)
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
            .buttonStyle(ThemeButtonStyle())
            .padding(.top, 10)
            .disabled(isChecking)

            LogoutButton(action: onLogout)
                .buttonStyle(.bordered)
            DeleteAccountLink()
        }
        .padding()
    }
}

/// 선수 탭 — 오늘 / 일정 / 기록 / 내 정보. 입력은 "오늘"의 카드에서 연다 (2026-12-27, 소유자)
struct MainTabView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var tab = 0
    @StateObject private var model = StatsModel()
    @StateObject private var training = TrainingModel()
    @ObservedObject private var push = TrainingPush.shared

    var body: some View {
        ThemedTabs(selection: $tab, entries: [
            .init(label: "오늘", icon: "house.fill"),
            .init(label: "일정", icon: "calendar"),
            .init(label: "기록", icon: "chart.bar.fill"),
            .init(label: "내 정보", icon: "person.fill"),
        ]) {
            TodayView(model: model, training: training, openSchedule: { tab = 1 }, openRecords: { openRecords(nil) }).tag(0)
            PlayerScheduleView().tag(1)
            MyStatsView(model: model, training: training).tag(2)
            MainView().tag(3)
        }
        // 선수가 앱을 열거나 다시 돌아올 때 오늘 워치 데이터를 자동으로 보낸다 (5분 간격 제한)
        .task { await AutoSync.shared.run() }
        .task { openPushed(push.date) }
        .onChange(of: push.date) { _, date in openPushed(date) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await AutoSync.shared.run() } }
        }
    }

    private func openRecords(_ date: String?) {
        training.open(date)
        tab = 2
        Task { await training.reload() }
    }
    /// 훈련 데이터 알림을 눌렀을 때: 오늘 것이면 "오늘", 지난 날이면 "기록"의 그 날짜
    private func openPushed(_ date: String?) {
        guard let date else { return }
        push.date = nil
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        if date == f.string(from: Date()) { training.open(); tab = 0; Task { await training.reload() } } else { openRecords(date) }
    }
}

/// 선수/코치 역할이 team_members 에 없을 때
struct RoleUnmappedView: View {
    let onApply: () -> Void
    let onLogout: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "person.crop.circle.badge.questionmark")
                .font(.system(size: 60))
                .foregroundStyle(Theme.warn)
            Text("팀에 등록되지 않은 계정입니다")
                .font(.title2).fontWeight(.bold)
            Text("가입이 끝나지 않았거나 코치가 신청을 거절한 계정이에요.\n초대 코드로 다시 신청할 수 있습니다.")
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            Button(action: onApply) { Text("초대 코드로 다시 신청") }
                .buttonStyle(ThemeButtonStyle())
            LogoutButton(action: onLogout)
                .buttonStyle(.bordered)
                .padding(.top, 10)
            DeleteAccountLink()
        }
        .padding()
    }
}

/// 앱에 화면이 없는 역할. 의무 트레이너와 구단 관계자는 웹 주소를 함께 보여준다
struct RoleUnsupportedView: View {
    let title: String
    let message: String
    let showsWeb: Bool
    @EnvironmentObject var auth: SupabaseAuth

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: showsWeb ? (Config.isCenter ? "safari" : "desktopcomputer") : "person.crop.circle.badge.exclamationmark")
                .font(.system(size: 60))
                .foregroundStyle(Theme.muted)
            Text(title)
                .font(.title2).fontWeight(.bold)
                .multilineTextAlignment(.center)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)
            if showsWeb, let url = URL(string: Config.webURL) {
                Link(Config.webURL.replacingOccurrences(of: "https://", with: ""), destination: url)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
                ShareLink("주소 보내기", item: url)
                    .buttonStyle(.bordered)
            }
            LogoutButton { auth.signOut() }
                .buttonStyle(.bordered)
                .padding(.top, 10)
        }
        .padding()
    }
}

// MARK: - 로그아웃 (누르면 한 번 더 묻는다)

struct LogoutButton: View {
    let action: () -> Void
    @State private var asking = false

    init(action: @escaping () -> Void) { self.action = action }

    var body: some View {
        Button("로그아웃", role: .destructive) { asking = true }
            .confirmationDialog("로그아웃할까요?", isPresented: $asking, titleVisibility: .visible) {
                Button("로그아웃", role: .destructive) { action() }
                Button("취소", role: .cancel) { }
            } message: {
                Text("다시 쓰려면 이메일과 비밀번호를 입력해야 합니다.")
            }
    }
}

// MARK: - 화면에 보이는 문구 (안드로이드 net/UserText.kt 와 같은 규칙)

/// 서버의 영어 오류나 내부 코드를 그대로 보이지 않는다. 한국어 안내문이 있으면 그것을, 없으면 다음 행동을 알려준다.
enum UserText {
    static let save = "저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
    static let load = "불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요."
    static let send = "보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."

    static func failure(_ error: Error, _ fallback: String) -> String {
        if error is URLError || error is DecodingError { return fallback }
        return clean(error.localizedDescription, fallback)
    }

    static func clean(_ raw: String?, _ fallback: String) -> String {
        guard var s = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty,
              !s.hasPrefix("네트워크 오류"), !s.hasPrefix("응답 해석") else { return fallback }
        if let r = s.range(of: "\"message\"\\s*:\\s*\"[^\"]+\"", options: .regularExpression) {
            let parts = s[r].components(separatedBy: "\"")
            if parts.count >= 4 { s = parts[3] }
        }
        s = s.replacingOccurrences(of: "^서버 오류:\\s*", with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: "^[A-Za-z0-9_]+:\\s*", with: "", options: .regularExpression)
        let korean = s.range(of: "[가-힣]", options: .regularExpression) != nil
        let technical = s.range(of: "[A-Za-z]+_[A-Za-z]+|status \\d|오류 -?\\d|com\\.apple|[{}]", options: .regularExpression) != nil
        return korean && !technical ? s : fallback
    }

    /// 로그인·가입 서버는 영어로 답한다
    static func auth(_ raw: String?, _ fallback: String) -> String {
        let m = (raw ?? "").lowercased()
        if m.contains("invalid login") { return "이메일 또는 비밀번호가 맞지 않아요." }
        if m.contains("already") { return "이미 가입된 이메일이에요. 로그인해 주세요." }
        if m.contains("rate limit") || m.contains("too many") { return "요청이 많아요. 잠시 뒤 다시 시도해 주세요." }
        if m.contains("email") && (m.contains("invalid") || m.contains("validate")) { return "이메일 주소를 확인해 주세요." }
        if m.contains("password") { return "비밀번호를 확인해 주세요. 8자 이상이어야 합니다." }
        return clean(raw, fallback)
    }

    /// "1.0 (47)"
    static var version: String {
        let i = Bundle.main.infoDictionary
        return "\(i?["CFBundleShortVersionString"] as? String ?? "1.0") (\(i?["CFBundleVersion"] as? String ?? "-"))"
    }
}

// MARK: - 키패드

enum Keyboard {
    @MainActor
    static func dismiss() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

/// 키패드 위의 띠: 이전 / 다음 / 완료. 입력칸을 고르면 띠와 키패드에 가리지 않게 화면을 올린다.
/// 시스템 키패드 툴바는 쓰지 않는다. iOS 26 은 띠 없이 유리 버튼만 띄워서 뒤의 입력칸을 덮는다.
private struct KeyboardBar<Field: Hashable>: ViewModifier {
    @FocusState.Binding var focus: Field?
    let order: [Field]

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            content
                .scrollDismissesKeyboard(.immediately)
                .onSubmit { step(1, proxy) }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if focus != nil { bar(proxy) }
                }
                .onChange(of: focus) { _, field in
                    guard let field else { return }
                    Task { @MainActor in
                        try? await Task.sleep(nanoseconds: 300_000_000)   // 키패드가 다 올라온 뒤에 맞춘다
                        if focus == field { withAnimation { proxy.scrollTo(field, anchor: .center) } }
                    }
                }
        }
    }

    private func neighbor(_ by: Int) -> Field? {
        guard let focus, let i = order.firstIndex(of: focus), order.indices.contains(i + by) else { return nil }
        return order[i + by]
    }

    private func step(_ by: Int, _ proxy: ScrollViewProxy) {
        guard let next = neighbor(by) else { focus = nil; return }
        proxy.scrollTo(next, anchor: .center)   // 화면 밖의 칸은 먼저 그려져야 고를 수 있다
        focus = next
    }

    private func bar(_ proxy: ScrollViewProxy) -> some View {
        HStack(spacing: 0) {
            if order.count > 1 {
                button("이전", enabled: neighbor(-1) != nil) { step(-1, proxy) }
                button("다음", enabled: neighbor(1) != nil) { step(1, proxy) }
            }
            Spacer()
            button("완료", enabled: true) { focus = nil }
        }
        .padding(.horizontal, 8)
        .background(Theme.card)
        .overlay(alignment: .top) { Rectangle().fill(Theme.input).frame(height: 1) }
    }

    private func button(_ label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).font(.body.weight(.semibold))
                .foregroundStyle(enabled ? Theme.link : Theme.muted.opacity(0.5))
                .padding(.horizontal, 12)
                .frame(minWidth: 56, minHeight: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier("keyboard-\(label)")
    }
}

extension View {
    /// 글자를 넣는 화면마다 ScrollView·Form 에 한 번 붙인다. order 는 화면에 보이는 입력칸을 위에서 아래로.
    /// 입력칸에는 .typing(_:_:) 을 붙인다. Form 의 한 줄 안에 이름과 함께 있는 칸은 칸에 .focused, 줄(HStack)에 .id 를 따로 붙인다.
    /// (줄 안쪽의 id 로는 화면이 가운데로 올라가지 않는다)
    func keyboardBar<Field: Hashable>(_ focus: FocusState<Field?>.Binding, _ order: [Field]) -> some View {
        modifier(KeyboardBar(focus: focus, order: order))
    }

    func typing<Field: Hashable>(_ focus: FocusState<Field?>.Binding, _ field: Field) -> some View {
        self.focused(focus, equals: field).id(field)
    }
}
