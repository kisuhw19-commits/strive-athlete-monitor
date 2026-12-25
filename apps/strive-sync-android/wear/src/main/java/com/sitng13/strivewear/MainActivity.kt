package com.sitng13.strivewear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.*
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private lateinit var hrMonitor: HeartRateMonitor
    private lateinit var phoneSender: PhoneSender

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* 결과는 Compose 에서 state 로 체크 */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        hrMonitor = HeartRateMonitor(this)
        phoneSender = PhoneSender(this)
        setContent { WearApp() }
    }

    @Composable
    fun WearApp() {
        var isMeasuring by remember { mutableStateOf(false) }
        var currentBpm by remember { mutableStateOf<Int?>(null) }
        var avgBpm by remember { mutableStateOf<Int?>(null) }
        var maxBpm by remember { mutableStateOf<Int?>(null) }
        var sendStatus by remember { mutableStateOf<String?>(null) }
        val scope = rememberCoroutineScope()
        val samples = remember { mutableStateListOf<Int>() }

        val listState = rememberScalingLazyListState()

        MaterialTheme {
            Scaffold(
                timeText = { TimeText() },
                vignette = { Vignette(vignettePosition = VignettePosition.TopAndBottom) },
                positionIndicator = { PositionIndicator(scalingLazyListState = listState) }
            ) {
                ScalingLazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    item {
                        Text(
                            "SH PERFORMANCE LAB", fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            color = Color(0xFF3B82F6)
                        )
                    }
                    item { Spacer(Modifier.height(4.dp)) }
                    item {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("♥", fontSize = 22.sp, color = Color(0xFFEC4899))
                            Spacer(Modifier.width(6.dp))
                            Text(
                                currentBpm?.let { "$it" } ?: "--",
                                fontSize = 32.sp, fontWeight = FontWeight.Bold
                            )
                            Text(" bpm", fontSize = 12.sp, color = Color.Gray)
                        }
                    }
                    item {
                        Text(
                            if (isMeasuring) "측정 중…" else "탭하여 시작",
                            fontSize = 11.sp,
                            color = Color.Gray
                        )
                    }
                    item { Spacer(Modifier.height(4.dp)) }
                    item {
                        if (!isMeasuring) {
                            Button(
                                onClick = {
                                    val hasPerm = ContextCompat.checkSelfPermission(
                                        this@MainActivity,
                                        Manifest.permission.BODY_SENSORS
                                    ) == PackageManager.PERMISSION_GRANTED
                                    if (!hasPerm) {
                                        permissionLauncher.launch(Manifest.permission.BODY_SENSORS)
                                        return@Button
                                    }
                                    samples.clear()
                                    currentBpm = null
                                    avgBpm = null
                                    maxBpm = null
                                    sendStatus = null
                                    isMeasuring = true
                                    scope.launch {
                                        val samplesJob = launch {
                                            hrMonitor.measure(durationSec = 60).collectLatest { bpm ->
                                                currentBpm = bpm
                                                samples.add(bpm)
                                            }
                                        }
                                        samplesJob.join()
                                        isMeasuring = false
                                        if (samples.isNotEmpty()) {
                                            avgBpm = samples.average().toInt()
                                            maxBpm = samples.max()
                                            // 폰으로 전송
                                            val ok = phoneSender.sendHrSummary(
                                                avg = avgBpm ?: 0,
                                                max = maxBpm ?: 0,
                                                sampleCount = samples.size,
                                            )
                                            sendStatus = if (ok) "✓ 폰으로 전송됨" else "⚠ 폰 미연결 (로컬 저장)"
                                        } else {
                                            sendStatus = "측정값 없음"
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("측정 시작 (60s)")
                            }
                        } else {
                            Chip(
                                label = { Text("측정 중…") },
                                onClick = { },
                                enabled = false,
                                modifier = Modifier.fillMaxWidth()
                            )
                        }
                    }
                    if (avgBpm != null) {
                        item { Spacer(Modifier.height(4.dp)) }
                        item {
                            Text(
                                "평균 $avgBpm · 최대 $maxBpm · ${samples.size}샘플",
                                fontSize = 10.sp, color = Color.Gray
                            )
                        }
                    }
                    sendStatus?.let { s ->
                        item { Spacer(Modifier.height(2.dp)) }
                        item {
                            Text(
                                s, fontSize = 10.sp,
                                color = if (s.startsWith("✓")) Color(0xFF22C55E) else Color(0xFFF59E0B)
                            )
                        }
                    }
                }
            }
        }
    }
}
