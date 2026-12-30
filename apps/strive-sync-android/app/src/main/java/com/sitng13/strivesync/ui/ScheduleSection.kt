package com.sitng13.strivesync.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.schedule.DayData
import com.sitng13.strivesync.schedule.ScheduleInput
import com.sitng13.strivesync.schedule.ScheduleKind
import com.sitng13.strivesync.schedule.SessionItem
import com.sitng13.strivesync.schedule.WeekData
import com.sitng13.strivesync.schedule.WeekRule
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime

private fun typeColor(type: String?): Color = when (type) {
    "match" -> colorRed; "training" -> colorMint; "recovery" -> colorBlue; "other" -> colorOrange; else -> Color.Gray
}

/** 주간 일정 (구단 월~일, 센터 일~토. schedule/WeekRule.kt). 요일을 누르면 상세와 일정 추가가 열린다. todayOnly 는 "오늘" 탭용으로 오늘 하루만 — iOS PlayerScheduleCompactSection 과 동일. */
@Composable
fun WeekScheduleSection(app: StriveSyncApp, refreshToken: Int, todayOnly: Boolean = false, openAll: () -> Unit = {}, onLoaded: (WeekData) -> Unit = {}) {
    var offset by remember { mutableStateOf(0) }
    var tick by remember { mutableStateOf(0) }
    var week by remember { mutableStateOf<WeekData?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<String?>(null) }
    var addOn by remember { mutableStateOf<LocalDate?>(null) }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant

    LaunchedEffect(offset, refreshToken, tick) {
        error = null
        try {
            val w = app.schedule.week(offset, known = week?.today)
            if (w.ok) {
                if (w.week_start != week?.week_start) selected = w.days.firstOrNull { it.date == w.today }?.date
                week = w
                onLoaded(w)
            } else { week = null; error = UserText.clean(w.error, UserText.LOAD) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            week = null; error = UserText.clean(e.message, UserText.LOAD)
        }
    }

    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .background(appColors.card).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (todayOnly) Row(verticalAlignment = Alignment.CenterVertically) {
            Text("오늘 일정", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            LinkButton(onClick = openAll) { Text("이번 주 보기", fontWeight = FontWeight.SemiBold) }
        }
        else Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { offset-- }) { Icon(Icons.Filled.ChevronLeft, contentDescription = "이전 주") }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    when {
                        offset == 0 -> "이번 주 일정"
                        offset == -1 -> "지난 주"
                        offset == 1 -> "다음 주"
                        offset < 0 -> "${-offset}주 전"
                        else -> "${offset}주 후"
                    }, fontSize = 15.sp, fontWeight = FontWeight.Bold
                )
                week?.let { Text("${short(it.week_start)} ~ ${short(it.week_end)}", fontSize = 11.sp, color = muted) }
            }
            IconButton(onClick = { offset++ }) { Icon(Icons.Filled.ChevronRight, contentDescription = "다음 주") }
        }

        val w = week
        when {
            error != null -> Row(verticalAlignment = Alignment.CenterVertically) {
                Text(error!!, fontSize = 12.sp, color = muted, modifier = Modifier.weight(1f))
                LinkButton(onClick = { tick++ }) { Text("다시 시도") }
            }
            w == null -> Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            todayOnly -> w.days.firstOrNull { it.date == w.today }?.let { DayDetail(app, it, adding = true) {} }
            else -> {
                // 한 줄에 7칸이라 휴대폰 글자를 크게 해도 여기는 1.15배까지만 키운다. 더 크면 날짜가 잘린다
                val density = LocalDensity.current
                CompositionLocalProvider(LocalDensity provides Density(density.density, density.fontScale.coerceAtMost(1.15f))) {
                    // 기타 내용이 두 줄인 날이 있어도 7칸의 높이와 날짜 줄을 맞춘다
                    Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        w.days.forEach { d ->
                            DayCard(d, d.date == w.today, d.date == selected, Modifier.weight(1f).fillMaxHeight()) {
                                selected = if (selected == d.date) null else d.date
                                addOn = null
                            }
                        }
                    }
                }
                w.days.firstOrNull { it.date == selected }?.let { d ->
                    DayDetail(app, d, adding = addOn != null) { addOn = runCatching { LocalDate.parse(d.date) }.getOrDefault(LocalDate.now()) }
                    addOn?.let { day ->
                        key(day) { AddScheduleForm(app, day, onClose = { addOn = null }, onSaved = { addOn = null; tick++ }) }
                    }
                }
            }
        }
    }
}

