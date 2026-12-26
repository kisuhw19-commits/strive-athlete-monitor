package com.sitng13.strivesync.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import coil.compose.AsyncImage
import com.sitng13.strivesync.schedule.RxExercise
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * 보강 처방을 운동마다 나눠 보여준다 — iOS RxExerciseView.swift 와 같은 동작.
 * 일정에는 목록만, 누르면 운동 하나를 한 화면에 크게. 완료 표시와 수행 기록은 만들지 않는다(소유자 결정).
 */
@Composable
fun RxExerciseList(title: String, note: String?, exercises: List<RxExercise>) {
    var opened by remember { mutableStateOf<Int?>(null) }
    val c = appColors
    val box = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.card)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        note?.let {
            Column(box.padding(12.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("코치 메모", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = c.muted)
                Text(it, fontSize = 14.sp)
            }
        }
        exercises.forEachIndexed { i, e ->
            Row(box.clickable(onClickLabel = "운동 방법 크게 보기") { opened = i }.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("${i + 1}", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = c.muted, modifier = Modifier.widthIn(min = 18.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(e.label, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                    if (e.dose.isNotEmpty()) Text(e.dose, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                    if (e.detail.isNotEmpty()) Text(e.detail, fontSize = 13.sp, color = c.muted)
                }
                Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = c.muted)
            }
        }
        Button(onClick = { opened = 0 }, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
            Text("운동 크게 보기", fontWeight = FontWeight.SemiBold)
        }
    }
    opened?.let { start ->
        Dialog(onDismissRequest = { opened = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            RxExercisePager(title, exercises, start) { opened = null }
        }
    }
}

/** 운동 하나를 한 화면에. 휴대폰을 내려놓고 멀리서도 보이게 크게, 운동하는 동안 화면이 꺼지지 않게 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun RxExercisePager(title: String, exercises: List<RxExercise>, start: Int, onClose: () -> Unit) {
    val pager = rememberPagerState(initialPage = start) { exercises.size }
    val scope = rememberCoroutineScope()
    val c = appColors
    val view = LocalView.current
    val context = LocalContext.current
    DisposableEffect(view) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
    val page = pager.currentPage
    val last = page >= exercises.size - 1

    Column(Modifier.fillMaxSize().background(c.page).systemBarsPadding()) {
        Row(Modifier.fillMaxWidth().background(c.topbar).heightIn(min = 52.dp).padding(start = 20.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("${page + 1} / ${exercises.size}", fontSize = 18.sp, fontWeight = FontWeight.Bold, color = c.topbarText, modifier = Modifier.weight(1f))
            TextButton(onClick = onClose) { Text("닫기", color = c.topbarText, fontSize = 16.sp) }
        }
        Box(Modifier.fillMaxWidth().height(2.dp).background(c.topbarLine))
        HorizontalPager(pager, Modifier.weight(1f)) { i ->
            val e = exercises[i]
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Text(title, fontSize = 14.sp, color = c.muted)
                Text(e.label, fontSize = 28.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold, color = c.text)
                e.images?.takeIf { it.isNotEmpty() }?.let { RxPhotos(it, e.label, moving = i == page) }
                e.videoUrl?.let { url ->
                    Button(
                        onClick = { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } },
                        shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = c.input, contentColor = c.text)
                    ) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = null); Spacer(Modifier.width(6.dp))
                        Text(e.videoLabel, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    listOfNotNull(e.sets, e.amount).forEach {
                        Box(Modifier.weight(1f).heightIn(min = 92.dp).clip(RoundedCornerShape(14.dp)).background(c.card).padding(8.dp), contentAlignment = Alignment.Center) {
                            Text(it, fontSize = 32.sp, lineHeight = 38.sp, fontWeight = FontWeight.Bold, color = c.text, textAlign = TextAlign.Center)
                        }
                    }
                }
                if (e.detail.isNotEmpty()) Text(e.detail, fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold, color = c.text)
                e.note?.let { Text(it, fontSize = 20.sp, lineHeight = 30.sp, color = c.text) }
            }
        }
        Column(Modifier.fillMaxWidth().background(c.card).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (last) "마지막 운동입니다" else "다음: ${exercises[page + 1].label}", fontSize = 13.sp, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                if (!last) Text("옆으로 밀기 ›", fontSize = 13.sp, color = c.muted)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val shape = RoundedCornerShape(12.dp)
                val size = Modifier.weight(1f).heightIn(min = 50.dp)
                if (page > 0) Button(
                    onClick = { scope.launch { pager.animateScrollToPage(page - 1) } }, shape = shape, modifier = size,
                    colors = ButtonDefaults.buttonColors(containerColor = c.input, contentColor = c.text)
                ) { Text("이전", fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
                Button(onClick = { if (last) onClose() else scope.launch { pager.animateScrollToPage(page + 1) } }, shape = shape, modifier = size) {
                    Text(if (last) "목록으로" else "다음 운동", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

/** 시작·끝 사진을 번갈아 보여준다. 불러오지 못하면 자리를 남기지 않는다 */
@Composable
private fun RxPhotos(urls: List<String>, name: String, moving: Boolean) {
    var bad by remember(urls) { mutableStateOf(setOf<String>()) }
    var tick by remember(urls) { mutableStateOf(0) }
    val good = urls - bad
    if (good.isEmpty()) return
    LaunchedEffect(moving, good.size) { while (moving && good.size > 1) { delay(1000); tick++ } }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.fillMaxWidth().height(230.dp).clip(RoundedCornerShape(14.dp)).background(appColors.card)
                .semantics { contentDescription = "$name 동작 사진" }
        ) {
            good.forEachIndexed { i, url ->
                AsyncImage(
                    model = url, contentDescription = null, contentScale = ContentScale.Fit, onError = { bad = bad + url },
                    modifier = Modifier.fillMaxSize().alpha(if (i == tick % good.size) 1f else 0f)
                )
            }
        }
        Text("참고 사진", fontSize = 12.sp, color = appColors.muted)
    }
}
