package com.sitng13.strivesync.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.stats.DayPoint
import com.sitng13.strivesync.stats.InjuryEntry
import com.sitng13.strivesync.stats.PlayerInfo
import com.sitng13.strivesync.stats.PlayerStats
import kotlin.math.max
import kotlin.math.min

/**
 * 선수 본인 '내 상태' — get_my_stats() RPC 결과 시각화.
 * iOS MyStatsView 패리티 (3-섹션 아코디언 + Canvas 추이 차트).
 * §6.2 Q8: 처방 노출 X (Tier/raw/추세만).
 */
@Composable
fun MyStatsScreen(app: StriveSyncApp) {
    var stats by remember { mutableStateOf<PlayerStats?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var reloadTick by remember { mutableStateOf(0) }
    var openedSection by remember { mutableStateOf<SectionKey?>(null) }

    LaunchedEffect(reloadTick) {
        isLoading = true
        errorMessage = null
        try {
            val r = app.stats.fetch()
            stats = r
            if (!r.ok) errorMessage = r.error ?: "알 수 없는 오류"
        } catch (e: Exception) {
            errorMessage = e.localizedMessage ?: "오류"
        } finally {
            isLoading = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("HOME", fontSize = 22.sp, fontWeight = FontWeight.Bold)
            IconButton(onClick = { reloadTick++ }, enabled = !isLoading) {
                Icon(Icons.Filled.Refresh, contentDescription = "새로고침")
            }
        }

        when {
            isLoading && stats == null -> LoadingCard()
            errorMessage != null -> ErrorCard(errorMessage!!) { reloadTick++ }
            stats != null && stats!!.ok -> {
                val s = stats!!
                val days = s.last_7d ?: emptyList()

                ProfileHeader(s.player)

                AccordionSection(
                    title = "운동 지표 (GPS · RPE)",
                    icon = Icons.Filled.DirectionsRun,
                    isOpen = openedSection == SectionKey.WORKOUT,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WORKOUT) null else SectionKey.WORKOUT
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else WorkoutTrendCharts(days)
                }

                AccordionSection(
                    title = "웰니스 (모닝)",
                    icon = Icons.Filled.Favorite,
                    isOpen = openedSection == SectionKey.WELLNESS,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WELLNESS) null else SectionKey.WELLNESS
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else WellnessTrendCharts(days)
                }

                AccordionSection(
                    title = "웨어러블 (HRV · RHR · 수면)",
                    icon = Icons.Filled.Watch,
                    isOpen = openedSection == SectionKey.WEARABLE,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WEARABLE) null else SectionKey.WEARABLE
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else WearableTrendCharts(days)
                }

                InjuriesCard(s.injuries_30d ?: emptyList())
                HintCard(s)
            }
            else -> ErrorCard(stats?.error ?: "데이터 없음") { reloadTick++ }
        }
    }
}

enum class SectionKey { WORKOUT, WELLNESS, WEARABLE }

// 색상 상수 (iOS 와 동기화)
val colorPink = Color(0xFFEC4899)
val colorRed = Color(0xFFEF4444)
val colorOrange = Color(0xFFF97316)
val colorYellow = Color(0xFFEAB308)
val colorGreen = Color(0xFF22C55E)
val colorMint = Color(0xFF14B8A6)
val colorBlue = Color(0xFF3B82F6)
val colorIndigo = Color(0xFF6366F1)
val colorPurple = Color(0xFFA855F7)
val colorBrown = Color(0xFF92400E)

// ─── Accordion Section ─────────────────────────────────────

@Composable
private fun AccordionSection(
    title: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    isOpen: Boolean,
    onToggle: () -> Unit,
    content: @Composable () -> Unit,
) {
    val rotation by animateFloatAsState(targetValue = if (isOpen) 180f else 0f, label = "caret")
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
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Spacer(Modifier.width(10.dp))
            Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            Icon(
                Icons.Filled.KeyboardArrowDown,
                contentDescription = if (isOpen) "접기" else "펼치기",
                modifier = Modifier.rotate(rotation),
                tint = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        AnimatedVisibility(
            visible = isOpen,
            enter = fadeIn() + expandVertically(),
            exit = fadeOut() + shrinkVertically()
        ) {
            Column(modifier = Modifier.padding(horizontal = 16.dp).padding(bottom = 14.dp)) {
                content()
            }
        }
    }
}

