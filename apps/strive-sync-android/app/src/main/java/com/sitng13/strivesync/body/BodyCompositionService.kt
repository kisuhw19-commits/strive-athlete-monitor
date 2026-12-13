package com.sitng13.strivesync.body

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
import kotlinx.serialization.json.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

@Serializable
data class BodyCompositionResponse(
    val ok: Boolean = false,
    val player_id: String? = null,
    val date: String? = null,
    val error: String? = null,
    val message: String? = null,
)

@Serializable
data class BodyCompositionEntry(
    val date: String,
    val weight_kg: Double? = null,
    val height_cm: Double? = null,
    val fat_mass_kg: Double? = null,
    val fat_pct: Double? = null,
    val skeletal_muscle_kg: Double? = null,
    val note: String? = null,
    val submitted_at: String? = null,
)

@Serializable
data class BodyCompositionHistoryResponse(
    val ok: Boolean = false,
    val entries: List<BodyCompositionEntry>? = null,
    val error: String? = null,
)

class BodyCompositionService(private val auth: SupabaseAuth) {
    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
    }

    suspend fun submit(
        weightKg: Double? = null,
        heightCm: Double? = null,
        fatMassKg: Double? = null,
        fatPct: Double? = null,
        skeletalMuscleKg: Double? = null,
        note: String? = null,
    ): BodyCompositionResponse {
        val token = auth.validAccessToken()
            ?: return BodyCompositionResponse(ok = false, error = "not_logged_in", message = "로그인이 필요합니다.")

        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        f.timeZone = TimeZone.getDefault()
        val dateStr = f.format(Date())

        val body = buildJsonObject {
            put("p_date", dateStr)
            weightKg?.let         { put("p_weight_kg", it) }
            heightCm?.let         { put("p_height_cm", it) }
            fatMassKg?.let        { put("p_fat_mass_kg", it) }
            fatPct?.let           { put("p_fat_pct", it) }
            skeletalMuscleKg?.let { put("p_skeletal_muscle_kg", it) }
            if (!note.isNullOrBlank()) put("p_note", note)
        }
        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/submit_my_body_composition") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(body.toString())
        }
        if (resp.status != HttpStatusCode.OK) {
            return BodyCompositionResponse(
                ok = false, error = "http_${resp.status.value}",
                message = runCatching { resp.bodyAsText() }.getOrNull()?.take(200)
            )
        }
        return runCatching { resp.body<BodyCompositionResponse>() }
            .getOrElse { BodyCompositionResponse(ok = false, error = "decode_error", message = it.localizedMessage) }
    }

    suspend fun history(limit: Int = 20): List<BodyCompositionEntry> {
        val token = auth.validAccessToken() ?: return emptyList()
        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/get_my_body_composition_history") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject { put("p_limit", limit) }.toString())
        }
        if (resp.status != HttpStatusCode.OK) return emptyList()
        return runCatching { resp.body<BodyCompositionHistoryResponse>().entries ?: emptyList() }
            .getOrElse { emptyList() }
    }
}
