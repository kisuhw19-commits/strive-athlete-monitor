package com.sitng13.strivesync.session

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import io.ktor.client.*
import io.ktor.client.call.body
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

data class WellnessInput(
    val sleepHours: Double? = null,
    val fatigue: Int? = null,
    val soreness: Int? = null,
    val stress: Int? = null,
    val mood: Int? = null,
    val weightKg: Double? = null,
    val note: String? = null,
    val pain: Boolean? = null,            // null = 답하지 않음
    val painAreas: List<String> = emptyList(),
    val painDetail: String? = null,
) {
    companion object {
        val PAIN_AREAS = listOf("허벅지 앞", "햄스트링", "사타구니", "엉덩이", "종아리", "무릎", "발목", "발", "허리", "어깨", "기타")
    }
}

/**
 * 선수 본인 웰니스 입력 — iOS WellnessService 패리티.
 * RPC: submit_my_wellness
 */
class WellnessService(private val auth: SupabaseAuth) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
    }

    suspend fun submit(input: WellnessInput): SessionInputResponse {
        val token = auth.validAccessToken()
            ?: return SessionInputResponse(ok = false, error = "not_logged_in", message = "로그인이 필요합니다.")

        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getDefault() }
        val dateStr = f.format(Date())

        val body = buildJsonObject {
            put("p_date", dateStr)
            input.sleepHours?.let { put("p_sleep_hours", it) }
            input.fatigue?.let    { put("p_fatigue", it) }
            input.soreness?.let   { put("p_soreness", it) }
            input.stress?.let     { put("p_stress", it) }
            input.mood?.let       { put("p_mood", it) }
            input.weightKg?.let   { put("p_weight_kg", it) }
            input.note?.takeIf { it.isNotBlank() }?.let { put("p_note", it) }
            input.pain?.let { pain ->
                put("p_pain", pain)
                if (pain) {
                    put("p_pain_areas", JsonArray(input.painAreas.map { JsonPrimitive(it) }))
                    put("p_pain_detail", input.painDetail.orEmpty())
                }
            }
        }

        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/submit_my_wellness") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(body.toString())
        }
        if (resp.status.value != 200) {
            val b = resp.bodyAsText()
            return SessionInputResponse(ok = false, error = "server", message = "status ${resp.status.value} ${b.take(200)}")
        }
        return resp.body()
    }
}
