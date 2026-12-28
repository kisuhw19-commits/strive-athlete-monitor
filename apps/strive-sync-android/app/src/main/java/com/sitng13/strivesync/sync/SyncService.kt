package com.sitng13.strivesync.sync

import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.consent.ConsentService
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.health.SleepNight
import io.ktor.client.*
import io.ktor.client.call.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneId

/**
 * HealthConnect 데이터를 Supabase `submit_my_wearable_data` RPC 로 전송.
 * iOS SyncService 대칭 구조.
 */
class SyncService(
    private val auth: SupabaseAuth,
    private val health: HealthConnectService,
    private val timezone: TimezoneReporter,
    private val consent: ConsentService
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
        class NoConsent : SyncError("개인정보 이용에 동의한 뒤 보낼 수 있습니다.")
        class NoData : SyncError("보낼 데이터가 없습니다. 워치를 차고 잤는지, 수면이 Health Connect 에 올라왔는지 확인해주세요.")
        class NotAvailable : SyncError("이 기기는 Health Connect 를 지원하지 않습니다.")
        class ApiError(msg: String) : SyncError(msg)
        class NetworkError(msg: String) : SyncError(msg)
    }

    suspend fun syncNow(background: Boolean = false): SubmitResponse {
        val token = auth.validAccessToken() ?: throw SyncError.NotLoggedIn()
        if (!consent.mayCollect()) throw SyncError.NoConsent()   // 건강 기록을 읽기 전에 확인한다
        timezone.report()
        // Health Connect 설치/권한 체크는 UI 쪽에서 선행 (여기서는 reading 시도만)
        val reading = health.latestReading()
        val now = Instant.now()
        val nightReady = reading.sleepEnd?.let {
            SleepNight.isFinished(it, now, now.atZone(ZoneId.of("Asia/Seoul")).hour, background)
        } ?: false
        if (!nightReady && reading.rhrBpm == null) throw SyncError.NoData()

        val data = buildDataPayload(reading, recordedAt = now, sleepBasis = nightReady, withNight = nightReady, backfilled = false)
        return postSubmit(dateIso = reading.dateIso, data = data, jwt = token)
    }

    suspend fun backfill(
        days: Int,
        progress: ((BackfillProgress) -> Unit)? = null
    ): BackfillResult {
        val token = auth.validAccessToken() ?: throw SyncError.NotLoggedIn()
        if (!consent.mayCollect()) throw SyncError.NoConsent()   // 건강 기록을 읽기 전에 확인한다
        timezone.report()
        val readings = health.readingsForDaysBack(days)
        if (readings.isEmpty()) throw SyncError.NoData()
        // 기간 전체에 수면이 하나도 없으면 권한이 꺼졌을 수 있다. 이때는 서버의 옛 값을 정리하지 않는다.
        val hasSleep = readings.any { it.sleepHours != null }

        var succeeded = 0
        var noData = 0
        var failed = 0
        val errors = mutableListOf<String>()

        readings.forEachIndexed { idx, r ->
            progress?.invoke(BackfillProgress(idx, readings.size, r.dateIso))

            val empty = r.hrvMs == null && r.rhrBpm == null && r.sleepHours == null
            if (empty) noData += 1
            // 빈 날도 보내야 옛 방식으로 저장된 값이 정리된다.
            if (empty && !hasSleep) return@forEachIndexed
            try {
                val data = buildDataPayload(r, recordedAt = r.dayStart, sleepBasis = hasSleep, withNight = true, backfilled = true)
                val resp = postSubmit(dateIso = r.dateIso, data = data, jwt = token)
                if (resp.ok) { if (!empty) succeeded += 1 } else {
                    failed += 1
                    resp.error?.let { errors.add("${r.dateIso}: $it") }
                }
            } catch (e: CancellationException) {
                throw e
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
        r: HealthConnectService.DayReading,
        recordedAt: Instant,
        sleepBasis: Boolean,
        withNight: Boolean,
        backfilled: Boolean
    ): JsonObject = buildJsonObject {
        put("recorded_at", recordedAt.toString())  // ISO-8601
        put("backfilled", backfilled)
        // hrv_basis = "sleep": 수면 중 평균 기준. 서버가 옛 방식 값을 한 번 교체하는 신호 (wearable-submit.sql)
        if (sleepBasis) put("hrv_basis", "sleep")
        if (withNight) {
            r.hrvMs?.let { put("hrv_rmssd_ms", it); put("hrv_samples", r.hrvSamples) }
            r.sleepHours?.let { put("sleep_hours", it) }
        }
        r.rhrBpm?.let { put("resting_hr_bpm", it) }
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
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw SyncError.NetworkError(e.localizedMessage ?: "network error")
        }
    }
}
