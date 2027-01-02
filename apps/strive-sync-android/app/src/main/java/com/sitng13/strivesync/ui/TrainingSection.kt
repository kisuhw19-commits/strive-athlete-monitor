package com.sitng13.strivesync.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.stats.*
import java.time.LocalDate

/** "오늘"과 "기록"이 함께 쓰는 훈련 데이터. 기록 탭에서 펼쳐 둔 항목도 여기에 둔다 (처음에는 훈련 데이터) */
class TrainingModel(private val load: suspend (String?) -> TrainingData?) {
    var today by mutableStateOf<TrainingData?>(null); private set
    var shown by mutableStateOf<TrainingData?>(null); private set
    var isLoading by mutableStateOf(false); private set
    var failed by mutableStateOf(false); private set
    var section by mutableStateOf<SectionKey?>(SectionKey.TRAINING)
    private var asked: String? = null      // null 이면 오늘
    private var turn = 0

    /** 홈의 "자세히 보기"나 알림에서 온 것. 훈련 데이터를 펼치고 그 날짜를 보인다 */
    fun open(date: String? = null) { section = SectionKey.TRAINING; if (asked != date) { asked = date; shown = null } }

    suspend fun go(date: String) { asked = date.takeIf { it != today?.today }; reload() }

    suspend fun reload() {
        val n = ++turn
        isLoading = true
        try {
            val r = load(asked)
            if (n != turn) return                // 화살표를 빨리 누르면 마지막 날짜만 쓴다
            failed = r == null
            if (r != null) { shown = r; if (r.date == r.today) today = r }
        } finally {
            if (n == turn) isLoading = false
        }
    }

    suspend fun reloadToday() { if (asked == null) reload() else load(null)?.let { today = it } }
}

private val AppColors.hexAccent get() = "#%06x".format(accent.toArgb() and 0xffffff)
private fun hex(s: String) = Color(("ff" + s.drop(1)).toLong(16))

@Composable
private fun periodColor(period: String?): Color = appColors.run {
    when (period) { "morning" -> visible(hex(TrainingRule.morning(hexAccent))); "evening" -> visible(hex(TrainingRule.evening(hexAccent))); else -> accent }
}

@Composable
private fun Small(text: String, modifier: Modifier = Modifier) = Text(text, modifier, fontSize = 13.sp, lineHeight = 18.sp, color = appColors.muted)

/** "오늘" 탭의 요약. GPS 가 없으면 그리지 않는다 */
@Composable
fun TrainingTodayCard(data: TrainingData?, onMore: () -> Unit) {
    val day = data?.day?.takeIf { it.gps.isNotEmpty() } ?: return
    CardBox {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("오늘 훈련 데이터", fontSize = 17.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Small(TrainingRule.head(day))
        }
        val cells = listOf(TrainingMetric.TD, TrainingMetric.HS, TrainingMetric.SP, TrainingMetric.ACT).map { it.title to TrainingRule.value(it, it.of(day)) } + ("최고 속도" to TrainingRule.speed(day.maxv))
        cells.chunked(2).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { (k, v) ->
                    Column(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).background(appColors.input).padding(12.dp).semantics(mergeDescendants = true) {}) {
                        Small(k); Text(v, fontSize = 20.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                    }
                }
                if (row.size == 1) Box(Modifier.weight(1f).align(Alignment.CenterVertically), contentAlignment = Alignment.Center) { LinkButton(onClick = onMore) { Text("자세히 보기", fontWeight = FontWeight.SemiBold) } }
            }
        }
    }
}

