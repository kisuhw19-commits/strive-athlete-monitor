// SupabaseAuth.swift — Email/password 로그인 + JWT 자동 갱신 + Keychain 세션 저장.
// 백그라운드 sync 는 validAccessToken() 통해 자동으로 신선한 토큰 획득.

import Foundation
import Security
import Combine

@MainActor
final class SupabaseAuth: ObservableObject {
    static let shared = SupabaseAuth()

    @Published var session: AuthSession?
    @Published var isAuthenticating = false
    @Published var errorMessage: String?

    private let keychainKey = "strive.sync.session"

    private init() {
        self.session = loadSessionFromKeychain()
    }

    var isLoggedIn: Bool { session != nil }

    // MARK: - Sign in

    func signIn(email: String, password: String) async {
        isAuthenticating = true
        errorMessage = nil
        defer { isAuthenticating = false }

        guard let url = URL(string: "\(Config.supabaseURL)/auth/v1/token?grant_type=password") else {
            errorMessage = "잘못된 URL 설정"
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "email": email, "password": password
        ])

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse else {
                errorMessage = "응답 없음"
                return
            }
            if http.statusCode != 200 {
                let msg = (try? JSONDecoder().decode(ErrorResponse.self, from: data))?.error_description
                    ?? "로그인 실패 (\(http.statusCode))"
                errorMessage = msg
                return
            }
            let tr = try JSONDecoder().decode(TokenResponse.self, from: data)
            let session = AuthSession(
                accessToken: tr.access_token,
                refreshToken: tr.refresh_token,
                expiresAt: Date().addingTimeInterval(TimeInterval(tr.expires_in ?? 3600)),
                userId: tr.user?.id ?? "",
                email: tr.user?.email ?? email
            )
            self.session = session
            saveSessionToKeychain(session)
        } catch {
            errorMessage = "네트워크 오류: \(error.localizedDescription)"
        }
    }

    // MARK: - Sign out

    func signOut() {
        session = nil
        deleteSessionFromKeychain()
    }

    // MARK: - Valid access token (refreshes if expiring soon)

    func validAccessToken() async -> String? {
        guard let s = session else { return nil }
        // 만료 5분 전이면 갱신
        if s.expiresAt.timeIntervalSinceNow < 300 {
            await refreshSession()
        }
        return self.session?.accessToken
    }

    private func refreshSession() async {
        guard let s = session else { return }
        guard let url = URL(string: "\(Config.supabaseURL)/auth/v1/token?grant_type=refresh_token") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "refresh_token": s.refreshToken
        ])

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                // Refresh 실패 → 로그아웃 (사용자가 재로그인 해야)
                signOut()
                return
            }
            let tr = try JSONDecoder().decode(TokenResponse.self, from: data)
            let newSession = AuthSession(
                accessToken: tr.access_token,
                refreshToken: tr.refresh_token,
                expiresAt: Date().addingTimeInterval(TimeInterval(tr.expires_in ?? 3600)),
                userId: s.userId,
                email: s.email
            )
            self.session = newSession
            saveSessionToKeychain(newSession)
        } catch {
            print("[auth] refresh failed: \(error)")
        }
    }

    // MARK: - Keychain

    private func saveSessionToKeychain(_ session: AuthSession) {
        guard let data = try? JSONEncoder().encode(session) else { return }
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainKey,
        ]
        SecItemDelete(base as CFDictionary)
        var add = base
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(add as CFDictionary, nil)
    }

    private func loadSessionFromKeychain() -> AuthSession? {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainKey,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(AuthSession.self, from: data)
    }

    private func deleteSessionFromKeychain() {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: keychainKey,
        ]
        SecItemDelete(q as CFDictionary)
    }
}

// MARK: - Error response (Supabase)
private struct ErrorResponse: Codable {
    let error: String?
    let error_description: String?
    let message: String?
}
