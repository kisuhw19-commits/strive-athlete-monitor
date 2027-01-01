package com.sitng13.strivesync.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.sync.SyncScheduler
import com.sitng13.strivesync.sync.SyncService
import kotlinx.coroutines.launch

/** 두 번 거절하면 Android 가 허용 창을 더 보여 주지 않는다. 그때 직접 켜는 방법을 알려 준다 (iPhone 도 같은 안내) */
@Composable
fun HealthHelpDialog(onOpen: () -> Unit, onClose: () -> Unit) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text("Health Connect에서 직접 켜 주세요") },
    text = { Text("아직 모두 허용되지 않았어요. 허용 창이 나오지 않으면 직접 켜야 합니다.\n\n1. 아래 Health Connect 열기를 누릅니다.\n2. 앱 권한에서 SH PERFORMANCE LAB을 누릅니다. 바로 열렸으면 넘어갑니다.\n3. 모두 허용을 켜고 이 앱으로 돌아옵니다.") },
    confirmButton = { LinkButton(onClick = onOpen) { Text("Health Connect 열기") } },
    dismissButton = { LinkButton(onClick = onClose) { Text("닫기") } }
)

@Composable
fun SyncScreen(app: StriveSyncApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val session by app.auth.session.collectAsState()
    var showPassword by remember { mutableStateOf(false) }
    if (showPassword) {
        PasswordChangeScreen(app, forced = false, onClose = { showPassword = false })
        return
    }
    var autoSyncOn by remember { mutableStateOf(app.autoSync.isEnabled) }
    var isSyncing by remember { mutableStateOf(false) }
    var lastResult by remember { mutableStateOf<String?>(null) }
    var latestHrv by remember { mutableStateOf<Double?>(null) }
    var latestRhr by remember { mutableStateOf<Double?>(null) }
    var latestSleep by remember { mutableStateOf<Double?>(null) }

    // Backfill state
    var isBackfilling by remember { mutableStateOf(false) }
    var backfillCur by remember { mutableStateOf(0) }
    var backfillTotal by remember { mutableStateOf(0) }
    var backfillLastDate by remember { mutableStateOf<String?>(null) }
    var backfillResult by remember { mutableStateOf<String?>(null) }

    val hcStatus = remember { mutableStateOf(HealthConnectService.availabilityStatus(context)) }
    var hasPerms by remember { mutableStateOf(false) }
    var healthHelp by remember { mutableStateOf(false) }

    val permContract = remember {
        PermissionController.createRequestPermissionResultContract()
    }
    val permissionLauncher = rememberLauncherForActivityResult(permContract) { granted ->
        hasPerms = granted.containsAll(HealthConnectService.PERMISSIONS)
        app.autoSync.markPermissionAsked()
        if (hasPerms) scope.launch { app.autoSync.run(force = true) } else healthHelp = true
    }
    if (healthHelp) HealthHelpDialog(onOpen = { healthHelp = false; HealthConnectService.openPermissionSettings(context) }, onClose = { healthHelp = false })
    // Health Connect 에서 켜고 돌아오면 바로 반영한다
    OnResume {
        if (!hasPerms && hcStatus.value == HealthConnectClient.SDK_AVAILABLE) scope.launch {
            hasPerms = app.health.hasAllPermissions()
            if (hasPerms) { healthHelp = false; app.autoSync.run(force = true); refreshLatest(app) { h, r, s -> latestHrv = h; latestRhr = r; latestSleep = s } }
        }
    }

    LaunchedEffect(session) {
        if (hcStatus.value == HealthConnectClient.SDK_AVAILABLE) {
            hasPerms = app.health.hasAllPermissions()
            if (hasPerms) refreshLatest(app) { h, r, s ->
                latestHrv = h; latestRhr = r; latestSleep = s
            }
        }
    }

    ScreenColumn("내 정보", 14.dp) {
        // 로그인 정보
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("로그인", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Spacer(Modifier.height(4.dp))
                Text(session?.email ?: "—", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                LineButton(onClick = { showPassword = true }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) { Text("비밀번호 변경") }
            }
        }

        // Health Connect 상태
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("Health Connect 상태", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Spacer(Modifier.height(6.dp))
                when (hcStatus.value) {
                    HealthConnectClient.SDK_UNAVAILABLE -> {
                        Text("이 기기는 Health Connect 를 지원하지 않습니다.", fontSize = 12.sp, color = MaterialTheme.colorScheme.error)
                    }
                    HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> {
                        Text("Health Connect 앱 설치 또는 업데이트가 필요합니다.", fontSize = 12.sp)
                        Spacer(Modifier.height(6.dp))
                        Button(onClick = {
                            val intent = Intent(Intent.ACTION_VIEW).apply {
                                data = Uri.parse("market://details?id=com.google.android.apps.healthdata")
                            }
                            context.startActivity(intent)
                        }) { Text("Play 스토어에서 설치") }
                    }
                    HealthConnectClient.SDK_AVAILABLE -> {
                        if (hasPerms) {
                            Text("✓ 권한 허용됨", fontSize = 12.sp, color = appColors.link)
                        } else {
                            Text("권한 필요 — HRV · 안정심박 · 수면 접근 허용", fontSize = 12.sp)
                            Spacer(Modifier.height(6.dp))
                            Button(onClick = {
                                permissionLauncher.launch(HealthConnectService.PERMISSIONS_TO_REQUEST)
                            }) { Text("권한 허용") }
                        }
                    }
                }
            }
        }

        // 최근 지표
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("최근 지표 (오늘)", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Spacer(Modifier.height(8.dp))
                MetricRow("HRV (지난밤 수면 중 평균)", latestHrv?.let { "%.1f ms".format(it) } ?: "측정 없음")
                MetricRow("안정 심박", latestRhr?.let { "%.0f bpm".format(it) } ?: "—")
                MetricRow("수면 (지난밤)", latestSleep?.let(::formatSleep) ?: "—")
                Text("HRV는 워치를 차고 3시간 이상 자야 표시됩니다.", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                LinkButton(onClick = {
                    scope.launch {
                        refreshLatest(app) { h, r, s -> latestHrv = h; latestRhr = r; latestSleep = s }
                    }
                }) { Text("🔄 다시 읽기") }
            }
        }

        // 동기화
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("매일 자동 동기화", fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.weight(1f))
                    Switch(checked = autoSyncOn, onCheckedChange = { autoSyncOn = it; app.autoSync.isEnabled = it })
                }
                Spacer(Modifier.height(10.dp))
                Button(
                    onClick = {
                        scope.launch {
                            isSyncing = true
                            try {
                                val resp = app.sync.syncNow()
                                if (resp.ok) app.autoSync.markSynced()
                                lastResult = if (resp.ok)
                                    "✓ 전송했어요 (${resp.date?.let(::monthDay) ?: "오늘"})"
                                else "❌ ${UserText.clean(resp.message, UserText.SEND)}"
                            } catch (e: Exception) {
                                lastResult = "❌ ${UserText.clean(e.message, UserText.SEND)}"
                            } finally { isSyncing = false }
                            refreshLatest(app) { h, r, s -> latestHrv = h; latestRhr = r; latestSleep = s }
                        }
                    },
                    enabled = !isSyncing && hasPerms,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (isSyncing) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(if (isSyncing) "동기화 중…" else "🔄 지금 동기화")
                }
                if (lastResult != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(lastResult ?: "", fontSize = 12.sp,
                        color = if (lastResult!!.startsWith("✓"))
                            appColors.good
                        else MaterialTheme.colorScheme.error
                    )
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    "앱을 열 때와 하루 여러 번 자동으로 전송됩니다.",
                    fontSize = 11.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        // 백필
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Text("과거 데이터 가져오기", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Spacer(Modifier.height(6.dp))
                if (isBackfilling) {
                    Text("가져오는 중… $backfillCur / $backfillTotal", fontSize = 13.sp)
                    if (backfillLastDate != null) {
                        Text("최근 처리: $backfillLastDate", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Spacer(Modifier.height(6.dp))
                    LinearProgressIndicator(
                        progress = { if (backfillTotal > 0) backfillCur.toFloat() / backfillTotal else 0f },
                        modifier = Modifier.fillMaxWidth()
                    )
                } else {
                    Text(
                        "Galaxy Watch / Fitbit 등에 저장된 과거 데이터를 날짜별로 코치에게 보냅니다.",
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        LineButton(
                            onClick = { scope.launch { runBackfill(app, 7) {
                                isBackfilling = it.isRunning; backfillCur = it.cur; backfillTotal = it.total
                                backfillLastDate = it.lastDate; backfillResult = it.result
                            } } },
                            enabled = !isBackfilling && hasPerms
                        ) { Text("최근 7일") }
                        LineButton(
                            onClick = { scope.launch { runBackfill(app, 30) {
                                isBackfilling = it.isRunning; backfillCur = it.cur; backfillTotal = it.total
                                backfillLastDate = it.lastDate; backfillResult = it.result
                            } } },
                            enabled = !isBackfilling && hasPerms
                        ) { Text("최근 30일") }
                    }
                }
                if (backfillResult != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(backfillResult ?: "", fontSize = 12.sp)
                }
            }
        }

        WhoopCard(app)

        PrivacyCard(app)

        // 로그아웃
        LogoutButton(Modifier.fillMaxWidth()) { SyncScheduler.cancel(context); app.auth.signOut() }
    }
}

