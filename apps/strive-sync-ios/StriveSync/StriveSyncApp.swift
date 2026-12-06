// StriveSyncApp.swift — 앱 엔트리 포인트.
// BGTaskScheduler 등록은 init 에서 (앱 launch 전 필수).
// UIApplicationDelegateAdaptor 로 UIKit AppDelegate 와 연결 (push 토큰 수신용).

import SwiftUI

@main
struct StriveSyncApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var auth = SupabaseAuth.shared
    @StateObject private var push = PushService.shared

    init() {
        BackgroundSyncScheduler.register()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(auth)
                .environmentObject(push)
                .task(id: auth.isLoggedIn) {
                    // 로그인 상태 전환되면 푸시 권한 자동 요청 (선수 역할 중심).
                    if auth.isLoggedIn {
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
