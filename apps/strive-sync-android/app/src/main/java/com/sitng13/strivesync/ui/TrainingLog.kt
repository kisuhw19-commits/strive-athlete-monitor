package com.sitng13.strivesync.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.sitng13.strivesync.StriveSyncApp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** 일정에 붙은 훈련일지 사진 — iOS TrainingLogButton 과 같은 동작. */
@Composable
fun TrainingLogButton(app: StriveSyncApp, paths: List<String>, title: String) {
    var show by remember { mutableStateOf(false) }
    OutlinedButton(onClick = { show = true }, modifier = Modifier.padding(top = 4.dp)) {
        Text(if (paths.size > 1) "훈련일지 보기 (${paths.size}장)" else "훈련일지 보기", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
    if (show) Dialog(onDismissRequest = { show = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        TrainingLogViewer(app, paths, title) { show = false }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TrainingLogViewer(app: StriveSyncApp, paths: List<String>, title: String, onClose: () -> Unit) {
    val pager = rememberPagerState { paths.size }
    Column(Modifier.fillMaxSize().background(Color.Black).systemBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (paths.size > 1) "$title ${pager.currentPage + 1}/${paths.size}" else title,
                color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)
            )
            TextButton(onClick = onClose) { Text("닫기", color = Color.White, fontSize = 16.sp) }
        }
        HorizontalPager(pager, Modifier.weight(1f).fillMaxWidth()) { LogPage(app, paths[it]) }
    }
}

@Composable
private fun LogPage(app: StriveSyncApp, path: String) {
    var image by remember(path) { mutableStateOf<ImageBitmap?>(null) }
    var error by remember(path) { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    LaunchedEffect(path, tick) {
        if (image != null) return@LaunchedEffect
        error = null
        try {
            val bytes = app.schedule.logImage(path)
            image = withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }?.asImageBitmap()
            if (image == null) error = "사진을 열 수 없습니다."
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "훈련일지를 불러오지 못했습니다."
        }
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val img = image
        when {
            img != null -> ZoomImage(img)
            error != null -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(error!!, color = Color.White, fontSize = 14.sp)
                TextButton(onClick = { tick++ }) { Text("다시 시도", color = Color.White) }
            }
            else -> CircularProgressIndicator(color = Color.White)
        }
    }
}

/** 두 손가락으로 확대, 두 번 누르면 확대·원래 크기. 확대하지 않았을 때의 한 손가락 밀기는 다음 사진으로 넘긴다 */
@Composable
private fun ZoomImage(img: ImageBitmap) {
    var scale by remember { mutableStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    BoxWithConstraints(Modifier.fillMaxSize().clipToBounds()) {
        val w = constraints.maxWidth.toFloat(); val h = constraints.maxHeight.toFloat()
        fun move(to: Offset) { val mx = w * (scale - 1) / 2; val my = h * (scale - 1) / 2; pan = Offset(to.x.coerceIn(-mx, mx), to.y.coerceIn(-my, my)) }
        Image(
            img, contentDescription = "훈련일지 사진",
            modifier = Modifier.fillMaxSize()
                .pointerInput(Unit) {
                    detectTapGestures(onDoubleTap = { p ->
                        if (scale > 1f) { scale = 1f; pan = Offset.Zero } else { scale = 2.5f; move(Offset(w / 2 - p.x, h / 2 - p.y) * 1.5f) }
                    })
                }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        do {
                            val e = awaitPointerEvent()
                            if (e.changes.count { it.pressed } > 1 || scale > 1f) {
                                scale = (scale * e.calculateZoom()).coerceIn(1f, 5f)
                                move(pan + e.calculatePan())
                                e.changes.forEach { if (it.positionChanged()) it.consume() }
                            }
                        } while (e.changes.any { it.pressed })
                    }
                }
                .graphicsLayer { scaleX = scale; scaleY = scale; translationX = pan.x; translationY = pan.y }
        )
    }
}