private fun short(iso: String?): String = if (iso != null && iso.length >= 10) iso.substring(5, 10).replace('-', '.') else ""

@Composable
private fun DayCard(d: DayData, today: Boolean, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shown = d.shown; val color = typeColor(shown.kind)
    Column(
        modifier.clip(RoundedCornerShape(8.dp))
            .background(if (selected) color.copy(alpha = 0.22f).compositeOver(appColors.input) else appColors.input)
            .border(1.5.dp, if (selected) appColors.visible(color) else Color.Transparent, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .semantics { contentDescription = "${d.dowLabel}요일 ${d.date.takeLast(2)}일${if (today) ", 오늘" else ""}, ${shown.read}"; this.selected = selected }.padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(d.dowLabel, fontSize = 12.sp, color = when (d.dow) {
            "sun" -> appColors.danger; "sat" -> appColors.info; else -> MaterialTheme.colorScheme.onSurfaceVariant
        })
        Box(
            Modifier.size(26.dp).clip(CircleShape).background(if (today) MaterialTheme.colorScheme.primary else Color.Transparent),
            contentAlignment = Alignment.Center
        ) { Text(d.date.takeLast(2), fontSize = 14.sp, lineHeight = 18.sp, fontWeight = FontWeight.Bold, color = if (today) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface) }
        // 색은 배경으로만 쓰고 글자는 기본 글자색 (대비 4.5 이상)
        when (shown.kind) {
            "none" -> Text(shown.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(vertical = 1.dp))
            "other" -> OtherLabel(shown.label, color)
            else -> Text(
                shown.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface, maxLines = 1, softWrap = false,
                modifier = Modifier.clip(RoundedCornerShape(50)).background(color.copy(alpha = 0.18f)).padding(horizontal = 5.dp, vertical = 1.dp)
            )
        }
    }
}

/** 기타 일정의 내용. 띄어쓰기에서 나눠 두 줄까지, 넘치면 글씨를 9까지 줄이고 그래도 넘치면 … */
@Composable
private fun OtherLabel(label: String, color: Color) {
    val text = WeekRule.wrapped(label)
    var size by remember(text) { mutableStateOf(12) }
    Text(
        text, fontSize = size.sp, lineHeight = (size + 3).sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface,
        textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
        onTextLayout = { l ->
            val cut = l.hasVisualOverflow || (0 until l.lineCount - 1).any { text[l.getLineEnd(it) - 1] != ' ' }
            if (cut && size > 9) size--
        },
        modifier = Modifier.padding(horizontal = 2.dp).clip(RoundedCornerShape(8.dp)).background(color.copy(alpha = 0.18f)).padding(horizontal = 3.dp, vertical = 1.dp)
    )
}

@Composable
private fun DayDetail(app: StriveSyncApp, d: DayData, adding: Boolean, onAdd: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(appColors.input).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text("${d.date.replace('-', '.')} (${d.dowLabel})", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        if (d.sessions.isEmpty()) Text(if (d.shown.kind == "none") "등록된 일정 없음" else "예정된 세션 없음 — 휴식일", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        d.sessions.forEach { SessionRow(app, it, d.date) }
        if (!adding) LineButton(onClick = onAdd, modifier = Modifier.fillMaxWidth()) { Text("+ 일정 추가") }
    }
}

@Composable
private fun SessionRow(app: StriveSyncApp, s: SessionItem, date: String) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val exercises = s.exercises.orEmpty()
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.padding(top = 5.dp).size(8.dp).clip(CircleShape).background(appColors.visible(typeColor(s.kind))))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            val name = s.title?.takeIf { it.isNotEmpty() } ?: s.opponent?.let { "vs $it" } ?: if (s.kind == "rest") "휴식" else null
            Text(
                listOfNotNull(s.timeLabel(date), name, if (s.is_individual == true) "[개별]" else null).joinToString("  "),
                fontSize = 14.sp, fontWeight = FontWeight.SemiBold
            )
            s.venue?.takeIf { it.isNotEmpty() }?.let { Text("장소: $it", fontSize = 12.sp, color = muted) }
            s.duration_min?.takeIf { it > 0 }?.let { min ->
                Text("${min.toInt()}분" + (s.planned_rpe?.let { " · 계획 RPE ${it.toInt()}" } ?: ""), fontSize = 12.sp, color = muted)
            }
            s.description?.takeIf { it.isNotEmpty() && exercises.isEmpty() }?.let { Text(it, fontSize = 14.sp) }
            s.log_paths?.takeIf { it.isNotEmpty() }?.let { TrainingLogButton(app, it, s.title?.ifEmpty { null } ?: "훈련일지") }
        }
    }
    if (exercises.isNotEmpty()) RxExerciseList(s.title ?: "보강 운동", s.player_note, exercises)
}

