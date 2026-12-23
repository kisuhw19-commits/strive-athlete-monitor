package com.sitng13.strivesync.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.SupabaseRpc
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
private data class PasswordResult(val ok: Boolean? = null, val message: String? = null)

/** 성공하면 null, 실패하면 화면에 보여줄 문구 */
private suspend fun changePassword(app: StriveSyncApp, current: String?, new: String): String? = try {
    val (_, text) = app.rpc.function("account-password", buildJsonObject {
        put("action", "change")
        put("new_password", new)
        current?.let { put("current_password", it) }
    })
    val r = runCatching { app.rpc.json.decodeFromString<PasswordResult>(text) }.getOrNull()
    when (r?.ok) {
        true -> { app.auth.passwordChanged(); null }
        false -> r.message ?: "비밀번호를 바꾸지 못했습니다."
        null -> "처리하지 못했습니다. 다시 시도해 주세요."
    }
} catch (e: SupabaseRpc.RpcException) {
    e.message
}

/** forced: 임시 비밀번호로 로그인한 경우. 새 비밀번호를 정하기 전에는 앱을 쓸 수 없다. */
@Composable
fun PasswordChangeScreen(app: StriveSyncApp, forced: Boolean, onClose: () -> Unit = {}) {
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf(false) }

    BackHandler(enabled = !forced) { if (!saving) onClose() }

    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(if (forced) "새 비밀번호 정하기" else "비밀번호 변경", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Text(
            if (forced) "임시 비밀번호로 로그인했습니다. 앞으로 쓸 비밀번호를 정해 주세요."
            else "바꾸면 다른 기기에서는 로그아웃됩니다. 현재 비밀번호를 잊었다면 담당 코치에게 초기화를 요청해 주세요.",
            fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (!forced) PasswordField("현재 비밀번호", current) { current = it }
        PasswordField("새 비밀번호 (8자 이상)", new) { new = it }
        PasswordField("새 비밀번호 확인", confirm) { confirm = it }
        error?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.error) }
        Button(
            onClick = {
                focus.clearFocus()
                error = when {
                    new.length < 8 -> "새 비밀번호는 8자 이상이어야 합니다."
                    new != confirm -> "새 비밀번호 두 개가 서로 다릅니다."
                    else -> null
                }
                if (error == null) scope.launch {
                    saving = true
                    error = changePassword(app, if (forced) null else current, new)
                    saving = false
                    if (error == null && !forced) done = true   // 임시 비밀번호였다면 화면이 저절로 앱으로 넘어간다
                }
            },
            enabled = !saving && new.isNotEmpty() && confirm.isNotEmpty() && (forced || current.isNotEmpty()),
            modifier = Modifier.fillMaxWidth()
        ) { Text(if (saving) "변경 중…" else "변경") }
        OutlinedButton(
            onClick = { if (forced) scope.launch { app.auth.signOut() } else onClose() },
            enabled = !saving, modifier = Modifier.fillMaxWidth()
        ) { Text(if (forced) "로그아웃" else "취소") }
    }

    if (done) AlertDialog(
        onDismissRequest = onClose,
        title = { Text("비밀번호를 바꿨습니다") },
        confirmButton = { TextButton(onClick = onClose) { Text("확인") } }
    )
}

@Composable
private fun PasswordField(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) },
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        singleLine = true, modifier = Modifier.fillMaxWidth()
    )
}
