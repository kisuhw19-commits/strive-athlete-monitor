package com.sitng13.strivesync.ui

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.sync.SyncScheduler
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

@Serializable
private data class DeleteResult(val ok: Boolean? = null, val message: String? = null)

/** 성공하면 null, 실패하면 화면에 보여줄 문구. 지우는 일은 서버 함수 account-delete 가 한다 */
private suspend fun deleteAccount(app: StriveSyncApp, password: String): String? = try {
    val (_, text) = app.rpc.function("account-delete", buildJsonObject { put("password", password) })
    val r = runCatching { app.rpc.json.decodeFromString<DeleteResult>(text) }.getOrNull()
    if (r?.ok == true) null else r?.message ?: "삭제하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
} catch (e: SupabaseRpc.RpcException) {
    e.message
}

/** 휴대폰에 남은 이 사람의 설정과 전송 기록도 지운다 */
private fun clearPhone(context: Context) {
    runCatching { SyncScheduler.cancel(context) }   // 여기서 실패해도 로그아웃까지 간다. 서버에서는 이미 지워졌다
    listOf("ui", "strive_prefs", "strive_theme", "strive_gps_mapping").forEach { context.getSharedPreferences(it, Context.MODE_PRIVATE).edit().clear().apply() }
}

/** 계정 삭제 화면을 여는 줄. "내 정보"와, 앱에 들어오지 못한 선수의 화면(승인 대기·동의 전)에 둔다 */
@Composable
fun DeleteAccountLink(app: StriveSyncApp) {
    var open by remember { mutableStateOf(false) }
    LinkButton(onClick = { open = true }) { Text("계정 삭제", color = appColors.danger) }
    if (open) Dialog(onDismissRequest = {}, DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false, decorFitsSystemWindows = false)) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { KeyboardFrame { AccountDeleteScreen(app) { open = false } } }
    }
}

@Composable
fun AccountDeleteScreen(app: StriveSyncApp, onClose: () -> Unit) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val c = appColors
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var asking by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    BackHandler { if (!deleting) onClose() }
    ScreenColumn("계정 삭제", 14.dp, onBack = { if (!deleting) onClose() }) {
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("${if (Config.isCenter) "센터" else "소속 팀"}에서 보던 기록도 모두 지워지며 되돌릴 수 없습니다.", fontSize = 17.sp, lineHeight = 25.sp, fontWeight = FontWeight.SemiBold, color = c.danger)
                DeleteRow("지워지는 것", "로그인 계정, 이름과 생년월일, 컨디션 답변, 통증·부상 기록, 수면·심박, 훈련·GPS 기록, 체력 측정, 운동 처방, WHOOP 연결")
                DeleteRow("지워지지 않는 것", "팀 전체 일정, 휴대폰 건강 앱의 원래 기록, 코치가 이미 내려받은 파일")
            }
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("본인 확인을 위해 비밀번호를 입력해 주세요.", fontSize = 15.sp, color = c.text)
                PasswordField("비밀번호", password) { password = it }
                error?.let { Text(it, fontSize = 13.sp, color = c.danger) }
            }
        }
        Button(
            onClick = { focus.clearFocus(); error = null; asking = true }, enabled = password.isNotEmpty() && !deleting,
            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
            modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
        ) { Text(if (deleting) "삭제하는 중…" else "계정과 기록 모두 삭제", fontSize = 16.sp, fontWeight = FontWeight.Bold) }
        LinkButton(onClick = onClose, enabled = !deleting, modifier = Modifier.fillMaxWidth()) { Text("취소") }
    }
    if (asking) ConfirmDialog("정말 삭제할까요?", "모든 기록이 바로 지워지고 되살릴 수 없습니다.", "삭제", onDismiss = { asking = false }) {
        scope.launch {
            deleting = true
            error = deleteAccount(app, password)
            if (error == null) { clearPhone(context); app.auth.accountDeleted() } else deleting = false
        }
    }
}

@Composable
private fun DeleteRow(title: String, body: String) = Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = appColors.text)
    Text(body, fontSize = 14.sp, lineHeight = 21.sp, color = appColors.muted)
}
