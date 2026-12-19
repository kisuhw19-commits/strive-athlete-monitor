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
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.session.PlayerGpsService
import com.sitng13.strivesync.session.SessionPeriod
import com.sitng13.strivesync.session.WellnessInput
import kotlinx.coroutines.launch

/**
 * 선수 세션 입력 — iOS SessionInputView 패리티.
 * 오전/오후 + RPE 1~10 + 특이사항 3가지만.
 */
enum class ConditionMode(val label: String) {
    WELLNESS("🌅 웰니스 입력"),
    SESSION("🏃 세션 입력"),
}

@Composable
fun SessionInputScreen(app: StriveSyncApp) {
    var mode by remember { mutableStateOf(ConditionMode.WELLNESS) }

    // 세션
    var period by remember { mutableStateOf<SessionPeriod?>(null) }
    var rpe by remember { mutableStateOf(0) }
    var note by remember { mutableStateOf("") }

    // 웰니스
    var wSleep by remember { mutableStateOf(7.5f) }
    var wFatigue by remember { mutableStateOf(0) }
    var wSoreness by remember { mutableStateOf(0) }
    var wStress by remember { mutableStateOf(0) }
    var wMood by remember { mutableStateOf(0) }
    var wWeight by remember { mutableStateOf("") }
    var wNote by remember { mutableStateOf("") }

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

    val canSubmit = period != null && rpe > 0 && !isSubmitting

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        Text("컨디션 입력", fontSize = 22.sp, fontWeight = FontWeight.Bold)

        // 상단 토글
        TabRow(selectedTabIndex = mode.ordinal) {
            ConditionMode.values().forEach { m ->
                Tab(
                    selected = mode == m,
                    onClick = { mode = m; submitResult = null },
                    text = { Text(m.label, fontSize = 13.sp) }
                )
            }
        }

        if (mode == ConditionMode.WELLNESS) {
            WellnessForm(
                sleep = wSleep, onSleepChange = { wSleep = it },
                fatigue = wFatigue, onFatigueChange = { wFatigue = it },
                soreness = wSoreness, onSorenessChange = { wSoreness = it },
                stress = wStress, onStressChange = { wStress = it },
                mood = wMood, onMoodChange = { wMood = it },
                weight = wWeight, onWeightChange = { wWeight = it },
                note = wNote, onNoteChange = { wNote = it },
                canSubmit = (wFatigue > 0 || wSoreness > 0 || wStress > 0 || wMood > 0) && !isSubmitting,
                isSubmitting = isSubmitting,
                onSubmit = {
                    scope.launch {
                        isSubmitting = true; submitResult = null
                        try {
                            val input = WellnessInput(
                                sleepHours = wSleep.toDouble(),
                                fatigue    = wFatigue.takeIf { it > 0 },
                                soreness   = wSoreness.takeIf { it > 0 },
                                stress     = wStress.takeIf { it > 0 },
                                mood       = wMood.takeIf { it > 0 },
                                weightKg   = wWeight.toDoubleOrNull()?.takeIf { it > 20 },
                                note       = wNote.ifBlank { null },
                            )
                            val resp = app.wellness.submit(input)
                            if (resp.ok) {
                                submitResult = "✓ 저장됨"; showSuccess = true
                            } else {
                                submitResult = "❌ ${resp.error ?: "실패"}: ${resp.message ?: ""}"
                            }
                        } catch (e: Exception) {
                            submitResult = "❌ ${e.localizedMessage}"
                        } finally { isSubmitting = false }
                    }
                },
            )
            submitResult?.let {
                if (!showSuccess) Text(
                    it, fontSize = 11.sp,
                    color = if (it.startsWith("✓")) Color(0xFF22C55E) else MaterialTheme.colorScheme.error
                )
            }
            return@Column   // 세션 UI 는 안 그림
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

        // ③ 특이사항
        SectionCard(title = "특이사항 (선택)") {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                placeholder = { Text("통증 및 특이사항을 입력하세요") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3,
                maxLines = 6
            )
        }

        // ④ GPS 데이터 (선택)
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
                        gpsResult = "⚠ 먼저 오전/오후를 선택하세요"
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
                        } else {
                            gpsResult = "❌ ${resp.error ?: "실패"}: ${resp.message ?: ""}"
                        }
                    } catch (e: Exception) {
                        gpsResult = "❌ ${e.localizedMessage}"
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
                            val resp = app.sessionInput.submit(p, rpe, note.ifBlank { null })
                            if (resp.ok) {
                                submitResult = "✓ 저장됨"
                                showSuccess = true
                            } else {
                                submitResult = "❌ ${resp.error ?: "실패"}: ${resp.message ?: ""}"
                            }
                        } catch (e: Exception) {
                            submitResult = "❌ ${e.localizedMessage}"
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
            submitResult?.let {
                if (!showSuccess) {
                    Text(
                        it, fontSize = 11.sp,
                        color = if (it.startsWith("✓")) Color(0xFF22C55E) else MaterialTheme.colorScheme.error
                    )
                }
            }
        }

        Spacer(Modifier.height(20.dp))
    }

    if (showSuccess) {
        AlertDialog(
            onDismissRequest = { showSuccess = false },
            title = { Text("저장 완료") },
            text = { Text(if (mode == ConditionMode.WELLNESS) "오늘 웰니스가 저장됐어요." else "오늘 세션이 저장됐어요.") },
            confirmButton = {
                TextButton(onClick = {
                    showSuccess = false
                    if (mode == ConditionMode.WELLNESS) {
                        wFatigue = 0; wSoreness = 0; wStress = 0; wMood = 0
                        wWeight = ""; wNote = ""
                    } else {
                        rpe = 0; note = ""; period = null
                    }
                }) { Text("확인") }
            }
        )
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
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
    val bg = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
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
    val fg = if (selected) Color.White else color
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
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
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
                TabRow(selectedTabIndex = mode.ordinal) {
                    GpsInputMode.values().forEach { m ->
                        Tab(
                            selected = mode == m,
                            onClick = { onModeChange(m) },
                            text = { Text(m.label, fontSize = 12.sp) }
                        )
                    }
                }

                if (mode == GpsInputMode.MANUAL) {
                    GpsMetricRow("Duration","분",    dur,    onDurChange,    KeyboardType.Decimal)
                    GpsMetricRow("TD",     "m",    td,     onTdChange,     KeyboardType.Decimal)
                    GpsMetricRow("HSR",    "m",    hsr,    onHsrChange,    KeyboardType.Decimal)
                    GpsMetricRow("Sprint", "m",    sprint, onSprintChange, KeyboardType.Decimal)
                    GpsMetricRow("ACC",    "회",   acc,    onAccChange,    KeyboardType.Number)
                    GpsMetricRow("DEC",    "회",   dec,    onDecChange,    KeyboardType.Number)
                    GpsMetricRow("Max.V",  "km/h", maxV,   onMaxVChange,   KeyboardType.Decimal)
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
                                .background(MaterialTheme.colorScheme.surface)
                        )
                        Row {
                            TextButton(onClick = onClearImage) { Text("이미지 제거", fontSize = 12.sp) }
                            Spacer(Modifier.weight(1f))
                            TextButton(onClick = onPickImage) {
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
                        color = if (it.startsWith("✓")) Color(0xFF22C55E) else MaterialTheme.colorScheme.error
                    )
                }
            }
        }
    }
}

