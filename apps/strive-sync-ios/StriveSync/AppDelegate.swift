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
}
