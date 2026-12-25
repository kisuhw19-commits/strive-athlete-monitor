package com.sitng13.strivesync.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.stats.DayPoint
import java.time.LocalDate
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/*
 * HOME 지표 차트. 가로축은 "기록이 있는 날"이 아니라 달력 날짜다.
 * 막대·점·날짜 글자가 같은 칸(slot)의 가운데를 쓰므로 서로 어긋나지 않는다.
 * iPhone Views/TrendCharts.swift 와 같은 규칙·같은 모양을 유지한다.
 */

class TrendMetric(
    val title: String,
    val unit: String,
    val color: Color,
    val bar: Boolean,
    val decimals: Int = 0,
    val fixedMax: Double? = null,      // 10점 만점처럼 최댓값이 정해진 지표
    val isDuration: Boolean = false,   // 시간(h) → "7:30"
    val note: String? = null,
    val value: (DayPoint) -> Double?
) {
    fun short(v: Double): String =
        if (isDuration) (v * 60).roundToInt().let { "%d:%02d".format(Locale.US, it / 60, it % 60) }
        else "%,.${decimals}f".format(Locale.US, v)

    companion object {
        private const val GOOD = "높을수록 좋음"
        val WORKOUT = listOf(
            TrendMetric("총 거리", "m", Color(0xFF84CC16), bar = true) { it.total_distance_m },
            TrendMetric("고속 주행 (HSR)", "m", colorOrange, bar = true) { it.hsr_distance_m },
            TrendMetric("스프린트", "m", colorRed, bar = true) { it.sprint_distance_m },
            TrendMetric("최고 속도", "km/h", colorYellow, bar = false, decimals = 1) { it.max_velocity_kmh },
            TrendMetric("운동 강도 (RPE)", "/10", colorGreen, bar = true, fixedMax = 10.0) { it.rpe },
            TrendMetric("훈련 부하 (sRPE)", "AU", colorMint, bar = true) { it.srpe_au },
        )
        // 서버는 모든 웰니스 항목을 "높을수록 좋음"으로 바꿔 보낸다 (get_my_stats).
        // 피로도·근육통은 선수가 답한 숫자 그대로 보이게 되돌린다 (2026-12-26, 소유자). 코치 웹은 서버 값을 쓴다
        val WELLNESS = listOf(
            TrendMetric("피로도", "/10", colorOrange, bar = true, fixedMax = 10.0, note = "10이 매우 피곤") { it.wellness_fatigue?.let { v -> 11 - v } },
            TrendMetric("근육통", "/10", colorRed, bar = true, fixedMax = 10.0, note = "10이 심함") { it.wellness_soreness?.let { v -> 11 - v } },
            TrendMetric("수면 점수", "/10", colorIndigo, bar = true, fixedMax = 10.0, note = GOOD) { it.wellness_sleep },
            TrendMetric("스트레스 점수", "/10", colorPink, bar = true, fixedMax = 10.0, note = GOOD) { it.wellness_stress },
            TrendMetric("기분 점수", "/10", colorGreen, bar = true, fixedMax = 10.0, note = GOOD) { it.wellness_mood },
            TrendMetric("체중", "kg", Color(0xFFB4783C), bar = false, decimals = 1) { it.weight_kg },
        )
        val WEARABLE = listOf(
            TrendMetric("HRV", "ms", colorPink, bar = false) { it.hrv },
            TrendMetric("안정시 심박", "bpm", colorRed, bar = false) { it.rhr },
            TrendMetric("수면 시간", "", colorIndigo, bar = true, isDuration = true) { it.sleep },
        )
    }
}

object TrendMath {
    /** 오늘까지 count 일. 기록이 없는 날도 빠지지 않는다. */
    fun dates(today: String, count: Int): List<LocalDate> {
        val end = runCatching { LocalDate.parse(today) }.getOrElse { LocalDate.now() }
        return (count - 1 downTo 0).map { end.minusDays(it.toLong()) }
    }

    fun weekday(d: LocalDate): String = "월화수목금토일"[d.dayOfWeek.value - 1].toString()
    fun monthDay(d: LocalDate): String = "${d.monthValue}/${d.dayOfMonth}"