// ─── Trend Charts ──────────────────────────────────────────

@Composable
private fun WorkoutTrendCharts(days: List<DayPoint>) {
    val recent = days.takeLast(14)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MetricTrendChart("Total Distance", "m", colorBlue, recent.map { it.date to it.total_distance_m }, 0)
        MetricTrendChart("HSR (High-Speed)", "m", colorOrange, recent.map { it.date to it.hsr_distance_m }, 0)
        MetricTrendChart("Sprint Distance", "m", colorRed, recent.map { it.date to it.sprint_distance_m }, 0)
        MetricTrendChart("Max Velocity", "km/h", colorPurple, recent.map { it.date to it.max_velocity_kmh }, 1)
        MetricTrendChart("Player Load", "", colorIndigo, recent.map { it.date to it.player_load }, 0)
        MetricTrendChart("RPE", "", colorGreen, recent.map { it.date to it.rpe }, 1)
        MetricTrendChart("Training Load (sRPE)", "AU", colorMint, recent.map { it.date to it.srpe_au }, 0)
    }
}

@Composable
private fun WellnessTrendCharts(days: List<DayPoint>) {
    val recent = days.takeLast(14)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MetricTrendChart("총점", "", colorYellow, recent.map { it.date to it.wellness_total }, 1)
        MetricTrendChart("체중", "kg", colorBrown, recent.map { it.date to it.weight_kg }, 1)
        MetricTrendChart("수면", "/5", colorIndigo, recent.map { it.date to it.wellness_sleep }, 0)
        MetricTrendChart("피로도", "/5", colorOrange, recent.map { it.date to it.wellness_fatigue }, 0)
        MetricTrendChart("근육 통증", "/5", colorRed, recent.map { it.date to it.wellness_soreness }, 0)
        MetricTrendChart("스트레스", "/5", colorPink, recent.map { it.date to it.wellness_stress }, 0)
        MetricTrendChart("기분", "/5", colorGreen, recent.map { it.date to it.wellness_mood }, 0)
    }
}

@Composable
private fun WearableTrendCharts(days: List<DayPoint>) {
    val recent = days.takeLast(14)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        MetricTrendChart("HRV", "ms", colorPink, recent.map { it.date to it.hrv }, 0)
        MetricTrendChart("RHR", "bpm", colorRed, recent.map { it.date to it.rhr }, 0)
        MetricTrendChart("수면", "h", colorIndigo, recent.map { it.date to it.sleep }, 1)
    }
}

@Composable
private fun MetricTrendChart(
    title: String,
    unit: String,
    color: Color,
    data: List<Pair<String, Double?>>,
    decimals: Int,
) {
    val points = data.mapNotNull { (d, v) -> if (v != null) d to v else null }
    val lastValue = points.lastOrNull()?.second

    fun fmt(v: Double): String = if (decimals == 0) "${v.toInt()}" else "%.${decimals}f".format(v)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surface)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.weight(1f))
            if (lastValue != null) {
                Text(
                    "${fmt(lastValue)} $unit".trim(),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = color
                )
            }
        }
        if (points.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxWidth().height(100.dp),
                contentAlignment = Alignment.Center
            ) {
                Text("데이터 없음", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            LineChartCanvas(points = points, color = color, decimals = decimals)
        }
    }
}

