package com.sitng13.strivesync.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.stats.InjuryEntry
import com.sitng13.strivesync.stats.PlayerInfo
import com.sitng13.strivesync.stats.PlayerStats

/**
 * 선수 본인 '내 상태' — get_my_stats() RPC 결과 시각화.
 * iOS MyStatsView 패리티 (3-섹션 아코디언 + 추이 차트는 TrendCharts.kt).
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
                val today = s.today_iso ?: java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).toString()

                ProfileHeader(s.player)
                WeekScheduleSection(app, reloadTick)

                AccordionSection(
                    title = "운동 지표 (GPS · RPE)",
                    icon = Icons.Filled.DirectionsRun,
                    isOpen = openedSection == SectionKey.WORKOUT,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WORKOUT) null else SectionKey.WORKOUT
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else TrendSection(days, today, TrendMetric.WORKOUT)
                }

                AccordionSection(
                    title = "웰니스 (모닝)",
                    icon = Icons.Filled.Favorite,
                    isOpen = openedSection == SectionKey.WELLNESS,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WELLNESS) null else SectionKey.WELLNESS
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else TrendSection(days, today, TrendMetric.WELLNESS)
                }

                AccordionSection(
                    title = "웨어러블 (HRV · RHR · 수면)",
                    icon = Icons.Filled.Watch,
                    isOpen = openedSection == SectionKey.WEARABLE,
                    onToggle = {
                        openedSection = if (openedSection == SectionKey.WEARABLE) null else SectionKey.WEARABLE
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else TrendSection(days, today, TrendMetric.WEARABLE)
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