/** 팀 훈련이 있는데 아직 GPS 가 없을 때. 알림을 꺼 두었으면 알려 준다고 하지 않는다 */
@Composable
fun TrainingWaitingCard(data: TrainingData?, center: Boolean, canNotify: Boolean) {
    if (center || data == null || data.team_plan != true || data.day?.gps?.isNotEmpty() == true) return
    CardBox {
        Text("오늘 훈련 데이터", fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        Small("아직 업로드되지 않았어요." + if (canNotify) " 올라오면 알려 드릴게요." else "")
    }
}

/** "기록" 탭에서 펼치는 내용 */
@Composable
fun TrainingSection(model: TrainingModel, center: Boolean, onDate: (String) -> Unit, onRetry: () -> Unit, onInput: () -> Unit) {
    val d = model.shown
    if (d == null) {
        if (model.failed) Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
            Small("훈련 데이터를 불러오지 못했어요."); LinkButton(onClick = onRetry) { Text("다시 시도") }
        } else Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        return
    }
    val day = d.day?.takeIf { !it.isEmpty }
    val isToday = d.date == d.today
    val date = LocalDate.parse(d.date)
    val showGps = !center || (d.week.orEmpty().any { it.day?.gps?.isNotEmpty() == true })   // 센터는 코치 GPS 가 없다

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        if (model.failed) Small("새로 불러오지 못했어요. 마지막으로 불러온 기록입니다.")
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { onDate(date.minusDays(1).toString()) }, enabled = !model.isLoading && d.date > d.first) { Icon(Icons.Filled.ChevronLeft, contentDescription = "전날") }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("${date.monthValue}월 ${date.dayOfMonth}일 (${TrendMath.weekday(date)})" + if (isToday) " · 오늘" else "", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                day?.let { TrainingRule.head(it) }?.takeIf { it.isNotEmpty() }?.let { Small(it) }
            }
            IconButton(onClick = { onDate(date.plusDays(1).toString()) }, enabled = !model.isLoading && !isToday) { Icon(Icons.Filled.ChevronRight, contentDescription = "다음 날") }
        }

        if (day == null) Small(if (d.plan == "rest") "휴식" else "기록 없음", Modifier.fillMaxWidth().padding(vertical = 8.dp).wrapContentWidth())
        if (day != null || (isToday && d.team_plan == true && !center)) {
            if (showGps) {
                if (day == null || day.gps.isEmpty()) Small(if (isToday) "GPS는 아직 업로드되지 않았어요" else "GPS 기록 없음")
                else Gps(d, day)
            }
        }
        if (day != null) { Rpe(day, isToday, onInput); Srpe(d, day, isToday) }
        if (day != null && d.matches < 3 && (day.gps.isNotEmpty() || day.srpe != null) && !center) Small("경기 기록이 3번 쌓이면 내 경기와 비교해 드려요")
        if (day != null && d.matches >= 3) Small("%는 60분 이상 뛴 내 최근 ${d.matches}경기 평균과 비교한 값이에요")

        HorizontalDivider(color = appColors.input)
        Chart(d, if (showGps) TrainingMetric.entries else listOf(TrainingMetric.RPE, TrainingMetric.SRPE))
        HorizontalDivider(color = appColors.input)
        Totals(d, if (showGps) TrainingMetric.entries - TrainingMetric.RPE else listOf(TrainingMetric.SRPE))
    }
}

@Composable
private fun Gps(d: TrainingData, day: TrainingDay) {
    val metrics = listOf(TrainingMetric.TD, TrainingMetric.HS, TrainingMetric.SP, TrainingMetric.ACT)
    val periods = day.gps.mapNotNull { it.period }.distinct()
    if (periods.size > 1 && day.gps.none { it.period == null }) Legend(periods)
    metrics.forEach { m -> Compare(m.title, TrainingRule.value(m, m.of(day)), m.of(d.match_pct), m.parts(day), if (m == TrainingMetric.ACT) "가속 + 감속 횟수" else null) }
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
        Text("최고 속도", fontSize = 15.sp, modifier = Modifier.weight(1f))
        Text(TrainingRule.speed(day.maxv), fontSize = 17.sp, fontWeight = FontWeight.Bold)
        if (d.maxv_best == true) Small("최근 최고 기록", Modifier.padding(start = 8.dp))
        else d.maxv_pct?.let { Small("최고의 ${it.toInt()}%", Modifier.padding(start = 8.dp)) }
    }
}

@Composable
private fun Legend(periods: List<String>) = Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
    periods.forEach { p ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(periodColor(p))); Small(TrainingRule.name(p), Modifier.padding(start = 5.dp))
        }
    }
}

