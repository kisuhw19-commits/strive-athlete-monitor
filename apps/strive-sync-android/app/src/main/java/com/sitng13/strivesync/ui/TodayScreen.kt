package com.sitng13.strivesync.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationManagerCompat
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.condition.*
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.schedule.WeekData
import com.sitng13.strivesync.stats.PlayerStats
import com.sitng13.strivesync.sync.AutoSync
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** "오늘"과 "기록"이 함께 쓰는 내 기록. 보던 기록이 있으면 실패해도 화면을 비우지 않는다 */
class StatsModel(private val load: suspend () -> PlayerStats) {
    var stats by mutableStateOf<PlayerStats?>(null); private set
    var isLoading by mutableStateOf(true); private set
    var errorMessage by mutableStateOf<String?>(null); private set
    val refreshFailed get() = errorMessage != null && stats?.ok == true

    suspend fun reload() {
        isLoading = true
        try {
            val r = load()
            if (r.ok || stats?.ok != true) stats = r
            errorMessage = if (r.ok) null else UserText.clean(r.error, UserText.LOAD)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            errorMessage = UserText.clean(e.message, UserText.LOAD)
        } finally {
            isLoading = false
        }
    }
}

/** "오늘" 탭: 지금 할 일(아침 컨디션, 운동 후 기록)과 오늘 일정 — iOS TodayView 와 같은 동작 */
@Composable
fun TodayScreen(app: StriveSyncApp, model: StatsModel, openSchedule: () -> Unit = {}, onInputOpen: (Boolean) -> Unit = {},
                training: TrainingModel = remember { TrainingModel { app.training.fetch(it) } }, openRecords: () -> Unit = {}, now: () -> Instant = Instant::now) {
    val scope = rememberCoroutineScope()
    val sync by app.autoSync.state.collectAsState()
    var condition by remember { mutableStateOf<MyCondition?>(null) }
    var conditionDay by remember { mutableStateOf<LocalDate?>(null) }
    var failed by remember { mutableStateOf(false) }
    var week by remember { mutableStateOf<WeekData?>(null) }
    var tick by remember { mutableStateOf(0) }
    var input by remember { mutableStateOf<ConditionMode?>(null) }
    var planning by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) }
    val prefs = LocalContext.current.getSharedPreferences("ui", Context.MODE_PRIVATE)
    var guideSeen by remember { mutableStateOf(prefs.getBoolean("tabGuideSeen", false)) }

    suspend fun loadCondition() {
        val today = LocalDate.now(ZoneId.of("Asia/Seoul"))
        val c = app.condition.fetch()
        if (c != null) { condition = c; conditionDay = today; failed = false }
        else { if (conditionDay != today) condition = null; failed = true }   // 어제 점수를 오늘 것처럼 두지 않는다
    }
    fun reload() { tick++; scope.launch { model.reload() }; scope.launch { loadCondition() }; scope.launch { training.reloadToday() } }
    OnResume { reload() }
    // 워치 기록이 늦게 도착하면 점수를 다시 받는다
    LaunchedEffect(sync) { if (sync == AutoSync.State.SENT) loadCondition() }

    LaunchedEffect(input != null || planning || asking) { onInputOpen(input != null || planning || asking) }   // 입력하는 동안에는 아래 탭을 숨긴다. 실수로 눌러 쓰던 내용이 사라지지 않게
    input?.let { mode ->
        SessionInputScreen(app, mode, onClose = { input = null; reload() })
        return
    }

    if (planning) { CenterWeekScreen(app) { planning = false; reload() }; return }
    if (asking) { CenterRequestScreen(app) { asking = false; reload() }; return }

    // 점수를 못 읽어도 오늘 답했는지는 내 기록으로 안다. 둘 다 모르면 null
    val answered = condition?.isAnswered ?: model.stats?.takeIf { it.ok }?.let { it.today?.wellness_fatigue != null && it.today.wellness_soreness != null }
    val due = condition?.let { c -> week?.let { w -> w.days.firstOrNull { it.date == w.today }?.let { SessionDue.period(it.sessions, it.date, c.sessions.orEmpty(), now()) } } }

    ScreenColumn(model.stats?.player?.display_name ?: "오늘", 14.dp, detail = model.stats?.player?.headerDetail, trailing = {
        IconButton(onClick = ::reload, enabled = !model.isLoading) { Icon(Icons.Filled.Refresh, contentDescription = "새로고침", tint = appColors.topbarText) }
    }) {
        if (!guideSeen) CardBox {
            Text("입력은 이 화면에서 해요", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            Muted("컨디션과 운동 후 기록은 아래 카드에서 입력합니다. 신체 기록은 \"기록\", 워치와 WHOOP 연결은 \"내 정보\"에 있어요.")
            LinkButton(onClick = { guideSeen = true; prefs.edit().putBoolean("tabGuideSeen", true).apply() }) { Text("확인", fontWeight = FontWeight.SemiBold) }
        }
        if (model.refreshFailed) Text("새로고침하지 못했어요. 마지막으로 불러온 기록입니다.", fontSize = 13.sp, color = appColors.muted)
        val hurt = condition?.state == "pain"      // 통증 확인이 먼저다
        if (!hurt) TrainingTodayCard(training.today, openRecords)
        if (Config.isCenter) CenterTodayCards(app, tick) { planning = true }
        CenterRequestCard(app, tick) { asking = true }
        ConditionCard(condition, failed, answered) { input = ConditionMode.WELLNESS }
        if (hurt) TrainingTodayCard(training.today, openRecords)
        SessionCard(condition?.sessions.orEmpty(), due) { input = ConditionMode.SESSION }
        TrainingWaitingCard(training.today, Config.isCenter, NotificationManagerCompat.from(LocalContext.current).areNotificationsEnabled())
        WeekScheduleSection(app, tick, todayOnly = true, openAll = openSchedule) { week = it }
    }
}

