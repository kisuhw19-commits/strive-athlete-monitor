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
    /// 로그인 화면에 한 번 보여줄 안내 (계정 삭제 완료)
    @Published var notice: String?
    /// 가입 도중에는 계정이 생겨도 가입 화면을 닫지 않는다. 동의와 선수 정보 저장이 끝난 뒤 앱으로 넘어간다
    @Published var isSigningUp = false

    private let keychainKey = "strive.sync.session"

    private init() {
        self.session = loadSessionFromKeychain()
        // 앱을 지웠다 깔면 고른 서버는 사라지고 로그인 정보만 남는다. 로그인 정보에 적힌 서버를 따른다
        if let session { Config.server = session.server ?? .club }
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
                errorMessage = "인터넷 연결을 확인하고 다시 시도해 주세요."
                return
            }
            if http.statusCode != 200 {
                let e = try? JSONDecoder().decode(ErrorResponse.self, from: data)
                errorMessage = UserText.auth(e?.error_description ?? e?.msg ?? e?.message, "로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
                return
            }
            let tr = try JSONDecoder().decode(TokenResponse.self, from: data)
            guard let access = tr.access_token, let refresh = tr.refresh_token else {
                errorMessage = "로그인하지 못했어요. 다시 시도해 주세요."
                return
            }
            let session = AuthSession(
                accessToken: access,
                refreshToken: refresh,
                expiresAt: Date().addingTimeInterval(TimeInterval(tr.expires_in ?? 3600)),
                userId: tr.user?.id ?? "",
                email: tr.user?.email ?? email,
                mustChangePassword: tr.user?.app_metadata?.must_change_password,
                server: Config.server
            )
            self.session = session
            saveSessionToKeychain(session)
        } catch {
            errorMessage = "인터넷 연결을 확인하고 다시 시도해 주세요."
        }
    }

    // MARK: - Sign up (회원가입 후 자동 로그인)

    /// Supabase Auth signUp + Email 확인 꺼진 전제로 session 반환. 성공 시 self.session 세팅.
    /// 실패 시 errorMessage 세팅하고 nil 반환.
    @discardableResult
    func signUp(email: String, password: String) async -> Bool {
        isAuthenticating = true
        errorMessage = nil
        defer { isAuthenticating = false }

        guard let url = URL(string: "\(Config.supabaseURL)/auth/v1/signup") else {
            errorMessage = "잘못된 URL 설정"
            return false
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
                errorMessage = "인터넷 연결을 확인하고 다시 시도해 주세요."
                return false
            }
            if http.statusCode != 200 {
                let e = try? JSONDecoder().decode(ErrorResponse.self, from: data)
                errorMessage = UserText.auth(e?.error_description ?? e?.msg ?? e?.message, "가입하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
                return false
            }
            // signUp 응답은 TokenResponse 와 비슷 — access_token 있으면 즉시 로그인됨
            let tr = try JSONDecoder().decode(TokenResponse.self, from: data)
            if let token = tr.access_token {
                let session = AuthSession(
                    accessToken: token,
                    refreshToken: tr.refresh_token ?? "",
                    expiresAt: Date().addingTimeInterval(TimeInterval(tr.expires_in ?? 3600)),
                    userId: tr.user?.id ?? "",
                    email: tr.user?.email ?? email,
                    server: Config.server
                )
                self.session = session
                saveSessionToKeychain(session)
                return true
            }
            // access_token 없음 = 이메일 확인 설정이 ON. 수동 signIn 시도.
            await signIn(email: email, password: password)
            return self.session != nil
        } catch {
            errorMessage = "인터넷 연결을 확인하고 다시 시도해 주세요."
            return false
        }
    }

    // MARK: - 비밀번호 변경

    var mustChangePassword: Bool { session?.mustChangePassword == true }

    /// 성공하면 nil, 실패하면 화면에 보여줄 문구. 임시 비밀번호로 로그인한 상태에서는 current 가 필요 없다.
    func changePassword(current: String?, new: String) async -> String? {
        var body: [String: Any] = ["action": "change", "new_password": new]
        if let current { body["current_password"] = current }
        if let fail = await accountCall("account-password", body, fallback: "비밀번호를 바꾸지 못했습니다.") { return fail }
        if var s = session {
            s.mustChangePassword = false
            session = s
            saveSessionToKeychain(s)
        }
        return nil
    }

    /// 성공하면 nil, 실패하면 화면에 보여줄 문구. 지우는 일은 서버 함수 account-delete 가 한다
    func deleteAccount(password: String) async -> String? {
        await accountCall("account-delete", ["password": password], fallback: "삭제하지 못했습니다. 잠시 뒤 다시 시도해 주세요.")
    }

    /// 휴대폰에 남은 이 사람의 설정과 전송 기록도 지우고 로그인 화면으로 간다
    func accountDeleted() {
        let server = Config.server
        if let id = Bundle.main.bundleIdentifier { UserDefaults.standard.removePersistentDomain(forName: id) }
        Config.server = server
        signOut()
        notice = "계정과 기록을 모두 삭제했습니다."
    }

    private func accountCall(_ name: String, _ body: [String: Any], fallback: String) async -> String? {
        guard let token = await validAccessToken() else { return "로그인이 만료됐습니다. 다시 로그인해 주세요." }
        guard let url = URL(string: "\(Config.supabaseURL)/functions/v1/\(name)") else { return "잘못된 URL 설정" }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue(Config.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        guard let (data, _) = try? await URLSession.shared.data(for: req) else {
            return "인터넷 연결을 확인하고 다시 시도해 주세요."
        }
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return json?["ok"] as? Bool == true ? nil : json?["message"] as? String ?? fallback
    }

    // MARK: - Sign out

    func signOut() {
        notice = nil
        session = nil
        deleteSessionFromKeychain()
        ThemeStore.shared.reset()   // 다음 사람에게 이전 구단 색이 남지 않게
        ConsentService.shared.clear()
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
            guard let access = tr.access_token, let refresh = tr.refresh_token else {
                signOut(); return
            }
            let newSession = AuthSession(
                accessToken: access,
                refreshToken: refresh,
                expiresAt: Date().addingTimeInterval(TimeInterval(tr.expires_in ?? 3600)),
                userId: s.userId,
                email: s.email,
                mustChangePassword: tr.user?.app_metadata?.must_change_password,
                server: s.server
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
struct ErrorResponse: Codable {
    let error: String?
    let error_description: String?
    let message: String?
    let msg: String?
}