/** 값, 내 경기 평균 대비 %, 막대. 100%를 넘으면 막대는 끝까지만 채운다 */
@Composable
private fun Compare(title: String, value: String, pct: Double?, parts: List<Pair<String?, Double>>, note: String?) {
    Column(Modifier.semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(title, fontSize = 15.sp); note?.let { Small(it) } }
            Column(horizontalAlignment = Alignment.End) {
                Text(value, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                TrainingRule.split(parts)?.let { Small(it) }
            }
            if (pct != null) Text("${pct.toInt()}%", fontSize = 14.sp, color = appColors.muted, textAlign = TextAlign.End, modifier = Modifier.widthIn(min = 52.dp).padding(start = 8.dp).semantics { contentDescription = "내 경기 평균의 ${pct.toInt()}퍼센트" })
        }
        if (pct != null) Row(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(appColors.input)) {
            val fill = (pct / 100).coerceIn(0.0, 1.0).toFloat(); val sum = parts.sumOf { it.second }
            if (sum > 0 && fill > 0) parts.filter { it.second > 0 }.forEach { (p, v) -> Box(Modifier.fillMaxHeight().weight((fill * v / sum).toFloat().coerceAtLeast(0.0001f)).background(periodColor(p.takeIf { parts.size > 1 }))) }
            if (fill < 1f) Spacer(Modifier.weight(1f - fill))
        }
    }
}

@Composable
private fun Rpe(day: TrainingDay, isToday: Boolean, onInput: () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
    Column { Text("운동 강도 (RPE)", fontSize = 15.sp, fontWeight = FontWeight.SemiBold); Small("내가 느낀 강도 · 10이 최대로 힘듦") }
    day.rpe.forEach { r ->
        Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
            Small(TrainingRule.name(r.period), Modifier.width(44.dp))
            Row(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(appColors.input)) {
                val f = (r.rpe / 10).coerceIn(0.0, 1.0).toFloat()
                if (f > 0) Box(Modifier.fillMaxHeight().weight(f).background(periodColor(r.period.takeIf { day.rpe.size > 1 })))
                if (f < 1) Spacer(Modifier.weight(1 - f))
            }
            Text(TrainingRule.rpe(r.rpe), fontSize = 17.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.End, modifier = Modifier.width(44.dp))
        }
    }
    day.no_rpe.forEach { p ->
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Small(TrainingRule.name(p), Modifier.width(44.dp))
            if (isToday) LineButton(onClick = onInput) { Text("RPE 입력하기") } else Small("RPE 기록 없음")
        }
    }
}

@Composable
private fun Srpe(d: TrainingData, day: TrainingDay, isToday: Boolean) {
    Compare("훈련 부하 (sRPE)", TrainingRule.value(TrainingMetric.SRPE, day.srpe), d.match_pct?.srpe, TrainingMetric.SRPE.parts(day), "RPE × 훈련 시간(분)")
    if (day.srpe == null && day.rpe.isNotEmpty()) Small(if (isToday && day.gps.isEmpty()) "GPS가 올라오면 계산돼요" else "훈련 시간을 몰라 계산하지 못했어요")
}

private class Bar(val label: String, val sub: String, val strong: Boolean, val parts: List<Pair<String?, Double>>, val total: Double?)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Chart(d: TrainingData, metrics: List<TrainingMetric>) {
    var weeks by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf(metrics.first()) }
    val m = picked.takeIf { it in metrics } ?: metrics.first()
    val thisWeek = d.week.orEmpty().any { it.date == d.today }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            listOf(if (thisWeek) "이번 주" else "한 주", "4주").forEachIndexed { i, t ->
                SegmentedButton(selected = weeks == (i == 1), onClick = { weeks = i == 1 }, shape = SegmentedButtonDefaults.itemShape(i, 2)) { Text(t) }
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            metrics.forEach { x ->
                val on = x == m
                Box(Modifier.clip(RoundedCornerShape(20.dp)).background(if (on) appColors.accent else appColors.input).clickable { picked = x }.semantics { selected = on }.heightIn(min = 40.dp).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                    Text(x.title, fontSize = 14.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal, color = if (on) appColors.onAccent else appColors.text)
                }
            }
        }
        val bars = if (weeks) d.weeks.orEmpty().mapIndexed { i, w ->
            val v = m.of(w); val s = LocalDate.parse(w.start)
            Bar(if (i == d.weeks!!.size - 1 && thisWeek) "이번 주" else "${TrendMath.monthDay(s)}~", "", i == d.weeks.size - 1, if (v == null) emptyList() else listOf(null to v), v)
        } else d.week.orEmpty().map { w ->
            val x = LocalDate.parse(w.date)
            Bar(TrendMath.weekday(x), TrendMath.monthDay(x), w.date == d.date, m.parts(w.day), if (m == TrainingMetric.RPE) null else m.of(w.day))
        }
        val side = m == TrainingMetric.RPE && !weeks
        if (bars.all { it.parts.isEmpty() }) Small("이 기간에는 기록이 없어요", Modifier.fillMaxWidth().padding(vertical = 24.dp).wrapContentWidth())
        else Bars(m, bars, side)
        Small(when { weeks && m == TrainingMetric.RPE -> "한 주 평균"; weeks -> "한 주 합계" + if (m.unit.isEmpty()) "" else " (${m.unit})"; m.unit.isEmpty() -> "하루 값"; else -> "하루 합계 (${m.unit})" })
        val two = if (weeks) emptyList() else bars.filter { it.parts.size > 1 }.flatMap { b -> b.parts.mapNotNull { it.first } }.distinct()
        if (two.size > 1) Legend(two.sortedBy { listOf("morning", "afternoon", "evening").indexOf(it) })
    }
}