@Composable
private fun AddScheduleForm(app: StriveSyncApp, day: LocalDate, onClose: () -> Unit, onSaved: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var kind by remember { mutableStateOf(ScheduleKind.TRAINING) }
    var date by remember { mutableStateOf(day) }
    var time by remember { mutableStateOf<LocalTime?>(null) }
    var name by remember { mutableStateOf("") }        // 경기면 상대팀, 아니면 제목
    var location by remember { mutableStateOf("") }
    var duration by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(appColors.input).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text("일정 추가", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            ScheduleKind.entries.forEach { k ->
                FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k.label, fontSize = 12.sp) })
            }
        }
        LineButton(onClick = {
            DatePickerDialog(context, { _, y, m, d -> date = LocalDate.of(y, m + 1, d) }, date.year, date.monthValue - 1, date.dayOfMonth).show()
        }, modifier = Modifier.fillMaxWidth()) { Text("날짜: $date") }
        Row(verticalAlignment = Alignment.CenterVertically) {
            LineButton(onClick = {
                val t = time ?: LocalTime.now().withMinute(0)
                TimePickerDialog(context, { _, h, m -> time = LocalTime.of(h, m) }, t.hour, t.minute, true).show()
            }, modifier = Modifier.weight(1f)) { Text("시작: ${time?.let { "%02d:%02d".format(it.hour, it.minute) } ?: "정하지 않음"}") }
            if (time != null) LinkButton(onClick = { time = null }) { Text("지우기") }
        }
        if (kind != ScheduleKind.REST) OutlinedTextField(
            value = duration, onValueChange = { duration = it.filter(Char::isDigit).take(3) }, label = { Text("소요 시간 (분)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done), singleLine = true, modifier = Modifier.fillMaxWidth().typing()
        )
        OutlinedTextField(
            value = name, onValueChange = { name = it }, singleLine = true, modifier = Modifier.fillMaxWidth().typing(),
            label = { Text(if (kind == ScheduleKind.MATCH) "상대팀" else "제목 (예: 웨이트, 러닝)") }
        )
        OutlinedTextField(value = location, onValueChange = { location = it }, label = { Text("장소 (선택)") }, singleLine = true, modifier = Modifier.fillMaxWidth().typing())
        OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("메모 (선택)") }, maxLines = 4, modifier = Modifier.fillMaxWidth().typing())
        error?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.error) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LineButton(onClick = onClose, enabled = !saving) { Text("취소") }
            Button(
                modifier = Modifier.weight(1f),
                enabled = !saving && (kind == ScheduleKind.REST || name.isNotBlank()),
                onClick = {
                    scope.launch {
                        saving = true; error = null
                        val isMatch = kind == ScheduleKind.MATCH
                        try {
                            app.schedule.submit(
                                ScheduleInput(
                                    date, kind,
                                    title = name.trim().ifEmpty { null }.takeIf { !isMatch },
                                    startTime = time,
                                    durationMin = duration.toIntOrNull(),
                                    location = location.trim().ifEmpty { null },
                                    opponent = name.trim().ifEmpty { null }.takeIf { isMatch },
                                    note = note.trim().ifEmpty { null }
                                )
                            )
                            onSaved()
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            error = UserText.clean(e.message, UserText.SAVE)
                        } finally { saving = false }
                    }
                }
            ) { Text(if (saving) "저장 중…" else "저장") }
        }
    }
}
