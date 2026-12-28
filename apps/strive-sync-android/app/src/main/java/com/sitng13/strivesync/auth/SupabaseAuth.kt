package com.sitng13.strivesync.auth

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.config.Server
import com.sitng13.strivesync.net.UserText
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
import kotlinx.coroutines.flow.first
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.authDataStore by preferencesDataStore(name = "strive_auth")
private val SESSION_KEY = stringPreferencesKey("session_json")
private val SERVER_KEY = stringPreferencesKey("login_server")

/**
 * Email/password 로그인 + JWT 자동 갱신 + DataStore 세션 저장.
 * iOS SupabaseAuth.swift 와 구조 동일.
 */
class SupabaseAuth(private val appContext: Context) {

    /** 로그아웃하거나 로그인이 만료됐을 때 (구단 테마 지우기) */
    var onSignedOut: () -> Unit = {}

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    private val _session = MutableStateFlow<AuthSession?>(null)
    val session: StateFlow<AuthSession?> = _session

    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error

    /** 로그인 화면에 한 번 보여줄 안내 (계정 삭제 완료) */
    private val _notice = MutableStateFlow<String?>(null)
    val notice: StateFlow<String?> = _notice

    private val _isAuthenticating = MutableStateFlow(false)
    val isAuthenticating: StateFlow<Boolean> = _isAuthenticating

    suspend fun bootstrap() {
        // DataStore 에서 저장된 세션 로드
        val prefs = appContext.authDataStore.data.first()
        val stored = prefs[SESSION_KEY]
        Config.server = Server.of(prefs[SERVER_KEY])
        if (stored != null) {
            try {
                val s = json.decodeFromString<AuthSession>(stored)
                Config.server = Server.of(s.server)   // 로그인 정보에 적힌 서버를 먼저 정한 뒤에 화면을 연다
                _session.value = s
            } catch (e: Exception) {
                // 포맷 변경됐거나 깨짐 → 삭제
                clearSession()
            }
        }
    }

    /** 로그인 화면에서 구단·센터를 고른다. 로그인한 뒤에는 바꾸지 않는다 */
    suspend fun chooseServer(server: Server) {
        if (_session.value != null) return
        Config.server = server
        _error.value = null
        appContext.authDataStore.edit { it[SERVER_KEY] = server.key }
    }

    suspend fun signIn(email: String, password: String): Boolean {
        _isAuthenticating.value = true
        _error.value = null
        try {
            val resp = client.post("${Config.SUPABASE_URL}/auth/v1/token?grant_type=password") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json)
                setBody(mapOf("email" to email, "password" to password))
            }
            if (resp.status != HttpStatusCode.OK) {
                val errBody = runCatching { resp.body<SupabaseErrorResponse>() }.getOrNull()
                _error.value = UserText.auth(errBody?.errorDescription ?: errBody?.msg ?: errBody?.message, "로그인하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
                return false
            }
            val token: TokenResponse = resp.body()
            val s = AuthSession(
                accessToken = token.accessToken,
                refreshToken = token.refreshToken,
                expiresAt = System.currentTimeMillis() + token.expiresIn * 1000,
                userId = token.user?.id ?: "",
                email = token.user?.email ?: email,
                mustChangePassword = token.user?.appMetadata?.mustChangePassword == true,
                server = Config.server.key
            )
            saveSession(s)
            _session.value = s
            return true
        } catch (e: Exception) {
            _error.value = "인터넷 연결을 확인하고 다시 시도해 주세요."
            return false
        } finally {
            _isAuthenticating.value = false
        }
    }

    /**
     * 자가가입 — Auth signup 후 세션 세팅.
     * Supabase 가 email-confirm 꺼져있어야 즉시 access_token 반환.
     */
    suspend fun signUp(email: String, password: String): Boolean {
        _isAuthenticating.value = true
        _error.value = null
        try {
            val resp = client.post("${Config.SUPABASE_URL}/auth/v1/signup") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json)
                setBody(mapOf("email" to email, "password" to password))
            }
            if (resp.status != HttpStatusCode.OK) {
                val errBody = runCatching { resp.body<SupabaseErrorResponse>() }.getOrNull()
                _error.value = UserText.auth(errBody?.errorDescription ?: errBody?.msg ?: errBody?.message, "가입하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
                return false
            }
            val token: TokenResponse? = runCatching { resp.body<TokenResponse>() }.getOrNull()
            if (token == null || token.accessToken.isEmpty()) {
                // email confirm ON 상태 → session 없이 가입만. iOS 와 동일 실패 처리
                _error.value = "가입을 마치지 못했어요. 담당 코치에게 문의해 주세요."
                return false
            }
            val s = AuthSession(
                accessToken = token.accessToken,
                refreshToken = token.refreshToken,
                expiresAt = System.currentTimeMillis() + token.expiresIn * 1000,
                userId = token.user?.id ?: "",
                email = token.user?.email ?: email,
                mustChangePassword = token.user?.appMetadata?.mustChangePassword == true,
                server = Config.server.key
            )
            saveSession(s)
            _session.value = s
            return true
        } catch (e: Exception) {
            _error.value = "인터넷 연결을 확인하고 다시 시도해 주세요."
            return false
        } finally {
            _isAuthenticating.value = false
        }
    }

    /** 새 비밀번호를 정했다. 임시 비밀번호 상태를 푼다 */
    suspend fun passwordChanged() {
        val s = _session.value?.copy(mustChangePassword = false) ?: return
        saveSession(s)
        _session.value = s
    }

    suspend fun accountDeleted() {
        signOut()
        _notice.value = "계정과 기록을 모두 삭제했습니다."
    }

    suspend fun signOut() {
        _notice.value = null
        clearSession()
        _session.value = null
    }

    /**
     * 백그라운드 sync 등에서 호출 — 만료 5분 전이면 refresh.
     */
    suspend fun validAccessToken(): String? {
        val s = _session.value ?: return null
        if (s.expiresAt - System.currentTimeMillis() < 5 * 60 * 1000) {
            refresh()
        }
        return _session.value?.accessToken
    }

    private suspend fun refresh() {
        val s = _session.value ?: return
        try {
            val resp = client.post("${Config.SUPABASE_URL}/auth/v1/token?grant_type=refresh_token") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                contentType(ContentType.Application.Json)
                setBody(mapOf("refresh_token" to s.refreshToken))
            }
            if (resp.status != HttpStatusCode.OK) {
                clearSession()
                _session.value = null
                return
            }
            val token: TokenResponse = resp.body()
            val fresh = AuthSession(
                accessToken = token.accessToken,
                refreshToken = token.refreshToken,
                expiresAt = System.currentTimeMillis() + token.expiresIn * 1000,
                userId = s.userId,
                email = s.email,
                mustChangePassword = token.user?.appMetadata?.mustChangePassword == true,
                server = s.server
            )
            saveSession(fresh)
            _session.value = fresh
        } catch (_: Exception) {
            // refresh 실패 → 세션 유지 (다음 call 에서 401 뜨면 사용자가 재로그인)
        }
    }

    private suspend fun saveSession(s: AuthSession) {
        val str = json.encodeToString(s)
        appContext.authDataStore.edit { prefs ->
            prefs[SESSION_KEY] = str
        }
    }

    private suspend fun clearSession() {
        onSignedOut()
        appContext.authDataStore.edit { prefs ->
            prefs.remove(SESSION_KEY)
        }
    }
}