@Composable
private fun LineChartCanvas(
    points: List<Pair<String, Double>>,
    color: Color,
    decimals: Int,
) {
    val values = points.map { it.second }
    val labels = points.map { it.first }
    val yMin = values.min()
    val yMax = values.max()
    val yPad = (yMax - yMin).let { if (it <= 0) max(1.0, yMax * 0.1) else it * 0.15 }
    val yLo = yMin - yPad
    val yHi = yMax + yPad
    val yRange = max(yHi - yLo, 0.0001)
    val labelColor = MaterialTheme.colorScheme.onSurfaceVariant.toArgb()
    val gridColor = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.15f)

    Canvas(modifier = Modifier.fillMaxWidth().height(130.dp)) {
        val w = size.width
        val h = size.height
        val padLeft = 0f
        val padRight = 0f
        val padTop = 20f    // 값 라벨 공간
        val padBottom = 22f // x축 날짜 라벨 공간
        val innerW = w - padLeft - padRight
        val innerH = h - padTop - padBottom

        // y축 그리드 (3줄)
        for (i in 0..2) {
            val yy = padTop + innerH * i / 2f
            drawLine(
                color = gridColor,
                start = Offset(padLeft, yy),
                end = Offset(padLeft + innerW, yy),
                strokeWidth = 1f
            )
        }

        if (values.size == 1) {
            // 단일 포인트
            val x = padLeft + innerW / 2f
            val y = padTop + innerH * (1f - ((values[0] - yLo) / yRange).toFloat())
            drawCircle(color = color, radius = 4f, center = Offset(x, y))
            drawContext.canvas.nativeCanvas.drawText(
                if (decimals == 0) "${values[0].toInt()}" else "%.${decimals}f".format(values[0]),
                x, y - 8f,
                android.graphics.Paint().apply {
                    setColor(labelColor)
                    textSize = 22f
                    textAlign = android.graphics.Paint.Align.CENTER
                    isFakeBoldText = true
                }
            )
        } else {
            val stepX = innerW / (values.size - 1).toFloat()
            val pathLine = Path()
            val pathArea = Path().apply {
                moveTo(padLeft, padTop + innerH)
            }
            values.forEachIndexed { i, v ->
                val x = padLeft + stepX * i
                val y = padTop + innerH * (1f - ((v - yLo) / yRange).toFloat())
                if (i == 0) pathLine.moveTo(x, y) else pathLine.lineTo(x, y)
                pathArea.lineTo(x, y)
            }
            pathArea.lineTo(padLeft + innerW, padTop + innerH)
            pathArea.close()

            // area fill
            drawPath(path = pathArea, color = color.copy(alpha = 0.12f))
            // line
            drawPath(path = pathLine, color = color, style = Stroke(width = 4f))

            // 포인트 + 값 라벨
            val paintValue = android.graphics.Paint().apply {
                setColor(labelColor)
                textSize = 22f
                textAlign = android.graphics.Paint.Align.CENTER
                isFakeBoldText = true
            }
            values.forEachIndexed { i, v ->
                val x = padLeft + stepX * i
                val y = padTop + innerH * (1f - ((v - yLo) / yRange).toFloat())
                drawCircle(color = color, radius = 4f, center = Offset(x, y))
                drawContext.canvas.nativeCanvas.drawText(
                    if (decimals == 0) "${v.toInt()}" else "%.${decimals}f".format(v),
                    x, y - 8f,
                    paintValue
                )
            }

            // x축 틱 (2~4개)
            val paintLabel = android.graphics.Paint().apply {
                setColor(labelColor)
                textSize = 22f
                textAlign = android.graphics.Paint.Align.CENTER
            }
            val tickCount = min(4, values.size)
            for (t in 0 until tickCount) {
                val idx = if (tickCount == 1) 0 else (t * (values.size - 1)) / (tickCount - 1)
                val label = labels[idx].let { if (it.length >= 10) it.substring(5) else it }
                val x = padLeft + stepX * idx
                drawContext.canvas.nativeCanvas.drawText(
                    label, x, h - 4f, paintLabel
                )
            }
        }
    }
}

// Color → ARGB int helper
private fun Color.toArgb(): Int {
    val a = (alpha * 255).toInt() and 0xff
    val r = (red * 255).toInt() and 0xff
    val g = (green * 255).toInt() and 0xff
    val b = (blue * 255).toInt() and 0xff
    return (a shl 24) or (r shl 16) or (g shl 8) or b
}