    /** 떨어지는 숫자의 눈금 3~5개. minStep 보다 촘촘하게 나누지 않는다 (같은 숫자가 두 번 보이지 않게) */
    fun ticks(values: List<Double>, fromZero: Boolean, fixedMax: Double?, minStep: Double = 1.0): List<Double> {
        if (fixedMax != null) return listOf(0.0, fixedMax / 2, fixedMax)
        if (values.isEmpty()) return listOf(0.0, 1.0)
        val top = values.max()
        val bottom = if (fromZero) 0.0 else values.min()
        val span = max(top - bottom, if (fromZero) 1.0 else max(abs(top) * 0.04, 0.5))
        val raw = max(span / 3, minStep)
        val power = 10.0.pow(floor(log10(raw)))
        val step = (listOf(1.0, 2.0, 3.0, 4.0, 5.0, 10.0).firstOrNull { it * power >= raw * 0.999 } ?: 10.0) * power
        val start = floor(bottom / step)
        val end = max(ceil(top / step), start + 1)
        return (0..(end - start).roundToInt()).map { (start + it) * step }
    }
}

/** 기간 선택 + 카드 목록 */
@Composable
fun TrendSection(days: List<DayPoint>, today: String, metrics: List<TrendMetric>) {
    var range by remember { mutableStateOf(7) }
    val dates = TrendMath.dates(today, range)
    val byDate = days.associateBy { it.date }
    val series = metrics.map { m -> m to dates.map { d -> byDate[d.toString()]?.let(m.value) } }
    val (shown, empty) = series.partition { s -> s.second.any { it != null } }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SingleChoiceRow(listOf(7, 28), range) { range = it }
        shown.forEach { (m, values) -> key(m.title, range) { TrendCard(m, dates, values) } }
        if (empty.isNotEmpty()) Text(
            "최근 ${range}일 기록 없음: ${empty.joinToString(", ") { it.first.title }}",
            fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SingleChoiceRow(options: List<Int>, value: Int, onPick: (Int) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        options.forEachIndexed { i, n ->
            SegmentedButton(selected = value == n, onClick = { onPick(n) }, shape = SegmentedButtonDefaults.itemShape(i, options.size)) { Text("${n}일") }
        }
    }
}

/** 앞뒤 기록보다 낮은 점은 선이 위로 지나가므로 값을 아래에 쓴다 */
private fun isValley(values: List<Double?>, i: Int): Boolean {
    val v = values[i] ?: return false
    val near = listOfNotNull(values.take(i).lastOrNull { it != null }, values.drop(i + 1).firstOrNull { it != null })
    return near.isNotEmpty() && near.all { it > v }
}

@Composable
private fun TrendCard(m: TrendMetric, dates: List<LocalDate>, values: List<Double?>) {
    var selected by remember { mutableStateOf<Int?>(null) }
    val week = dates.size <= 7
    val last = dates.size - 1
    val at = selected ?: values.indexOfLast { it != null }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val ink = MaterialTheme.colorScheme.onSurface
    val whenText = if (at == last) "오늘" else "${TrendMath.monthDay(dates[at])} (${TrendMath.weekday(dates[at])})"
    val v = values[at]
    val measurer = rememberTextMeasurer()
    val tone = appColors.visible(m.color)

    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(appColors.input).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Row(verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(tone))
                    Text(m.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 7.dp))
                }
                m.note?.let { Text(it, fontSize = 11.sp, color = muted, modifier = Modifier.padding(start = 15.dp)) }
            }
            Column(horizontalAlignment = Alignment.End) {
                if (v == null) Text("기록 없음", fontSize = 15.sp, color = muted)
                else Row {
                    Text(if (m.isDuration) formatSleep(v) else m.short(v), fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.alignByBaseline())
                    if (m.unit.isNotEmpty()) Text(m.unit, fontSize = 12.sp, color = muted, modifier = Modifier.alignByBaseline().padding(start = 2.dp))
                }
                Text(whenText, fontSize = 11.sp, color = muted)
            }
        }

        val summary = "${m.title} 차트, $whenText, ${v?.let { m.short(it) + m.unit } ?: "기록 없음"}"
        Canvas(
            Modifier.fillMaxWidth().height(if (week) 140.dp else 128.dp)
                .semantics { contentDescription = summary }
                .pointerInput(dates, week) {
                    detectTapGestures { p ->
                        val slot = (size.width - (if (week) 0.dp else 40.dp).toPx()) / dates.size
                        val i = floor(p.x / slot).toInt()
                        if (i in dates.indices) selected = if (selected == i) null else i
                    }
                }
        ) {
            val ticks = TrendMath.ticks(values.filterNotNull(), m.bar, m.fixedMax, 10.0.pow(-m.decimals))
            val lo = ticks.first()
            val hi = ticks.last()
            val gutter = if (week) 0f else 40.dp.toPx()   // 28일은 점마다 값을 쓰지 않으므로 오른쪽에 눈금 값을 둔다
            val top = (if (week) 18 else 8).dp.toPx()
            val axis = size.height - (if (week) 34 else 20).dp.toPx()
            val bottom = axis - (if (week && !m.bar) 14 else 0).dp.toPx()   // 선 아래쪽 값 글자 자리
            val plotW = size.width - gutter
            val slot = plotW / dates.size
            fun x(i: Int) = slot * (i + 0.5f)
            fun y(value: Double) = bottom - (bottom - top) * ((value - lo) / (hi - lo)).toFloat()
            fun label(text: String, cx: Float, cy: Float, sp: Int, color: Color, bold: Boolean = false, left: Boolean = false) {
                val r = measurer.measure(text, TextStyle(fontSize = sp.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal), maxLines = 1, softWrap = false)
                drawText(r, color, Offset(if (left) cx else cx - r.size.width / 2f, cy - r.size.height / 2f))
            }

            selected?.let { s ->
                val w = max(slot - 2.dp.toPx(), 6.dp.toPx())
                drawRoundRect(muted.copy(alpha = 0.14f), Offset(x(s) - w / 2, 0f), Size(w, size.height), CornerRadius(6.dp.toPx()))
            }
            ticks.forEach { t ->
                drawLine(muted.copy(alpha = if (t == lo) 0.35f else 0.14f), Offset(0f, y(t)), Offset(plotW, y(t)), 1.dp.toPx())
                if (!week) label(m.short(t), plotW + 6.dp.toPx(), y(t), 10, muted, left = true)
            }

            if (m.bar) values.forEachIndexed { i, value ->
                if (value != null) {
                    val h = max(bottom - y(value), 2.dp.toPx())
                    val w = min(24.dp.toPx(), max(slot - 3.dp.toPx(), 3.dp.toPx()))
                    val r = CornerRadius(min(4.dp.toPx(), h))
                    val rect = Rect(Offset(x(i) - w / 2, bottom - h), Size(w, h))
                    drawPath(Path().apply { addRoundRect(RoundRect(rect, topLeft = r, topRight = r)) }, tone)
                }
            } else {
                val pts = values.mapIndexedNotNull { i, value -> value?.let { i to it } }
                val path = Path()
                pts.forEachIndexed { k, (i, value) ->
                    // 3일 넘게 비면 선을 끊어 "기록 없음"을 드러낸다
                    if (k > 0 && i - pts[k - 1].first <= 3) path.lineTo(x(i), y(value)) else path.moveTo(x(i), y(value))
                }
                drawPath(path, tone, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                pts.forEach { (i, value) -> drawCircle(tone, (if (week) 4f else 2.5f).dp.toPx(), Offset(x(i), y(value))) }
            }

            // 값과 날짜 — 막대·점과 같은 칸 가운데
            dates.forEachIndexed { i, d ->
                val isToday = i == last
                val color = if (isToday) ink else muted
                if (week) {
                    values[i]?.let { label(m.short(it), x(i), y(it) + (if (!m.bar && isValley(values, i)) 12 else -11).dp.toPx(), 11, ink, bold = true) }
                    label(if (isToday) "오늘" else TrendMath.weekday(d), x(i), axis + 12.dp.toPx(), 11, color, bold = isToday)
                    label(TrendMath.monthDay(d), x(i), axis + 26.dp.toPx(), 10, color)
                } else if ((last - i) % 7 == 0) {
                    label(if (isToday) "오늘" else TrendMath.monthDay(d), x(i), axis + 12.dp.toPx(), 10, color, bold = isToday)
                }
            }
        }
    }
}
