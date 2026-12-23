package com.sitng13.strivesync.ui

import android.app.DatePickerDialog
import android.content.Context
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sitng13.strivesync.StriveSyncApp
import com.sitng13.strivesync.coach.GpsCsvParser
import com.sitng13.strivesync.coach.GpsParseResult
import com.sitng13.strivesync.coach.GpsPlayerSession
import com.sitng13.strivesync.coach.RosterPlayer
import com.sitng13.strivesync.coach.matchPlayer
import com.sitng13.strivesync.sync.SyncScheduler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
import java.time.LocalDate
import java.time.ZoneId

/** 코치 전용 2탭 (GPS 업로드 + 설정) — iOS CoachTabView 와 동일. */
@Composable
fun CoachTabScreen(app: StriveSyncApp) {
    var tab by remember { mutableStateOf(0) }
    Scaffold(bottomBar = {
        NavigationBar {
            NavigationBarItem(tab == 0, { tab = 0 }, { Icon(Icons.Filled.UploadFile, null) }, label = { Text("GPS 업로드") })
            NavigationBarItem(tab == 1, { tab = 1 }, { Icon(Icons.Filled.Settings, null) }, label = { Text("설정") })
        }
    }) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) { if (tab == 0) GpsUploadScreen(app) else CoachSettingsScreen(app) }
    }
}

@Composable
private fun CoachSettingsScreen(app: StriveSyncApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by app.auth.session.collectAsState()
    val role by app.role.info.collectAsState()
    var showPassword by remember { mutableStateOf(false) }
    if (showPassword) {
        PasswordChangeScreen(app, forced = false, onClose = { showPassword = false })
        return
    }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("설정", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Line("이메일", session?.email ?: "—")
                Line("역할", "코치")
                role?.team_id?.let { Line("팀", it) }
            }
        }
        OutlinedButton(onClick = { showPassword = true }, modifier = Modifier.fillMaxWidth()) { Text("비밀번호 변경") }
        OutlinedButton(onClick = { scope.launch { SyncScheduler.cancel(context); app.auth.signOut() } }, modifier = Modifier.fillMaxWidth()) {
            Text("로그아웃", color = MaterialTheme.colorScheme.error)
        }
    }
}

@Composable
private fun Line(label: String, value: String) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
}

private val SESSION_TYPES = listOf("training" to "훈련", "match" to "경기", "return_training" to "복귀훈련", "other" to "기타")

private suspend fun readCsv(context: Context, uri: Uri): GpsParseResult = withContext(Dispatchers.IO) {
    val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("파일을 열 수 없습니다.")
    GpsCsvParser.parse(bytes)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GpsUploadScreen(app: StriveSyncApp) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val role by app.role.info.collectAsState()
    var date by remember { mutableStateOf(LocalDate.now(ZoneId.of("Asia/Seoul"))) }
    var type by remember { mutableStateOf("training") }
    var note by remember { mutableStateOf("") }
    var parsed by remember { mutableStateOf<GpsParseResult?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var matching by remember { mutableStateOf(false) }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            parsed = null; error = null
            try { parsed = readCsv(context, uri) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = "파일을 읽지 못했습니다: ${e.message}" }
        }
    }

    val result = parsed
    val team = role?.team_id
    if (matching && result != null && team != null) {
        GpsMatchingScreen(app, result.sessions, team, date, type, note.trim().ifEmpty { null },
            onCancel = { matching = false },
            onComplete = { matching = false; parsed = null; note = "" })
        return
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("GPS 업로드", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        OutlinedButton(onClick = {
            DatePickerDialog(context, { _, y, m, d -> date = LocalDate.of(y, m + 1, d) }, date.year, date.monthValue - 1, date.dayOfMonth).show()
        }, modifier = Modifier.fillMaxWidth()) { Text("날짜: $date") }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SESSION_TYPES.forEach { (k, label) -> FilterChip(selected = type == k, onClick = { type = k }, label = { Text(label) }) }
        }
        OutlinedTextField(value = note, onValueChange = { note = it }, label = { Text("메모 (선택)") }, maxLines = 4, modifier = Modifier.fillMaxWidth())
        OutlinedButton(onClick = { pick.launch(arrayOf("text/*", "application/csv", "application/vnd.ms-excel", "application/octet-stream")) }, modifier = Modifier.fillMaxWidth()) {
            Text(if (result == null) "CSV 파일 선택" else "다른 파일 선택")
        }
        error?.let { Text(it, fontSize = 13.sp, color = MaterialTheme.colorScheme.error) }
        if (result != null) {
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("선수 ${result.sessions.size}명 · 지표 ${result.metricCount}개" + if (result.skippedRows > 0) " · 제외 ${result.skippedRows}행" else "", fontWeight = FontWeight.SemiBold)
                    Text("상위 5명 (총 거리순)", fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    result.sessions.sortedByDescending { it.totalDistanceM ?: 0.0 }.take(5).forEach { Line(it.rawName, summary(it)) }
                }
            }
            if (team == null) Text("연결된 팀이 없어 업로드할 수 없습니다.", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
            Button(onClick = { matching = true }, enabled = result.sessions.isNotEmpty() && team != null, modifier = Modifier.fillMaxWidth()) {
                Text("다음: 선수 매칭 (${result.sessions.size}명)")
            }
        }
    }
}

