package com.sitng13.strivesync.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.stats.DayPoint
import com.sitng13.strivesync.stats.InjuryEntry
import com.sitng13.strivesync.stats.PlayerInfo
import com.sitng13.strivesync.stats.PlayerStats

/**
 * 선수 본인 '내 상태' — get_my_stats() RPC 결과 시각화.
 * iOS MyStatsView 포팅. §6.2 Q8: 처방은 노출하지 않음 (Tier/raw/추세만).
 */
@Composable
fun MyStatsScreen(app: StriveSyncApp) {
    var stats by remember { mutableStateOf<PlayerStats?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var reloadTick by remember { mutableStateOf(0) }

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
            Text("내 상태", fontSize = 22.sp, fontWeight = FontWeight.Bold)
            IconButton(onClick = { reloadTick++ }, enabled = !isLoading) {
                Icon(Icons.Filled.Refresh, contentDescription = "새로고침")
            }
        }

        when {
            isLoading && stats == null -> LoadingCard()
            errorMessage != null -> ErrorCard(errorMessage!!) { reloadTick++ }
            stats != null && stats!!.ok -> {
                val s = stats!!
                ProfileHeader(s.player)
                TodayCard(s)
                if (s.today?.hasWellness == true) WellnessTodayCard(s)
                if (s.today?.hasGPS == true) GpsTodayCard(s)
                val last7 = s.last_7d ?: emptyList()
                if (last7.isNotEmpty()) {
                    TrendCard(
                        title = "최근 7일 HRV",
                        color = colorMint,
                        values = last7.mapNotNull { it.hrv },
                        unit = "ms",
                        format = "%.0f"
                    )
                    TrendCard(
                        title = "최근 7일 수면",
                        color = colorIndigo,
                        values = last7.mapNotNull { it.sleep },
                        unit = "h",
                        format = "%.1f"
                    )
                    RpeCard(last7)
                    WellnessTrendSection(last7)
                    GpsTrendSection(last7)
                }
                InjuriesCard(s.injuries_30d ?: emptyList())
                HintCard(s)
            }
            else -> ErrorCard(stats?.error ?: "데이터 없음") { reloadTick++ }
        }
    }
}

// ── Cards ─────────────────────────────────────────────

@Composable
private fun LoadingCard() {
    Card(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.padding(20.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            Spacer(Modifier.width(10.dp))
            Text("불러오는 중…", fontSize = 13.sp)
        }
    }
}

@Composable
private fun ErrorCard(message: String, onRetry: () -> Unit) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Warning, contentDescription = null, tint = colorOrange)
                Spacer(Modifier.width(8.dp))
                Text("데이터 불러오기 실패", fontWeight = FontWeight.Bold, fontSize = 15.sp)
            }
            Text(message, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            OutlinedButton(onClick = onRetry, modifier = Modifier.padding(top = 4.dp)) {
                Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text("다시 시도")
            }
        }
    }
}

