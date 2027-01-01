// MainView.swift — 메인 화면.
// 건강 앱 권한 · 최신 지표 · 수동 동기화 · 자동 동기화 토글 · WHOOP 연결 · 로그아웃.

import SwiftUI
import AuthenticationServices

struct MainView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var healthNote: String?
    @State private var showHealthHelp = false
    @State private var isAskingHealth = false
    @EnvironmentObject var auth: SupabaseAuth
    @State private var whoopStatus: WhoopConnectionStatus?
    @State private var whoopLoading = false
    @State private var whoopError: String?
    @State private var askWhoopOff = false

    @State private var isSyncing = false
    @State private var lastResult: String?
    @State private var autoSync = AutoSync.isEnabled
    @State private var latestHRV: Double?
    @State private var latestRHR: Double?
    @State private var latestSleep: Double?
    @State private var lastSyncDate: Date? = {
        UserDefaults.standard.object(forKey: "lastSyncDate") as? Date
    }()
    // Backfill state
    @State private var isBackfilling = false
    @State private var backfillCurrent = 0
    @State private var backfillTotal = 0
    @State private var backfillLastDate: String?
    @State private var backfillResult: String?
    @State private var showBackfillConfirm = false
    @State private var backfilledOnce = UserDefaults.standard.bool(forKey: "backfillCompleted")

    var body: some View {
        NavigationStack {
            ThemedForm {
                Section("내 정보") {
                    LabeledContent("이메일") {
                        Text(auth.session?.email ?? "—")
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                    }
                    NavigationLink("비밀번호 변경") { PasswordChangeView() }
                }

                Section("Apple Health 최근 데이터") {
                    LabeledContent("HRV (지난밤 수면 중 평균)") {
                        Text(latestHRV.map { String(format: "%.1f ms", $0) } ?? "측정 없음")
                    }
                    LabeledContent("안정시 심박") {
                        Text(latestRHR.map { String(format: "%.0f bpm", $0) } ?? "—")
                    }
                    LabeledContent("수면 (지난밤)") {
                        Text(latestSleep.map(SleepText.format) ?? "—")
                    }

                    Text("HRV는 워치를 차고 3시간 이상 자야 표시됩니다.")
                        .font(.caption)
                        .foregroundStyle(Theme.muted)

                    Button {
                        Task { await requestHealthAuth() }
                    } label: {
                        Label("🏥 Health 접근 허용 / 다시 읽기", systemImage: "heart.text.square")
                    }
                    .disabled(isAskingHealth)
                    // iPhone 은 허용 창을 한 번만 보여 준다. 그 뒤에는 건강 앱에서 직접 켜야 한다
                    .alert("건강 앱에서 직접 켜 주세요", isPresented: $showHealthHelp) {
                        Button("건강 앱 열기") { if let u = URL(string: "x-apple-health://") { openURL(u) } }
                        Button("닫기", role: .cancel) { }
                    } message: {
                        Text("최근 7일의 수면 기록을 읽지 못했어요. iPhone은 허용 창을 처음 한 번만 보여 줍니다.\n\n1. 건강 앱 오른쪽 위 내 프로필을 누릅니다.\n2. 앱 → SH PERFORMANCE LAB을 누릅니다.\n3. 모두 켜기를 누르고 이 앱으로 돌아옵니다.\n\n이미 모두 켜져 있으면 건강 앱에 수면 기록이 있는지 확인해 주세요.")
                    }
                    if let healthNote {
                        Text(healthNote).font(.caption).foregroundStyle(healthNote.hasPrefix("✓") ? Theme.good : Theme.warn)
                    }
                }

                Section("동기화") {
                    Toggle("매일 자동 동기화", isOn: $autoSync)
                        .onChange(of: autoSync) { _, newValue in
                            UserDefaults.standard.set(newValue, forKey: "autoSyncEnabled")
                            if newValue {
                                BackgroundSyncScheduler.scheduleNext()
                            }
                        }

                    Button {
                        Task { await syncNow() }
                    } label: {
                        HStack {
                            if isSyncing { ProgressView() }
                            Text(isSyncing ? "동기화 중…" : "🔄 지금 동기화")
                        }
                    }
                    .disabled(isSyncing)

                    if let d = lastSyncDate {
                        LabeledContent("마지막 동기화") {
                            Text(d, style: .relative)
                                .foregroundStyle(Theme.muted)
                        }
                    }

                    if let r = lastResult {
                        Text(r)
                            .font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? Theme.good : Theme.danger)
                    }
                }

                Section("과거 데이터 가져오기") {
                    if isBackfilling {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                ProgressView()
                                Text("가져오는 중… \(backfillCurrent) / \(backfillTotal)")
                            }
                            if let d = backfillLastDate {
                                Text("최근 처리: \(d)")
                                    .font(.caption)
                                    .foregroundStyle(Theme.muted)
                            }
                            if backfillTotal > 0 {
                                ProgressView(value: Double(backfillCurrent), total: Double(backfillTotal))
                            }
                        }
                    } else {
                        Button {
                            showBackfillConfirm = true
                        } label: {
                            Label(backfilledOnce ? "📥 지난 30일 다시 가져오기" : "📥 지난 30일 데이터 1회 가져오기", systemImage: "arrow.down.to.line.circle")
                        }
                        .disabled(isSyncing)
                        if backfilledOnce {
                            Text("한 번 완료됨. 필요 시 재실행.")
                                .font(.caption)
                                .foregroundStyle(Theme.muted)
                        } else {
                            Text("Apple Watch 저장된 과거 30일의 HRV·안정시 심박·수면을 코치에게 보냅니다.")
                                .font(.caption)
                                .foregroundStyle(Theme.muted)
                        }
                        if let r = backfillResult {
                            Text(r)
                                .font(.caption)
                                .foregroundStyle(r.hasPrefix("✓") ? Theme.good : Theme.warn)
                        }
                    }
                }
                .confirmationDialog(
                    "지난 30일 데이터를 가져올까요?",
                    isPresented: $showBackfillConfirm,
                    titleVisibility: .visible
                ) {
                    Button("가져오기 (30일)") { Task { await runBackfill(days: 30) } }
                    Button("최근 7일만") { Task { await runBackfill(days: 7) } }
                    Button("취소", role: .cancel) { }
                } message: {
                    Text("Apple Watch 에 저장된 과거 데이터를 날짜별로 저장합니다. 몇 분 걸릴 수 있어요.")
                }

                Section("⌚ WHOOP 연결 (선택)") {
                    if let s = whoopStatus, s.connected == true {
                        HStack {
                            Image(systemName: "checkmark.seal.fill").foregroundStyle(Theme.good)
                            Text("WHOOP 연결됨")
                        }
                        if let p = s.last_pull_at {
                            LabeledContent("마지막 동기화") {
                                Text(p.prefix(16).replacingOccurrences(of: "T", with: " "))
                                    .font(.caption).foregroundStyle(Theme.muted)
                            }
                        }
                        if let e = s.last_pull_error, !e.isEmpty {
                            Text("⚠ \(UserText.clean(e, "WHOOP 기록을 가져오지 못했어요. 계속 안 되면 연결을 해제하고 다시 연결해 주세요."))").font(.caption).foregroundStyle(Theme.warn)
                        }
                        Button("WHOOP 연결 해제", role: .destructive) { askWhoopOff = true }
                            .confirmationDialog("WHOOP 연결을 해제할까요?", isPresented: $askWhoopOff, titleVisibility: .visible) {
                                Button("연결 해제", role: .destructive) {
                                    Task {
                                        _ = await WhoopService.shared.disconnect()
                                        whoopStatus = await WhoopService.shared.fetchStatus()
                                    }
                                }
                                Button("취소", role: .cancel) { }
                            } message: {
                                Text("매일 아침 수면·회복 기록을 더 이상 가져오지 않습니다. 이미 저장된 기록은 남습니다.")
                            }
                    } else {
                        Text("WHOOP 밴드를 쓰면 연결해 주세요. 매일 아침 회복·부하·수면 데이터를 자동으로 가져옵니다.")
                            .font(.caption).foregroundStyle(Theme.muted)
                        Button {
                            Task { await startWhoopOAuth() }
                        } label: {
                            if whoopLoading {
                                HStack { ProgressView(); Text("연결 중…") }
                            } else {
                                Label("WHOOP 연결하기", systemImage: "link.badge.plus")
                            }
                        }
                        .disabled(whoopLoading)
                        if let e = whoopError {
                            Text("❌ \(e)").font(.caption).foregroundStyle(Theme.danger)
                            // Safari 에 쌓인 WHOOP 쿠키 때문에 WHOOP 이 거절할 때 (400 Cookie Too Large)
                            Button { Task { await startWhoopOAuth(fresh: true) } } label: {
                                Label("새 창으로 다시 연결하기", systemImage: "arrow.clockwise")
                            }
                            .disabled(whoopLoading)
                            Text("WHOOP 화면에 오류가 떴다면 이 버튼을 눌러 주세요. WHOOP 이메일과 비밀번호를 다시 입력합니다.")
                                .font(.caption).foregroundStyle(Theme.muted)
                        }
                    }
                }

                PrivacySection()

                Section("앱 정보") {
                    LabeledContent("버전") { Text(UserText.version) }
                    Text("건강 앱의 수면·심박 기록은 앱을 열 때와 하루 한 번 자동으로 전송됩니다.")
                        .font(.caption)
                        .foregroundStyle(Theme.muted)
                }

                Section {
                    LogoutButton { auth.signOut() }
                }
            }
            .themedHeader("내 정보")
            // 건강 앱에서 켜고 돌아오면 바로 다시 읽는다
            .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await refreshHealth() } } }
            .task {
                await refreshHealth()
                lastSyncDate = UserDefaults.standard.object(forKey: "lastSyncDate") as? Date
                if autoSync { BackgroundSyncScheduler.scheduleNext() }
                whoopStatus = await WhoopService.shared.fetchStatus()
            }
        }
    }

    private func requestHealthAuth() async {
        isAskingHealth = true
        defer { isAskingHealth = false }
        healthNote = nil
        let health = HealthKitService.shared
        do {
            let firstTime = await health.needsAuthorizationRequest()
            try await health.requestAuthorization()
            if await health.needsAuthorizationRequest() {
                healthNote = "허용 창이 열리지 않았어요. 앱을 완전히 닫았다가 다시 열고 눌러 주세요."
                return
            }
            await refreshHealth()
            await AutoSync.shared.run(force: true)
            // 읽기 권한을 껐어도 iOS 는 알려 주지 않는다. 수면이 하나도 없을 때만 켜는 방법을 보여 준다
            if try await health.hasRecentSleep() { healthNote = "✓ 건강 앱 기록을 읽었어요." }
            else if firstTime { healthNote = "아직 읽을 수면 기록이 없어요. 워치를 차고 잔 다음 날 다시 확인해 주세요." }
            else { showHealthHelp = true }
        } catch {
            healthNote = "건강 앱 기록을 확인하지 못했어요. 다시 눌러 주세요."
        }
    }

    private func refreshHealth() async {
        guard let r = try? await HealthKitService.shared.latestReading() else { return }
        latestHRV = r.hrvMs
        latestRHR = r.rhrBpm
        latestSleep = r.sleepHours
    }

    private func syncNow() async {
        isSyncing = true
        defer { isSyncing = false }
        do {
            let response = try await SyncService.shared.syncNow()
            await refreshHealth()
            if response.ok {
                lastResult = "✓ 전송했어요 (\(response.date.map(TrendMath.monthDay) ?? "오늘"))"
                lastSyncDate = Date()
                UserDefaults.standard.set(lastSyncDate, forKey: "lastSyncDate")
            } else {
                lastResult = "❌ \(UserText.clean(response.message, UserText.send))"
            }
        } catch {
            lastResult = "❌ \(UserText.failure(error, UserText.send))"
        }
    }

    private func runBackfill(days: Int) async {
        isBackfilling = true
        backfillCurrent = 0
        backfillTotal = days
        backfillLastDate = nil
        backfillResult = nil
        defer { isBackfilling = false }

        do {
            let result = try await SyncService.shared.backfill(days: days) { progress in
                backfillCurrent = progress.current
                backfillTotal = progress.total
                backfillLastDate = progress.lastDate
            }
            UserDefaults.standard.set(true, forKey: "backfillCompleted")
            backfilledOnce = true
            if result.failed == 0 {
                backfillResult = "✓ 완료 — 저장 \(result.succeeded)건, 측정 없음 \(result.noData)건"
            } else {
                backfillResult = "⚠ 저장 \(result.succeeded)건 · 실패 \(result.failed)건. 인터넷 연결을 확인하고 다시 가져와 주세요."
            }
        } catch {
            backfillResult = "❌ \(UserText.failure(error, UserText.load))"
        }
    }

    // MARK: - WHOOP OAuth

    private func startWhoopOAuth(fresh: Bool = false) async {
        whoopError = nil
        whoopLoading = true
        defer { whoopLoading = false }
        guard await SupabaseAuth.shared.validAccessToken() != nil else {
            whoopError = "로그인이 만료됐어요. 다시 로그인해 주세요."
            return
        }
        guard let state = await WhoopService.shared.startLink(),
              let url = WhoopService.shared.authorizeURL(state: state, clientId: Config.whoopClientId) else {
            whoopError = "WHOOP 연결 화면을 열지 못했어요. 다시 눌러 주세요."
            return
        }
        do {
            _ = try await openOAuthSession(url: url, scheme: "com.sitng13.strivesync", fresh: fresh)
            // 서버가 redirect 받으면 token 저장함. 상태 갱신.
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            whoopStatus = await WhoopService.shared.fetchStatus()
            if whoopStatus?.connected != true {
                whoopError = "연결을 확인하지 못했어요. 다시 시도해 주세요."
            }
        } catch {
            whoopError = "연결을 마치지 못했어요. 다시 시도해 주세요."
        }
    }

    private func openOAuthSession(url: URL, scheme: String, fresh: Bool) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { cb, err in
                if let err { cont.resume(throwing: err); return }
                if let cb { cont.resume(returning: cb); return }
                cont.resume(throwing: URLError(.badServerResponse))
            }
            session.presentationContextProvider = OAuthPresenter.shared
            // prefersEphemeralWebBrowserSession 를 true 로 두면 iOS17+ 에서 즉시 error 1 로 취소되는 케이스 있음.
            // false (기본) 로 두면 Safari 쿠키 공유 — 사용자가 WHOOP 이미 로그인된 상태면 1-tap.
            // 그래서 처음에는 false 로 열고, 실패한 뒤 선수가 "새 창으로 다시 연결하기"를 누를 때만 쿠키 없이 연다.
            session.prefersEphemeralWebBrowserSession = fresh
            if !session.start() { cont.resume(throwing: URLError(.cannotFindHost)) }
        }
    }
}

final class OAuthPresenter: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = OAuthPresenter()
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
           let window = scene.windows.first { return window }
        return ASPresentationAnchor()
    }
}