private fun summary(s: GpsPlayerSession): String =
    listOfNotNull(s.durationMin?.let { "${it.toInt()}분" }, s.totalDistanceM?.let { "%.0fm".format(it) }).joinToString("  ")

/** CSV 이름 ↔ 팀 명단 연결 후 한 명씩 저장 — iOS GpsMatchingView 와 동일. */
@Composable
internal fun GpsMatchingScreen(
    app: StriveSyncApp, sessions: List<GpsPlayerSession>, teamId: String, date: LocalDate, type: String, note: String?,
    onCancel: () -> Unit, onComplete: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var roster by remember { mutableStateOf<List<RosterPlayer>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val mapping = remember { mutableStateMapOf<Int, String>() }          // CSV 줄 번호 → player_id
    var uploaded by remember { mutableStateOf(0) }
    var uploading by remember { mutableStateOf(false) }
    var results by remember { mutableStateOf<Map<Int, String?>?>(null) } // 줄 번호 → 실패 이유 (null = 성공)

    BackHandler { if (!uploading) { if (results != null) onComplete() else onCancel() } }

    LaunchedEffect(teamId) {
        try {
            val r = app.roster.roster(teamId)
            val ids = r.map { it.id }.toSet()
            sessions.forEachIndexed { i, s ->
                (app.roster.rememberedPlayer(s.rawName)?.takeIf { it in ids } ?: matchPlayer(s, r))?.let { mapping[i] = it }
            }
            roster = r
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) { error = e.message }
    }

    val players = roster
    val done = results
    val duplicate = mapping.values.size != mapping.values.toSet().size
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(if (done != null) "업로드 완료" else "선수 매칭", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        when {
            error != null -> { Text(error!!, color = MaterialTheme.colorScheme.error); OutlinedButton(onClick = onCancel) { Text("닫기") } }
            players == null -> CircularProgressIndicator()
            done != null -> {
                UploadResult(sessions, done, players, mapping, Modifier.weight(1f))
                Button(onClick = onComplete, modifier = Modifier.fillMaxWidth()) { Text("완료") }
            }
            else -> {
                Text("매칭 ${mapping.size}/${sessions.size}명 · 건너뛰기 ${sessions.size - mapping.size}명", fontSize = 13.sp)
                if (duplicate) Text("같은 선수가 두 번 선택돼 있습니다. 하나만 남겨 주세요.", fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
                LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    itemsIndexed(sessions) { i, s ->
                        MatchRow(s, players, mapping[i], enabled = !uploading) { if (it == null) mapping.remove(i) else mapping[i] = it }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onCancel, enabled = !uploading) { Text("취소") }
                    Button(enabled = !uploading && mapping.isNotEmpty() && !duplicate, modifier = Modifier.weight(1f), onClick = {
                        scope.launch {
                            uploading = true; uploaded = 0
                            val out = mutableMapOf<Int, String?>()
                            for ((i, pid) in mapping.toMap().toSortedMap()) {
                                out[i] = try { app.roster.submit(pid, date, type, sessions[i], note) }
                                catch (e: CancellationException) { throw e }
                                catch (e: Exception) { e.message ?: "실패" }
                                uploaded++
                            }
                            // 성공한 연결을 기억해 다음 업로드부터 자동으로 맞춘다
                            app.roster.remember(out.filterValues { it == null }.keys.associate { sessions[it].rawName to mapping.getValue(it) })
                            uploading = false
                            results = out
                        }
                    }) { Text(if (uploading) "저장 중… $uploaded/${mapping.size}" else "업로드") }
                }
            }
        }
    }
}

@Composable
private fun MatchRow(s: GpsPlayerSession, roster: List<RosterPlayer>, picked: String?, enabled: Boolean, onPick: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(s.rawName, fontWeight = FontWeight.SemiBold)
                Text(summary(s), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Box {
                TextButton(onClick = { open = true }, enabled = enabled) {
                    Text(roster.firstOrNull { it.id == picked }?.let { it.display_name ?: it.id } ?: "건너뛰기",
                        color = if (picked == null) colorOrange else MaterialTheme.colorScheme.primary)
                }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    DropdownMenuItem(text = { Text("건너뛰기") }, onClick = { onPick(null); open = false })
                    roster.forEach { p -> DropdownMenuItem(text = { Text("${p.display_name ?: p.id} (${p.id})") }, onClick = { onPick(p.id); open = false }) }
                }
            }
        }
    }
}

