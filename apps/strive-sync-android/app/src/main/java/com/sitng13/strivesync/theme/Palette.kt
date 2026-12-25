package com.sitng13.strivesync.theme

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * 구단 테마 색 계산. 기준은 qa/app-theme/palette.js 이고 iPhone Services/ThemeColors.swift 와 같은 답을 내야 한다
 * (시험: LogicTest 가 qa/fixtures/app-theme.json 과 비교). 색은 "#rrggbb" 소문자.
 */
data class Palette(
    val page: String, val card: String, val input: String, val text: String, val muted: String,
    val topbar: String, val topbarText: String, val topbarLine: String,
    val accent: String, val onAccent: String, val link: String,
    val danger: String, val warn: String, val good: String, val info: String,
) {
    val isDark: Boolean get() = lum(text) > lum(card)
    val topbarDark: Boolean get() = lum(topbarText) > lum(topbar)

    /** 차트 색이 카드에 묻히면 글자색 쪽으로 섞는다 */
    fun visible(color: String): String =
        listOf(100, 80, 60, 40, 20).map { mix(color, text, it / 100.0) }.firstOrNull { ok(it, listOf(card, input), 3.0) } ?: text

    companion object {
        private val DEFAULTS = mapOf(
            "topbar_bg" to "#14161c", "topbar_border" to "#c6f432", "brand_bar" to "#c6f432", "active_tab" to "#c6f432", "player_accent" to "#c6f432",
            "button_bg" to "#c6f432", "page_bg" to "#0a0b0f", "card_bg" to "#14161c", "topbar_text" to "#f2f4f7", "body_text" to "#f2f4f7",
        )
        private val DANGER = listOf("#ef4444", "#fca5a5", "#fecaca", "#b91c1c", "#7f1d1d")
        private val WARN = listOf("#f97316", "#fdba74", "#fed7aa", "#c2410c", "#7c2d12")
        private val GOOD = listOf("#22c55e", "#86efac", "#bbf7d0", "#15803d", "#14532d")
        private val INFO = listOf("#3b82f6", "#93c5fd", "#bfdbfe", "#1d4ed8", "#1e3a8a")

        val SH: Palette by lazy { of(null) }

        fun of(theme: JsonObject?): Palette {
            fun t(key: String) = hex((theme?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull) ?: DEFAULTS.getValue(key)
            val card = t("card_bg")
            val text = t("body_text").takeIf { contrast(it, card) >= 4.5 } ?: bw(card)
            // 바탕에서 본문 글자를 읽을 수 없으면(어두운 바탕 + 흰 카드) 카드색에서 만든 바탕을 쓴다
            val page = t("page_bg").takeIf { contrast(text, it) >= 4.5 } ?: mix(text, card, 0.06)
            var input = mix(card, if (contrast(text, "#000000") > contrast(text, "#ffffff")) "#000000" else "#ffffff", 0.84)
            if (contrast(input, card) < 1.1) input = mix(text, card, 0.09)
            val areas = listOf(card, page, input)
            val muted = (68 until 100 step 4).map { mix(text, card, it / 100.0) }.firstOrNull { ok(it, areas, 4.5) } ?: text
            val topbar = t("topbar_bg")
            val accent = listOf("button_bg", "active_tab", "player_accent", "topbar_border", "brand_bar").map(::t).firstOrNull { ok(it, areas, 3.0) } ?: text
            val on = listOf(page, topbar, card).filter { contrast(it, accent) >= 4.5 }.maxByOrNull { contrast(it, accent) }
            fun status(list: List<String>) = list.firstOrNull { ok(it, areas, 4.5) } ?: text
            return Palette(
                page, card, input, text, muted, topbar,
                topbarText = t("topbar_text").takeIf { contrast(it, topbar) >= 4.5 } ?: bw(topbar), topbarLine = t("topbar_border"),
                accent = accent, onAccent = on ?: bw(accent), link = if (ok(accent, areas, 4.5)) accent else text,
                danger = status(DANGER), warn = status(WARN), good = status(GOOD), info = status(INFO)
            )
        }

        private fun hex(v: String?): String? {
            val m = v?.trim()?.let { Regex("^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$").find(it) } ?: return null
            val h = m.groupValues[1].lowercase()
            return "#" + if (h.length == 3) h.map { "$it$it" }.joinToString("") else h
        }
        private fun rgb(c: String) = listOf(1, 3, 5).map { c.substring(it, it + 2).toInt(16) }
        fun mix(a: String, b: String, w: Double): String {
            val x = rgb(a); val y = rgb(b)
            return "#" + (0..2).joinToString("") { floor(x[it] * w + y[it] * (1 - w) + 0.5).toInt().toString(16).padStart(2, '0') }
        }
        private fun lum(c: String): Double {
            val (r, g, b) = rgb(c).map { val v = it / 255.0; if (v <= 0.03928) v / 12.92 else ((v + 0.055) / 1.055).pow(2.4) }
            return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        fun contrast(a: String, b: String): Double { val x = lum(a); val y = lum(b); return (max(x, y) + 0.05) / (min(x, y) + 0.05) }
        private fun ok(c: String, on: List<String>, min: Double) = on.all { contrast(c, it) >= min }
        private fun bw(bg: String) = if (contrast("#ffffff", bg) >= contrast("#000000", bg)) "#ffffff" else "#000000"
    }
}
