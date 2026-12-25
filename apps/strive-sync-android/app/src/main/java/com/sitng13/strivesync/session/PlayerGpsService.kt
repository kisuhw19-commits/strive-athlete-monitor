package com.sitng13.strivesync.session

import android.content.Context
import android.net.Uri
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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
import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/**
 * 선수 본인 GPS 데이터 업로드 — iOS PlayerGpsService 패리티.
 * RPC: submit_my_gps_session, Storage: gps-screenshots bucket
 */
class PlayerGpsService(
    private val auth: SupabaseAuth,
    private val context: Context,
) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    data class Metrics(
        val td_m: Double? = null,
        val hsr_m: Double? = null,
        val sprint_m: Double? = null,
        val acc_count: Int? = null,
        val dec_count: Int? = null,
        val max_v_kph: Double? = null,
        val duration_min: Double? = null,
    ) {
        val isEmpty get() = td_m == null && hsr_m == null && sprint_m == null
                && acc_count == null && dec_count == null && max_v_kph == null
    }

    suspend fun submitMetrics(period: SessionPeriod, metrics: Metrics): SessionInputResponse =
        submit(period, metrics, imagePath = null, source = "player_manual")

    /**
     * 이미지 Uri → JPEG 변환 → Storage 업로드 → RPC 호출
     */
    suspend fun submitImage(period: SessionPeriod, imageUri: Uri, metrics: Metrics): SessionInputResponse {
        val token = auth.validAccessToken()
            ?: return SessionInputResponse(ok = false, error = "not_logged_in", message = "로그인이 필요합니다.")

        val playerId = fetchMyPlayerId(token)
            ?: return SessionInputResponse(ok = false, error = "no_player_id", message = "팀에 등록된 선수를 찾지 못했어요. 담당 코치에게 문의해 주세요.")

        // JPEG 변환 (품질 60%)
        val bitmap = contentResolverBitmap(imageUri)
            ?: return SessionInputResponse(ok = false, error = "invalid_image", message = "이미지를 쓸 수 없어요. 다른 이미지를 골라 주세요.")
        val baos = ByteArrayOutputStream()
        val resized = scaleIfLarge(bitmap, maxDim = 2000)
        resized.compress(Bitmap.CompressFormat.JPEG, 60, baos)
        val jpeg = baos.toByteArray()
        if (jpeg.size > 4 * 1024 * 1024) {
            return SessionInputResponse(ok = false, error = "image_too_large", message = "이미지가 너무 큽니다")
        }

        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getDefault() }
        val dateStr = f.format(Date())
        val fileName = "$dateStr-${UUID.randomUUID().toString().take(8)}.jpg"
        val objectPath = "$playerId/$fileName"

        // Storage upload
        val uploadResp = client.post("${Config.SUPABASE_URL}/storage/v1/object/gps-screenshots/$objectPath") {
            header("Authorization", "Bearer $token")
            header("Content-Type", "image/jpeg")
            header("Cache-Control", "3600")
            setBody(jpeg)
        }
        if (uploadResp.status.value !in 200..299) {
            val body = uploadResp.bodyAsText()
            return SessionInputResponse(ok = false, error = "storage_failed",
                message = "status ${uploadResp.status.value} ${body.take(200)}")
        }

        return submit(period, metrics, imagePath = objectPath, source = "player_image")
    }

    // ────────────────── internal ──────────────────

    private suspend fun submit(
        period: SessionPeriod,
        metrics: Metrics,
        imagePath: String?,
        source: String,
    ): SessionInputResponse {
        val token = auth.validAccessToken()
            ?: return SessionInputResponse(ok = false, error = "not_logged_in", message = "로그인이 필요합니다.")

        val f = SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = TimeZone.getDefault() }
        val dateStr = f.format(Date())

        val metricsJson = buildJsonObject {
            metrics.td_m?.let        { put("td_m", it) }
            metrics.hsr_m?.let       { put("hsr_m", it) }
            metrics.sprint_m?.let    { put("sprint_m", it) }
            metrics.acc_count?.let   { put("acc_count", it) }
            metrics.dec_count?.let   { put("dec_count", it) }
            metrics.max_v_kph?.let   { put("max_v_kph", it) }
            metrics.duration_min?.let{ put("duration_min", it) }
        }

        val body = buildJsonObject {
            put("p_date", dateStr)
            put("p_session_type", "training")
            put("p_session_period", period.raw)
            put("p_source", source)
            put("p_metrics", metricsJson)
            imagePath?.let { put("p_image_path", it) }
        }

        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/submit_my_gps_session") {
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

    private suspend fun fetchMyPlayerId(token: String): String? {
        val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/get_my_player_id") {
            header("apikey", Config.SUPABASE_ANON_KEY)
            header("Authorization", "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody("{}")
        }
        if (resp.status.value != 200) return null
        val text = resp.bodyAsText().trim().trim('"').trim()
        return if (text.isBlank() || text == "null") null else text
    }

    private fun contentResolverBitmap(uri: Uri): Bitmap? {
        context.contentResolver.openInputStream(uri).use { input ->
            if (input == null) return null
            return BitmapFactory.decodeStream(input)
        }
    }

    private fun scaleIfLarge(bmp: Bitmap, maxDim: Int): Bitmap {
        val w = bmp.width; val h = bmp.height
        val m = maxOf(w, h)
        if (m <= maxDim) return bmp
        val scale = maxDim.toFloat() / m
        return Bitmap.createScaledBitmap(bmp, (w * scale).toInt(), (h * scale).toInt(), true)
    }
}
