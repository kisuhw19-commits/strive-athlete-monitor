package com.sitng13.strivesync.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.body.BodyCompositionEntry
import kotlinx.coroutines.launch

@Composable
fun BodyCompositionScreen(app: StriveSyncApp) {
    var weightKg by remember { mutableStateOf("") }
    var heightCm by remember { mutableStateOf("") }
    var fatMassKg by remember { mutableStateOf("") }
    var fatPct by remember { mutableStateOf("") }
    var skeletalMuscleKg by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }

    var isSubmitting by remember { mutableStateOf(false) }
    var resultMsg by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }

    var history by remember { mutableStateOf<List<BodyCompositionEntry>>(emptyList()) }
    var isLoadingHistory by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        isLoadingHistory = true
        history = runCatching { app.bodyComp.history(20) }.getOrDefault(emptyList())
        isLoadingHistory = false
    }

    val canSubmit = (weightKg.isNotBlank() || heightCm.isNotBlank() || fatMassKg.isNotBlank()
            || fatPct.isNotBlank() || skeletalMuscleKg.isNotBlank()) && !isSubmitting

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.surface)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("신체", fontSize = 22.sp, fontWeight = FontWeight.Bold)

        // 헤더
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(Icons.Filled.Person, contentDescription = null, tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(28.dp))
            Spacer(Modifier.width(10.dp))
            Column {
                Text("체성분 기록", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Text("Inbody 측정 후 수치만 입력. 매일 안 해도 OK.",
                    fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        // 입력 카드
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            NumericRow(label = "체중",     unit = "kg", text = weightKg)         { weightKg = it }
            NumericRow(label = "신장",     unit = "cm", text = heightCm)         { heightCm = it }
            NumericRow(label = "체지방량", unit = "kg", text = fatMassKg)        { fatMassKg = it }
            NumericRow(label = "체지방률", unit = "%",  text = fatPct)           { fatPct = it }
            NumericRow(label = "골격근량", unit = "kg", text = skeletalMuscleKg) { skeletalMuscleKg = it }
            Divider()
            OutlinedTextField(
                value = note, onValueChange = { note = it },
                label = { Text("특이사항 (선택)") },
                placeholder = { Text("측정 시각·조건 등") },
                minLines = 2, maxLines = 4,
                modifier = Modifier.fillMaxWidth()
            )
        }

        // 저장 버튼
        Button(
            onClick = {
                scope.launch {
                    isSubmitting = true
                    resultMsg = null
                    try {
                        val resp = app.bodyComp.submit(
                            weightKg = weightKg.toDoubleOrNull(),
                            heightCm = heightCm.toDoubleOrNull(),
                            fatMassKg = fatMassKg.toDoubleOrNull(),
                            fatPct = fatPct.toDoubleOrNull(),
                            skeletalMuscleKg = skeletalMuscleKg.toDoubleOrNull(),
                            note = note.ifBlank { null }
                        )
                        if (resp.ok) {
                            resultMsg = "✓ 저장됨"
                            showSuccess = true
                        } else {
                            resultMsg = "❌ ${UserText.clean(resp.message, UserText.SAVE)}"
                        }
                    } catch (e: Exception) {
                        resultMsg = "❌ ${UserText.SAVE}"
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
        resultMsg?.takeIf { !showSuccess }?.let {
            Text(it, fontSize = 11.sp,
                color = if (it.startsWith("✓")) Color(0xFF22C55E) else MaterialTheme.colorScheme.error)
        }

        // 이력 카드
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("최근 기록", fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.weight(1f))
                if (isLoadingHistory) CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 1.5.dp)
            }
            if (history.isEmpty() && !isLoadingHistory) {
                Text("아직 기록이 없어요", fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp))
            } else {
                history.forEach { e ->
                    Column {
                        Text(e.date.takeLast(5).replace("-", "."),
                            fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            e.weight_kg?.let          { chip("체중", "%.1fkg".format(it)) }
                            e.fat_pct?.let            { chip("체지방", "%.1f%%".format(it)) }
                            e.skeletal_muscle_kg?.let { chip("골격근", "%.1fkg".format(it)) }
                        }
                        if (!e.note.isNullOrBlank()) {
                            Text(e.note, fontSize = 11.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    if (e != history.last()) Divider()
                }
            }
        }

        Spacer(Modifier.height(20.dp))
    }

    if (showSuccess) {
        AlertDialog(
            onDismissRequest = { showSuccess = false },
            title = { Text("저장 완료") },
            text = { Text("체성분이 기록됐어요.") },
            confirmButton = {
                TextButton(onClick = {
                    showSuccess = false
                    weightKg = ""; heightCm = ""; fatMassKg = ""
                    fatPct = ""; skeletalMuscleKg = ""; note = ""
                    scope.launch {
                        isLoadingHistory = true
                        history = runCatching { app.bodyComp.history(20) }.getOrDefault(emptyList())
                        isLoadingHistory = false
                    }
                }) { Text("확인") }
            }
        )
    }
}

@Composable
private fun NumericRow(label: String, unit: String, text: String, onChange: (String) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 13.sp, modifier = Modifier.weight(1f))
        OutlinedTextField(
            value = text,
            onValueChange = { v -> onChange(v.filter { it.isDigit() || it == '.' }.take(6)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            modifier = Modifier.width(130.dp)
        )
        Spacer(Modifier.width(6.dp))
        Text(unit, fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.width(26.dp))
    }
}

@Composable
private fun chip(label: String, value: String) {
    Row(verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Text(label, fontSize = 10.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(4.dp))
        Text(value, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
    }
}
