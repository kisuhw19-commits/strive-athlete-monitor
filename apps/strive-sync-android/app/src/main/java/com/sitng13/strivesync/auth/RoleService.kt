package com.sitng13.strivesync.auth

import com.sitng13.strivesync.config.Config
import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
data class RoleInfo(
    val ok: Boolean = false,
    val role: String? = null,
    val team_id: String? = null,
    val player_id: String? = null,
    val user_id: String? = null,
    val email: String? = null,
    val error: String? = null,
    val pending_approval: Boolean? = null,
) {
    val isPlayer: Boolean get() = role == "player"
    val isCoach: Boolean get() = role == "coach"
    val isUnsupported: Boolean get() = role == "parent" || role == "medical"
    val isPlayerPending: Boolean get() = isPlayer && (pending_approval == true)
}

/**
 * get_my_role() RPC — team_members 에서 현재 사용자 역할 조회.
 * RootScreen 이 role·pending_approval 에 따라 UI 분기.
 */
class RoleService(private val auth: SupabaseAuth) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    private val _info = MutableStateFlow<RoleInfo?>(null)
    val info: StateFlow<RoleInfo?> = _info

    private val _isLoading = MutableStateFlow(false)
    val isLoading: StateFlow<Boolean> = _isLoading

    suspend fun reload() {
        _isLoading.value = true
        try {
            _info.value = fetch()
        } catch (_: Exception) {
            // 네트워크 오류 — info 유지
        } finally {
            _isLoading.value = false
        }
    }

    fun clear() {
        _info.value = null
    }

    private suspend fun fetch(): RoleInfo? {
        val token = auth.validAccessToken() ?: return null
        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/get_my_role") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("{}")
        }
        if (resp.status != HttpStatusCode.OK) return null
        return runCatching { resp.body<RoleInfo>() }.getOrNull()
    }
}
