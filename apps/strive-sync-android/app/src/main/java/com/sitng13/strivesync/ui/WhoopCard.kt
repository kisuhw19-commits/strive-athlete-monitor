package com.sitng13.strivesync.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.whoop.WhoopStatus
import kotlinx.coroutines.launch

/** WHOOP 연결 (선택). 브라우저에서 연결하고 앱으로 돌아오면 상태를 다시 읽는다. */
@Composable
fun WhoopCard(app: StriveSyncApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf<WhoopStatus?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var opened by rememberSaveable { mutableStateOf(false) }
    var askOff by remember { mutableStateOf(false) }
    val muted = MaterialTheme.colorScheme.onSurfaceVariant

    OnResume { scope.launch { status = app.whoop.status() } }

    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("WHOOP 연결 (선택)", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            if (status?.connected == true) {
                Text("✓ WHOOP 연결됨", fontSize = 13.sp, color = appColors.good)
                status?.last_pull_at?.let { Text("마지막 동기화: ${it.take(16).replace('T', ' ')}", fontSize = 12.sp, color = muted) }
                status?.last_pull_error?.takeIf { it.isNotEmpty() }?.let {
                    Text("⚠ " + UserText.clean(it, "WHOOP 기록을 가져오지 못했어요. 계속 안 되면 연결을 해제하고 다시 연결해 주세요."), fontSize = 12.sp, color = MaterialTheme.colorScheme.error)
                }
                LinkButton(enabled = !busy, onClick = { askOff = true }) { Text("WHOOP 연결 해제", color = MaterialTheme.colorScheme.error) }
            } else {
                Text("WHOOP 밴드를 쓰면 연결해 주세요. 매일 아침 회복·부하·수면 데이터를 자동으로 가져옵니다.", fontSize = 12.sp, color = muted)
                LineButton(enabled = !busy, onClick = {
                    scope.launch {
                        busy = true; error = null
                        try {
                            val uri = app.whoop.authorizeUri()
                            if (uri == null) error = "로그인이 필요합니다."
                            else { context.startActivity(Intent(Intent.ACTION_VIEW, uri)); opened = true }
                        } catch (e: ActivityNotFoundException) { error = "인터넷 브라우저 앱이 필요합니다." }
                        catch (e: SupabaseRpc.RpcException) { error = "WHOOP 연결 화면을 열지 못했어요. 다시 눌러 주세요." }
                        catch (e: IllegalArgumentException) { error = "WHOOP 연결 화면을 열지 못했어요. 다시 눌러 주세요." }
                        busy = false
                    }
                }) { Text("WHOOP 연결하기") }
                // 브라우저에 쌓인 WHOOP 쿠키 때문에 WHOOP 이 거절할 때. 앱이 브라우저 쿠키를 지울 수는 없다
                if (opened) Text("WHOOP 화면에 오류가 떴다면 브라우저 설정의 사이트 데이터에서 whoop을 찾아 지운 뒤 다시 눌러 주세요.", fontSize = 12.sp, color = muted)
            }
            error?.let { Text(it, fontSize = 12.sp, color = MaterialTheme.colorScheme.error) }
        }
    }
    if (askOff) ConfirmDialog(
        "WHOOP 연결을 해제할까요?", "매일 아침 수면·회복 기록을 더 이상 가져오지 않습니다. 이미 저장된 기록은 남습니다.", "연결 해제",
        onDismiss = { askOff = false }
    ) {
        scope.launch {
            busy = true; error = null
            try { app.whoop.disconnect() } catch (e: SupabaseRpc.RpcException) { error = e.message }
            status = app.whoop.status()
            busy = false
        }
    }
}