/** "2026-12-03" → "12/3" */
private fun monthDay(iso: String): String = iso.split("-").mapNotNull { it.toIntOrNull() }.let { if (it.size == 3) "${it[1]}/${it[2]}" else iso }

@Composable
private fun MetricRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

private data class BackfillState(
    val isRunning: Boolean,
    val cur: Int,
    val total: Int,
    val lastDate: String?,
    val result: String?
)

private suspend fun refreshLatest(
    app: StriveSyncApp,
    onResult: (hrv: Double?, rhr: Double?, sleep: Double?) -> Unit
) {
    try {
        val r = app.health.latestReading()
        onResult(r.hrvMs, r.rhrBpm, r.sleepHours)
    } catch (_: Exception) {
        onResult(null, null, null)
    }
}

private suspend fun runBackfill(
    app: StriveSyncApp,
    days: Int,
    onState: (BackfillState) -> Unit
) {
    onState(BackfillState(true, 0, days, null, null))
    try {
        val result = app.sync.backfill(days) { p ->
            onState(BackfillState(true, p.current, p.total, p.lastDate, null))
        }
        val msg = if (result.failed == 0)
            "✓ 완료 — 저장 ${result.succeeded}건, 측정 없음 ${result.noData}건"
        else
            "⚠ 저장 ${result.succeeded}건 · 실패 ${result.failed}건. 인터넷 연결을 확인하고 다시 가져와 주세요."
        onState(BackfillState(false, result.total, result.total, null, msg))
    } catch (e: Exception) {
        onState(BackfillState(false, 0, 0, null, "❌ ${UserText.clean(e.message, UserText.LOAD)}"))
    }
}
