package com.sitng13.strivesync.auth

import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.theme.TeamBrand
import com.sitng13.strivesync.theme.ThemeStore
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
    /** 의무 트레이너와 구단 관계자는 컴퓨터 웹 화면을 쓴다 */
    val usesWeb: Boolean get() = role == "medical" || role == "official"
    val isUnsupported: Boolean get() = role == "parent"
    val isPlayerPending: Boolean get() = isPlayer && (pending_approval == true)
}

/**
 * get_my_role() RPC — team_members 에서 현재 사용자 역할 조회.
 * RootScreen 이 role·pending_approval 에 따라 UI 분기.
 */
class RoleService(private val auth: SupabaseAuth, private val theme: ThemeStore) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    private val _info = MutableStateFlow<RoleInfo?>(null)
    val info: StateFlow<RoleInfo?> = _info

    private val _teamName = MutableStateFlow<String?>(null)
    /** 화면에는 팀 ID 대신 이름을 쓴다. 못 읽으면 null */
    val teamName: StateFlow<String?> = _teamName

    private val _isLoading = MutableStateFlow(false)
    val isLoading: StateFlow<Boolean> = _isLoading

    suspend fun reload() {
        _isLoading.value = true
        try {
            val r = fetch()
            // 화면을 띄우기 전에 구단 색을 먼저 정한다. 못 읽으면 저장해 둔 색을 그대로 쓴다
            r?.team_id?.let { id -> runCatching { fetchTeam(id) }.getOrNull()?.let { _teamName.value = it.name; theme.set(it) } }
            _info.value = r
        } catch (_: Exception) {
            // 네트워크 오류 — info 유지
        } finally {
            _isLoading.value = false
        }
    }

    fun clear() {
        _info.value = null
        _teamName.value = null
    }

    private suspend fun fetchTeam(teamId: String): TeamBrand? {
        val token = auth.validAccessToken() ?: return null
        val resp = client.get("${Config.SUPABASE_URL}/rest/v1/teams") {
            parameter("select", "team_name,brand_name,logo_url,theme")
            parameter("team_id", "eq.$teamId")
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
        }
        if (resp.status != HttpStatusCode.OK) return null
        return runCatching { resp.body<List<TeamBrand>>() }.getOrNull()?.firstOrNull()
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
