package com.sitng13.strivesync.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.sitng13.strivesync.MainActivity
import com.sitng13.strivesync.R
import com.sitng13.strivesync.StriveSyncApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Firebase Cloud Messaging 서비스.
 * - 토큰 발급/갱신 시 Supabase register_device_token RPC 호출
 * - 서버에서 data message { "kind": "morning_sync" } 수신 → 오늘 값 전송 + SyncService.backfill(2) 실행
 * - 아침 미입력 알림은 알림 메시지로 와서 앱이 꺼져 있으면 시스템이 띄우고, 켜져 있으면 여기서 띄운다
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
        Log.i(TAG, "FCM received kind=$kind")
        if (kind == "morning_sync") {
            scope.launch {
                try {
                    val app = StriveSyncApp.instance
                    if (app.auth.session.value == null) app.auth.bootstrap()
                    // 오늘 값도 보낸다. 자는 중이거나 읽을 수 없으면 실패할 수 있고, 그때는 앱을 열 때 전송된다.
                    try {
                        if (app.sync.syncNow(background = true).ok) app.autoSync.markSynced()
                    } catch (e: Exception) {
                        Log.i(TAG, "morning_sync today skipped: ${e.javaClass.simpleName}")
                    }
                    val resp = app.sync.backfill(days = 2)
                    Log.i(TAG, "morning_sync done: ${resp.succeeded}/${resp.total}")
                } catch (e: Exception) {
                    Log.w(TAG, "morning_sync backfill failed: ${e.localizedMessage}")
                }
            }
        }
        message.notification?.let { showNotification(it.title, it.body, kind, message.data["date"]) }
    }

    private fun showNotification(title: String?, body: String?, kind: String?, date: String?) {
        if (body == null || !NotificationManagerCompat.from(this).areNotificationsEnabled()) return
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "알림", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("kind", kind).putExtra("date", date),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        manager.notify(1, NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title).setContentText(body)
            .setContentIntent(open).setAutoCancel(true).build())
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
        private const val CHANNEL = "strive_default"
    }
}
