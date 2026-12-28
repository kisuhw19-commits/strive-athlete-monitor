// PushService.swift — iOS 푸시 알림 권한 요청 + APNs 디바이스 토큰 수신 + Supabase 등록.
// AppDelegate 가 받은 토큰을 이 서비스에 전달 → register_device_token RPC 호출.

import Foundation
import UIKit
import UserNotifications

@MainActor
final class PushService: ObservableObject {
    static let shared = PushService()

    @Published var isAuthorized = false
    @Published var deviceToken: String?
    @Published var lastError: String?

    private init() {}

    /// 권한 요청 + 리모트 알림 등록. 사용자가 로그인한 후 호출.
    func requestAndRegister() async {
        do {
            let center = UNUserNotificationCenter.current()
            let granted = try await center.requestAuthorization(options: [.alert, .sound, .badge])
            isAuthorized = granted
            if granted {
                // UIApplication.registerForRemoteNotifications 는 main thread
                UIApplication.shared.registerForRemoteNotifications()
            } else {
                lastError = "알림 권한 거부됨"
            }
        } catch {
            lastError = "알림 권한 요청 실패: \(error.localizedDescription)"
        }
    }

    /// 현재 권한 상태만 체크 (요청 X)
    func refreshAuthorizationStatus() async {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        isAuthorized = settings.authorizationStatus == .authorized
            || settings.authorizationStatus == .provisional
    }

    /// AppDelegate 가 받은 디바이스 토큰을 hex string 으로 저장 + Supabase 등록.
    func onReceiveDeviceToken(_ data: Data) async {
        let hex = data.map { String(format: "%02x", $0) }.joined()
        self.deviceToken = hex
        await registerWithSupabase(token: hex)
    }

    func onFailToRegister(_ error: Error) {
        lastError = "APNs 등록 실패: \(error.localizedDescription)"
    }

    /// Supabase RPC register_device_token 호출.
    private func registerWithSupabase(token: String) async {
        guard let jwt = await SupabaseAuth.shared.validAccessToken() else {
            lastError = "로그인 필요 — 토큰 등록 보류"
            return
        }
        guard await ConsentService.shared.mayCollect() else { return }   // 동의한 뒤 StriveSyncApp 이 다시 등록한다
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/register_device_token") else {
            lastError = "invalid URL"
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")

        let bundleId = Bundle.main.bundleIdentifier ?? "com.sitng13.StriveSync2026"
        let body: [String: Any] = [
            "p_device_type": "ios",
            "p_token": token,
            "p_bundle_id": bundleId,
        ]
        do {
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                let raw = String(data: data, encoding: .utf8) ?? ""
                lastError = "서버 오류: \(raw.prefix(200))"
                return
            }
            // 성공
            lastError = nil
        } catch {
            lastError = "네트워크 오류: \(error.localizedDescription)"
        }
    }

    /// 로그아웃 시 토큰 해제 (앱 삭제 시엔 호출 안 됨)
    func unregisterToken() async {
        guard let token = deviceToken else { return }
        guard let jwt = await SupabaseAuth.shared.validAccessToken() else { return }
        guard let url = URL(string: "\(Config.supabaseURL)/rest/v1/rpc/unregister_device_token") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(jwt)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["p_token": token])
        _ = try? await URLSession.shared.data(for: req)
    }
}
