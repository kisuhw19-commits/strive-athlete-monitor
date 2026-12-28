// AuthSession.swift — Supabase Auth 세션 모델 + 응답 디코딩용 DTO.

import Foundation

struct AuthSession: Codable {
    let accessToken: String
    let refreshToken: String
    let expiresAt: Date
    let userId: String
    let email: String
    var mustChangePassword: Bool? = nil   // 코치가 준 임시 비밀번호로 로그인한 상태
    var server: Server? = nil             // 이 계정이 있는 서버. 빌드 52까지의 저장값에는 없고, 없으면 구단용이다
}

// MARK: - Supabase /auth/v1/token · /auth/v1/signup 응답 디코딩용.
// signUp 응답은 이메일 확인이 켜져있을 때 access_token/refresh_token 없이 user 만 옴.
struct TokenResponse: Codable {
    let access_token: String?
    let refresh_token: String?
    let expires_in: Int?
    let user: AuthUser?
}

struct AuthUser: Codable {
    let id: String
    let email: String?
    let app_metadata: AppMetadata?

    struct AppMetadata: Codable {
        let must_change_password: Bool?
    }
}
