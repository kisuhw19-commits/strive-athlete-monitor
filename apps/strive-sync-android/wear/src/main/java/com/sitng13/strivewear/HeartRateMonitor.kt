package com.sitng13.strivewear

import android.content.Context
import androidx.health.services.client.HealthServices
import androidx.health.services.client.MeasureCallback
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.DeltaDataType
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow

/**
 * Wear OS Health Services — 심박 실시간 샘플링 (durationSec 초간).
 * MeasureClient 로 ad-hoc 측정.
 */
class HeartRateMonitor(context: Context) {

    private val healthClient = HealthServices.getClient(context)
    private val measureClient = healthClient.measureClient

    fun measure(durationSec: Int): Flow<Int> = callbackFlow {
        val callback = object : MeasureCallback {
            override fun onAvailabilityChanged(
                dataType: DeltaDataType<*, *>,
                availability: Availability
            ) { /* no-op */ }

            override fun onDataReceived(data: DataPointContainer) {
                val samples = data.getData(DataType.HEART_RATE_BPM)
                if (samples.isNotEmpty()) {
                    val latest = samples.last().value.toInt()
                    if (latest in 30..220) trySend(latest)
                }
            }
        }

        measureClient.registerMeasureCallback(DataType.HEART_RATE_BPM, callback)

        try {
            delay(durationSec * 1000L)
        } finally {
            runCatching {
                measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)
            }
        }
        close()
        awaitClose {
            runCatching {
                measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)
            }
        }
    }
}
