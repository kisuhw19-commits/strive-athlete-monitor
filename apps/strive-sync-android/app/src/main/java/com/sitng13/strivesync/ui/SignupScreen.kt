package com.sitng13.strivesync.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.net.UserText
import com.sitng13.strivesync.theme.TeamBrand
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.consent.ConsentDoc
import com.sitng13.strivesync.consent.ConsentRule
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import io.ktor.client.statement.bodyAsText
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.util.Calendar
import java.util.Locale

@Serializable
private data class RegisterResponse(
    val ok: Boolean = false,
    val error: String? = null,
    val hint: String? = null,
    val message: String? = null,
)

/** 세 칸을 모두 골랐고 실제로 있는, 오늘 이전 날짜일 때만 값이 있다 */
internal fun birthdateOf(y: Int?, m: Int?, d: Int?): LocalDate? =
    if (y == null || m == null || d == null) null
    else runCatching { LocalDate.of(y, m, d) }.getOrNull()?.takeIf { it.isBefore(LocalDate.now()) }

/**
 * iOS SignupView 패리티 — 자가가입 폼.
 * Supabase Auth signUp → alpha_self_register RPC → 승인 대기.
 */
@Composable
fun SignupScreen(app: StriveSyncApp, onDismiss: () -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf("") }
    var nameEnglish by remember { mutableStateOf("") }
    var originTeam by remember { mutableStateOf("") }
    var ageGroup by remember { mutableStateOf("") }
    var teamId by remember { mutableStateOf("") }
    var teamLabel by remember { mutableStateOf("") }
    var inviteCode by remember { mutableStateOf("") }
    var codeResolving by remember { mutableStateOf(false) }
    var codeResolveError by remember { mutableStateOf<String?>(null) }
    var jerseyText by remember { mutableStateOf("") }
    var position by remember { mutableStateOf("CF") }
    // 직접 고를 때까지 비워 둔다. 나이로 훈련량 기준이 정해진다
    var birthYear by remember { mutableStateOf<Int?>(null) }
    var birthMonth by remember { mutableStateOf<Int?>(null) }
    var birthDay by remember { mutableStateOf<Int?>(null) }
    val birthdate = birthdateOf(birthYear, birthMonth, birthDay)

    var isSubmitting by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }

    val scope = rememberCoroutineScope()
    DisposableEffect(Unit) { onDispose { app.theme.endPreview() } }   // 가입하지 않고 나가면 기본 색으로

    val positions = listOf("GK", "CB", "FB", "MF", "WF", "CF")
    val positionLabels = mapOf(
        "GK" to "GK (골키퍼)", "CB" to "CB (센터백)", "FB" to "FB (풀백)",
        "MF" to "MF (미드필더)", "WF" to "WF (윙 포워드)", "CF" to "CF (센터 포워드)"
    )

    val jerseyInt = jerseyText.toIntOrNull() ?: 0
    val canSubmit = email.isNotBlank() && password.length >= 8 && displayName.isNotBlank() &&
            originTeam.isNotBlank() && teamId.isNotBlank() && jerseyInt in 1..99 && birthdate != null && !isSubmitting

    // 동의: 서버에 공개된 문구가 있으면 저장하기 전에 먼저 받는다
    var docs by remember { mutableStateOf<List<ConsentDoc>>(emptyList()) }
    var agreed by remember { mutableStateOf<Map<String, Boolean>?>(null) }
    var askConsent by remember { mutableStateOf(false) }
    var under14 by remember { mutableStateOf(false) }

    fun submit(answers: Map<String, Boolean>?) = scope.launch {
        errorMsg = null
        isSubmitting = true
        try {
            // 앞에서 계정까지 만들고 끊겼으면 그 계정으로 이어서 저장한다
            val ok = app.auth.session.value?.email == email.trim() || app.auth.signUp(email.trim(), password)
            if (!ok || app.auth.session.value == null) {
                errorMsg = app.auth.error.value ?: "가입하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
                return@launch
            }
            val token = app.auth.validAccessToken()
            if (token == null) { errorMsg = UserText.EXPIRED; return@launch }
            // 선수 정보를 저장하기 전에 동의부터 저장한다
            if (answers != null) {
                val fail = app.consent.give(docs, answers, birthdate)
                if (fail != null) { errorMsg = fail.second; agreed = null; return@launch }
            }

            val body = buildJsonObject {
                put("p_code", JsonNull)
                put("p_display_name", displayName.trim())
                put("p_origin_team", originTeam.trim())
                put("p_age_group", ageGroup)
                put("p_jersey", jerseyInt)
                put("p_position", position)
                put("p_birthdate", birthdate.toString())
                put("p_team_id", teamId)
                put("p_name_english", nameEnglish.trim())
            }
            val client = HttpClient(OkHttp) {
                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
            }
            val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/alpha_self_register") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $token")
                contentType(ContentType.Application.Json)
                setBody(body.toString())
            }
            if (resp.status != HttpStatusCode.OK) {
                errorMsg = "선수 정보를 저장하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요."
                return@launch
            }
            val result: RegisterResponse? = runCatching { resp.body<RegisterResponse>() }.getOrNull()
            if (result?.ok == true) {
                app.role.reload()
                showSuccess = true
            } else {
                errorMsg = if (result?.error == "already_registered") "이미 가입된 계정이에요. 로그인해 주세요."
                    else UserText.clean(result?.hint, "선수 정보를 저장하지 못했어요. 입력한 내용을 확인하고 다시 눌러 주세요.")
            }
        } catch (e: Exception) {
            errorMsg = UserText.SAVE
        } finally {
            isSubmitting = false
        }
    }

    fun start() = scope.launch {
        errorMsg = null
        isSubmitting = true
        val latest = try { app.consent.docs() } catch (e: CancellationException) { throw e } catch (e: Exception) { errorMsg = UserText.LOAD; null } finally { isSubmitting = false }
        if (latest == null) return@launch
        if (latest != docs) { docs = latest; agreed = null }
        when {
            docs.isEmpty() -> submit(null)
            birthdate != null && ConsentRule.under14(birthdate) -> under14 = true
            agreed != null -> submit(agreed)   // 저장이 끊겨 다시 누른 경우
            else -> askConsent = true
        }
    }

    if (under14) { Under14Screen(birthdate, onBack = { under14 = false }) { onDismiss() }; return }
    if (askConsent) {
        ConsentScreen(docs, existing = false, onExit = { askConsent = false }) { on, _ -> agreed = on; askConsent = false; submit(on) }
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .statusBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            LinkButton(onClick = onDismiss) { Text("취소") }
            Spacer(Modifier.weight(1f))
            Text("회원가입", fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.weight(1f))
            Spacer(Modifier.width(60.dp))
        }

        Text("계정", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text("이메일") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().typing()
        )
        OutlinedTextField(
            value = password, onValueChange = { password = it },
            label = { Text("비밀번호 (8자 이상)") },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().typing()
        )

        Spacer(Modifier.height(6.dp))
        Text("선수 정보", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
        OutlinedTextField(
            value = displayName, onValueChange = { displayName = it },
            label = { Text("이름 (한글)") },
            singleLine = true, modifier = Modifier.fillMaxWidth().typing()
        )
        OutlinedTextField(
            value = nameEnglish, onValueChange = { nameEnglish = it },
            label = { Text("영문 이름 (예: Minjun Kim)") },
            singleLine = true, modifier = Modifier.fillMaxWidth().typing()
        )
        OutlinedTextField(
            value = originTeam, onValueChange = { originTeam = it },
            label = { Text("원 소속팀 (예: 우리FC U18)") },
            singleLine = true, modifier = Modifier.fillMaxWidth().typing()
        )
        // 팀 초대 코드 입력
        Text(if (Config.isCenter) "센터 초대 코드" else "팀 초대 코드", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = inviteCode,
                onValueChange = { inviteCode = it.uppercase(); if (teamId.isNotEmpty()) app.theme.endPreview(); teamId = ""; teamLabel = ""; codeResolveError = null },
                label = { Text("예: TEAM-2026") },
                singleLine = true,
                modifier = Modifier.weight(1f).typing()
            )
            Button(
                onClick = {
                    scope.launch {
                        codeResolving = true; codeResolveError = null
                        try {
                            val client = HttpClient(OkHttp) {
                                install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
                            }
                            val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/resolve_invite_code") {
                                header("apikey", Config.SUPABASE_ANON_KEY)
                                header("Authorization", "Bearer ${Config.SUPABASE_ANON_KEY}")
                                contentType(ContentType.Application.Json)
                                setBody(buildJsonObject { put("p_code", inviteCode.trim()) }.toString())
                            }
                            val body = resp.bodyAsText()
                            val root = Json.parseToJsonElement(body).jsonObject
                            if (root["ok"]?.jsonPrimitive?.booleanOrNull == true) {
                                teamId = root["team_id"]?.jsonPrimitive?.content ?: ""
                                ageGroup = root["age_group"]?.jsonPrimitive?.content ?: ""
                                teamLabel = root["brand_name"]?.jsonPrimitive?.contentOrNull
                                    ?: root["team_name"]?.jsonPrimitive?.contentOrNull ?: "우리 팀"
                                // 코드를 확인하는 순간 그 구단의 색과 엠블럼으로 바뀐다
                                app.theme.preview(TeamBrand(logo_url = root["logo_url"]?.jsonPrimitive?.contentOrNull, theme = root["theme"]))
                            } else {
                                codeResolveError = when (root["error"]?.jsonPrimitive?.content) {
                                    "empty_code" -> "코드를 입력하세요"
                                    "invalid_code" -> "유효하지 않은 코드입니다"
                                    "expired_code" -> "만료된 코드입니다"
                                    "code_exhausted" -> "사용 횟수가 초과된 코드입니다"
                                    "coach_code_not_allowed" -> "스태프용 코드입니다. 선수용 코드를 받아 주세요"
                                    else -> "코드를 확인하지 못했어요. 다시 눌러 주세요"
                                }
                            }
                        } catch (e: Exception) {
                            codeResolveError = UserText.LOAD
                        } finally { codeResolving = false }
                    }
                },
                enabled = inviteCode.isNotBlank() && !codeResolving
            ) {
                if (codeResolving) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                else Text("확인")
            }
        }
        if (teamLabel.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Emblem(Modifier.size(32.dp))
            Text("✓ $teamLabel 로 가입됩니다", fontSize = 13.sp, color = appColors.good)
        }
        codeResolveError?.let { Text("❌ $it", fontSize = 11.sp, color = MaterialTheme.colorScheme.error) }
        Text(if (Config.isCenter) "담당 코치에게 받은 센터 코드를 입력하고 '확인'을 누르세요." else "코치가 공유한 팀 코드를 입력하고 '확인'을 누르세요. 센터 회원은 앞 화면에서 \"센터\"를 먼저 골라 주세요.",
             fontSize = 10.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedTextField(
            value = jerseyText, onValueChange = { jerseyText = it.filter(Char::isDigit).take(2) },
            label = { Text("등번호 (1-99)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true, modifier = Modifier.fillMaxWidth().typing()
        )
        DropdownField(label = "포지션", options = positions, selected = position,
            display = { positionLabels[it] ?: it }) { position = it }

        Text("생년월일", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        BirthFields(birthYear, birthMonth, birthDay, { birthYear = it }, { birthMonth = it }, { birthDay = it })
        if (birthdate == null) Text(
            if (birthYear != null && birthMonth != null && birthDay != null) "생년월일을 다시 확인해 주세요." else "생년월일을 골라야 가입할 수 있어요.",
            fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        errorMsg?.let {
            Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp)
        }

        Spacer(Modifier.height(6.dp))
        Button(
            onClick = {
                start()
            },
            enabled = canSubmit,
            modifier = Modifier.fillMaxWidth()
        ) {
            if (isSubmitting) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text(if (isSubmitting) "가입 중…" else "가입 완료", fontWeight = FontWeight.SemiBold)
        }
        Text(
            "가입 즉시 자동 로그인됩니다. 코치가 승인하면 앱에서 데이터 입력이 활성화됩니다.",
            fontSize = 11.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }

    if (showSuccess) {
        AlertDialog(
            onDismissRequest = { showSuccess = false; onDismiss() },
            title = { Text("가입 완료 ⏳") },
            text = { Text("코치 승인을 기다리세요. 승인되면 알림을 받습니다.") },
            confirmButton = {
                LinkButton(onClick = { showSuccess = false; onDismiss() }) { Text("확인") }
            }
        )
    }
}

@Composable
internal fun BirthFields(year: Int?, month: Int?, day: Int?, onYear: (Int?) -> Unit, onMonth: (Int?) -> Unit, onDay: (Int?) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DropdownField(
            label = "년", options = (1960..Calendar.getInstance().get(Calendar.YEAR)).toList().reversed(),
            selected = year, display = { it?.toString() ?: "선택" }, modifier = Modifier.weight(1.2f), onSelect = onYear
        )
        DropdownField(label = "월", options = (1..12).toList(), selected = month, display = { if (it == null) "선택" else "${it}월" }, modifier = Modifier.weight(1f), onSelect = onMonth)
        DropdownField(label = "일", options = (1..31).toList(), selected = day, display = { if (it == null) "선택" else "${it}일" }, modifier = Modifier.weight(1f), onSelect = onDay)
    }
}

@Composable
private fun <T> DropdownField(
    label: String,
    options: List<T>,
    selected: T,
    display: (T) -> String,
    modifier: Modifier = Modifier,
    onSelect: (T) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier = modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = display(selected),
            onValueChange = {},
            readOnly = true,
            enabled = false,
            label = { Text(label) },
            trailingIcon = { Icon(Icons.Filled.ArrowDropDown, contentDescription = null) },
            modifier = Modifier
                .fillMaxWidth()
                .clickable { expanded = true },
            colors = OutlinedTextFieldDefaults.colors(
                disabledTextColor = MaterialTheme.colorScheme.onSurface,
                disabledBorderColor = MaterialTheme.colorScheme.outline,
                disabledLabelColor = MaterialTheme.colorScheme.onSurfaceVariant,
                disabledTrailingIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        )
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false }
        ) {
            options.forEach { opt ->
                DropdownMenuItem(
                    text = { Text(display(opt)) },
                    onClick = {
                        onSelect(opt)
                        expanded = false
                    }
                )
            }
        }
    }
}
