package com.sitng13.strivesync.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.DirectionsRun
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.NightsStay
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbTwilight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.session.PlayerGpsService
import com.sitng13.strivesync.session.SessionPeriod
import com.sitng13.strivesync.stats.GpsPeriod
import com.sitng13.strivesync.stats.PlayerStats
import com.sitng13.strivesync.stats.SessionTime
import kotlinx.coroutines.launch

/**
 * "오늘" 카드에서 여는 입력 화면 — iOS SessionInputView 와 같은 동작.
 * 오전/오후/야간 + RPE 1~10 + 특이사항. 센터 회원과 개인 선수는 그 시간대 GPS 가 없을 때 훈련 시간도 넣는다.
 */
enum class ConditionMode(val label: String) {
    WELLNESS("🌅 아침 컨디션"),
    SESSION("🏃 운동 후"),
}

@Composable
fun SessionInputScreen(app: StriveSyncApp, start: ConditionMode, onClose: () -> Unit, loadStats: suspend () -> PlayerStats = { app.stats.fetch() }) {
    var mode by remember { mutableStateOf(start) }

    // 세션
    var period by remember { mutableStateOf<SessionPeriod?>(null) }
    var rpe by remember { mutableStateOf(0) }
    var note by remember { mutableStateOf("") }
    var durationMin by remember { mutableStateOf<Int?>(null) }   // null = 미선택
    var myTeam by remember { mutableStateOf<String?>(null) }
    var todayGps by remember { mutableStateOf<List<GpsPeriod>?>(null) }
    var statsTick by remember { mutableStateOf(0) }

    // 웰니스 — 화면은 WellnessForm.kt
    val wellness = remember { WellnessFormState() }

    var isSubmitting by remember { mutableStateOf(false) }
    var submitResult by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }

    // GPS 섹션
    var gpsOpen by remember { mutableStateOf(false) }
    var gpsMode by remember { mutableStateOf(GpsInputMode.MANUAL) }
    var gpsDur by remember { mutableStateOf("") }
    var gpsTd by remember { mutableStateOf("") }
    var gpsHsr by remember { mutableStateOf("") }
    var gpsSprint by remember { mutableStateOf("") }
    var gpsAcc by remember { mutableStateOf("") }
    var gpsDec by remember { mutableStateOf("") }
    var gpsMaxV by remember { mutableStateOf("") }
    var gpsImageUri by remember { mutableStateOf<Uri?>(null) }
    var gpsUploading by remember { mutableStateOf(false) }
    var gpsResult by remember { mutableStateOf<String?>(null) }

    val pickImage = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) gpsImageUri = uri
    }

    val scope = rememberCoroutineScope()
    val busy = isSubmitting || gpsUploading
    androidx.activity.compose.BackHandler { if (!busy) onClose() }

    // 세션 입력을 열 때와 GPS 를 저장한 뒤에 다시 읽는다. 실패하면 개인 선수에게는 묻지 않는다 (RPE 저장을 막지 않게)
    LaunchedEffect(mode, statsTick) {
        if (mode != ConditionMode.SESSION) return@LaunchedEffect
        val s = try { loadStats() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { null }
        todayGps = s?.today?.gps_sessions
        s?.player?.team_id?.let { myTeam = it }
    }
    val askDuration = SessionTime.shouldAsk(myTeam, Config.isCenter, todayGps, period?.raw)

    val canSubmit = period != null && rpe > 0 && (!askDuration || durationMin != null) && !isSubmitting

    ScreenColumn("입력", 20.dp, onBack = { if (!busy) onClose() }) {
        // 상단 토글
        TabRow(selectedTabIndex = mode.ordinal, containerColor = Color.Transparent, contentColor = appColors.link) {
            ConditionMode.values().forEach { m ->
                Tab(
                    selected = mode == m,
                    onClick = { mode = m; submitResult = null },
                    text = { Text(m.label, fontSize = 13.sp) }
                )
            }
        }

        if (mode == ConditionMode.WELLNESS) {
            WellnessForm(app, wellness, onSaved = onClose)
            return@ScreenColumn   // 세션 UI 는 안 그림
        }

        // ① 세션 시간대
        SectionCard(title = "세션 시간대") {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PeriodButton(
                    p = SessionPeriod.MORNING,
                    icon = Icons.Filled.WbSunny,
                    isSelected = period == SessionPeriod.MORNING,
                    onClick = { period = SessionPeriod.MORNING },
                    modifier = Modifier.weight(1f)
                )
                PeriodButton(
                    p = SessionPeriod.AFTERNOON,
                    icon = Icons.Filled.WbTwilight,
                    isSelected = period == SessionPeriod.AFTERNOON,
                    onClick = { period = SessionPeriod.AFTERNOON },
                    modifier = Modifier.weight(1f)
                )
                PeriodButton(
                    p = SessionPeriod.EVENING,
                    icon = Icons.Filled.NightsStay,
                    isSelected = period == SessionPeriod.EVENING,
                    onClick = { period = SessionPeriod.EVENING },
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // ② 운동 강도
        SectionCard(title = "운동 강도 (1-10)") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (1..5).forEach { n ->
                        RpeButton(n = n, selected = rpe == n, onClick = { rpe = n }, modifier = Modifier.weight(1f))
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (6..10).forEach { n ->
                        RpeButton(n = n, selected = rpe == n, onClick = { rpe = n }, modifier = Modifier.weight(1f))
                    }
                }
                if (rpe > 0) {
                    Text(
                        rpeDescription(rpe),
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        // ③ 훈련 시간 (센터 회원·개인 선수, GPS 없을 때)
        if (askDuration) DurationCard(durationMin) { durationMin = it }

        // ④ 특이사항
        SectionCard(title = "특이사항 (선택)") {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                placeholder = { Text("통증 및 특이사항을 입력하세요") },
                modifier = Modifier.fillMaxWidth().typing(),
                minLines = 3,
                maxLines = 6
            )
        }

        // ⑤ GPS 데이터 (선택)
        GpsSection(
            open = gpsOpen,
            onToggle = { gpsOpen = !gpsOpen },
            mode = gpsMode,
            onModeChange = { gpsMode = it },
            dur = gpsDur, onDurChange = { gpsDur = it },
            td = gpsTd, onTdChange = { gpsTd = it },
            hsr = gpsHsr, onHsrChange = { gpsHsr = it },
            sprint = gpsSprint, onSprintChange = { gpsSprint = it },
            acc = gpsAcc, onAccChange = { gpsAcc = it },
            dec = gpsDec, onDecChange = { gpsDec = it },
            maxV = gpsMaxV, onMaxVChange = { gpsMaxV = it },
            imageUri = gpsImageUri,
            onPickImage = { pickImage.launch("image/*") },
            onClearImage = { gpsImageUri = null },
            uploading = gpsUploading,
            result = gpsResult,
            canSubmitGps = !gpsUploading && (
                (gpsMode == GpsInputMode.MANUAL &&
                    (gpsDur.isNotBlank() || gpsTd.isNotBlank() || gpsHsr.isNotBlank() || gpsSprint.isNotBlank()
                     || gpsAcc.isNotBlank() || gpsDec.isNotBlank() || gpsMaxV.isNotBlank()))
                || (gpsMode == GpsInputMode.IMAGE && gpsImageUri != null)
            ),
            onSubmitGps = {
                scope.launch {
                    val p = period ?: run {
                        gpsResult = "⚠ 세션 시간대를 먼저 선택하세요"
                        return@launch
                    }
                    gpsUploading = true
                    gpsResult = null
                    val metrics = PlayerGpsService.Metrics(
                        td_m = gpsTd.toDoubleOrNull(),
                        hsr_m = gpsHsr.toDoubleOrNull(),
                        sprint_m = gpsSprint.toDoubleOrNull(),
                        acc_count = gpsAcc.toIntOrNull(),
                        dec_count = gpsDec.toIntOrNull(),
                        max_v_kph = gpsMaxV.toDoubleOrNull(),
                        duration_min = gpsDur.toDoubleOrNull(),
                    )
                    try {
                        val resp = if (gpsMode == GpsInputMode.IMAGE && gpsImageUri != null) {
                            app.playerGps.submitImage(p, gpsImageUri!!, metrics)
                        } else {
                            app.playerGps.submitMetrics(p, metrics)
                        }
                        if (resp.ok) {
                            gpsResult = if (gpsMode == GpsInputMode.IMAGE)
                                "✓ 이미지 + 수치 저장됨 (코치 확인 후 반영)"
                            else "✓ GPS 수치 저장됨"
                            gpsDur = ""; gpsTd = ""; gpsHsr = ""; gpsSprint = ""
                            gpsAcc = ""; gpsDec = ""; gpsMaxV = ""
                            gpsImageUri = null
                            statsTick++   // GPS 에 시간이 있으면 훈련 시간을 더 묻지 않는다
                        } else {
                            gpsResult = "❌ ${UserText.clean(resp.message, UserText.SAVE)}"
                        }
                    } catch (e: Exception) {
                        gpsResult = "❌ ${UserText.SAVE}"
                    } finally {
                        gpsUploading = false
                    }
                }
            },
        )

        // 저장 버튼
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(
                onClick = {
                    scope.launch {
                        val p = period ?: return@launch
                        isSubmitting = true
                        submitResult = null
                        try {
                            val resp = app.sessionInput.submit(p, rpe, note.ifBlank { null }, if (askDuration) durationMin else null)
                            if (resp.ok) {
                                submitResult = "✓ 저장됨"
                                showSuccess = true
                            } else {
                                submitResult = "❌ ${UserText.clean(resp.message, UserText.SAVE)}"
                            }
                        } catch (e: Exception) {
                            submitResult = "❌ ${UserText.SAVE}"
                        } finally {
                            isSubmitting = false
                        }
                    }
                },
                enabled = canSubmit,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("저장 중…")
                } else {
                    Icon(Icons.Filled.Check, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("저장", fontWeight = FontWeight.Bold)
                }
            }
            if (askDuration && rpe > 0 && durationMin == null) {
                Text("훈련 시간을 선택해 주세요.", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            submitResult?.let {
                if (!showSuccess) {
                    Text(
                        it, fontSize = 11.sp,
                        color = if (it.startsWith("✓")) appColors.good else MaterialTheme.colorScheme.error
                    )
                }
            }
        }

        Spacer(Modifier.height(20.dp))
    }

    if (showSuccess) {
        AlertDialog(
            onDismissRequest = onClose,
            title = { Text("저장 완료") },
            text = { Text("운동 후 기록이 저장됐어요.") },
            confirmButton = {
                LinkButton(onClick = onClose) { Text("확인") }
            }
        )
    }
}

@Composable
internal fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(appColors.card)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }
}

@Composable
private fun DurationCard(value: Int?, onChange: (Int) -> Unit) {
    SectionCard(title = "훈련 시간 (준비운동 포함)") {
        SessionTime.presets.chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { m ->
                    DurationButton("${m}분", selected = value == m, modifier = Modifier.weight(1f)) { onChange(m) }
                }
            }
        }
        if (value != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                DurationButton("−5분", enabled = value - 5 in SessionTime.range, modifier = Modifier.width(84.dp)) { onChange(value - 5) }
                Text(
                    "${value}분", fontSize = 20.sp, fontWeight = FontWeight.Bold,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.weight(1f)
                )
                DurationButton("+5분", enabled = value + 5 in SessionTime.range, modifier = Modifier.width(84.dp)) { onChange(value + 5) }
            }
        }
        Text("GPS를 올리면 GPS에 기록된 시간을 써요.", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun DurationButton(label: String, selected: Boolean = false, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val fg = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) MaterialTheme.colorScheme.primary else appColors.input)
            .clickable(enabled = enabled) { onClick() }
            .heightIn(min = 44.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(label, fontWeight = FontWeight.SemiBold, color = if (enabled) fg else fg.copy(alpha = 0.35f))
    }
}

