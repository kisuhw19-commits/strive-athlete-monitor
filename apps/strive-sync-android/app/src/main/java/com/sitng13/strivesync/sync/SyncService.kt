package com.sitng13.strivesync.sync

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.health.HealthConnectService
import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * HealthConnect 데이터를 Supabase `submit_my_wearable_data` RPC 로 전송.
 * iOS SyncService 대칭 구조.
 */
class SyncService(
    private val auth: SupabaseAuth,
    private val health: HealthConnectService
) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) {
            json(Json { ignoreUnknownKeys = true })
        }
    }

    @Serializable
    data class SubmitResponse(
        val ok: Boolean = false,
        val player_id: String? = null,
        val date: String? = null,
        val source: String? = null,
        val error: String? = null,
        val message: String? = null,
        val fields_received: List<String>? = null
    )

    data class BackfillProgress(
        val current: Int,
        val total: Int,
        val lastDate: String?
    )

    data class BackfillResult(
        val total: Int,
        val succeeded: Int,
        val noData: Int,
        val failed: Int,
        val errors: List<String>
    )

    sealed class SyncError(message: String) : Exception(message) {
        class NotLoggedIn : SyncError("로그인이 필요합니다.")
        class NoData : SyncError("Health Connect 에서 읽을 데이터가 없습니다.")
        class NotAvailable : SyncError("이 기기는 Health Connect 를 지원하지 않습니다.")
        class ApiError(msg: String) : SyncError(msg)
        class NetworkError(msg: String) : SyncError(msg)
    }

    suspend fun syncNow(): SubmitResponse {
        val token = auth.validAccessToken() ?: throw SyncError.NotLoggedIn()
        // Health Connect 설치/권한 체크는 UI 쪽에서 선행 (여기서는 reading 시도만)
        val reading = health.latestReading()
        if (reading.hrvMs == null && reading.rhrBpm == null && reading.sleepHours == null) {
            throw SyncError.NoData()
        }

        val today = seoulToday()
        val data = buildDataPayload(
            recordedAt = reading.recordedAt,
            hrv = reading.hrvMs,
            rhr = reading.rhrBpm,
            sleep = reading.sleepHours,
            backfilled = false
        )
        return postSubmit(dateIso = today, data = data, jwt = token)
    }

    suspend fun backfill(
        days: Int,
        progress: ((BackfillProgress) -> Unit)? = null
    ): BackfillResult {
        val token = auth.validAccessToken() ?: throw SyncError.NotLoggedIn()
        val readings = health.readingsForDaysBack(days)
        if (readings.isEmpty()) throw SyncError.NoData()

        var succeeded = 0
        var noData = 0
        var failed = 0
        val errors = mutableListOf<String>()

        readings.forEachIndexed { idx, r ->
            progress?.invoke(BackfillProgress(idx, readings.size, r.dateIso))

            if (r.hrvMs == null && r.rhrBpm == null && r.sleepHours == null) {
                noData += 1
                return@forEachIndexed
            }
            try {
                val data = buildDataPayload(
                    recordedAt = r.dayStart,
                    hrv = r.hrvMs, rhr = r.rhrBpm, sleep = r.sleepHours,
                    backfilled = true
                )
                val resp = postSubmit(dateIso = r.dateIso, data = data, jwt = token)
                if (resp.ok) succeeded += 1 else {
                    failed += 1
                    resp.error?.let { errors.add("${r.dateIso}: $it") }
                }
            } catch (e: Exception) {
                failed += 1
                errors.add("${r.dateIso}: ${e.message ?: "error"}")
            }
        }
        progress?.invoke(BackfillProgress(readings.size, readings.size, null))
        return BackfillResult(readings.size, succeeded, noData, failed, errors)
    }

    // --- helpers ---

    private fun buildDataPayload(
        recordedAt: Instant,
        hrv: Double?, rhr: Double?, sleep: Double?,
        backfilled: Boolean
    ): JsonObject = buildJsonObject {
        put("recorded_at", recordedAt.toString())  // ISO-8601
        put("backfilled", backfilled)
        if (hrv != null) put("hrv_rmssd_ms", hrv)
        if (rhr != null) put("resting_hr_bpm", rhr)
        if (sleep != null) put("sleep_hours", sleep)
    }

    private suspend fun postSubmit(
        dateIso: String,
        data: JsonObject,
        jwt: String
    ): SubmitResponse {
        val url = "${Config.SUPABASE_URL}/rest/v1/rpc/submit_my_wearable_data"
        return try {
            val resp = client.post(url) {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $jwt")
                contentType(ContentType.Application.Json)
                setBody(buildJsonObject {
                    put("p_date", JsonPrimitive(dateIso))
                    put("p_source", JsonPrimitive("samsung_health"))
                    put("p_data", data)
                })
            }
            if (resp.status != HttpStatusCode.OK) {
                throw SyncError.ApiError("status ${resp.status.value}")
            }
            resp.body()
        } catch (e: SyncError) {
            throw e
        } catch (e: Exception) {
            throw SyncError.NetworkError(e.localizedMessage ?: "network error")
        }
    }

    private fun seoulToday(): String {
        val zone = ZoneId.of("Asia/Seoul")
        return LocalDate.now(zone).format(DateTimeFormatter.ISO_LOCAL_DATE)
    }
}
