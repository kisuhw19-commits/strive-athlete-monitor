package com.sitng13.strivesync.sync

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

/**
 * WorkManager PeriodicWorkRequest 로 8시간 간격 자동 동기화 등록.
 * iOS BGTaskScheduler (strive.sync.wearable, 8h) 와 대칭.
 */
object SyncScheduler {

    private const val UNIQUE_NAME = "strive_periodic_sync"
    private const val TAG = "SyncScheduler"

    /** 로그인 성공 또는 앱 부팅 (세션 복원됨) 시 호출. KEEP 로 중복 등록 방지. */
    fun enqueuePeriodic(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .build()

        val request = PeriodicWorkRequestBuilder<SyncWorker>(8, TimeUnit.HOURS)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build()

        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            UNIQUE_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
        Log.i(TAG, "periodic sync enqueued (8h, NETWORK + BATTERY_OK)")
    }

    /** 로그아웃 시 호출. */
    fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(UNIQUE_NAME)
        Log.i(TAG, "periodic sync cancelled")
    }
}
