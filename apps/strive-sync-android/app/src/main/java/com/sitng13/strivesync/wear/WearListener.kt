package com.sitng13.strivesync.wear

import android.util.Log
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject

/**
 * Wear OS 에서 보낸 심박 요약 수신 → Supabase 업로드 (후속 Sprint).
 * 현재는 로그만 — TestFlight/파일럿 때 진짜 연동.
 */
class WearListener : WearableListenerService() {
    override fun onMessageReceived(event: MessageEvent) {
        when (event.path) {
            "/hr_summary" -> {
                val raw = String(event.data, Charsets.UTF_8)
                try {
                    val json = JSONObject(raw)
                    Log.i(
                        "WearListener",
                        "HR summary: avg=${json.optInt("avg_bpm")} max=${json.optInt("max_bpm")} " +
                                "n=${json.optInt("sample_count")} at=${json.optLong("measured_at")}"
                    )
                    // TODO: Supabase 업로드 — SessionInputService 와 통합
                } catch (e: Exception) {
                    Log.w("WearListener", "parse fail: ${e.message}")
                }
            }
            else -> Log.d("WearListener", "unknown path: ${event.path}")
        }
    }
}
