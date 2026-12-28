package com.sitng13.strivesync.ui

import android.widget.NumberPicker
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.UnfoldMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.health.connect.client.PermissionController
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.session.WellnessInput
import com.sitng13.strivesync.sync.AutoSync
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** 7.5 → "7시간 30분" */
fun formatSleep(hours: Double): String {
    val total = (hours * 60).roundToInt()
    val h = total / 60
    val m = total % 60
    return when {
        m == 0 -> "${h}시간"
        h == 0 -> "${m}분"
        else -> "${h}시간 ${m}분"
    }
}

/** 입력 중인 값. 세션 입력으로 잠깐 바꿔도 남아 있게 화면 밖에서 들고 있는다 */
class WellnessFormState {
    var fatigue by mutableStateOf(0)
    var soreness by mutableStateOf(0)
    var pain by mutableStateOf<Boolean?>(null)       // null = 미선택
    var painAreas by mutableStateOf(emptySet<String>())
    var painDetail by mutableStateOf("")
    var sleep by mutableStateOf<Double?>(null)       // 직접 고른 경우에만 저장한다
    var showMore by mutableStateOf(false)
    var weight by mutableStateOf("")
    var note by mutableStateOf("")

    val painAnswered: Boolean
        get() = pain == false || (pain == true && painAreas.isNotEmpty() && painDetail.isNotBlank())
    val complete: Boolean get() = fatigue > 0 && soreness > 0 && painAnswered

    fun clear() {
        fatigue = 0; soreness = 0; pain = null; painAreas = emptySet(); painDetail = ""
        sleep = null; showMore = false; weight = ""; note = ""
    }
}

private val ORANGE = Color(0xFFF97316)
private val RED = Color(0xFFEF4444)
private val GREEN = Color(0xFF22C55E)

