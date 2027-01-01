package com.sitng13.strivesync.stats

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * get_my_stats() RPC 호출 → 선수 본인 프로필 · 오늘 지표 · 7일 추세 · 최근 통증.
 * iOS PlayerStatsService 대칭.
 * §6.2 Q8: 처방 결정은 응답에 포함 X. Tier/raw 지표/추세만.
 */
class PlayerStatsService(private val auth: SupabaseAuth) {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    sealed class StatsError(message: String) : Exception(message) {
        class NotLoggedIn : StatsError("로그인이 필요합니다.")
        class NetworkError(msg: String) : StatsError("네트워크 오류: $msg")
        class ApiError(msg: String) : StatsError("서버 오류: $msg")
        class DecodeError(msg: String) : StatsError("응답 해석 실패: $msg")
    }

    suspend fun fetch(): PlayerStats {
        val token = auth.validAccessToken() ?: throw StatsError.NotLoggedIn()
        val url = "${Config.SUPABASE_URL}/rest/v1/rpc/get_my_stats"

        val resp = try {
            client.post(url) {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody("{}")
            }
        } catch (e: Exception) {
            throw StatsError.NetworkError(e.localizedMessage ?: "network error")
        }

        if (resp.status != HttpStatusCode.OK) {
            val body = runCatching { resp.bodyAsText() }.getOrNull()?.take(200) ?: "status ${resp.status.value}"
            throw StatsError.ApiError(body)
        }

        return try {
            val raw = resp.bodyAsText()
            json.decodeFromString<PlayerStats>(raw)
        } catch (e: Exception) {
            throw StatsError.DecodeError(e.localizedMessage ?: "decode error")
        }
    }
}

// ── 응답 모델 ────────────────────────────────────────────

@Serializable
data class PlayerStats(
    val ok: Boolean = false,
    val error: String? = null,
    val today_iso: String? = null,
    val player: PlayerInfo? = null,
    val today: TodayInput? = null,
    val report_today: TodayReport? = null,
    val last_7d: List<DayPoint>? = null,
    val injuries_30d: List<InjuryEntry>? = null
)

@Serializable
data class PlayerInfo(
    val id: String? = null,
    val display_name: String? = null,
    val team_id: String? = null,
    val position: String? = null,
    val jersey: String? = null,
    val name_english: String? = null,   // 옛 서버는 보내지 않는다
    val birthdate: String? = null       // "2008-03-12"
) {
    /** HOME 상단의 둘째 줄: "HONG GILDONG · 2008.03.12" */
    val headerDetail: String?
        get() = listOfNotNull(name_english, birthdate?.replace('-', '.')).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { null }
}

@Serializable
data class TodayInput(
    val hrv: Double? = null,
    val rhr: Double? = null,
    val sleep: Double? = null,
    val hrv_wearable: Double? = null,
    val rhr_wearable: Double? = null,
    val sleep_wearable: Double? = null,
    val session_type: String? = null,
    val session_period: String? = null,
    val rpe: Double? = null,
    val duration_min: Double? = null,
    val srpe_au: Double? = null,
    val injury_reported: Boolean? = null,
    // GPS (코치 CSV 업로드)
    val total_distance_m: Double? = null,
    val hsr_distance_m: Double? = null,
    val sprint_distance_m: Double? = null,
    val max_velocity_kmh: Double? = null,
    val player_load: Double? = null,
    val distance_per_min_m: Double? = null,
    val gps_sessions: List<GpsPeriod>? = null,
    // 모닝 웰니스 (Google Sheets 유입)
    val wellness_sleep: Double? = null,
    val wellness_fatigue: Double? = null,
    val wellness_soreness: Double? = null,
    val wellness_stress: Double? = null,
    val wellness_mood: Double? = null,
    val wellness_total: Double? = null,
    val weight_kg: Double? = null
) {
    val displayHRV: Double? get() = hrv ?: hrv_wearable
    val displayRHR: Double? get() = rhr ?: rhr_wearable
    val displaySleep: Double? get() = sleep ?: sleep_wearable

    val hasGPS: Boolean
        get() = total_distance_m != null || player_load != null || max_velocity_kmh != null

    val hasWellness: Boolean
        get() = wellness_total != null || wellness_sleep != null || wellness_mood != null
}

/** 오늘 GPS 세션 중 시간대와 훈련 시간만 쓴다 */
@Serializable
data class GpsPeriod(val period: String? = null, val duration_min: Double? = null)

object SessionTime {
    val range = 5..240
    val presets = listOf(45, 60, 75, 90, 105, 120)

    /** 훈련 시간을 물어볼지. 센터 회원과 개인 선수이고 그 시간대의 GPS 시간이 없을 때만 (구단 선수는 코치가 GPS 를 올린다) */
    fun shouldAsk(teamId: String?, center: Boolean, gps: List<GpsPeriod>?, period: String?): Boolean =
        (center || teamId == "personal") && period != null &&
            gps.orEmpty().none { (it.duration_min ?: 0.0) > 0 && (it.period == null || it.period == period) }
}

@Serializable
data class TodayReport(
    val tier: String? = null,
    val confidence: String? = null,
    val acwr: Double? = null,
    val monotony: Double? = null,
    val wellness_score: Double? = null
)

@Serializable
data class DayPoint(
    val date: String,
    val hrv: Double? = null,
    val rhr: Double? = null,
    val sleep: Double? = null,
    val rpe: Double? = null,
    val duration_min: Double? = null,
    val session_period: String? = null,
    val srpe_au: Double? = null,
    // GPS 추세
    val total_distance_m: Double? = null,
    val hsr_distance_m: Double? = null,
    val sprint_distance_m: Double? = null,
    val max_velocity_kmh: Double? = null,
    val player_load: Double? = null,
    // 모닝 웰니스 추세 (총점 + 5세부)
    val wellness_total: Double? = null,
    val wellness_sleep: Double? = null,
    val wellness_fatigue: Double? = null,
    val wellness_soreness: Double? = null,
    val wellness_stress: Double? = null,
    val wellness_mood: Double? = null,
    val weight_kg: Double? = null
)

@Serializable
data class InjuryEntry(
    val date: String,
    val pain_areas: List<String>? = null
)
