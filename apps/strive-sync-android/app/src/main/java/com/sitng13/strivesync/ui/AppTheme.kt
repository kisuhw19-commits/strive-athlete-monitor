package com.sitng13.strivesync.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import coil.compose.AsyncImage
import com.sitng13.strivesync.theme.Palette
import com.sitng13.strivesync.theme.TeamBrand

/** 화면에서 쓰는 색. 화면 코드에 색을 직접 쓰지 않고 여기 이름을 쓴다 (상태를 구분하는 색은 제외) */
@Immutable
class AppColors(private val p: Palette) {
    private fun c(hex: String) = Color(("ff" + hex.drop(1)).toLong(16))
    val page = c(p.page); val card = c(p.card); val input = c(p.input); val text = c(p.text); val muted = c(p.muted)
    val topbar = c(p.topbar); val topbarText = c(p.topbarText); val topbarLine = c(p.topbarLine)
    val accent = c(p.accent); val onAccent = c(p.onAccent); val link = c(p.link)
    val danger = c(p.danger); val warn = c(p.warn); val good = c(p.good); val info = c(p.info)
    val isDark = p.isDark
    val topbarDark = p.topbarDark
    /** 차트 색이 카드에 묻히지 않게 */
    fun visible(color: Color) = c(p.visible("#%06x".format(color.toArgb() and 0xffffff)))
}

private val LocalColors = staticCompositionLocalOf { AppColors(Palette.SH) }
private val LocalLogo = staticCompositionLocalOf<String?> { null }
val appColors: AppColors @Composable @ReadOnlyComposable get() = LocalColors.current

@Composable
fun AppTheme(brand: TeamBrand = TeamBrand(), content: @Composable () -> Unit) {
    val c = remember(brand.theme) { AppColors(brand.palette) }
    val scheme = (if (c.isDark) darkColorScheme() else lightColorScheme()).copy(
        primary = c.accent, onPrimary = c.onAccent, primaryContainer = c.input, onPrimaryContainer = c.text,
        secondary = c.accent, onSecondary = c.onAccent, secondaryContainer = c.accent, onSecondaryContainer = c.onAccent,
        background = c.page, onBackground = c.text, surface = c.page, onSurface = c.text, surfaceVariant = c.card, onSurfaceVariant = c.muted,
        surfaceTint = c.card, surfaceBright = c.card, surfaceDim = c.page, surfaceContainerLowest = c.card, surfaceContainerLow = c.card,
        surfaceContainer = c.card, surfaceContainerHigh = c.card, surfaceContainerHighest = c.card,
        outline = c.muted, outlineVariant = c.input, error = c.danger, onError = c.card
    )
    CompositionLocalProvider(LocalColors provides c, LocalLogo provides brand.logo_url) {
        MaterialTheme(colorScheme = scheme) {
            Surface(Modifier.fillMaxSize(), color = c.page) {
                StatusBar(c.page, c.isDark)
                content()
            }
        }
    }
}

private fun Context.activity(): Activity? = generateSequence(this) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()

/** 휴대폰 맨 위 시계·배터리 글자를 뒤 색에 맞춘다. 화면이 사라지면 바탕색으로 되돌린다 */
@Suppress("DEPRECATION")
@Composable
private fun StatusBar(color: Color, dark: Boolean) {
    val view = LocalView.current
    val window = LocalContext.current.activity()?.window ?: return
    val base = appColors
    fun paint(c: Color, isDark: Boolean) {
        window.statusBarColor = c.toArgb()
        window.navigationBarColor = base.card.toArgb()
        WindowCompat.getInsetsController(window, view).apply { isAppearanceLightStatusBars = !isDark; isAppearanceLightNavigationBars = !base.isDark }
    }
    DisposableEffect(color, dark) {
        paint(color, dark)
        onDispose { if (color != base.page) paint(base.page, base.isDark) }
    }
}

/** 맨 위 띠(제목·엠블럼)와 그 아래로 내려 보는 내용. detail 은 제목 아래 작은 줄 ("오늘"의 영문 이름·생년월일). onBack 을 주면 뒤로 가기 버튼이 생긴다 */
@Composable
fun ScreenColumn(title: String, spacing: Dp, detail: String? = null, onBack: (() -> Unit)? = null, trailing: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    val c = appColors
    Column(Modifier.fillMaxSize()) {
        StatusBar(c.topbar, c.topbarDark)
        Box(Modifier.fillMaxWidth().background(c.topbar).clipToBounds()) {
            // 구단 엠블럼은 오른쪽 끝에 옅게, 띠 밖으로 나간 부분은 잘린다 (코치 대시보드 상단과 같은 모양)
            Emblem(Modifier.matchParentSize().wrapContentSize(Alignment.CenterEnd, unbounded = true).offset(x = 44.dp).size(190.dp).alpha(0.18f))
            Column(Modifier.fillMaxWidth().statusBarsPadding()) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = if (onBack == null) 16.dp else 4.dp, end = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    onBack?.let { IconButton(onClick = it) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "뒤로", tint = c.topbarText) } }
                    Column(Modifier.weight(1f).padding(vertical = if (detail == null) 0.dp else 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(title, fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold, color = c.topbarText, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        detail?.let { Text(it, fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium, color = c.topbarText, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    CompositionLocalProvider(LocalContentColor provides c.topbarText) { trailing() }
                }
                Box(Modifier.fillMaxWidth().height(2.dp).background(c.topbarLine))
            }
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(spacing), content = content
        )
    }
}

/** 구단 엠블럼. 못 불러오면 아무것도 그리지 않는다 (깨진 그림을 보이지 않게) */
@Composable
fun Emblem(modifier: Modifier = Modifier) {
    val url = LocalLogo.current?.takeIf { it.startsWith("https://") } ?: return
    AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Fit, modifier = modifier)
}

/** 글자·테두리 버튼. 글자색은 카드와 바탕에서 모두 읽히는 색 */
@Composable
fun LineButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable RowScope.() -> Unit) =
    OutlinedButton(onClick, modifier, enabled, colors = ButtonDefaults.outlinedButtonColors(contentColor = appColors.link, disabledContentColor = appColors.muted.copy(alpha = 0.6f)), content = content)

@Composable
fun LinkButton(onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable RowScope.() -> Unit) =
    TextButton(onClick, modifier, enabled, colors = ButtonDefaults.textButtonColors(contentColor = appColors.link), content = content)
