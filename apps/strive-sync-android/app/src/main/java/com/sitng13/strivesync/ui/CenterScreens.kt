package com.sitng13.strivesync.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Send
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.center.*
import com.sitng13.strivesync.net.UserText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.LocalDate

// 퍼포먼스 센터 회원에게만 보이는 화면. "오늘": 코치 한마디·보낸 운동과 답, "일정": 한 주 일정, "기록": 레슨 기록.
// iOS Views/CenterView.swift 와 같은 동작.

/** 실패하면 화면에 보여줄 글, 성공하면 null */
private suspend fun attempt(fallback: String, block: suspend () -> Unit): String? = try { block(); null }
    catch (e: CancellationException) { throw e } catch (e: Exception) { UserText.clean(e.message, fallback) }

/** 누르면 다음 화면으로 가는 카드 */
@Composable
fun MenuCard(title: String, detail: String, icon: ImageVector, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(appColors.card).clickable(role = Role.Button, onClick = onClick).padding(16.dp),
    verticalAlignment = Alignment.CenterVertically
) {
    Icon(icon, contentDescription = null, tint = appColors.link)
    Spacer(Modifier.width(10.dp))
    Column(Modifier.weight(1f)) {
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Text(detail, fontSize = 13.sp, color = appColors.muted)
    }
    Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = appColors.muted)
}

@Composable
fun CenterTodayCards(app: StriveSyncApp, refreshToken: Int, onPlan: () -> Unit) {
    val scope = rememberCoroutineScope()
    var today by remember { mutableStateOf<CenterToday?>(null) }
    var failed by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf<String?>(null) }
    var changing by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        val e = attempt(UserText.LOAD) { today = app.center.today() }
        failed = e != null && today == null
        if (e == null) today?.let { app.center.markRead(CenterText.visible(it).map(CenterMessage::id)) }
    }
    LaunchedEffect(refreshToken) { load() }

    val t = today
    if (t == null) {
        if (failed) Text("코치가 보낸 내용을 불러오지 못했어요. 위의 새로고침을 눌러 주세요.", fontSize = 13.sp, color = appColors.muted)
        return
    }
    val shown = CenterText.visible(t)
    if (shown.isEmpty() && t.acked) CardBox { AckLine() }
    shown.forEachIndexed { i, m ->
        CardBox {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("담당 코치", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                CenterText.day(m.sent_at)?.takeIf { it != t.date }?.let { Text(CenterText.short(it), fontSize = 13.sp, color = appColors.muted) }
            }
            Text(m.body?.trim()?.ifEmpty { null } ?: "오늘 할 운동을 보냈어요.", fontSize = 16.sp)
            if (i == 0 && t.acked) AckLine()
            m.workout?.items?.takeIf { it.isNotEmpty() }?.let { CenterItems("할 운동 ${it.size}개", it) }
            val reply = m.reply
            when {
                m.kind == "plan_request" -> Button(onClick = onPlan, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) { Text("한 주 일정 넣기", fontWeight = FontWeight.SemiBold) }
                reply != null && changing != m.id -> Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(CenterText.reply(reply), fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f),
                        color = if (reply == "hurt" || reply == "bad") appColors.warn else appColors.good)
                    LinkButton(onClick = { changing = m.id }) { Text("바꾸기", fontWeight = FontWeight.SemiBold) }
                }
                else -> CenterText.choices(m.kind).forEach { (key, label) ->
                    LineButton(
                        enabled = sending == null, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                        onClick = {
                            sending = m.id + key; error = null
                            scope.launch {
                                error = attempt(UserText.SEND) { app.center.reply(m.id, key) }
                                if (error == null) { changing = null; load() }
                                sending = null
                            }
                        }
                    ) { Text(if (sending == m.id + key) "보내는 중…" else label, fontWeight = FontWeight.SemiBold) }
                }
            }
            error?.takeIf { changing == m.id || reply == null }?.let { Text(it, fontSize = 13.sp, color = appColors.danger) }
        }
    }
}

@Composable
private fun AckLine() = Row(verticalAlignment = Alignment.CenterVertically) {
    Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = appColors.good, modifier = Modifier.size(20.dp))
    Spacer(Modifier.width(6.dp))
    Text("오늘 아침 답을 코치가 확인했어요", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = appColors.good)
}

