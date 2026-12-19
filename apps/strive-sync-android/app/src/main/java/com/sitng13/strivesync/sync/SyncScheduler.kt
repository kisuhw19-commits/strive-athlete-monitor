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
 * WorkManager PeriodicWorkRequest 로 자동 동기화 등록.
 * 코치가 아침 09-10시에 대시보드 확인하므로 3시간 주기로 변경 (OS 재량으로 매일 ~2~4회 깨움).
 * iOS 는 silent push (morning-sync-push Edge Function) + BGTaskScheduler 조합.
 */
object SyncScheduler {

    private const val UNIQUE_NAME = "strive_periodic_sync"
    private const val TAG = "SyncScheduler"

    /** 로그인 성공 또는 앱 부팅 (세션 복원됨) 시 호출. REPLACE 로 주기 변경 반영. */
    fun enqueuePeriodic(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .setRequiresBatteryNotLow(true)
            .build()

        val request = PeriodicWorkRequestBuilder<SyncWorker>(3, TimeUnit.HOURS)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.MINUTES)
            .build()

        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            UNIQUE_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
        Log.i(TAG, "periodic sync enqueued (3h, NETWORK + BATTERY_OK)")
    }

    /** 로그아웃 시 호출. */
    fun cancel(context: Context) {
        WorkManager.getInstance(context).cancelUniqueWork(UNIQUE_NAME)
        Log.i(TAG, "periodic sync cancelled")
    }
}
