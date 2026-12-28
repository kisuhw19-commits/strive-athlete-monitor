package com.sitng13.strivesync.sync

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.sitng13.strivesync.StriveSyncApp

/**
 * 3시간 간격 자동 동기화 Worker. iOS BGTaskScheduler 대응.
 * - 로그인 세션 없거나 Health Connect 데이터 없으면 success (조용히 skip, 재시도 X)
 * - API 에러 (네트워크/서버) 는 retry → WorkManager 가 백오프로 재시도
 */
class SyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? StriveSyncApp ?: return Result.success()

        // 콜드 스타트 레이스 — Application.onCreate 의 bootstrap() 이 아직 완료 전이면
        // 다시 한 번 DataStore 에서 세션 로드 시도 (idempotent)
        if (app.auth.session.value == null) app.auth.bootstrap()

        if (app.auth.session.value == null) {
            Log.i(TAG, "no session → skip")
            return Result.success()
        }
        if (!app.autoSync.isEnabled) return Result.success()   // 선수가 자동 동기화를 껐다

        return try {
            val resp = app.sync.syncNow(background = true)
            if (resp.ok) app.autoSync.markSynced()
            Log.i(TAG, "synced ok=${resp.ok} date=${resp.date}")
            Result.success()
        } catch (e: SyncService.SyncError.NotLoggedIn) {
            Log.i(TAG, "not logged in → skip")
            Result.success()
        } catch (e: SyncService.SyncError.NoConsent) {
            Log.i(TAG, "no consent → skip")
            Result.success()
        } catch (e: SyncService.SyncError.NoData) {
            Log.i(TAG, "no data in HealthConnect → skip")
            Result.success()
        } catch (e: SyncService.SyncError.NotAvailable) {
            Log.i(TAG, "HealthConnect unavailable → skip")
            Result.success()
        } catch (e: SyncService.SyncError.ApiError) {
            Log.w(TAG, "api error → retry: ${e.message}")
            Result.retry()
        } catch (e: SyncService.SyncError.NetworkError) {
            Log.w(TAG, "network error → retry: ${e.message}")
            Result.retry()
        } catch (e: Exception) {
            Log.w(TAG, "unknown error → retry: ${e.message}")
            Result.retry()
        }
    }

    companion object {
        private const val TAG = "SyncWorker"
    }
}
