package com.sitng13.strivewear

import android.content.Context
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.tasks.await
import org.json.JSONObject

/**
 * Wear OS → Phone 간 Data Layer (MessageClient) 전송.
 * Phone 측에서 WearListenerService (phone module) 가 /hr_summary path 수신.
 */
class PhoneSender(context: Context) {
    private val nodeClient = Wearable.getNodeClient(context)
    private val messageClient = Wearable.getMessageClient(context)

    private val PATH_HR_SUMMARY = "/hr_summary"

    suspend fun sendHrSummary(avg: Int, max: Int, sampleCount: Int): Boolean {
        return try {
            val nodes = nodeClient.connectedNodes.await()
            if (nodes.isEmpty()) return false

            val payload = JSONObject().apply {
                put("avg_bpm", avg)
                put("max_bpm", max)
                put("sample_count", sampleCount)
                put("measured_at", System.currentTimeMillis())
            }.toString().toByteArray(Charsets.UTF_8)

            var anyDelivered = false
            for (n in nodes) {
                try {
                    messageClient.sendMessage(n.id, PATH_HR_SUMMARY, payload).await()
                    anyDelivered = true
                } catch (_: Exception) {
                }
            }
            anyDelivered
        } catch (_: Exception) {
            false
        }
    }
}
