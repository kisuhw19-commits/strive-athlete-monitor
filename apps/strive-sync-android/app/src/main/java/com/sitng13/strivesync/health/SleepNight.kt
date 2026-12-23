package com.sitng13.strivesync.health

import java.time.Duration
import java.time.Instant

/** 잠든 구간 하나 */
data class Span(val start: Instant, val end: Instant)

/**
 * 밤잠 고르기 — iOS SleepNight 와 같은 기준 (Health Connect 없이 시험할 수 있는 순수 계산).
 * 그날 끝난 가장 긴 수면 1개(3시간 이상). 겹친 기록은 한 번만 세고 낮잠은 제외한다.
 */
data class SleepNight(val segments: List<Span>) {   // 겹치지 않는 실제 수면 구간, 시간순
    val start: Instant get() = segments.first().start
    val end: Instant get() = segments.last().end
    val hours: Double get() = segments.sumOf { Duration.between(it.start, it.end).toMillis() } / 3_600_000.0
    operator fun contains(t: Instant): Boolean = segments.any { t >= it.start && t < it.end }

    companion object {
        private const val MIN_HOURS = 3.0                       // 이보다 짧으면 낮잠으로 본다
        private val MAX_GAP: Duration = Duration.ofHours(2)     // 이보다 오래 깨어 있으면 다른 수면으로 본다

        fun main(raw: List<Span>, dayStart: Instant, nextDay: Instant): SleepNight? {
            val merged = mutableListOf<Span>()
            for (s in raw.filter { it.end > it.start }.sortedBy { it.start }) {
                val last = merged.lastOrNull()
                if (last != null && s.start <= last.end) merged[merged.size - 1] = Span(last.start, maxOf(last.end, s.end))
                else merged += s
            }
            val nights = mutableListOf<MutableList<Span>>()
            for (s in merged) {
                val last = nights.lastOrNull()?.last()
                if (last != null && Duration.between(last.end, s.start) <= MAX_GAP) nights.last() += s
                else nights += mutableListOf(s)
            }
            return nights.map { SleepNight(it) }
                .filter { it.end >= dayStart && it.end < nextDay && it.hours >= MIN_HOURS }
                .maxByOrNull { it.hours }
        }

        /**
         * 서버는 그날 처음 받은 값을 지키므로, 자는 도중의 값을 보내지 않는다.
         * 앱을 열었을 때는 새벽 4시 이후, 백그라운드에서는 추가로 깬 지 1시간이 지나야 보낸다.
         */
        fun isFinished(end: Instant, now: Instant, hour: Int, background: Boolean): Boolean =
            hour >= 4 && (!background || Duration.between(end, now) >= Duration.ofHours(1))
    }
}