@Composable
private fun UploadResult(sessions: List<GpsPlayerSession>, results: Map<Int, String?>, roster: List<RosterPlayer>, mapping: Map<Int, String>, modifier: Modifier) {
    val ok = results.filterValues { it == null }.keys.toList()
    val failed = results.filterValues { it != null }
    fun name(i: Int) = roster.firstOrNull { it.id == mapping[i] }?.display_name ?: sessions[i].rawName
    fun average(key: String) = ok.mapNotNull { sessions[it].values[key] }.takeIf { it.isNotEmpty() }?.average()

    Column(modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("성공 ${ok.size}명 · 실패 ${failed.size}명 · 건너뛰기 ${sessions.size - results.size}명", fontWeight = FontWeight.SemiBold)
        if (ok.size >= 2) {
            Heading("팀 평균")
            listOf(
                Triple("총 거리", "total_distance_m", "%.0f m"), Triple("HSR 거리", "hsr_distance_m", "%.0f m"),
                Triple("스프린트 거리", "sprint_distance_m", "%.0f m"), Triple("평균 최대속도", "max_velocity_kmh", "%.1f km/h"),
                Triple("Player Load", "player_load", "%.0f AU")
            ).forEach { (label, key, f) -> Line(label, average(key)?.let { f.format(it) } ?: "—") }
            listOf(
                Triple("총 거리 TOP 3", "total_distance_m", "%.0f m"), Triple("스프린트 TOP 3", "sprint_distance_m", "%.0f m"),
                Triple("최대 속도 TOP 3", "max_velocity_kmh", "%.1f km/h")
            ).forEach { (title, key, f) ->
                val top = ok.filter { (sessions[it].values[key] ?: 0.0) > 0 }.sortedByDescending { sessions[it].values[key] }.take(3)
                if (top.isNotEmpty()) { Heading(title); top.forEach { Line(name(it), f.format(sessions[it].values.getValue(key))) } }
            }
        }
        if (failed.isNotEmpty()) {
            Heading("실패 ${failed.size}명")
            failed.forEach { (i, why) -> Text("${sessions[i].rawName}: $why", fontSize = 13.sp, color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun Heading(text: String) = Text(text, fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.padding(top = 10.dp))
