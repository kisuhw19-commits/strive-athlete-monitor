package com.sitng13.strivesync.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.consent.ConsentService
import com.sitng13.strivesync.sync.SyncScheduler
import kotlinx.coroutines.launch

/**
 * 세션 상태에 따라 분기 (iOS RootView 와 동일):
 *   - 세션 없음 → LoginScreen (+ 회원가입)
 *   - 임시 비밀번호로 로그인 → 새 비밀번호 정하기
 *   - 선수 & 승인 대기 → PendingApprovalScreen
 *   - 코치 → CoachTabScreen / 선수 → MainTabScreen / 그 외 → 안내
 */
@Composable
fun RootScreen(app: StriveSyncApp) {
    val context = LocalContext.current
    val session by app.auth.session.collectAsState()
    val role by app.role.info.collectAsState()
    val roleLoading by app.role.isLoading.collectAsState()
    val scope = rememberCoroutineScope()
    val consent by app.consent.gate.collectAsState()
    var showSignup by remember { mutableStateOf(false) }
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }

    // 로그인하면 역할 조회, 자동 동기화 예약, 푸시 등록. 로그아웃하면 앞 사용자의 역할을 지운다
    LaunchedEffect(session?.userId) {
        if (session == null) {
            app.role.clear()
        } else {
            launch { app.role.reload() }
            launch { app.consent.reload() }
            SyncScheduler.enqueuePeriodic(context)
        }
    }
    // 알림 등록은 동의를 확인한 뒤에
    LaunchedEffect(session?.userId, consent) {
        if (session != null && consent == ConsentService.Gate.OK) {
            if (Build.VERSION.SDK_INT >= 33) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            app.push.registerCurrentToken()
        }
    }
    // 귀국·출국으로 휴대폰 시간대가 바뀌면 앱을 열 때 서버에 알린다
    OnResume { scope.launch { if (app.consent.mayCollect()) app.timezone.report() } }

    when {
        // 가입 도중 로그인 상태가 되므로, 선수 정보 저장이 끝날 때까지 가입 화면을 유지한다
        showSignup -> SignupScreen(app) { showSignup = false }
        session == null -> LoginScreen(app, onSignupClick = { showSignup = true })
        session?.mustChangePassword == true -> PasswordChangeScreen(app, forced = true)
        // 선수는 동의가 먼저다. 스태프에게는 묻지 않는다
        role?.isPlayer == true && consent == ConsentService.Gate.NEEDED -> ConsentGate(app)
        role?.isPlayer == true && consent == ConsentService.Gate.FAILED -> Retry(app, "인터넷 연결을 확인하고 다시 시도해 주세요.") { scope.launch { app.consent.reload() } }
        role?.isPlayer == true && consent == ConsentService.Gate.CHECKING -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        role?.isPlayerPending == true -> PendingApprovalScreen(app)
        role?.isCoach == true && Config.isCenter -> Notice(app, "웹에서 사용해 주세요", "센터 코치 화면은 휴대폰과 태블릿의 웹에서 사용합니다.", web = true)
        role?.isCoach == true -> CoachTabScreen(app)
        role?.isPlayer == true -> MainTabScreen(app)
        role == null && roleLoading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        role == null -> Notice(app, "계정을 확인하지 못했습니다", "인터넷 연결을 확인하고 다시 시도해 주세요.")
        role?.usesWeb == true -> Notice(app, "컴퓨터에서 사용해 주세요", "이 계정은 컴퓨터 웹 화면에서 사용합니다.", web = true)
        role?.isUnsupported == true -> Notice(app, "앱을 사용할 수 없는 계정입니다", "담당 코치에게 문의하거나 다른 계정으로 로그인해 주세요.")
        else -> Notice(app, "팀에 등록되지 않은 계정입니다", "가입이 끝나지 않았거나 코치가 신청을 거절한 계정이에요. 초대 코드로 다시 신청할 수 있습니다.", canDelete = true, onApply = { showSignup = true })
    }
}

@Composable
internal fun Notice(app: StriveSyncApp, title: String, body: String, web: Boolean = false, canDelete: Boolean = false, onApply: (() -> Unit)? = null) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(title, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        Text(body, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (web) {
            LinkButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Config.WEB_URL))) } }) {
                Text(Config.WEB_URL.removePrefix("https://"), fontSize = 13.sp, textAlign = TextAlign.Center)
            }
            LineButton(onClick = {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, Config.WEB_URL)
                runCatching { context.startActivity(Intent.createChooser(send, "주소 보내기")) }
            }) { Text("주소 보내기") }
        } else if (onApply != null) {
            Button(onClick = onApply) { Text("초대 코드로 다시 신청") }
            LineButton(onClick = { scope.launch { app.role.reload() } }) { Text("다시 확인") }
        } else Button(onClick = { scope.launch { app.role.reload() } }) { Text("다시 확인") }
        LogoutButton { app.auth.signOut() }
        if (canDelete) DeleteAccountLink(app)
    }
}

/** 화면이 처음 뜰 때와 앱으로 다시 돌아올 때 실행 */
@Suppress("DEPRECATION")
@Composable
fun OnResume(block: () -> Unit) {
    val owner = LocalLifecycleOwner.current
    val latest by rememberUpdatedState(block)
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) latest() }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
}