@Composable
internal fun CardBox(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(appColors.card).padding(16.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp), content = content
)

@Composable
private fun Muted(text: String) = Text(text, fontSize = 14.sp, color = appColors.muted)

@Composable
private fun StateLine(text: String, color: Color, icon: ImageVector) = Row(verticalAlignment = Alignment.CenterVertically) {
    Icon(icon, contentDescription = null, tint = color)
    Spacer(Modifier.width(6.dp))
    Text(text, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = color)
}

@Composable
private fun BigButton(text: String, onClick: () -> Unit) =
    Button(onClick = onClick, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) { Text(text, fontWeight = FontWeight.SemiBold) }

@Composable
fun ConditionCard(condition: MyCondition?, failed: Boolean, answered: Boolean?, onInput: () -> Unit) = CardBox {
    Row(Modifier.fillMaxWidth().heightIn(min = if (answered == true) 48.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("아침 컨디션", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        if (answered == true) LinkButton(onClick = onInput) { Text("다시 입력", fontWeight = FontWeight.SemiBold) }
    }
    val score = condition?.score; val need = condition?.need; val have = condition?.have
    when {
        condition == null && !failed -> Box(Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        condition?.state == "pain" -> {
            StateLine("통증 확인 먼저", appColors.warn, Icons.Filled.Warning)
            Muted("통증이 있거나 재활 중일 때는 점수를 보여주지 않아요. 아픈 곳은 코치나 의무 트레이너에게 꼭 말해 주세요.")
            if (answered != true) BigButton("컨디션 입력하기", onInput)
        }
        answered != true -> {
            Text(if (answered == false) "아직 오늘 컨디션을 입력하지 않았어요" else "오늘 컨디션을 확인하지 못했어요", fontSize = 19.sp, fontWeight = FontWeight.Bold)
            Muted("피로도, 근육통, 통증 세 가지만 답하면 됩니다.")
            BigButton("컨디션 입력하기", onInput)
        }
        condition?.state == "score" && score != null -> ScoreView(score, condition)
        condition?.state == "collecting" && need != null && have != null -> {
            StateLine("오늘 입력 완료", appColors.good, Icons.Filled.CheckCircle)
            Muted(ConditionText.remaining(condition.remaining ?: (need - have)))
            LinearProgressIndicator(progress = { have.coerceAtMost(need).toFloat() / need }, modifier = Modifier.fillMaxWidth().height(6.dp).semantics { contentDescription = "${need}일 중 ${have}일" },
                color = appColors.accent, trackColor = appColors.input)
            Text("$have / ${need}일", fontSize = 13.sp, color = appColors.muted)
        }
        else -> {
            StateLine("오늘 입력 완료", appColors.good, Icons.Filled.CheckCircle)
            Muted("코치가 오늘 컨디션을 확인할 수 있어요. 점수는 지금 불러오지 못했어요.")
        }
    }
}

/** 점수와 항목별 이유. 합산 점수만 보여주지 않는다 (명세 §6.2.2) */
@Composable
private fun ScoreView(score: Int, c: MyCondition) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.Bottom) {
        Text("$score", fontSize = 48.sp, lineHeight = 52.sp, fontWeight = FontWeight.Bold)
        Text("점", fontSize = 19.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f).padding(start = 4.dp, bottom = 8.dp))
        Text("80점 = 나의 평소", fontSize = 14.sp, color = appColors.muted, modifier = Modifier.padding(bottom = 10.dp))
    }
    BoxWithConstraints(Modifier.fillMaxWidth().height(16.dp), contentAlignment = Alignment.CenterStart) {
        Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(appColors.input))
        Box(Modifier.width(maxWidth * (score.coerceIn(0, 100) / 100f)).height(10.dp).clip(RoundedCornerShape(5.dp)).background(appColors.accent))
        Box(Modifier.offset(x = maxWidth * 0.8f - 1.dp).width(2.dp).height(16.dp).background(appColors.text))
    }
    Column {
        c.items.orEmpty().forEach { i ->
            HorizontalDivider(color = appColors.input)
            Row(Modifier.fillMaxWidth().padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(ConditionText.name(i.key), fontSize = 14.sp, modifier = Modifier.weight(1f))
                Text(ConditionText.value(i), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(ConditionText.usual(i), fontSize = 13.sp, color = appColors.muted, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 108.dp).padding(start = 8.dp))
            }
        }
    }
    Text(
        if (c.answers_only == true) "내 답 기준이에요. 피로도와 근육통은 숫자가 클수록 힘든 상태예요."
        else "피로도와 근육통은 숫자가 클수록 힘든 상태예요. 기기 기록: ${c.device ?: "워치"}",
        fontSize = 13.sp, color = appColors.muted
    )
}

@Composable
fun SessionCard(sessions: List<DoneSession>, due: String?, onInput: () -> Unit) = CardBox {
    Text("운동 후 기록", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
    sessions.forEach { s ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = appColors.good, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(6.dp))
            Text("${SessionDue.name(s.period)} RPE ${ConditionText.number(s.rpe)}", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = appColors.good)
        }
    }
    if (due != null) {
        Muted("${SessionDue.name(due)} 운동이 끝났어요. 얼마나 힘들었는지 알려 주세요.")
        BigButton("RPE 입력하기", onInput)
    } else {
        if (sessions.isEmpty()) Muted("훈련이나 경기가 끝나면 입력해 주세요.")
        LineButton(onClick = onInput, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text(if (sessions.isEmpty()) "RPE 입력하기" else "추가하거나 고치기", fontWeight = FontWeight.SemiBold) }
    }
}
