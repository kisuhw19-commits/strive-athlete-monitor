package com.sitng13.strivesync.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbTwilight
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.session.SessionPeriod
import kotlinx.coroutines.launch

/**
 * 선수 세션 입력 — iOS SessionInputView 패리티.
 * 오전/오후 + RPE 1~10 + 특이사항 3가지만.
 */
@Composable
fun SessionInputScreen(app: StriveSyncApp) {
    var period by remember { mutableStateOf<SessionPeriod?>(null) }
    var rpe by remember { mutableStateOf(0) }
    var note by remember { mutableStateOf("") }
    var isSubmitting by remember { mutableStateOf(false) }
    var submitResult by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val canSubmit = period != null && rpe > 0 && !isSubmitting

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp)
    ) {
        Text("세션 입력", fontSize = 22.sp, fontWeight = FontWeight.Bold)

        // ① 세션 시간대
        SectionCard(title = "세션 시간대") {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PeriodButton(
                    p = SessionPeriod.MORNING,
                    icon = Icons.Filled.WbSunny,
                    isSelected = period == SessionPeriod.MORNING,
                    onClick = { period = SessionPeriod.MORNING },
                    modifier = Modifier.weight(1f)
                )
                PeriodButton(
                    p = SessionPeriod.AFTERNOON,
                    icon = Icons.Filled.WbTwilight,
                    isSelected = period == SessionPeriod.AFTERNOON,
                    onClick = { period = SessionPeriod.AFTERNOON },
                    modifier = Modifier.weight(1f)
                )
            }
        }

        // ② 운동 강도
        SectionCard(title = "운동 강도 (1-10)") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (1..5).forEach { n ->
                        RpeButton(n = n, selected = rpe == n, onClick = { rpe = n }, modifier = Modifier.weight(1f))
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    (6..10).forEach { n ->
                        RpeButton(n = n, selected = rpe == n, onClick = { rpe = n }, modifier = Modifier.weight(1f))
                    }
                }
                if (rpe > 0) {
                    Text(
                        rpeDescription(rpe),
                        fontSize = 11.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }

        // ③ 특이사항
        SectionCard(title = "특이사항 (선택)") {
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                placeholder = { Text("통증 및 특이사항을 입력하세요") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3,
                maxLines = 6
            )
        }

        // 저장 버튼
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(
                onClick = {
                    scope.launch {
                        val p = period ?: return@launch
                        isSubmitting = true
                        submitResult = null
                        try {
                            val resp = app.sessionInput.submit(p, rpe, note.ifBlank { null })
                            if (resp.ok) {
                                submitResult = "✓ 저장됨"
                                showSuccess = true
                            } else {
                                submitResult = "❌ ${resp.error ?: "실패"}: ${resp.message ?: ""}"
                            }
                        } catch (e: Exception) {
                            submitResult = "❌ ${e.localizedMessage}"
                        } finally {
                            isSubmitting = false
                        }
                    }
                },
                enabled = canSubmit,
                modifier = Modifier.fillMaxWidth()
            ) {
                if (isSubmitting) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                    Spacer(Modifier.width(8.dp))
                    Text("저장 중…")
                } else {
                    Icon(Icons.Filled.Check, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text("저장", fontWeight = FontWeight.Bold)
                }
            }
            submitResult?.let {
                if (!showSuccess) {
                    Text(
                        it, fontSize = 11.sp,
                        color = if (it.startsWith("✓")) Color(0xFF22C55E) else MaterialTheme.colorScheme.error
                    )
                }
            }
        }

        Spacer(Modifier.height(20.dp))
    }

    if (showSuccess) {
        AlertDialog(
            onDismissRequest = { showSuccess = false },
            title = { Text("저장 완료") },
            text = { Text("오늘 세션이 저장됐어요.") },
            confirmButton = {
                TextButton(onClick = {
                    showSuccess = false
                    rpe = 0
                    note = ""
                    period = null
                }) { Text("확인") }
            }
        )
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }
}

@Composable
private fun PeriodButton(
    p: SessionPeriod,
    icon: ImageVector,
    isSelected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val bg = if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(vertical = 18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Icon(icon, contentDescription = null, tint = fg, modifier = Modifier.size(26.dp))
        Text(p.label, color = fg, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RpeButton(
    n: Int,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val color = rpeColor(n)
    val bg = if (selected) color else color.copy(alpha = 0.15f)
    val fg = if (selected) Color.White else color
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .clickable { onClick() }
            .padding(vertical = 14.dp),
        contentAlignment = Alignment.Center
    ) {
        Text("$n", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = fg)
    }
}

private fun rpeColor(n: Int): Color = when (n) {
    in 1..3 -> Color(0xFF22C55E)
    in 4..6 -> Color(0xFF14B8A6)
    in 7..8 -> Color(0xFFF97316)
    else -> Color(0xFFEF4444)
}

private fun rpeDescription(n: Int): String = when (n) {
    in 1..3 -> "회복·저강도"
    in 4..6 -> "중강도 — 대화 가능"
    in 7..8 -> "고강도 — 대화 어려움"
    in 9..10 -> "최대 노력 — 지속 불가"
    else -> ""
}
