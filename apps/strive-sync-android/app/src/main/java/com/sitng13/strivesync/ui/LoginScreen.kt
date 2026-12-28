package com.sitng13.strivesync.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import com.sitng13.strivesync.config.Server
import kotlinx.coroutines.launch

@Composable
fun LoginScreen(app: StriveSyncApp, onSignupClick: () -> Unit = {}) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    val server = Config.server
    val isAuthing by app.auth.isAuthenticating.collectAsState()
    val error by app.auth.error.collectAsState()
    val notice by app.auth.notice.collectAsState()
    val scope = rememberCoroutineScope()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 48.dp),
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            "SH PERFORMANCE LAB",
            fontSize = 28.sp, fontWeight = FontWeight.Bold
        )
        Spacer(Modifier.height(6.dp))
        Text(
            "매일의 컨디션과 훈련을 기록하세요",
            fontSize = 14.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )

        Spacer(Modifier.height(28.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            Server.entries.forEachIndexed { i, s ->
                SegmentedButton(
                    selected = server == s,
                    onClick = { scope.launch { app.auth.chooseServer(s) } },
                    shape = SegmentedButtonDefaults.itemShape(i, Server.entries.size),
                    enabled = !isAuthing,
                    modifier = Modifier.heightIn(min = 48.dp)
                ) { Text(s.label, fontWeight = FontWeight.SemiBold) }
            }
        }
        Text(server.hint, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 6.dp, bottom = 12.dp))

        OutlinedTextField(
            value = email, onValueChange = { email = it },
            label = { Text("이메일") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().typing()
        )
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = password, onValueChange = { password = it },
            label = { Text("비밀번호") },
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            singleLine = true,
            modifier = Modifier.fillMaxWidth().typing()
        )

        notice?.takeIf { error == null }?.let { Text(it, color = appColors.good, fontSize = 14.sp, modifier = Modifier.padding(top = 12.dp)) }
        if (error != null) {
            Spacer(Modifier.height(12.dp))
            Text(
                error ?: "",
                color = MaterialTheme.colorScheme.error,
                fontSize = 13.sp
            )
        }

        Spacer(Modifier.height(12.dp))
        Text(
            "비밀번호를 잊었다면 담당 코치에게 초기화를 요청해 주세요.",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(24.dp))
        Button(
            onClick = {
                scope.launch {
                    app.auth.signIn(email.trim(), password)
                }
            },
            enabled = !isAuthing && email.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth()
        ) {
            if (isAuthing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(20.dp),
                    strokeWidth = 2.dp
                )
                Spacer(Modifier.width(10.dp))
            }
            Text(if (isAuthing) "로그인 중…" else "로그인")
        }

        Spacer(Modifier.height(12.dp))
        LineButton(
            onClick = onSignupClick,
            enabled = !isAuthing,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("처음 사용하시나요? 회원가입")
        }

        Spacer(Modifier.height(16.dp))
        Text(
            "회원가입 후 코치 승인이 필요합니다.",
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
