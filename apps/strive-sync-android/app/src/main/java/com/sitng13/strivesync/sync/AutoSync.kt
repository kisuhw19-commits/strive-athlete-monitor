package com.sitng13.strivesync.sync

import android.content.Context
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.net.SupabaseRpc
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId

private fun prefs(context: Context) = context.getSharedPreferences("strive_prefs", Context.MODE_PRIVATE)

/** 선수가 앱을 열면 오늘 수면·HRV·안정시 심박을 자동으로 보낸다 — iOS AutoSync 와 같은 동작. */
class AutoSync(
    private val context: Context,
    private val health: HealthConnectService,
    private val sync: SyncService
) {
    enum class State { IDLE, NEEDS_PERMISSION, SENDING, SENT, NO_SLEEP, FAILED }

    private val _state = MutableStateFlow(State.IDLE)
    val state: StateFlow<State> = _state

    private var lastRun = 0L
    private var running = false

    /** 선수가 직접 끈 적이 없으면 켜짐 */
    var isEnabled: Boolean
        get() = prefs(context).getBoolean("autoSyncEnabled", true)
        set(v) { prefs(context).edit().putBoolean("autoSyncEnabled", v).apply() }

    /** 수면을 보낸 적이 있는 선수에게만 "아직 없음"을 알린다 (워치가 없는 선수에게는 띄우지 않음) */
    val hasSentSleepBefore: Boolean get() = prefs(context).getBoolean("everSentSleep", false)

    val lastSyncAt: Long get() = prefs(context).getLong("lastSyncAt", 0L)

    fun markSynced() { prefs(context).edit().putLong("lastSyncAt", System.currentTimeMillis()).apply() }

    /** 권한을 한 번이라도 물어봤으면 다시 조르지 않는다 (동기화 탭에서 언제든 켤 수 있다) */
    fun markPermissionAsked() {
        prefs(context).edit().putBoolean("healthAsked", true).apply()
        if (_state.value == State.NEEDS_PERMISSION) _state.value = State.IDLE
    }

    suspend fun run(force: Boolean = false) {
        if (!isEnabled || running || !HealthConnectService.isAvailable(context)) return
        if (!force && System.currentTimeMillis() - lastRun < 5 * 60_000) return
        running = true
        try {
            if (!health.hasAllPermissions()) {
                _state.value = if (prefs(context).getBoolean("healthAsked", false)) State.IDLE else State.NEEDS_PERMISSION
                return
            }
            lastRun = System.currentTimeMillis()
            _state.value = State.SENDING
            val resp = sync.syncNow()
            if (!resp.ok) { lastRun = 0; _state.value = State.FAILED; return }
            markSynced()
            if (resp.fields_received?.contains("sleep_hours") == true) {
                prefs(context).edit().putBoolean("everSentSleep", true).apply()
                _state.value = State.SENT
            } else {
                _state.value = State.NO_SLEEP
            }
        } catch (e: CancellationException) {
            lastRun = 0; _state.value = State.IDLE
            throw e
        } catch (e: SyncService.SyncError.NoData) {
            _state.value = State.NO_SLEEP
        } catch (e: Exception) {
            lastRun = 0   // 다음에 열 때 바로 다시 시도
            _state.value = State.FAILED
        } finally {
            running = false
        }
    }
}

/**
 * 휴대폰 시간대를 서버에 알린다 (report_my_timezone). 위치 권한은 쓰지 않는다.
 * 앱을 열 때와 동기화 때 호출. 실패해도 다른 기능에 영향을 주지 않는다.
 */
class TimezoneReporter(
    private val context: Context,
    private val auth: SupabaseAuth,
    private val rpc: SupabaseRpc
) {
    suspend fun report() {
        val zone = ZoneId.systemDefault().id
        val account = auth.session.value?.email ?: return
        // 같은 계정·같은 시간대는 하루 1번만 보낸다
        val mark = "$account|$zone|${LocalDate.now(ZoneId.of("Asia/Seoul"))}"
        if (prefs(context).getString("lastReportedTimezone", null) == mark) return
        try {
            val res = rpc.json.parseToJsonElement(rpc.rpc("report_my_timezone", buildJsonObject { put("p_timezone", zone) }))
            if ((res as? JsonObject)?.get("ok")?.jsonPrimitive?.booleanOrNull == true) {
                prefs(context).edit().putString("lastReportedTimezone", mark).apply()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }
}
