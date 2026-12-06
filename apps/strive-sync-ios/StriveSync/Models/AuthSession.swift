// AuthSession.swift — Supabase Auth 세션 모델 + 응답 디코딩용 DTO.

import Foundation

struct AuthSession: Codable {
    let accessToken: String
    let refreshToken: String
    let expiresAt: Date
    let userId: String
    let email: String
}

// MARK: - Supabase /auth/v1/token 응답 디코딩용
struct TokenResponse: Codable {
    let access_token: String
    let refresh_token: String
    let expires_in: Int?
    let user: AuthUser?
}

struct AuthUser: Codable {
    let id: String
    let email: String?
}
