package com.sitng13.strivesync.health

import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.CancellationException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.reflect.KClass

private const val TAG = "StriveHealth"

/**
 * Health Connect 로 Galaxy Watch / Garmin / Fitbit 등의 HRV · RHR · 수면 데이터 읽기.
 * iOS HealthKitService 와 같은 기준 (오늘·과거 공통):
 *   수면    : 그날 끝난 가장 긴 수면 1개(3시간 이상). 깨어 있던 구간은 뺀다. 낮잠은 제외.
 *   HRV     : 그 수면 중에 잰 RMSSD 의 평균. 없으면 null — 다른 시간대 값으로 채우지 않는다.
 *   안정심박: 그날 기록의 평균.
 *
 * Health Connect 지원 기기: Android 8.0+ (API 26). 사용자가 권한을 허용해야 한다.
 */
class HealthConnectService(private val context: Context) {

    val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }

    companion object {
        private val ZONE: ZoneId = ZoneId.of("Asia/Seoul")

        /** 꼭 필요한 권한 */
        val PERMISSIONS = setOf(
            HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
            HealthPermission.getReadPermission(RestingHeartRateRecord::class),
            HealthPermission.getReadPermission(SleepSessionRecord::class),
        )

        /** 앱을 열지 않아도 읽게 해 주는 권한 (Android 14+). 거절해도 앱을 열면 전송된다 */
        val PERMISSIONS_TO_REQUEST: Set<String> =
            if (Build.VERSION.SDK_INT >= 34) PERMISSIONS + "android.permission.health.READ_HEALTH_DATA_IN_BACKGROUND"
            else PERMISSIONS

        fun availabilityStatus(context: Context): Int = HealthConnectClient.getSdkStatus(context)

        /** Health Connect 의 권한 화면. Android 14 부터는 이 앱의 권한으로 바로 간다 */
        fun openPermissionSettings(context: Context) {
            val app = Intent("android.health.connect.action.MANAGE_HEALTH_PERMISSIONS").putExtra(Intent.EXTRA_PACKAGE_NAME, context.packageName)
            val home = Intent(HealthConnectClient.ACTION_HEALTH_CONNECT_SETTINGS)
            for (i in if (Build.VERSION.SDK_INT >= 34) listOf(app, home) else listOf(home)) {
                try { context.startActivity(i); return } catch (e: Exception) { Log.w(TAG, "open settings: ${e.javaClass.simpleName}") }
            }
        }

        fun isAvailable(context: Context): Boolean =
            availabilityStatus(context) == HealthConnectClient.SDK_AVAILABLE
    }

    /** 확인할 수 없으면 (Health Connect 가 없거나 응답하지 않는 기기) 권한이 없는 것으로 본다 */
    suspend fun hasAllPermissions(): Boolean = try {
        client.permissionController.getGrantedPermissions().containsAll(PERMISSIONS)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Log.w(TAG, "permission check failed: ${e.javaClass.simpleName}")
        false
    }

    data class DayReading(
        val dateIso: String,       // YYYY-MM-DD (Asia/Seoul)
        val dayStart: Instant,
        val hrvMs: Double?,
        val hrvSamples: Int,
        val rhrBpm: Double?,
        val sleepHours: Double?,
        val sleepEnd: Instant?
    )

    /** 오늘 (어젯밤 수면) */
    suspend fun latestReading(): DayReading = dayReading(LocalDate.now(ZONE))

    /** 지난 `days` 일 (오늘 제외), 오래된 날부터 */
    suspend fun readingsForDaysBack(days: Int): List<DayReading> {
        val today = LocalDate.now(ZONE)
        return (days downTo 1).map { dayReading(today.minusDays(it.toLong())) }
    }

    private suspend fun dayReading(day: LocalDate): DayReading {
        val dayStart = day.atStartOfDay(ZONE).toInstant()
        val nextDay = day.plusDays(1).atStartOfDay(ZONE).toInstant()
        // 자정을 넘기는 수면이 잘려 보이지 않도록 앞뒤로 넉넉히 읽고, 끝난 날짜로 고른다.
        val sleep = read(
            SleepSessionRecord::class, dayStart.minus(Duration.ofHours(18)), nextDay.plus(Duration.ofHours(12))
        ).flatMap(::asleepSpans)
        val night = SleepNight.main(sleep, dayStart, nextDay)

        val hrv = if (night == null) emptyList() else
            read(HeartRateVariabilityRmssdRecord::class, night.start, night.end)
                .filter { it.time in night }.map { it.heartRateVariabilityMillis }
        val rhr = read(RestingHeartRateRecord::class, dayStart, nextDay).map { it.beatsPerMinute.toDouble() }

        return DayReading(
            dateIso = day.toString(), dayStart = dayStart,
            hrvMs = mean(hrv), hrvSamples = hrv.size, rhrBpm = mean(rhr),
            sleepHours = night?.hours, sleepEnd = night?.end
        )
    }

    /** 단계 기록이 있으면 실제로 잔 구간만, 없으면 전체 구간 */
    private fun asleepSpans(r: SleepSessionRecord): List<Span> {
        if (r.stages.isEmpty()) return listOf(Span(r.startTime, r.endTime))
        val awake = setOf(
            SleepSessionRecord.STAGE_TYPE_AWAKE,
            SleepSessionRecord.STAGE_TYPE_OUT_OF_BED,
            SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED
        )
        return r.stages.filter { it.stage !in awake }.map { Span(it.startTime, it.endTime) }
    }

    private fun mean(v: List<Double>): Double? = if (v.isEmpty()) null else v.average()

    // 권한이 없는 항목은 "측정 없음"으로 보고, 그 밖의 조회 오류는 그대로 던진다.
    private suspend fun <T : Record> read(type: KClass<T>, start: Instant, end: Instant): List<T> {
        val out = mutableListOf<T>()
        var page: String? = null
        try {
            do {
                val resp = client.readRecords(
                    ReadRecordsRequest(
                        recordType = type,
                        timeRangeFilter = TimeRangeFilter.between(start, end),
                        pageToken = page
                    )
                )
                out += resp.records
                page = resp.pageToken?.takeIf { it.isNotEmpty() }
            } while (page != null)
        } catch (e: SecurityException) {
            Log.w(TAG, "${type.simpleName}: no permission")
        }
        return out
    }
}
