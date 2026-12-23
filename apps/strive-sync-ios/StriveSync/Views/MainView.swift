// MainView.swift — 메인 화면.
// HealthKit 권한 · 최신 지표 · 수동 동기화 · 자동 동기화 토글 · WHOOP 연결 · 로그아웃.

import SwiftUI
import AuthenticationServices

struct MainView: View {
    @EnvironmentObject var auth: SupabaseAuth
    @State private var whoopStatus: WhoopConnectionStatus?
    @State private var whoopLoading = false
    @State private var whoopError: String?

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
            Form {
                Section("내 정보") {
                    LabeledContent("이메일") {
                        Text(auth.session?.email ?? "—")
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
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
                        .foregroundStyle(.secondary)

                    Button {
                        Task { await requestHealthAuth() }
                    } label: {
                        Label("🏥 Health 접근 허용 / 다시 읽기", systemImage: "heart.text.square")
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
                                .foregroundStyle(.secondary)
                        }
                    }

                    if let r = lastResult {
                        Text(r)
                            .font(.caption)
                            .foregroundStyle(r.hasPrefix("✓") ? .green : .red)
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
                                    .foregroundStyle(.secondary)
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
                                .foregroundStyle(.secondary)
                        } else {
                            Text("Apple Watch 저장된 과거 30일의 HRV·안정시 심박·수면을 Supabase 로 전송합니다.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if let r = backfillResult {
                            Text(r)
                                .font(.caption)
                                .foregroundStyle(r.hasPrefix("✓") ? .green : .orange)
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
                    Text("Apple Watch 에 저장된 과거 데이터를 날짜별로 Supabase 에 저장합니다. 몇 분 걸릴 수 있어요.")
                }

                Section("⌚ WHOOP 연결 (선택)") {
                    if let s = whoopStatus, s.connected == true {
                        HStack {
                            Image(systemName: "checkmark.seal.fill").foregroundStyle(.green)
                            Text("WHOOP 연결됨")
                        }
                        if let p = s.last_pull_at {
                            LabeledContent("마지막 동기화") {
                                Text(p.prefix(16).replacingOccurrences(of: "T", with: " "))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        if let e = s.last_pull_error, !e.isEmpty {
                            Text("⚠ \(e)").font(.caption).foregroundStyle(.orange).lineLimit(2)
                        }
                        Button("WHOOP 연결 해제", role: .destructive) {
                            Task {
                                _ = await WhoopService.shared.disconnect()
                                whoopStatus = await WhoopService.shared.fetchStatus()
                            }
                        }
                    } else {
                        Text("WHOOP 밴드/마우스피스 사용 시 연결하면 매일 아침 자동으로 Recovery/Strain/수면 데이터를 가져옵니다.")
                            .font(.caption).foregroundStyle(.secondary)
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
                        if let e = whoopError { Text("❌ \(e)").font(.caption).foregroundStyle(.red) }
                    }
                }

                Section {
                    NavigationLink("비밀번호 변경") { PasswordChangeView() }
                    Button("로그아웃", role: .destructive) {
                        auth.signOut()
                    }
                }

                Section("About") {
                    LabeledContent("버전") { Text("1.0 (alpha)") }
                    Text("코치가 팀에 선수로 등록해준 계정으로 로그인하세요. HealthKit 데이터는 1일 1회 서버에 전송됩니다.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("KFA_MU16")
            .task {
                await refreshHealth()
                lastSyncDate = UserDefaults.standard.object(forKey: "lastSyncDate") as? Date
                if autoSync { BackgroundSyncScheduler.scheduleNext() }
                whoopStatus = await WhoopService.shared.fetchStatus()
            }
        }
    }

    private func requestHealthAuth() async {
        do {
            try await HealthKitService.shared.requestAuthorization()
            await refreshHealth()
            await AutoSync.shared.run(force: true)
        } catch {
            lastResult = "❌ Health 권한 요청 실패: \(error.localizedDescription)"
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
                lastResult = "✓ 전송됨 (\(response.player_id ?? "?") · \(response.date ?? "오늘"))"
                lastSyncDate = Date()
                UserDefaults.standard.set(lastSyncDate, forKey: "lastSyncDate")
            } else {
                lastResult = "❌ \(response.error ?? "실패"): \(response.message ?? "")"
            }
        } catch {
            lastResult = "❌ \(error.localizedDescription)"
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
                let firstErr = result.errors.first ?? ""
                backfillResult = "⚠ 저장 \(result.succeeded)건 · 실패 \(result.failed)건 · 예: \(firstErr.prefix(80))"
            }
        } catch {
            backfillResult = "❌ \(error.localizedDescription)"
        }
    }

    // MARK: - WHOOP OAuth

    private func startWhoopOAuth() async {
        whoopError = nil
        whoopLoading = true
        defer { whoopLoading = false }
        guard let token = await SupabaseAuth.shared.validAccessToken() else {
            whoopError = "로그인 필요"
            return
        }
        guard let url = WhoopService.shared.authorizeURL(userJwt: token, clientId: Config.whoopClientId) else {
            whoopError = "URL 조립 실패"
            return
        }
        do {
            _ = try await openOAuthSession(url: url, scheme: "com.sitng13.strivesync")
            // 서버가 redirect 받으면 token 저장함. 상태 갱신.
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            whoopStatus = await WhoopService.shared.fetchStatus()
            if whoopStatus?.connected != true {
                whoopError = "연결 미확인 — 다시 시도해주세요"
            }
        } catch {
            whoopError = error.localizedDescription
        }
    }

    private func openOAuthSession(url: URL, scheme: String) async throws -> URL {
        try await withCheckedThrowingContinuation { cont in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { cb, err in
                if let err { cont.resume(throwing: err); return }
                if let cb { cont.resume(returning: cb); return }
                cont.resume(throwing: URLError(.badServerResponse))
            }
            session.presentationContextProvider = OAuthPresenter.shared
            // prefersEphemeralWebBrowserSession 를 true 로 두면 iOS17+ 에서 즉시 error 1 로 취소되는 케이스 있음.
            // false (기본) 로 두면 Safari 쿠키 공유 — 사용자가 WHOOP 이미 로그인된 상태면 1-tap.
            session.prefersEphemeralWebBrowserSession = false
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
