package com.sitng13.strivesync.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.consent.ConsentDoc
import com.sitng13.strivesync.consent.ConsentRow
import com.sitng13.strivesync.consent.ConsentRule
import com.sitng13.strivesync.consent.ConsentService
import com.sitng13.strivesync.net.UserText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.LocalDate

/** 이미 가입한 선수가 앱을 열 때. 동의하기 전에는 다른 화면으로 가지 않는다 */
@Composable
fun ConsentGate(app: StriveSyncApp) {
    val scope = rememberCoroutineScope()
    val status by app.consent.status.collectAsState()
    var docs by remember { mutableStateOf<List<ConsentDoc>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var under14 by remember { mutableStateOf(false) }
    var attempt by remember { mutableStateOf(0) }

    LaunchedEffect(attempt) {
        error = null
        try { docs = app.consent.docs() } catch (e: CancellationException) { throw e } catch (e: Exception) { error = UserText.LOAD }
    }
    val d = docs
    when {
        under14 -> Under14Screen(null, onBack = null, extra = { DeleteAccountLink(app) }) { app.auth.signOut() }
        d == null && error == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        d.isNullOrEmpty() -> Retry(app, error ?: UserText.LOAD) { docs = null; attempt++; scope.launch { app.consent.reload() } }
        else -> key(d) {
            ConsentScreen(d, existing = true, askBirth = status?.needs_birthdate == true, saving = saving, error = error, extra = { DeleteAccountLink(app) }, onExit = { scope.launch { app.auth.signOut() } }) { on, birth ->
                scope.launch {
                    saving = true; error = null
                    val fail = app.consent.give(d, on, birth)
                    saving = false
                    when (fail?.first) {
                        null -> Unit   // 화면이 저절로 앱으로 넘어간다
                        "under_14" -> under14 = true
                        "document_changed", "missing_item" -> { docs = null; attempt++ }
                        else -> error = fail.second
                    }
                }
            }
        }
    }
}

/** 동의 상태를 확인하지 못했을 때 */
@Composable
internal fun Retry(app: StriveSyncApp, body: String, onRetry: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)
    ) {
        Text("동의 내용을 확인하지 못했어요", fontSize = 20.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Text(body, fontSize = 14.sp, color = appColors.muted, textAlign = TextAlign.Center)
        Button(onClick = onRetry) { Text("다시 확인") }
        LogoutButton { app.auth.signOut() }
    }
}

/** 처음에는 아무것도 체크하지 않는다. 필수를 모두 체크해야 버튼이 켜진다 */
@Composable
fun ConsentScreen(
    docs: List<ConsentDoc>, existing: Boolean, askBirth: Boolean = false, saving: Boolean = false, error: String? = null,
    extra: @Composable () -> Unit = {}, onExit: () -> Unit, onAgree: (Map<String, Boolean>, LocalDate?) -> Unit
) {
    val c = appColors
    val on = remember { mutableStateMapOf<String, Boolean>() }
    val open = remember { mutableStateMapOf<String, Boolean>() }
    var y by remember { mutableStateOf<Int?>(null) }; var m by remember { mutableStateOf<Int?>(null) }; var d by remember { mutableStateOf<Int?>(null) }
    val birth = birthdateOf(y, m, d)
    BackHandler(enabled = !existing) { if (!saving) onExit() }

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f)) {
            ScreenColumn(if (existing) "계속 쓰려면 동의가 필요해요" else "시작하기 전에 확인해 주세요", 10.dp) {
                Text(
                    if (existing) "내 기록을 누가 보고 어떻게 쓰는지 안내가 새로 생겼어요. 동의하기 전에는 새 기록을 보내지 않습니다. 지금까지의 기록은 그대로 있어요."
                    else "내 기록을 어디에 쓰고 누가 보는지 하나씩 읽고 골라 주세요. 동의하기 전에는 기록을 보내지 않습니다.",
                    fontSize = 15.sp, lineHeight = 23.sp
                )
                docs.forEach { doc ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(on[doc.item] == true, enabled = !saving, role = Role.Checkbox) { on[doc.item] = it },
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                Checkbox(on[doc.item] == true, onCheckedChange = null, colors = CheckboxDefaults.colors(checkedColor = c.accent, checkmarkColor = c.onAccent, uncheckedColor = c.muted))
                                Text(doc.title, fontSize = 16.sp, color = c.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                Text(
                                    if (doc.required) "필수" else "선택", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = if (doc.required) c.onAccent else c.text,
                                    modifier = Modifier.background(if (doc.required) c.accent else c.input, RoundedCornerShape(50)).padding(horizontal = 9.dp, vertical = 3.dp)
                                )
                            }
                            Row(Modifier.fillMaxWidth().padding(start = 36.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(doc.summary, fontSize = 14.sp, lineHeight = 21.sp, color = c.muted, modifier = Modifier.weight(1f))
                                LinkButton(onClick = { open[doc.item] = open[doc.item] != true }) { Text(if (open[doc.item] == true) "접기" else "자세히") }
                            }
                            if (open[doc.item] == true) ConsentRows(doc.body, Modifier.padding(bottom = 8.dp).background(c.input, RoundedCornerShape(10.dp)).padding(12.dp))
                        }
                    }
                }
                if (askBirth) Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("생년월일", fontSize = 16.sp, color = c.text, fontWeight = FontWeight.SemiBold)
                        Text("만 14세 이상인지 확인하는 데 씁니다.", fontSize = 14.sp, color = c.muted)
                        BirthFields(y, m, d, { y = it }, { m = it }, { d = it })
                    }
                }
                PrivacyLink()
                extra()
            }
        }
        Column(
            Modifier.fillMaxWidth().background(c.card).navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            val ready = ConsentRule.left(docs, on) == 0
            Text(
                error ?: if (ready && askBirth && birth == null) "생년월일을 골라 주세요" else ConsentRule.hint(docs, on),
                fontSize = 13.sp, color = if (error != null) c.danger else c.muted, textAlign = TextAlign.Center
            )
            Button(
                onClick = { onAgree(on.toMap(), birth) }, enabled = ready && !saving && (!askBirth || birth != null),
                modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)
            ) { Text(if (saving) "저장 중…" else if (existing) "동의하고 계속 쓰기" else "동의하고 가입하기", fontSize = 16.sp, fontWeight = FontWeight.Bold) }
            LinkButton(onClick = onExit, enabled = !saving) { Text(if (existing) "동의하지 않고 로그아웃" else "가입 화면으로 돌아가기") }
        }
    }
}