/** 막대. 두 번 훈련한 날만 나눠 쌓고, RPE 는 더할 수 없어 나란히 세운다 */
@Composable
private fun Bars(m: TrainingMetric, bars: List<Bar>, side: Boolean) {
    val max = if (m == TrainingMetric.RPE) 10.0 else (bars.maxOf { it.total ?: 0.0 }).coerceAtLeast(1.0)
    val room = 120f
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        bars.forEach { b ->
            val text = if (side) b.parts.joinToString("·") { TrainingRule.rpe(it.second) } else b.total?.let { if (m == TrainingMetric.RPE) TrainingRule.rpe(it) else TrainingRule.number(it) }.orEmpty()
            Column(
                Modifier.weight(1f).clearAndSetSemantics { contentDescription = "${b.label} ${m.title} ${text.ifEmpty { "기록 없음" }}" },
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(text, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false)
                Spacer(Modifier.height(3.dp))
                fun tall(v: Double) = (room * (v / max).coerceIn(0.0, 1.0)).toFloat().coerceAtLeast(2f).dp
                val one = if (b.strong) appColors.accent else appColors.muted.copy(alpha = 0.55f)
                if (side) Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    b.parts.forEach { (p, v) -> Box(Modifier.width(if (b.parts.size > 1) 12.dp else 24.dp).height(tall(v)).clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp)).background(if (b.parts.size > 1) periodColor(p) else one)) }
                } else Column(Modifier.width(if (bars.size > 4) 24.dp else 36.dp).clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))) {
                    b.parts.asReversed().filter { it.second > 0 || b.parts.size == 1 }.forEach { (p, v) -> Box(Modifier.fillMaxWidth().height(tall(v)).background(if (b.parts.size > 1) periodColor(p) else one)) }
                }
                Box(Modifier.fillMaxWidth().height(1.dp).background(appColors.muted.copy(alpha = 0.35f)))
                Spacer(Modifier.height(5.dp))
                Text(b.label, fontSize = 12.sp, fontWeight = if (b.strong) FontWeight.Bold else FontWeight.Normal, color = if (b.strong) appColors.text else appColors.muted, maxLines = 1)
                if (b.sub.isNotEmpty()) Text(b.sub, fontSize = 10.sp, color = appColors.muted, maxLines = 1)
            }
        }
    }
}

@Composable
private fun Totals(d: TrainingData, metrics: List<TrainingMetric>) = Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
    val thisWeek = d.week.orEmpty().any { it.date == d.today }
    val until = LocalDate.parse(d.date)
    Column {
        Text(if (thisWeek) "이번 주 총 누적" else "그 주 총 누적", fontSize = 16.sp, fontWeight = FontWeight.Bold)
        Small("월요일부터 ${if (d.date == d.today) "오늘" else TrendMath.monthDay(until)}까지 · 지난 4주의 같은 요일까지 평균과 비교")
    }
    metrics.forEach { m ->
        Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(if (m == TrainingMetric.SRPE) "훈련 부하 (sRPE)" else m.title, fontSize = 15.sp)
                if (m == TrainingMetric.SRPE && (d.total_no_rpe ?: 0) > 0) Small("RPE 없는 훈련 ${d.total_no_rpe}번")
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(TrainingRule.value(m, m.of(d.total)), fontSize = 17.sp, fontWeight = FontWeight.Bold)
                TrainingRule.versus(m.of(d.vs))?.let { Small(it) }
            }
        }
    }
}
