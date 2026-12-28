package com.sitng13.strivesync.ui

import android.view.ViewTreeObserver
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** 지금 화면에 있는 입력칸들. 위에서 아래로 줄을 세워 이전·다음을 정한다 */
class TypingFields {
    class Field {
        val requester = FocusRequester()
        var at by mutableStateOf(Offset.Zero)
        var focused by mutableStateOf(false)
    }

    internal val all = mutableStateListOf<Field>()
    /** 키보드가 올라와 있는지. 올라와 있으면 하단 탭을 숨긴다 */
    var open by mutableStateOf(false)
        internal set

    private val ordered get() = all.sortedWith(compareBy({ it.at.y }, { it.at.x }))
    val active get() = all.any { it.focused }
    val count get() = all.size
    fun neighbor(by: Int): Field? {
        val list = ordered
        val i = list.indexOfFirst { it.focused }
        return if (i < 0) null else list.getOrNull(i + by)
    }
}

val LocalTyping = compositionLocalOf<TypingFields?> { null }

/** 글자를 넣는 칸마다 붙인다. 붙인 칸만 이전·다음으로 오간다 */
fun Modifier.typing(): Modifier = composed {
    val fields = LocalTyping.current ?: return@composed this
    val me = remember { TypingFields.Field() }
    DisposableEffect(fields, me) {
        fields.all += me
        onDispose { fields.all -= me }
    }
    this.focusRequester(me.requester)
        .onFocusChanged { me.focused = it.isFocused }
        .onGloballyPositioned { me.at = it.positionInRoot() }
}

/**
 * 앱 전체를 감싼다 (iPhone 의 keyboardBar 와 같은 동작).
 * 키보드가 올라오면 그만큼 화면을 줄여 입력칸이 가리지 않게 하고, 키보드 바로 위에 이전·다음·완료를 둔다.
 * 안드로이드 15 부터는 adjustResize 만으로 화면이 줄지 않아 imePadding 이 필요하다.
 */
@Composable
fun KeyboardFrame(open: Boolean = rememberKeyboardOpen(), content: @Composable () -> Unit) {
    val fields = remember { TypingFields() }
    SideEffect { fields.open = open }
    CompositionLocalProvider(LocalTyping provides fields) {
        Column(Modifier.fillMaxSize().imePadding()) {
            Box(Modifier.weight(1f)) { content() }
            if (open && fields.active) KeyboardBar(fields)
        }
    }
}

@Composable
private fun KeyboardBar(fields: TypingFields) {
    val focus = LocalFocusManager.current
    HorizontalDivider(color = appColors.input)
    Row(Modifier.fillMaxWidth().background(appColors.card).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (fields.count > 1) {
            val prev = fields.neighbor(-1)
            val next = fields.neighbor(1)
            LinkButton(onClick = { prev?.requester?.requestFocus() }, enabled = prev != null) { Text("이전", fontWeight = FontWeight.SemiBold) }
            LinkButton(onClick = { next?.requester?.requestFocus() }, enabled = next != null) { Text("다음", fontWeight = FontWeight.SemiBold) }
        }
        Spacer(Modifier.weight(1f))
        LinkButton(onClick = { focus.clearFocus() }) { Text("완료", fontWeight = FontWeight.SemiBold) }
    }
}

@Composable
private fun rememberKeyboardOpen(): Boolean {
    val view = LocalView.current
    var open by remember { mutableStateOf(false) }
    DisposableEffect(view) {
        val listener = ViewTreeObserver.OnGlobalLayoutListener {
            open = ViewCompat.getRootWindowInsets(view)?.isVisible(WindowInsetsCompat.Type.ime()) == true
        }
        view.viewTreeObserver.addOnGlobalLayoutListener(listener)
        onDispose { view.viewTreeObserver.removeOnGlobalLayoutListener(listener) }
    }
    return open
}