@Composable
internal fun ConsentRows(rows: List<ConsentRow>, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach {
            Column {
                Text(it.k, fontSize = 14.sp, color = appColors.text, fontWeight = FontWeight.SemiBold)
                Text(it.v, fontSize = 14.sp, color = appColors.text, lineHeight = 21.sp)
            }
        }
    }
}

/** birth 를 주면 가입 중(저장하기 전), 없으면 이미 가입한 선수 */
@Composable
fun Under14Screen(birth: LocalDate?, onBack: (() -> Unit)?, extra: @Composable () -> Unit = {}, onExit: suspend () -> Unit) {
    val scope = rememberCoroutineScope()
    if (onBack != null) BackHandler { onBack() }
    ScreenColumn("보호자 동의가 필요해요", 14.dp) {
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("만 14세 미만은 보호자가 동의해야 쓸 수 있어요.", fontSize = 17.sp, color = appColors.text, lineHeight = 25.sp, fontWeight = FontWeight.SemiBold)
                Text("앱에서는 보호자 동의를 받지 않습니다. 담당 코치에게 말해 주세요.", fontSize = 15.sp, color = appColors.text, lineHeight = 23.sp)
                Text(if (birth != null) "지금까지 입력한 내용은 저장하지 않았습니다." else "지금까지의 기록은 그대로 있습니다.", fontSize = 14.sp, color = appColors.muted)
                birth?.let { Text("입력한 생년월일: ${it.year}년 ${it.monthValue}월 ${it.dayOfMonth}일", fontSize = 15.sp, color = appColors.text) }
            }
        }
        if (onBack != null) Button(onClick = onBack, modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp)) { Text("생년월일 다시 고르기") }
        LinkButton(onClick = { scope.launch { onExit() } }, modifier = Modifier.fillMaxWidth()) { Text(if (onBack != null) "가입하지 않고 나가기" else "로그아웃") }
        extra()
    }
}

@Composable
internal fun PrivacyLink() {
    val context = LocalContext.current
    LinkButton(onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Config.PRIVACY_URL))) } }) { Text("개인정보 처리방침 보기") }
}

/** "내 정보"의 개인정보 칸. AI 동의만 따로 끄고 켤 수 있다. 센터에는 AI 항목이 없어 스위치가 보이지 않는다 */
@Composable
fun PrivacyCard(app: StriveSyncApp) {
    val c = appColors
    val scope = rememberCoroutineScope()
    val status by app.consent.status.collectAsState()
    val ai = status?.items?.firstOrNull { it.item == "ai" }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var askOff by remember { mutableStateOf(false) }
    var doc by remember { mutableStateOf<ConsentDoc?>(null) }
    fun set(agree: Boolean, version: Int) = scope.launch { saving = true; error = app.consent.setAi(agree, version); saving = false }

    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Text("개인정보", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            if (ai != null) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(ai.agreed, enabled = !saving, role = Role.Switch) { turnOn ->
                        error = null
                        if (!turnOn) askOff = true
                        else scope.launch {   // 켤 때는 지금 문구를 먼저 보여준다
                            saving = true
                            try { doc = app.consent.docs().firstOrNull { it.item == "ai" } } catch (e: CancellationException) { throw e } catch (e: Exception) { error = UserText.LOAD } finally { saving = false }
                        }
                    }, verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("AI 분석 이용", fontSize = 15.sp, color = c.text, modifier = Modifier.weight(1f))
                    Switch(ai.agreed, onCheckedChange = null, enabled = !saving)
                }
                Text(if (ai.agreed) "코치가 AI를 쓸 때 내 기록을 이름 없이 보냅니다." else "내 기록을 AI에 보내지 않습니다.", fontSize = 12.sp, color = c.muted)
                error?.let { Text(it, fontSize = 12.sp, color = c.danger) }
            }
            PrivacyLink()
            DeleteAccountLink(app)
        }
    }
    if (askOff && ai != null) ConfirmDialog(
        "AI 이용 동의를 거둘까요?", "앞으로 AI에 내 기록을 보내지 않습니다. 이미 만든 운동 처방은 그대로 남습니다.", "동의 거두기", onDismiss = { askOff = false }
    ) { set(false, ai.version) }
    doc?.let { d ->
        AlertDialog(
            onDismissRequest = { doc = null }, title = { Text(d.title) },
            text = { Column(Modifier.verticalScroll(rememberScrollState())) { ConsentRows(d.body) } },
            confirmButton = { LinkButton(onClick = { doc = null; set(true, d.version) }) { Text("동의하기") } },
            dismissButton = { LinkButton(onClick = { doc = null }) { Text("취소") } }
        )
    }
}