@Composable
private fun PeriodButton(
    p: SessionPeriod,
    icon: ImageVector,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bg = if (isSelected) MaterialTheme.colorScheme.primary else appColors.input
    val fg = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(26.dp))
        Text(p.label, color = fg, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RpeButton(
    n: Int,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val color = rpeColor(n)
    val bg = if (selected) color else color.copy(alpha = 0.15f)
    val fg = if (selected) Color.Black else MaterialTheme.colorScheme.onSurface   // 색 위의 글자는 검정·기본색만
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(vertical = 14.dp),
        contentAlignment = Alignment.Center
    ) {
        Text("$n", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = fg)
    }
}

private fun rpeColor(n: Int): Color = when (n) {
    in 1..3 -> Color(0xFF22C55E)
    in 4..6 -> Color(0xFF14B8A6)
    in 7..8 -> Color(0xFFF97316)
    else -> Color(0xFFEF4444)
}

private fun rpeDescription(n: Int): String = when (n) {
    in 1..3 -> "회복·저강도"
    in 4..6 -> "중강도 — 대화 가능"
    in 7..8 -> "고강도 — 대화 어려움"
    in 9..10 -> "최대 노력 — 지속 불가"
    else -> ""
}

// ───────────────── GPS 섹션 ─────────────────

enum class GpsInputMode(val label: String) {
    MANUAL("수치 입력"),
    IMAGE("이미지 업로드"),
}

