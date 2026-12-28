// StriveSyncApp.swift — 앱 엔트리 포인트.
// BGTaskScheduler 등록은 init 에서 (앱 launch 전 필수).
// UIApplicationDelegateAdaptor 로 UIKit AppDelegate 와 연결 (push 토큰 수신용).

import SwiftUI

@main
struct StriveSyncApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var auth = SupabaseAuth.shared
    @StateObject private var push = PushService.shared
    @StateObject private var consent = ConsentService.shared
    @Environment(\.scenePhase) private var scenePhase

    init() {
        BackgroundSyncScheduler.register()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(auth)
                .environmentObject(push)
                .onChange(of: scenePhase) { _, phase in
                    // 귀국·출국으로 휴대폰 시간대가 바뀌면 앱을 열 때 서버에 알린다
                    if phase == .active && auth.isLoggedIn { Task { if await consent.mayCollect() { await TimezoneReporter.report() } } }
                }
                .task(id: auth.session?.userId) { await consent.reload() }
                // 시간대와 알림 등록은 동의를 확인한 뒤에
                .task(id: auth.isLoggedIn && !auth.isSigningUp && consent.gate == .ok) {
                    let ready = auth.isLoggedIn && !auth.isSigningUp && consent.gate == .ok
                    if ready { await TimezoneReporter.report() }
                    // 로그인 상태 전환되면 푸시 권한 자동 요청 (선수 역할 중심).
                    if ready {
                        await push.refreshAuthorizationStatus()
                        if !push.isAuthorized {
                            await push.requestAndRegister()
                        } else {
                            // 이미 권한 있으면 토큰 재등록만 요청 (서버 토큰 갱신)
                            await MainActor.run {
                                UIApplication.shared.registerForRemoteNotifications()
                            }
                        }
                    }
                }
        }
    }
}
