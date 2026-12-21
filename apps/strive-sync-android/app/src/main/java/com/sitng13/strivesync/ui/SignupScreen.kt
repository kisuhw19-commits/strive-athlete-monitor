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
import com.sitng13.strivesync.config.Config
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
import java.util.Calendar
import java.util.Locale

@Serializable
private data class RegisterResponse(
    val ok: Boolean = false,
    val error: String? = null,
    val hint: String? = null,
    val message: String? = null,
)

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
    var birthYear by remember { mutableStateOf(2010) }
    var birthMonth by remember { mutableStateOf(1) }
    var birthDay by remember { mutableStateOf(1) }

    var isSubmitting by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }

    val scope = rememberCoroutineScope()

    val positions = listOf("GK", "CB", "FB", "MF", "WF", "CF")
    val positionLabels = mapOf(
        "GK" to "GK (골키퍼)", "CB" to "CB (센터백)", "FB" to "FB (풀백)",
        "MF" to "MF (미드필더)", "WF" to "WF (윙 포워드)", "CF" to "CF (센터 포워드)"
    )

    val jerseyInt = jerseyText.toIntOrNull() ?: 0
    val canSubmit = email.isNotBlank() && password.length >= 6 && displayName.isNotBlank() &&
            originTeam.isNotBlank() && teamId.isNotBlank() && jerseyInt in 1..99 && !isSubmitting

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onDismiss) { Text("취소") }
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
            modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = password, onValueChange = { password = it },
            label = { Text("비밀번호 (6자 이상)") },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(Modifier.height(6.dp))
        Text("선수 정보", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
        OutlinedTextField(
            value = displayName, onValueChange = { displayName = it },
            label = { Text("이름 (한글)") },
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = nameEnglish, onValueChange = { nameEnglish = it },
            label = { Text("영문 이름 (예: Minjun Kim)") },
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
        OutlinedTextField(
            value = originTeam, onValueChange = { originTeam = it },
            label = { Text("원 소속팀 (예: 울산HDU18)") },
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
        // 팀 초대 코드 입력
        Text("팀 초대 코드", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(
                value = inviteCode,
                onValueChange = { inviteCode = it.uppercase(); teamId = ""; teamLabel = ""; codeResolveError = null },
                label = { Text("예: MU16-2026") },
                singleLine = true,
                modifier = Modifier.weight(1f)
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
                                    ?: root["team_name"]?.jsonPrimitive?.contentOrNull ?: teamId
                            } else {
                                codeResolveError = when (root["error"]?.jsonPrimitive?.content) {
                                    "empty_code" -> "코드를 입력하세요"
                                    "invalid_code" -> "유효하지 않은 코드"
                                    "expired_code" -> "만료된 코드"
                                    "code_exhausted" -> "사용 횟수 초과"
                                    else -> root["error"]?.jsonPrimitive?.content ?: "확인 실패"
                                }
                            }
                        } catch (e: Exception) {
                            codeResolveError = e.localizedMessage
                        } finally { codeResolving = false }
                    }
                },
                enabled = inviteCode.isNotBlank() && !codeResolving
            ) {
                if (codeResolving) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                else Text("확인")
            }
        }
        if (teamLabel.isNotEmpty()) {
            Text("✓ $teamLabel 로 가입됩니다", fontSize = 11.sp, color = androidx.compose.ui.graphics.Color(0xFF22C55E))
        }
        codeResolveError?.let { Text("❌ $it", fontSize = 11.sp, color = MaterialTheme.colorScheme.error) }
        Text("코치가 공유한 팀 코드를 입력하고 '확인'을 누르세요.",
             fontSize = 10.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        OutlinedTextField(
            value = jerseyText, onValueChange = { jerseyText = it.filter(Char::isDigit).take(2) },
            label = { Text("등번호 (1-99)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
        DropdownField(label = "포지션", options = positions, selected = position,
            display = { positionLabels[it] ?: it }) { position = it }

        Text("생년월일", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            DropdownField(
                label = "년", options = (2005..Calendar.getInstance().get(Calendar.YEAR)).toList().reversed(),
                selected = birthYear, display = { "$it" }, modifier = Modifier.weight(1.2f)
            ) { birthYear = it }
            DropdownField(
                label = "월", options = (1..12).toList(),
                selected = birthMonth, display = { "${it}월" }, modifier = Modifier.weight(1f)
            ) { birthMonth = it }
            DropdownField(
                label = "일", options = (1..31).toList(),
                selected = birthDay, display = { "${it}일" }, modifier = Modifier.weight(1f)
            ) { birthDay = it }
        }

        errorMsg?.let {
            Text(it, color = MaterialTheme.colorScheme.error, fontSize = 12.sp)
        }

        Spacer(Modifier.height(6.dp))
        Button(
            onClick = {
                scope.launch {
                    errorMsg = null
                    isSubmitting = true
                    try {
                        val ok = app.auth.signUp(email.trim(), password)
                        if (!ok || app.auth.session.value == null) {
                            errorMsg = app.auth.error.value ?: "가입 실패"
                            return@launch
                        }
                        val token = app.auth.validAccessToken()
                        if (token == null) { errorMsg = "세션 획득 실패"; return@launch }

                        val birthStr = "%04d-%02d-%02d".format(birthYear, birthMonth, birthDay)
                        val body = buildJsonObject {
                            put("p_code", JsonNull)
                            put("p_display_name", displayName.trim())
                            put("p_origin_team", originTeam.trim())
                            put("p_age_group", ageGroup)
                            put("p_jersey", jerseyInt)
                            put("p_position", position)
                            put("p_birthdate", birthStr)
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
                            errorMsg = "선수 정보 저장 실패 (${resp.status.value})"
                            return@launch
                        }
                        val result: RegisterResponse? = runCatching { resp.body<RegisterResponse>() }.getOrNull()
                        if (result?.ok == true) {
                            app.role.reload()
                            showSuccess = true
                        } else {
                            errorMsg = "가입 저장 실패: ${result?.error ?: "알 수 없는 오류"} ${result?.hint ?: ""}"
                        }
                    } catch (e: Exception) {
                        errorMsg = "네트워크 오류: ${e.localizedMessage}"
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
                TextButton(onClick = { showSuccess = false; onDismiss() }) { Text("확인") }
            }
        )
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
