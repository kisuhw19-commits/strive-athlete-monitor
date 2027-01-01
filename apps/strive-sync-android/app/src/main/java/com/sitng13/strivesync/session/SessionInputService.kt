package com.sitng13.strivesync.session

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import io.ktor.client.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

enum class SessionPeriod(val raw: String, val label: String) {
    MORNING("morning", "오전"),
    AFTERNOON("afternoon", "오후"),
    EVENING("evening", "야간"),
}

@Serializable
data class SessionInputResponse(
    val ok: Boolean = false,
    val player_id: String? = null,
    val date: String? = null,
    val error: String? = null,
    val message: String? = null,
)

/**
 * 선수 세션 입력 — submit_my_daily_input RPC.
 * iOS SessionInputService 와 동일 구조. durationMin 은 GPS 가 없는 센터 회원과 개인 선수만 보낸다.
 */
class SessionInputService(private val auth: SupabaseAuth) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    suspend fun submit(
        period: SessionPeriod,
        rpe: Int,
        note: String?,
        durationMin: Int? = null,
    ): SessionInputResponse {
        val token = auth.validAccessToken()
            ?: return SessionInputResponse(ok = false, error = "not_logged_in", message = "로그인이 필요합니다.")

        // 기기 로컬 TZ 기준 오늘
        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        f.timeZone = TimeZone.getDefault()
        val dateStr = f.format(Date())

        val payload = payload(period, rpe, note, durationMin)
        val body = buildJsonObject {
            put("p_date", dateStr)
            put("p_payload", payload)
        }

        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/submit_my_daily_input") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(body.toString())
        }
        if (resp.status != HttpStatusCode.OK) {
            val raw = runCatching { resp.bodyAsText() }.getOrElse { "status ${resp.status.value}" }
            return SessionInputResponse(
                ok = false,
                error = "http_${resp.status.value}",
                message = raw.take(200)
            )
        }
        return runCatching { Json { ignoreUnknownKeys = true }.decodeFromString<SessionInputResponse>(resp.bodyAsText()) }
            .getOrElse { SessionInputResponse(ok = false, error = "decode_error", message = it.localizedMessage) }
    }

    companion object {
        internal fun payload(period: SessionPeriod, rpe: Int, note: String?, durationMin: Int?): JsonObject = buildJsonObject {
            put("session", buildJsonObject {
                put("session_period", period.raw)
                put("rpe", rpe)
                if (!note.isNullOrEmpty()) put("note", note)
            })
            put("internal_load", buildJsonObject {
                put("rpe", rpe)
                put("session_period", period.raw)
                if (durationMin != null) put("duration_min", durationMin)
            })
            put("submitted_source", "android_native")
        }
    }
}
