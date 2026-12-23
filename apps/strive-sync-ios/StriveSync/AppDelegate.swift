// AppDelegate.swift — UIKit App Delegate adapter for push notifications.
// SwiftUI 라이프사이클에선 @UIApplicationDelegateAdaptor 로 연결.

import UIKit
import UserNotifications

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    // APNs 토큰 성공 수신
    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Task { @MainActor in
            await PushService.shared.onReceiveDeviceToken(deviceToken)
        }
    }

    // APNs 등록 실패
    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Task { @MainActor in
            PushService.shared.onFailToRegister(error)
        }
    }

    // 포그라운드에서 알림 왔을 때도 표시 (기본은 시스템이 억제)
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .badge])
    }

    // 알림 탭 핸들러 (지금은 로그만 — 향후 특정 탭으로 이동 가능)
    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        // response.notification.request.content.userInfo 에서 data 꺼내서 라우팅 가능
        completionHandler()
    }

    // ───── Silent push (content-available: 1) → 백그라운드에서 7일 백필 실행 ─────
    // 서버에서 매일 아침 07:30 KST 에 morning-sync-push Edge Function 호출 → 모든 선수 앱 깨우기
    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        let kind = (userInfo["kind"] as? String) ?? ""
        guard kind == "morning_sync" else {
            completionHandler(.noData)
            return
        }
        Task {
            do {
                // 오늘 값도 보낸다. 자는 중이거나 폰이 잠겨 있으면 실패할 수 있고, 그때는 앱을 열 때 전송된다.
                _ = try? await SyncService.shared.syncNow(background: true)
                _ = try await SyncService.shared.backfill(days: 2)
                completionHandler(.newData)
            } catch {
                completionHandler(.failed)
            }
        }
    }
}