/** 코치에게 운동 요청. 구단 선수와 센터 회원 모두 쓴다. 요청은 코치에게 가기만 하고, 코치가 확인하고 보내야 운동이 온다 (구단은 오늘 일정, 센터는 위 카드) */
@Composable
fun CenterRequestCard(app: StriveSyncApp, refreshToken: Int, onAsk: () -> Unit) {
    val scope = rememberCoroutineScope()
    var request by remember { mutableStateOf<CenterRequest?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    suspend fun load() { if (attempt(UserText.LOAD) { request = app.center.request() } == null) loaded = true }   // 실패하면 앞서 불러온 것을 그대로 둔다
    LaunchedEffect(refreshToken) { load() }

    val r = request
    if (r?.status == "open") CardBox {
        Text("운동을 요청했어요", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        Text(r.body, fontSize = 16.sp)
        Text("코치가 확인하고 운동을 보내면 알려 드려요.", fontSize = 13.sp, color = appColors.muted)
        LinkButton(enabled = !busy, onClick = {
            busy = true; error = null
            scope.launch { error = attempt(UserText.SEND) { app.center.cancelRequest() }; if (error == null) load(); busy = false }
        }) { Text(if (busy) "취소하는 중…" else "요청 취소", fontWeight = FontWeight.SemiBold) }
        error?.let { Text(it, fontSize = 13.sp, color = appColors.danger) }
    } else if (loaded) MenuCard("운동 요청하기", CenterAsk.detail(r), Icons.Filled.Send, onAsk)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun CenterRequestScreen(app: StriveSyncApp, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    ScreenColumn("운동 요청", 14.dp, onBack = onClose) {
        Text("어떤 운동을 하고 싶은지, 몇 분쯤 할 수 있는지 적어 주세요. 코치가 컨디션을 보고 운동을 골라 보내 줍니다.", fontSize = 14.sp, color = appColors.muted)
        OutlinedTextField(
            value = text, onValueChange = { text = it.take(CenterAsk.LIMIT) }, label = { Text("요청할 운동") }, placeholder = { Text("예: 집에서 할 수 있는 상체 운동 30분") },
            minLines = 3, maxLines = 6, modifier = Modifier.fillMaxWidth().typing()
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CenterAsk.examples.forEach { e -> LineButton(onClick = { text = CenterAsk.adding(e, text) }, modifier = Modifier.heightIn(min = 48.dp)) { Text(e) } }
        }
        Text("아픈 곳이 있으면 먼저 \"아침 컨디션\"에 적어 주세요. 급하면 코치에게 직접 연락해 주세요.", fontSize = 13.sp, color = appColors.muted)
        Button(enabled = !busy && text.isNotBlank(), modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), onClick = {
            busy = true; error = null
            scope.launch { error = attempt(UserText.SEND) { app.center.ask(text.trim()) }; busy = false; if (error == null) onClose() }
        }) { Text(if (busy) "보내는 중…" else "코치에게 보내기", fontWeight = FontWeight.SemiBold) }
        error?.let { Text(it, fontSize = 13.sp, color = appColors.danger) }
    }
}

/** 운동 이름과 세트. 받은 운동과 레슨 기록이 함께 쓴다. 누르면 하는 방법이 한 화면에 크게 나온다 */
@Composable
private fun CenterItems(title: String, items: List<CenterItem>) = Column {
    var opened by remember { mutableStateOf<Int?>(null) }
    Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = appColors.muted)
    Text("운동을 누르면 하는 방법이 나와요", fontSize = 13.sp, color = appColors.muted, modifier = Modifier.padding(top = 2.dp, bottom = 6.dp))
    items.forEachIndexed { n, i ->
        HorizontalDivider(color = appColors.input)
        Row(Modifier.fillMaxWidth().clickable(onClickLabel = "하는 방법 크게 보기") { opened = n }.heightIn(min = 48.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(i.name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(CenterText.sets(i.sets.orEmpty(), i.kind), fontSize = 14.sp, color = appColors.muted)
            }
            Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = appColors.muted)
        }
    }
    opened?.let { start ->
        Dialog(onDismissRequest = { opened = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            RxExercisePager(title, items.map { it.rx }, start) { opened = null }
        }
    }
}

/** 한 주를 한 번에. 고르지 않은 날은 "없음"으로 저장한다 */
@Composable
fun CenterWeekScreen(app: StriveSyncApp, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val scope = rememberCoroutineScope()
    var dates by remember { mutableStateOf<List<String>>(emptyList()) }
    var lessons by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var picked by remember { mutableStateOf<Map<String, CenterPlan>>(emptyMap()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }

    LaunchedEffect(tick) {
        error = attempt(UserText.LOAD) {
            val days = app.schedule.from(LocalDate.parse(app.center.today().date))
            picked = days.mapNotNull { d -> CenterPlan.of(d)?.let { d.date to it } }.toMap()
            lessons = days.mapNotNull { d -> d.sessions.firstOrNull { it.session_type == "lesson" }?.let { d.date to "레슨 ${it.time.orEmpty()}" } }.toMap()
            dates = days.map { it.date }
        }
    }
    fun run(fallback: String, block: suspend () -> Unit) {
        busy = true; error = null
        scope.launch { error = attempt(fallback, block); busy = false }
    }

    ScreenColumn("한 주 일정", 14.dp, onBack = onClose) {
        Text("소속팀 훈련과 경기를 골라 주세요. 경기 날에 맞춰 코치가 운동을 준비합니다. 시각과 상대팀은 나중에 일정에서 넣어도 돼요.", fontSize = 14.sp, color = appColors.muted)
        if (dates.isEmpty()) {
            if (error == null) Box(Modifier.fillMaxWidth().padding(30.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
            else LineButton(onClick = { tick++ }) { Text("다시 불러오기") }
        } else {
            LineButton(enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), onClick = {
                run(UserText.LOAD) {
                    val last = CenterPlan.shifted(dates, app.schedule.from(LocalDate.parse(dates.first()).minusDays(7)))
                    if (last.isEmpty()) throw Exception("지난주에 넣은 일정이 없어요.")
                    picked = last
                }
            }) { Text("지난주와 같게", fontWeight = FontWeight.SemiBold) }
            dates.forEach { date ->
                CardBox {
                    Row {
                        Text(CenterText.title(date), fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                        lessons[date]?.let { Text(it, fontSize = 13.sp, color = appColors.muted) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CenterPlan.entries.forEach { k ->
                            val on = picked[date] == k
                            Box(
                                Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).background(if (on) appColors.accent else appColors.input)
                                    .selectable(selected = on, enabled = !busy, role = Role.RadioButton) { picked = if (on) picked - date else picked + (date to k) }
                                    .semantics { contentDescription = "${CenterText.title(date)} ${k.label}" },
                                contentAlignment = Alignment.Center
                            ) { Text(k.label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = if (on) appColors.onAccent else appColors.text, textAlign = TextAlign.Center) }
                        }
                    }
                }
            }
            Button(enabled = !busy, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), onClick = { run(UserText.SAVE) { app.center.saveWeek(dates, picked); onClose() } }) {
                Text(if (busy) "저장하는 중…" else if (picked.values.any { it != CenterPlan.NONE }) "이대로 저장" else "7일 모두 일정 없음으로 저장", fontWeight = FontWeight.SemiBold)
            }
        }
        error?.let { Text(it, fontSize = 13.sp, color = appColors.danger) }
    }
}

@Composable
fun CenterLessonsScreen(app: StriveSyncApp, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    var lessons by remember { mutableStateOf<List<CenterWorkout>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    LaunchedEffect(tick) { error = null; error = attempt(UserText.LOAD) { lessons = app.center.lessons() } }

    ScreenColumn("레슨 기록", 14.dp, onBack = onClose) {
        val l = lessons
        when {
            l != null -> {
                if (l.isEmpty()) Text("아직 레슨 기록이 없어요.", fontSize = 14.sp, color = appColors.muted)
                l.forEach { w ->
                    CardBox {
                        Text(CenterText.title(w.date), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                        val items = w.items.orEmpty()
                        if (items.isEmpty()) Text("운동 기록이 없는 레슨이에요.", fontSize = 14.sp, color = appColors.muted) else CenterItems("운동 ${items.size}개", items)
                    }
                }
            }
            error != null -> { Text(error!!, fontSize = 14.sp, color = appColors.muted); LineButton(onClick = { tick++ }) { Text("다시 불러오기") } }
            else -> Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        }
    }
}