@Composable
private fun ProfileHeader(player: PlayerInfo?) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(52.dp)
                    .clip(RoundedCornerShape(26.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(MaterialTheme.colorScheme.primary, MaterialTheme.colorScheme.tertiary)
                        )
                    ),
                contentAlignment = Alignment.Center
            ) {
                val jersey = player?.jersey?.takeIf { it.isNotBlank() }
                Text(
                    text = if (jersey != null) "#$jersey" else "⚽",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp
                )
            }
            Spacer(Modifier.width(14.dp))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = player?.display_name ?: player?.id ?: "선수",
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    player?.position?.takeIf { it.isNotBlank() }?.let { pos ->
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .padding(horizontal = 8.dp, vertical = 3.dp)
                        ) {
                            Text(pos, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    player?.team_id?.takeIf { it.isNotBlank() }?.let { team ->
                        Text(team, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

@Composable
private fun TodayCard(stats: PlayerStats) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("오늘 (${stats.today_iso ?: ""})", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                stats.report_today?.tier?.let { tier ->
                    val tc = tierColor(tier)
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(tc.copy(alpha = 0.18f))
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    ) {
                        Text("Tier $tier", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = tc)
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatPill("HRV", stats.today?.displayHRV, "%.0f", "ms", colorMint, Modifier.weight(1f))
                StatPill("RHR", stats.today?.displayRHR, "%.0f", "bpm", colorPink, Modifier.weight(1f))
                StatPill("수면", stats.today?.displaySleep, "%.1f", "h", colorIndigo, Modifier.weight(1f))
            }
            val today = stats.today
            if (today?.rpe != null) {
                HorizontalDivider()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.DirectionsRun, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("오늘 세션: RPE ${today.rpe.toInt()}", fontSize = 13.sp)
                    today.duration_min?.let { dur ->
                        Spacer(Modifier.width(6.dp))
                        Text("· ${dur.toInt()}분", fontSize = 13.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Spacer(Modifier.weight(1f))
                    today.srpe_au?.let { srpe ->
                        Text("sRPE ${srpe.toInt()}", fontSize = 11.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
            if (today?.displayHRV == null &&
                today?.displayRHR == null &&
                today?.displaySleep == null
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.Info, contentDescription = null,
                        modifier = Modifier.size(14.dp),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(6.dp))
                    Text("오늘 측정값 없음 — '동기화' 탭에서 전송하거나 수동 입력해주세요.",
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
private fun StatPill(
    label: String,
    value: Double?,
    format: String,
    unit: String,
    color: Color,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(color.copy(alpha = 0.12f))
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(label, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (value != null) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(String.format(format, value), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(2.dp))
                Text(unit, fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 2.dp))
            }
        } else {
            Text("—", fontSize = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun TrendCard(
    title: String,
    color: Color,
    values: List<Double>,
    unit: String,
    format: String
) {
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(title, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                values.lastOrNull()?.let { last ->
                    Text(
                        "최근 ${String.format(format, last)} $unit",
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            Sparkline(values = values, color = color,
                modifier = Modifier.fillMaxWidth().height(60.dp))
        }
    }
}

@Composable
private fun RpeCard(days: List<DayPoint>) {
    val sessionCount = days.count { it.rpe != null }
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("최근 7일 훈련 부하 (RPE)", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                Text("${sessionCount}회 세션", fontSize = 11.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Row(
                modifier = Modifier.fillMaxWidth().height(80.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                days.forEach { d ->
                    val rpe = d.rpe
                    val barHeightDp = ((rpe ?: 0.0) * 6.0).coerceAtLeast(2.0)
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.Bottom,
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(barHeightDp.dp)
                                .clip(RoundedCornerShape(3.dp))
                                .background(
                                    Brush.verticalGradient(
                                        listOf(
                                            rpeBarColor(rpe),
                                            rpeBarColor(rpe).copy(alpha = 0.7f)
                                        )
                                    )
                                )
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(shortDay(d.date), fontSize = 9.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

// ── Wellness (모닝 셀프리포트 — Google Sheets 유입) ───

@Composable
private fun WellnessTodayCard(stats: PlayerStats) {
    val t = stats.today ?: return
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.WbSunny, contentDescription = null, tint = colorYellow)
                    Spacer(Modifier.width(6.dp))
                    Text("오늘 모닝 웰니스", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                t.wellness_total?.let { total ->
                    val c = wellnessTotalColor(total)
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(c.copy(alpha = 0.2f))
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    ) {
                        Text("${total.toInt()} / 50", fontSize = 11.sp,
                            fontWeight = FontWeight.Bold, color = c)
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                WellnessPill("수면",   t.wellness_sleep,    colorIndigo, Modifier.weight(1f))
                WellnessPill("피로",   t.wellness_fatigue,  colorTeal,   Modifier.weight(1f))
                WellnessPill("근육통", t.wellness_soreness, colorPink,   Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                WellnessPill("스트레스", t.wellness_stress, colorPurple, Modifier.weight(1f))
                WellnessPill("기분",     t.wellness_mood,   colorOrange, Modifier.weight(1f))
                WeightPill(t.weight_kg, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun WellnessPill(label: String, value: Double?, color: Color, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(color.copy(alpha = 0.12f))
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text(label, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (value != null) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text("${value.toInt()}", fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(2.dp))
                Text("/10", fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 2.dp))
            }
        } else {
            Text("—", fontSize = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun WeightPill(weight: Double?, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(colorBrown.copy(alpha = if (weight != null) 0.12f else 0.06f))
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Text("체중", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (weight != null) {
            Row(verticalAlignment = Alignment.Bottom) {
                Text(String.format("%.1f", weight), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(2.dp))
                Text("kg", fontSize = 10.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 2.dp))
            }
        } else {
            Text("—", fontSize = 18.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun WellnessTrendSection(days: List<DayPoint>) {
    val hasTotal = days.any { it.wellness_total != null }
    val hasWeight = days.any { it.weight_kg != null }
    if (hasTotal) {
        TrendCard(
            title = "최근 7일 웰니스 합계",
            color = colorYellow,
            values = days.mapNotNull { it.wellness_total },
            unit = "/ 50",
            format = "%.0f"
        )
    }
    if (hasWeight) {
        TrendCard(
            title = "최근 7일 체중",
            color = colorBrown,
            values = days.mapNotNull { it.weight_kg },
            unit = "kg",
            format = "%.1f"
        )
    }
}

// ── GPS (코치 Catapult CSV 업로드) ──────────────────

@Composable
private fun GpsTodayCard(stats: PlayerStats) {
    val t = stats.today ?: return
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.LocationOn, contentDescription = null, tint = colorCyan)
                    Spacer(Modifier.width(6.dp))
                    Text("오늘 GPS", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text("Catapult", fontSize = 10.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatPill("총 거리", t.total_distance_m?.let { it / 1000.0 }, "%.2f", "km", colorCyan, Modifier.weight(1f))
                StatPill("고속주행", t.hsr_distance_m, "%.0f", "m", colorOrange, Modifier.weight(1f))
                StatPill("스프린트", t.sprint_distance_m, "%.0f", "m", colorRed, Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatPill("최고속도", t.max_velocity_kmh, "%.1f", "km/h", colorPink, Modifier.weight(1f))
                StatPill("Player Load", t.player_load, "%.0f", "AU", colorPurple, Modifier.weight(1f))
                StatPill("분당 거리", t.distance_per_min_m, "%.0f", "m/min", colorTeal, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun GpsTrendSection(days: List<DayPoint>) {
    val dists = days.mapNotNull { it.total_distance_m }
    val hsrs  = days.mapNotNull { it.hsr_distance_m }
    val loads = days.mapNotNull { it.player_load }
    if (dists.isNotEmpty()) {
        TrendCard(
            title = "최근 7일 총 거리",
            color = colorCyan,
            values = days.mapNotNull { it.total_distance_m?.div(1000.0) },
            unit = "km",
            format = "%.2f"
        )
    }
    if (hsrs.isNotEmpty()) {
        TrendCard(
            title = "최근 7일 고속주행 거리",
            color = colorOrange,
            values = hsrs,
            unit = "m",
            format = "%.0f"
        )
    }
    if (loads.isNotEmpty()) {
        TrendCard(
            title = "최근 7일 Player Load",
            color = colorPurple,
            values = loads,
            unit = "AU",
            format = "%.0f"
        )
    }
}

@Composable
private fun InjuriesCard(injuries: List<InjuryEntry>) {
    Card(modifier = Modifier.fillMaxWidth()) {
        if (injuries.isEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = colorGreen)
                Spacer(Modifier.width(8.dp))
                Text("최근 30일 통증·부상 기록 없음", fontSize = 13.sp)
            }
        } else {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("최근 통증 기록 (30일)", fontSize = 15.sp, fontWeight = FontWeight.Bold)
                injuries.forEach { inj ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(shortDate(inj.date), fontSize = 11.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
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
}

@Composable
private fun HintCard(stats: PlayerStats) {
    val hint = selfHint(stats)
    Card(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(hint.icon, contentDescription = null, tint = hint.color)
                Spacer(Modifier.width(8.dp))
                Text(hint.title, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            }
            Text(hint.body, fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// ── Sparkline (area + line + dots) ────────────────────

@Composable
private fun Sparkline(values: List<Double>, color: Color, modifier: Modifier = Modifier) {
    if (values.size < 2) {
        Box(modifier = modifier, contentAlignment = Alignment.Center) {
            Text("데이터 2일 이상 필요", fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        return
    }
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val minV = values.min()
        val maxV = values.max()
        val range = (maxV - minV).coerceAtLeast(0.01)
        val step = if (values.size > 1) w / (values.size - 1) else w

        val pts = values.mapIndexed { i, v ->
            val x = i * step
            val y = (h - ((v - minV) / range).toFloat() * h).toFloat()
            Offset(x, y)
        }

        // area
        val area = Path().apply {
            moveTo(0f, h)
            pts.forEach { lineTo(it.x, it.y) }
            lineTo(w, h)
            close()
        }
        drawPath(area, color = color.copy(alpha = 0.18f))

        // line
        val line = Path().apply {
            pts.forEachIndexed { i, o ->
                if (i == 0) moveTo(o.x, o.y) else lineTo(o.x, o.y)
            }
        }
        drawPath(line, color = color, style = Stroke(width = 2.dp.toPx()))

        // dots
        pts.forEach { o ->
            drawCircle(color = color, radius = 2.5.dp.toPx(), center = o)
        }
    }
}

// ── Helpers ───────────────────────────────────────────

private fun shortDate(iso: String): String =
    if (iso.length >= 10) iso.substring(5, 10) else iso  // "MM-DD"

private fun shortDay(iso: String): String =
    if (iso.length >= 10) iso.substring(8, 10) else iso  // "DD"

private val colorMint = Color(0xFF34D399)
private val colorIndigo = Color(0xFF6366F1)
private val colorPink = Color(0xFFEC4899)
private val colorOrange = Color(0xFFF59E0B)
private val colorGreen = Color(0xFF10B981)
private val colorRed = Color(0xFFEF4444)
private val colorGray = Color(0xFF9CA3AF)
private val colorYellow = Color(0xFFEAB308)
private val colorTeal = Color(0xFF14B8A6)
private val colorPurple = Color(0xFFA855F7)
private val colorBrown = Color(0xFF92400E)
private val colorCyan = Color(0xFF06B6D4)

private fun wellnessTotalColor(total: Double): Color = when {
    total >= 40 -> colorGreen
    total >= 30 -> colorMint
    total >= 20 -> colorOrange
    else -> colorRed
}

private fun tierColor(tier: String): Color = when (tier) {
    "T0" -> colorGray
    "T1" -> colorGreen
    "T2" -> colorMint
    "T3" -> colorOrange
    "T4" -> colorRed
    else -> colorIndigo
}

private fun rpeBarColor(rpe: Double?): Color {
    if (rpe == null) return colorGray.copy(alpha = 0.3f)
    return when {
        rpe < 4.0 -> colorGreen
        rpe < 7.0 -> colorMint
        rpe < 9.0 -> colorOrange
        else -> colorRed
    }
}

private data class SelfHint(
    val title: String,
    val body: String,
    val icon: androidx.compose.ui.graphics.vector.ImageVector,
    val color: Color
)

private fun selfHint(stats: PlayerStats): SelfHint {
    // §6.2 Q8: 처방 X. 일반적 리플렉션 질문만.
    if (stats.today?.injury_reported == true) {
        return SelfHint(
            "통증 기록 있음",
            "오늘 통증 부위를 코치에게 공유했는지 확인해주세요.",
            Icons.Filled.MedicalServices,
            colorOrange
        )
    }
    stats.today?.displayHRV?.let { hrv ->
        if (hrv < 25) return SelfHint(
            "회복 상태 확인",
            "오늘 HRV 가 평소보다 낮게 측정됐을 수 있어요. 수면·수분 섭취·가벼운 몸풀기를 신경써보세요.",
            Icons.Filled.Favorite,
            colorPink
        )
    }
    stats.today?.displaySleep?.let { sleep ->
        if (sleep < 6) return SelfHint(
            "수면 부족",
            "오늘 수면이 6시간 미만이에요. 오늘 저녁 일찍 잠자리에 드는 것을 고려해보세요.",
            Icons.Filled.NightsStay,
            colorIndigo
        )
    }
    return SelfHint(
        "좋은 하루",
        "컨디션 지표에 특이 신호 없음. 평소 루틴 유지!",
        Icons.Filled.AutoAwesome,
        colorGreen
    )
}