/** 아침 웰니스: 피로도·근육통·통증 3문항. 수면은 기기 기록이 없을 때만 묻는다 — iOS wellnessForm 과 동일. */
@Composable
fun WellnessForm(app: StriveSyncApp, s: WellnessFormState, onSaved: () -> Unit = {}) {
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val sync by app.autoSync.state.collectAsState()
    var deviceSleep by remember { mutableStateOf<Double?>(null) }
    var pickSleep by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var saved by remember { mutableStateOf(false) }

    // 오늘 기기 수면이 서버에 있는지 확인 (WHOOP 은 서버가 수집하므로 앱만으로는 알 수 없다)
    suspend fun refreshDeviceSleep() {
        deviceSleep = try { app.stats.fetch().today?.displaySleep }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { null }   // 실패하면 비운다 — 날짜가 바뀌었을 때 어제 값이 남지 않게
    }
    OnResume { scope.launch { refreshDeviceSleep() } }
    LaunchedEffect(sync) { if (sync == AutoSync.State.SENT) refreshDeviceSleep() }

    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        WatchStatus(app, sync)
        Pills("피로도 (1 가벼움 → 10 매우 피곤)", s.fatigue, ORANGE) { s.fatigue = it }
        Pills("근육통 (1 없음 → 10 심함)", s.soreness, RED) { s.soreness = it }
        PainCard(s)

        val device = deviceSleep
        if (device != null) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp)) {
                Text("⌚ 어젯밤 수면 (기기 기록)", fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                Text(formatSleep(device), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
        } else {
            SectionCard("어젯밤 실제로 잔 시간은? (선택)") {
                LineButton(onClick = { focus.clearFocus(); pickSleep = true }, modifier = Modifier.fillMaxWidth()) {
                    Text(s.sleep?.let(::formatSleep) ?: "수면 시간 선택", modifier = Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                    Icon(Icons.Filled.UnfoldMore, contentDescription = null)
                }
            }
        }

        MoreCard(s)

        Button(
            onClick = {
                focus.clearFocus()
                scope.launch {
                    saving = true; error = null
                    try {
                        val resp = app.wellness.submit(
                            WellnessInput(
                                sleepHours = if (deviceSleep == null) s.sleep else null,
                                fatigue = s.fatigue, soreness = s.soreness,
                                weightKg = s.weight.replace(',', '.').toDoubleOrNull()?.takeIf { it > 20 },
                                note = s.note.ifBlank { null },
                                pain = s.pain,
                                painAreas = if (s.pain == true) WellnessInput.PAIN_AREAS.filter { it in s.painAreas } else emptyList(),
                                painDetail = if (s.pain == true) s.painDetail.trim() else null
                            )
                        )
                        if (resp.ok) {
                            saved = true
                            // 앱을 연 뒤에 워치 수면이 도착했을 수 있어 한 번 더 보낸다
                            scope.launch { app.autoSync.run(force = true) }
                        } else {
                            error = "❌ ${UserText.clean(resp.message, UserText.SAVE)}"
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = "❌ ${UserText.SAVE}"
                    } finally { saving = false }
                }
            },
            enabled = s.complete && !saving,
            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
        ) { Text(if (saving) "저장 중…" else "✓ 컨디션 저장", fontWeight = FontWeight.Bold) }

        if (!s.complete) Text(
            when {
                s.fatigue == 0 || s.soreness == 0 -> "피로도와 근육통을 선택해 주세요."
                s.pain == true -> "아픈 부위와 증상을 입력하면 저장할 수 있어요."
                else -> "통증 여부를 선택하면 저장할 수 있어요."
            },
            fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        error?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.error) }
        Spacer(Modifier.height(20.dp))
    }

    if (pickSleep) SleepDialog(s.sleep, onPick = { s.sleep = it; pickSleep = false }, onDismiss = { pickSleep = false })
    if (saved) {
        val close = { saved = false; s.clear(); onSaved() }
        AlertDialog(
            onDismissRequest = close,
            title = { Text("저장 완료") },
            text = { Text("오늘 컨디션이 저장됐어요.") },
            confirmButton = { LinkButton(onClick = close) { Text("확인") } }
        )
    }
}

/** 워치 데이터 자동 전송 상태 한 줄 */
@Composable
private fun WatchStatus(app: StriveSyncApp, state: AutoSync.State) {
    val scope = rememberCoroutineScope()
    val launcher = rememberLauncherForActivityResult(PermissionController.createRequestPermissionResultContract()) {
        app.autoSync.markPermissionAsked()
        scope.launch { app.autoSync.run(force = true) }
    }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val line: Pair<String, Color>? = when (state) {
        AutoSync.State.NEEDS_PERMISSION -> {
            LineButton(onClick = { launcher.launch(HealthConnectService.PERMISSIONS_TO_REQUEST) }, modifier = Modifier.fillMaxWidth()) {
                Text("⌚ 워치 수면·HRV 자동 전송 켜기", fontWeight = FontWeight.SemiBold)
            }
            null
        }
        AutoSync.State.SENDING -> "워치 데이터를 보내는 중…" to muted
        AutoSync.State.SENT -> "✓ 오늘 워치 기록을 보냈어요." to appColors.good
        AutoSync.State.NO_SLEEP ->
            if (app.autoSync.hasSentSleepBefore) "오늘 워치 수면 기록이 아직 없어요. 잠시 뒤 앱을 다시 열면 보내요." to muted else null
        AutoSync.State.FAILED -> "워치 데이터를 보내지 못했어요. 앱을 다시 열면 재시도해요." to appColors.warn
        AutoSync.State.IDLE -> null
    }
    line?.let { (text, color) -> Text(text, fontSize = 12.sp, color = color) }
}

/** 통증 — "있음"일 때만 부위와 증상 입력란이 열린다 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PainCard(s: WellnessFormState) {
    SectionCard("지금 통증이 있나요?") {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Choice("없음", s.pain == false, GREEN, Modifier.weight(1f)) { s.pain = false }
            Choice("있음", s.pain == true, RED, Modifier.weight(1f)) { s.pain = true }
        }
        if (s.pain == true) {
            Text("어느 부위가 아픈가요? (여러 개 선택 가능)", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                WellnessInput.PAIN_AREAS.forEach { area ->
                    val on = area in s.painAreas
                    Choice(area, on, RED) { s.painAreas = if (on) s.painAreas - area else s.painAreas + area }
                }
            }
            Text("어떻게 아픈가요?", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            OutlinedTextField(
                value = s.painDetail, onValueChange = { s.painDetail = it },
                placeholder = { Text("예: 오른쪽, 빠르게 뛸 때 당겨요") },
                minLines = 2, maxLines = 5, modifier = Modifier.fillMaxWidth().typing()
            )
        }
    }
}

@Composable
private fun Choice(label: String, on: Boolean, color: Color, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier.clip(RoundedCornerShape(10.dp))
            .background(if (on) color else appColors.input)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center
    ) { Text(label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = if (on) Color.Black else MaterialTheme.colorScheme.onSurface) }
}

/** 체중·메모 — 필요할 때만 연다 */
@Composable
private fun MoreCard(s: WellnessFormState) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .background(appColors.card)
    ) {
        Row(
            Modifier.fillMaxWidth().clickable { s.showMore = !s.showMore }.padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("더 입력하기 (체중, 특이사항)", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Icon(if (s.showMore) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = if (s.showMore) "접기" else "펼치기")
        }
        if (s.showMore) Column(
            Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            OutlinedTextField(
                value = s.weight, onValueChange = { s.weight = it }, label = { Text("체중 (kg)") }, placeholder = { Text("예: 68.5") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                singleLine = true, modifier = Modifier.fillMaxWidth().typing()
            )
            OutlinedTextField(
                value = s.note, onValueChange = { s.note = it }, label = { Text("특이사항") }, placeholder = { Text("몸 상태에 대한 메모") },
                minLines = 2, maxLines = 5, modifier = Modifier.fillMaxWidth().typing()
            )
        }
    }
}

/** 시간 + 15분 단위 분. 확인을 눌러야 입력된다. */
@Composable
private fun SleepDialog(current: Double?, onPick: (Double?) -> Unit, onDismiss: () -> Unit) {
    val total = ((current ?: 7.0) * 60).roundToInt()
    var h by remember { mutableStateOf((total / 60).coerceIn(1, 14)) }
    var q by remember { mutableStateOf(total % 60 / 15) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("실제로 잔 시간") },
        text = {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterHorizontally)) {
                Wheel((1..14).map { "${it}시간" }, h - 1) { h = it + 1 }
                Wheel(listOf("0분", "15분", "30분", "45분"), q) { q = it }
            }
        },
        confirmButton = { LinkButton(onClick = { onPick(h + q * 0.25) }) { Text("확인") } },
        dismissButton = {
            Row {
                if (current != null) LinkButton(onClick = { onPick(null) }) { Text("지우기", color = MaterialTheme.colorScheme.error) }
                LinkButton(onClick = onDismiss) { Text("취소") }
            }
        }
    )
}

@Composable
private fun Wheel(labels: List<String>, index: Int, onChange: (Int) -> Unit) {
    AndroidView(
        factory = { ctx ->
            NumberPicker(ctx).apply {
                minValue = 0
                maxValue = labels.size - 1
                displayedValues = labels.toTypedArray()
                wrapSelectorWheel = false
                descendantFocusability = NumberPicker.FOCUS_BLOCK_DESCENDANTS
                value = index
                setOnValueChangedListener { _, _, new -> onChange(new) }
            }
        }
    )
}

@Composable
private fun Pills(title: String, value: Int, color: Color, onChange: (Int) -> Unit) {
    SectionCard(title) {
        listOf(1..5, 6..10).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEach { n ->
                    val on = value == n
                    Box(
                        Modifier.weight(1f).clip(RoundedCornerShape(10.dp))
                            .background(if (on) color else color.copy(alpha = 0.18f))
                            .clickable { onChange(n) }.heightIn(min = 46.dp),
                        contentAlignment = Alignment.Center
                    ) { Text("$n", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = if (on) Color.Black else MaterialTheme.colorScheme.onSurface) }
                }
            }
        }
    }
}