@Composable
private fun GpsSection(
    open: Boolean,
    onToggle: () -> Unit,
    mode: GpsInputMode,
    onModeChange: (GpsInputMode) -> Unit,
    dur: String, onDurChange: (String) -> Unit,
    td: String, onTdChange: (String) -> Unit,
    hsr: String, onHsrChange: (String) -> Unit,
    sprint: String, onSprintChange: (String) -> Unit,
    acc: String, onAccChange: (String) -> Unit,
    dec: String, onDecChange: (String) -> Unit,
    maxV: String, onMaxVChange: (String) -> Unit,
    imageUri: Uri?,
    onPickImage: () -> Unit,
    onClearImage: () -> Unit,
    uploading: Boolean,
    result: String?,
    canSubmitGps: Boolean,
    onSubmitGps: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(appColors.card)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Filled.DirectionsRun, contentDescription = null, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text("GPS 데이터 (선택)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Icon(if (open) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = null)
        }

        if (open) {
            Column(
                modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                // 세그먼트 버튼
                TabRow(selectedTabIndex = mode.ordinal, containerColor = Color.Transparent, contentColor = appColors.link) {
                    GpsInputMode.values().forEach { m ->
                        Tab(
                            selected = mode == m,
                            onClick = { onModeChange(m) },
                            text = { Text(m.label, fontSize = 12.sp) }
                        )
                    }
                }

                if (mode == GpsInputMode.MANUAL) {
                    GpsMetricRow("시간", "분", dur,    onDurChange,    KeyboardType.Decimal)
                    GpsMetricRow("총 거리", "m", td,     onTdChange,     KeyboardType.Decimal)
                    GpsMetricRow("고속 주행", "m", hsr,    onHsrChange,    KeyboardType.Decimal)
                    GpsMetricRow("스프린트", "m", sprint, onSprintChange, KeyboardType.Decimal)
                    GpsMetricRow("가속", "회", acc,    onAccChange,    KeyboardType.Number)
                    GpsMetricRow("감속", "회", dec,    onDecChange,    KeyboardType.Number)
                    GpsMetricRow("최고 속도", "km/h", maxV,   onMaxVChange,   KeyboardType.Decimal)
                } else {
                    if (imageUri != null) {
                        AsyncImage(
                            model = imageUri,
                            contentDescription = null,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 220.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(appColors.input)
                        )
                        Row {
                            LinkButton(onClick = onClearImage) { Text("이미지 제거", fontSize = 12.sp) }
                            Spacer(Modifier.weight(1f))
                            LinkButton(onClick = onPickImage) {
                                Icon(Icons.Filled.PhotoLibrary, null, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(4.dp))
                                Text("다시 선택", fontSize = 12.sp)
                            }
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 140.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
                                .clickable { onPickImage() }
                                .padding(16.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Filled.PhotoLibrary, null, modifier = Modifier.size(36.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text("GPS 결과 스크린샷 선택", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text("Catapult / Playertek / Apex 등", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }

                Button(
                    onClick = onSubmitGps,
                    enabled = canSubmitGps,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    if (uploading) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("업로드 중…")
                    } else {
                        Text("GPS 저장", fontWeight = FontWeight.Bold)
                    }
                }

                result?.let {
                    Text(
                        it, fontSize = 11.sp,
                        color = if (it.startsWith("✓")) appColors.good else MaterialTheme.colorScheme.error
                    )
                }
            }
        }
    }
}

@Composable
private fun GpsMetricRow(
    label: String, unit: String, value: String, onChange: (String) -> Unit, keyboard: KeyboardType,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.widthIn(min = 72.dp))
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            singleLine = true,
            modifier = Modifier.weight(1f).typing()
        )
        Spacer(Modifier.width(8.dp))
        Text(unit, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(40.dp))
    }
}
