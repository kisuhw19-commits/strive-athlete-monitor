package com.sitng13.strivesync.push

import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.sitng13.strivesync.StriveSyncApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Firebase Cloud Messaging 서비스.
 * - 토큰 발급/갱신 시 Supabase register_device_token RPC 호출
 * - 서버에서 data message { "kind": "morning_sync" } 수신 → SyncService.backfill(2) 실행
 */
class FcmService : FirebaseMessagingService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        Log.i(TAG, "FCM token refreshed")
        registerToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val kind = message.data["kind"]
        Log.i(TAG, "FCM received kind=$kind data=${message.data}")
        if (kind == "morning_sync") {
            scope.launch {
                try {
                    val app = StriveSyncApp.instance
                    val resp = app.sync.backfill(days = 2)
                    Log.i(TAG, "morning_sync done: $resp")
                } catch (e: Exception) {
                    Log.w(TAG, "morning_sync backfill failed: ${e.localizedMessage}")
                }
            }
        }
    }

    private fun registerToken(token: String) {
        scope.launch {
            try {
                val app = StriveSyncApp.instance
                app.push.registerToken(token)
            } catch (e: Exception) {
                Log.w(TAG, "register_device_token failed: ${e.localizedMessage}")
            }
        }
    }

    companion object {
        private const val TAG = "FcmService"
    }
}
