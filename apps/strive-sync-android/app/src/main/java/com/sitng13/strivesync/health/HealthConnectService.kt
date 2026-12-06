package com.sitng13.strivesync.health

import android.content.Context
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private const val TAG = "StriveHealth"

/**
 * Health Connect 로 Galaxy Watch / Garmin / Fitbit 등의 HRV · RHR · 수면 데이터 읽기.
 * iOS HealthKitService 의 Android 대응. HRV 는 RMSSD 로 저장됨 (Samsung Health 표준).
 *
 * 주의:
 *  - HealthConnect 지원 기기: Android 8.0+ (API 26)
 *  - Health Connect 앱이 Play Store 에서 설치되어 있어야 함
 *  - 사용자가 각 Record 타입마다 권한 허용해야 함
 */
class HealthConnectService(private val context: Context) {

    val client: HealthConnectClient by lazy { HealthConnectClient.getOrCreate(context) }

    companion object {
        /** 요청하는 Health Connect 권한 */
        val PERMISSIONS = setOf(
            HealthPermission.getReadPermission(HeartRateVariabilityRmssdRecord::class),
            HealthPermission.getReadPermission(RestingHeartRateRecord::class),
            HealthPermission.getReadPermission(SleepSessionRecord::class),
        )

        /**
         * 0 = NotSupported, 1 = NotInstalled, 2 = Available
         */
        fun availabilityStatus(context: Context): Int {
            return HealthConnectClient.getSdkStatus(context)
        }

        fun isAvailable(context: Context): Boolean {
            return availabilityStatus(context) == HealthConnectClient.SDK_AVAILABLE
        }
    }

    suspend fun grantedPermissions(): Set<String> {
        return client.permissionController.getGrantedPermissions()
    }

    suspend fun hasAllPermissions(): Boolean {
        val granted = grantedPermissions()
        return PERMISSIONS.all { it in granted }
    }

    // MARK: - Reading

    data class Reading(
        val hrvMs: Double?,
        val rhrBpm: Double?,
        val sleepHours: Double?,
        val recordedAt: Instant
    )

    data class DayReading(
        val dateIso: String,       // YYYY-MM-DD (Asia/Seoul)
        val dayStart: Instant,     // Seoul 기준 00:00 UTC Instant
        val hrvMs: Double?,
        val rhrBpm: Double?,
        val sleepHours: Double?
    )

    /** 지난 24시간 평균 HRV/RHR/Sleep */
    suspend fun latestReading(): Reading {
        val now = Instant.now()
        val since = now.minus(Duration.ofHours(24))
        Log.i(TAG, "latestReading window: $since → $now (24h)")

        val granted = runCatching { grantedPermissions() }.getOrNull() ?: emptySet()
        Log.i(TAG, "granted permissions (${granted.size}): ${granted.joinToString()}")

        val hrv = avgHrv(since, now)
        val rhr = avgRhr(since, now)
        val sleep = sleepHoursBetween(since, now)
        Log.i(TAG, "latestReading result → HRV=$hrv RHR=$rhr sleep=$sleep")
        return Reading(hrv, rhr, sleep, now)
    }

    /**
     * 지난 `days` 일 (오늘 제외) 날짜별 평균 HRV/RHR + 그 밤 수면.
     * iOS readingsForDaysBack 와 대응.
     */
    suspend fun readingsForDaysBack(days: Int): List<DayReading> {
        if (days <= 0) return emptyList()
        val zone = ZoneId.of("Asia/Seoul")
        val today = LocalDate.now(zone)
        val formatter = DateTimeFormatter.ISO_LOCAL_DATE

        val results = mutableListOf<DayReading>()
        for (offset in 1..days) {
            val day = today.minusDays(offset.toLong())
            val dayStartInstant = day.atStartOfDay(zone).toInstant()
            val dayEndInstant = day.plusDays(1).atStartOfDay(zone).toInstant()

            val hrv = avgHrv(dayStartInstant, dayEndInstant)
            val rhr = avgRhr(dayStartInstant, dayEndInstant)
            // 수면: 전날 저녁 ~ 당일 정오 (12h window around dayStart)
            val sleepWindowStart = dayStartInstant.minus(Duration.ofHours(12))
            val sleepWindowEnd = dayStartInstant.plus(Duration.ofHours(12))
            val sleep = sleepHoursBetween(sleepWindowStart, sleepWindowEnd)

            results.add(
                DayReading(
                    dateIso = day.format(formatter),
                    dayStart = dayStartInstant,
                    hrvMs = hrv,
                    rhrBpm = rhr,
                    sleepHours = sleep
                )
            )
        }
        return results.sortedBy { it.dayStart }
    }

    private suspend fun avgHrv(start: Instant, end: Instant): Double? {
        val request = ReadRecordsRequest(
            recordType = HeartRateVariabilityRmssdRecord::class,
            timeRangeFilter = TimeRangeFilter.between(start, end)
        )
        return try {
            val resp = client.readRecords(request)
            Log.i(TAG, "HRV records found: ${resp.records.size}")
            if (resp.records.isEmpty()) null
            else resp.records.map { it.heartRateVariabilityMillis }.average()
        } catch (e: Exception) {
            Log.w(TAG, "HRV read failed: ${e.javaClass.simpleName}: ${e.message}")
            null
        }
    }

    private suspend fun avgRhr(start: Instant, end: Instant): Double? {
        val request = ReadRecordsRequest(
            recordType = RestingHeartRateRecord::class,
            timeRangeFilter = TimeRangeFilter.between(start, end)
        )
        return try {
            val resp = client.readRecords(request)
            Log.i(TAG, "RHR records found: ${resp.records.size}")
            if (resp.records.isEmpty()) null
            else resp.records.map { it.beatsPerMinute.toDouble() }.average()
        } catch (e: Exception) {
            Log.w(TAG, "RHR read failed: ${e.javaClass.simpleName}: ${e.message}")
            null
        }
    }

    private suspend fun sleepHoursBetween(start: Instant, end: Instant): Double? {
        val request = ReadRecordsRequest(
            recordType = SleepSessionRecord::class,
            timeRangeFilter = TimeRangeFilter.between(start, end)
        )
        return try {
            val resp = client.readRecords(request)
            Log.i(TAG, "Sleep records found: ${resp.records.size}")
            if (resp.records.isEmpty()) return null
            val totalMillis = resp.records.sumOf {
                Duration.between(it.startTime, it.endTime).toMillis()
            }
            val hours = totalMillis / 1000.0 / 3600.0
            if (hours > 0) hours else null
        } catch (e: Exception) {
            Log.w(TAG, "Sleep read failed: ${e.javaClass.simpleName}: ${e.message}")
            null
        }
    }
}
