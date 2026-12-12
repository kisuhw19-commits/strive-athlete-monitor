package com.sitng13.strivesync.ui

import androidx.compose.runtime.*
import com.sitng13.strivesync.StriveSyncApp
import kotlinx.coroutines.launch

/**
 * 세션 상태에 따라 분기:
 *   - 세션 없음 → LoginScreen (+ Signup 시트)
 *   - 선수 & pending_approval=true → PendingApprovalScreen
 *   - 그 외 → MainTabScreen (HOME / 세션 입력 / 동기화)
 */
@Composable
fun RootScreen(app: StriveSyncApp) {
    val session by app.auth.session.collectAsState()
    val role by app.role.info.collectAsState()
    val scope = rememberCoroutineScope()
    var showSignup by remember { mutableStateOf(false) }

    // 세션이 생기면 role 자동 로드 (최초 1회)
    LaunchedEffect(session?.userId) {
        if (session != null && role == null) {
            scope.launch { app.role.reload() }
        }
    }

    when {
        session == null -> {
            if (showSignup) {
                SignupScreen(app) { showSignup = false }
            } else {
                LoginScreen(app, onSignupClick = { showSignup = true })
            }
        }
        role?.isPlayerPending == true -> PendingApprovalScreen(app)
        else -> MainTabScreen(app)
    }
}