@Composable
private fun EmptyHint(message: String) {
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = 14.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(message, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

// ─── Reused cards ──────────────────────────────────────────

@Composable
private fun LoadingCard() {
    Box(
        modifier = Modifier.fillMaxWidth().padding(vertical = 40.dp),
        contentAlignment = Alignment.Center
    ) {
        CircularProgressIndicator()
    }
}

@Composable
private fun ErrorCard(message: String, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Warning, contentDescription = null, tint = colorOrange)
            Spacer(Modifier.width(6.dp))
            Text("데이터 불러오기 실패", fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(4.dp))
        Text(message, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onRetry) {
            Icon(Icons.Filled.Refresh, contentDescription = null)
            Spacer(Modifier.width(4.dp))
            Text("다시 시도")
        }
    }
}

@Composable
private fun ProfileHeader(player: PlayerInfo?) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier.size(52.dp).clip(RoundedCornerShape(26.dp))
                .background(MaterialTheme.colorScheme.primary),
            contentAlignment = Alignment.Center
        ) {
            val jersey = player?.jersey
            Text(
                if (!jersey.isNullOrEmpty()) "#$jersey" else "⚽",
                color = MaterialTheme.colorScheme.onPrimary,
                fontWeight = FontWeight.Bold
            )
        }
        Spacer(Modifier.width(14.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(player?.display_name ?: player?.id ?: "선수", fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (!player?.position.isNullOrEmpty()) {
                    Text(
                        player?.position ?: "",
                        fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(MaterialTheme.colorScheme.secondary.copy(alpha = 0.15f))
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                }
                if (!player?.team_id.isNullOrEmpty()) {
                    Text(player?.team_id ?: "", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun InjuriesCard(injuries: List<InjuryEntry>) {
    if (injuries.isEmpty()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = colorGreen)
            Spacer(Modifier.width(6.dp))
            Text("최근 30일 통증·부상 기록 없음", fontSize = 13.sp)
        }
    } else {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text("최근 통증 기록 (30일)", fontWeight = FontWeight.SemiBold)
            injuries.forEach { inj ->
                Row(modifier = Modifier.fillMaxWidth()) {
                    Text(
                        inj.date.takeLast(5),
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.weight(1f))
                    Text(
                        (inj.pain_areas ?: emptyList()).joinToString(" · "),
                        fontSize = 11.sp,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

@Composable
private fun HintCard(stats: PlayerStats) {
    val (title, body, icon, color) = selfHint(stats)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = color)
            Spacer(Modifier.width(6.dp))
            Text(title, fontWeight = FontWeight.SemiBold)
        }
        Text(body, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

private fun selfHint(
    stats: PlayerStats
): HintData {
    val t = stats.today
    return when {
        t?.injury_reported == true -> HintData(
            "통증 기록 있음",
            "오늘 통증 부위를 코치에게 공유했는지 확인해주세요.",
            Icons.Filled.Warning,
            colorOrange
        )
        (t?.displayHRV ?: 999.0) < 25.0 -> HintData(
            "회복 상태 확인",
            "오늘 HRV 가 평소보다 낮게 측정됐을 수 있어요. 수면·수분 섭취·가벼운 몸풀기를 신경써보세요.",
            Icons.Filled.Favorite,
            colorPink
        )
        (t?.displaySleep ?: 99.0) < 6.0 -> HintData(
            "수면 부족",
            "오늘 수면이 6시간 미만이에요. 저녁 일찍 잠자리에 드는 것을 고려해보세요.",
            Icons.Filled.NightsStay,
            colorIndigo
        )
        else -> HintData(
            "좋은 하루",
            "컨디션 지표에 특이 신호 없음. 평소 루틴 유지!",
            Icons.Filled.Star,
            colorGreen
        )
    }
}

private data class HintData(
    val title: String,
    val body: String,
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
    val color: Color,
)
