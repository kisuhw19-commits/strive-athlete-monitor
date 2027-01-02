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
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.stats.InjuryEntry
import kotlinx.coroutines.launch

/**
 * "기록" 탭 — 운동·컨디션·수면과 심박 차트, 통증 기록, 신체 기록. iOS MyStatsView 와 같은 동작.
 * §6.2 Q8: 처방 노출 X (Tier/raw/추세만).
 */
@Composable
fun MyStatsScreen(app: StriveSyncApp, model: StatsModel, training: TrainingModel = remember { TrainingModel { app.training.fetch(it) } }, onInputOpen: (Boolean) -> Unit = {}) {
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf(false) }
    var showBody by remember { mutableStateOf(false) }
    var showLessons by remember { mutableStateOf(false) }
    val stats = model.stats
    val errorMessage = model.errorMessage
    val reload: () -> Unit = { scope.launch { model.reload() }; scope.launch { training.reload() } }

    LaunchedEffect(Unit) { if (model.stats?.ok != true) model.reload() }
    LaunchedEffect(Unit) { training.reload() }
    LaunchedEffect(input) { onInputOpen(input) }
    if (input) { SessionInputScreen(app, ConditionMode.SESSION, onClose = { input = false; reload() }); return }

    if (showBody) {
        BodyCompositionScreen(app, onClose = { showBody = false })
        return
    }

    if (showLessons) { CenterLessonsScreen(app) { showLessons = false }; return }

    ScreenColumn("기록", 12.dp, trailing = {
        IconButton(onClick = reload, enabled = !model.isLoading) {
            Icon(Icons.Filled.Refresh, contentDescription = "새로고침", tint = appColors.topbarText)
        }
    }) {

        when {
            model.isLoading && stats == null -> LoadingCard()
            errorMessage != null && stats?.ok != true -> ErrorCard(errorMessage, reload)
            stats != null && stats.ok -> {
                val s = stats
                val days = s.last_7d ?: emptyList()
                val today = s.today_iso ?: java.time.LocalDate.now(java.time.ZoneId.of("Asia/Seoul")).toString()

                if (model.refreshFailed) Text("새로고침하지 못했어요. 마지막으로 불러온 기록입니다.", fontSize = 13.sp, color = appColors.muted)

                AccordionSection(
                    title = "훈련 데이터",
                    detail = "GPS · RPE · 훈련 부하",
                    icon = Icons.Filled.DirectionsRun,
                    isOpen = training.section == SectionKey.TRAINING,
                    onToggle = {
                        training.section = if (training.section == SectionKey.TRAINING) null else SectionKey.TRAINING
                    }
                ) {
                    TrainingSection(training, Config.isCenter, onDate = { scope.launch { training.go(it) } }, onRetry = { scope.launch { training.reload() } }, onInput = { input = true })
                }

                AccordionSection(
                    title = "컨디션 (피로도 · 근육통)",
                    icon = Icons.Filled.Favorite,
                    isOpen = training.section == SectionKey.WELLNESS,
                    onToggle = {
                        training.section = if (training.section == SectionKey.WELLNESS) null else SectionKey.WELLNESS
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else TrendSection(days, today, TrendMetric.WELLNESS)
                }

                AccordionSection(
                    title = "수면과 심박 (HRV · 안정시 심박)",
                    icon = Icons.Filled.Watch,
                    isOpen = training.section == SectionKey.WEARABLE,
                    onToggle = {
                        training.section = if (training.section == SectionKey.WEARABLE) null else SectionKey.WEARABLE
                    }
                ) {
                    if (days.isEmpty()) EmptyHint("최근 데이터 없음") else TrendSection(days, today, TrendMetric.WEARABLE)
                }

                InjuriesCard(s.injuries_30d ?: emptyList())
                if (Config.isCenter) MenuCard("레슨 기록", "레슨 때 한 운동과 무게", Icons.Filled.FitnessCenter) { showLessons = true }
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(appColors.card).clickable { showBody = true }.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Filled.Person, contentDescription = null, tint = appColors.link)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text("신체 기록", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                        Text("체중, 체지방, 골격근 입력", fontSize = 13.sp, color = appColors.muted)
                    }
                    Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = appColors.muted)
                }
            }
            else -> ErrorCard(UserText.clean(stats?.error, UserText.LOAD), reload)
        }
    }
}

enum class SectionKey { TRAINING, WELLNESS, WEARABLE }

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
    detail: String? = null,
    content: @Composable () -> Unit,
) {
    val rotation by animateFloatAsState(targetValue = if (isOpen) 180f else 0f, label = "caret")
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(appColors.card)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(icon, contentDescription = null, tint = appColors.link)
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                detail?.let { Text(it, fontSize = 13.sp, color = appColors.muted) }
            }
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
            .background(appColors.card)
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Warning, contentDescription = null, tint = appColors.warn)
            Spacer(Modifier.width(6.dp))
            Text("기록을 불러오지 못했어요", fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(4.dp))
        Text(message, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        LineButton(onClick = onRetry) {
            Icon(Icons.Filled.Refresh, contentDescription = null)
            Spacer(Modifier.width(4.dp))
            Text("다시 시도")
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
                .background(appColors.card)
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = appColors.good)
            Spacer(Modifier.width(6.dp))
            Text("최근 30일 통증·부상 기록 없음", fontSize = 13.sp)
        }
    } else {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(appColors.card)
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