// ───────────────── 웰니스 폼 ─────────────────

@Composable
private fun WellnessForm(
    sleep: Float, onSleepChange: (Float) -> Unit,
    fatigue: Int, onFatigueChange: (Int) -> Unit,
    soreness: Int, onSorenessChange: (Int) -> Unit,
    stress: Int, onStressChange: (Int) -> Unit,
    mood: Int, onMoodChange: (Int) -> Unit,
    weight: String, onWeightChange: (String) -> Unit,
    note: String, onNoteChange: (String) -> Unit,
    canSubmit: Boolean,
    isSubmitting: Boolean,
    onSubmit: () -> Unit,
) {
    SectionCard(title = "수면 시간 (어제 밤)") {
        Column {
            Text("%.1f h".format(sleep), fontSize = 20.sp, fontWeight = FontWeight.Bold)
            Slider(value = sleep, onValueChange = onSleepChange, valueRange = 3f..12f, steps = 17)
        }
    }
    WellnessPills("피로도 (1 가벼움 → 10 매우 피곤)", fatigue, onFatigueChange, Color(0xFFF97316))
    WellnessPills("근육통 (1 없음 → 10 심함)",        soreness, onSorenessChange, Color(0xFFEF4444))
    WellnessPills("스트레스 (1 낮음 → 10 매우 높음)",  stress, onStressChange, Color(0xFFA855F7))
    WellnessPills("기분 (1 매우 나쁨 → 10 매우 좋음)", mood, onMoodChange, Color(0xFF22C55E))

    SectionCard(title = "체중 (선택 · kg)") {
        OutlinedTextField(
            value = weight, onValueChange = onWeightChange,
            placeholder = { Text("예: 68.5") },
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = KeyboardType.Decimal),
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
    }
    SectionCard(title = "특이사항 (선택)") {
        OutlinedTextField(
            value = note, onValueChange = onNoteChange,
            placeholder = { Text("몸 상태에 대한 메모") },
            minLines = 2, maxLines = 5,
            modifier = Modifier.fillMaxWidth()
        )
    }
    Button(
        onClick = onSubmit,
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
            Text("✓ 웰니스 저장", fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun WellnessPills(title: String, value: Int, onChange: (Int) -> Unit, color: Color) {
    SectionCard(title = title) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (1..5).forEach { n ->
                    WellnessPill(n, selected = value == n, color = color, onClick = { onChange(n) }, modifier = Modifier.weight(1f))
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                (6..10).forEach { n ->
                    WellnessPill(n, selected = value == n, color = color, onClick = { onChange(n) }, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun WellnessPill(n: Int, selected: Boolean, color: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val bg = if (selected) color else color.copy(alpha = 0.15f)
    val fg = if (selected) Color.White else color
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(vertical = 12.dp),
        contentAlignment = Alignment.Center
    ) {
        Text("$n", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = fg)
    }
}

@Composable
private fun GpsMetricRow(
    label: String, unit: String, value: String, onChange: (String) -> Unit, keyboard: KeyboardType,
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(60.dp))
        OutlinedTextField(
            value = value,
            onValueChange = onChange,
            keyboardOptions = KeyboardOptions(keyboardType = keyboard),
            singleLine = true,
            modifier = Modifier.weight(1f)
        )
        Spacer(Modifier.width(8.dp))
        Text(unit, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(40.dp))
    }
}
