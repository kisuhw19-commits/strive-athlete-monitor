package com.sitng13.strivesync.ui

import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch

/** 되돌리기 어려운 동작 앞에서 한 번 더 묻는다 */
@Composable
fun ConfirmDialog(title: String, body: String, confirm: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(body) },
        confirmButton = { TextButton(onClick = { onDismiss(); onConfirm() }) { Text(confirm, color = MaterialTheme.colorScheme.error) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } }
    )
}

@Composable
fun LogoutButton(modifier: Modifier = Modifier, enabled: Boolean = true, onLogout: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf(false) }
    OutlinedButton(onClick = { asking = true }, enabled = enabled, modifier = modifier) {
        Text("로그아웃", color = MaterialTheme.colorScheme.error)
    }
    if (asking) ConfirmDialog(
        "로그아웃할까요?", "다시 쓰려면 이메일과 비밀번호를 입력해야 합니다.", "로그아웃",
        onDismiss = { asking = false }
    ) { scope.launch { onLogout() } }
}
