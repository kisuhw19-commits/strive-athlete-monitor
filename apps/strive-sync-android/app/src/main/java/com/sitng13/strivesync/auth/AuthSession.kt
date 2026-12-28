package com.sitng13.strivesync.auth

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Supabase Auth 세션 — JWT 액세스 토큰 + refresh 토큰 + 만료 시각.
 */
@Serializable
data class AuthSession(
    val accessToken: String,
    val refreshToken: String,
    val expiresAt: Long,  // epoch millis
    val userId: String,
    val email: String,
    val mustChangePassword: Boolean = false,  // 코치가 준 임시 비밀번호로 로그인한 상태
    val server: String = "club"               // 이 계정이 있는 서버. 빌드 52까지의 저장값에는 없고, 없으면 구단용이다
)

@Serializable
data class TokenResponse(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("expires_in") val expiresIn: Long = 3600,
    @SerialName("token_type") val tokenType: String = "bearer",
    val user: SupabaseUser? = null
)

@Serializable
data class SupabaseUser(
    val id: String,
    val email: String? = null,
    @SerialName("app_metadata") val appMetadata: AppMetadata? = null
)

@Serializable
data class AppMetadata(
    @SerialName("must_change_password") val mustChangePassword: Boolean? = null
)

@Serializable
data class SupabaseErrorResponse(
    val error: String? = null,
    @SerialName("error_description") val errorDescription: String? = null,
    val msg: String? = null,
    val message: String? = null
)
