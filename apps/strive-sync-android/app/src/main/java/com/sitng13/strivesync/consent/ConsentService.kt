package com.sitng13.strivesync.consent

import android.content.Context
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.net.UserText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.LocalDate
import java.time.ZoneId

@Serializable
data class ConsentRow(val k: String, val v: String)

/** 동의 화면의 글. 앱에 넣지 않고 서버(consent_documents)에서 받는다 */
@Serializable
data class ConsentDoc(
    val item: String, val version: Int, val required: Boolean,
    val title: String, val summary: String = "", val body: List<ConsentRow> = emptyList()
)

@Serializable
private data class ConsentDocs(val ok: Boolean = false, val items: List<ConsentDoc> = emptyList())

@Serializable
data class ConsentAnswer(val item: String, val required: Boolean = true, val version: Int = 0, val agreed: Boolean = false)

@Serializable
data class ConsentStatus(
    val ok: Boolean = false, val needs_consent: Boolean = false, val needs_birthdate: Boolean = false,
    val items: List<ConsentAnswer> = emptyList(), val error: String? = null, val message: String? = null
)

/** iPhone Services/ConsentService.swift 의 ConsentRule 과 같은 규칙 */
object ConsentRule {
    fun under14(birth: LocalDate, today: LocalDate = LocalDate.now(ZoneId.of("Asia/Seoul"))): Boolean = birth.isAfter(today.minusYears(14))
    fun left(docs: List<ConsentDoc>, on: Map<String, Boolean>): Int = docs.count { it.required && on[it.item] != true }
    fun hint(docs: List<ConsentDoc>, on: Map<String, Boolean>): String {
        val left = left(docs, on)
        return when {
            left > 0 -> "필수 항목 ${left}개가 남았어요"
            docs.any { !it.required && on[it.item] != true } -> "선택 항목은 동의하지 않아도 됩니다"
            else -> "모두 확인했어요"
        }
    }
}

/**
 * 선수 동의 (supabase/consent.sql). iPhone ConsentService 와 같은 동작.
 * 동의하기 전에는 건강 기록을 읽거나 보내지 않는다. 서버에 공개된 문구가 없으면 묻지 않는다.
 */
class ConsentService(context: Context, private val auth: SupabaseAuth, private val rpc: () -> SupabaseRpc) {
    enum class Gate { CHECKING, OK, NEEDED, FAILED }

    private val prefs = context.getSharedPreferences("strive_prefs", Context.MODE_PRIVATE)
    private val _gate = MutableStateFlow(Gate.CHECKING)
    val gate: StateFlow<Gate> = _gate
    private val _status = MutableStateFlow<ConsentStatus?>(null)
    val status: StateFlow<ConsentStatus?> = _status
    private var turn = 0   // 답을 저장한 뒤 늦게 도착한 옛 조회 결과를 버린다

    private fun who(): String? = auth.session.value?.userId?.let { "${Config.server}|$it" }

    private fun accept(s: ConsentStatus) {
        _status.value = s
        _gate.value = if (s.needs_consent) Gate.NEEDED else Gate.OK
        prefs.edit().putString("consentOk", if (s.needs_consent) null else who()).apply()
    }

    suspend fun reload() {
        val me = who() ?: return
        val mine = turn
        val result = try {
            val (code, text) = rpc().call("get_my_consents")
            when (code) {
                200 -> rpc().json.decodeFromString<ConsentStatus>(text).takeIf { it.ok }
                404 -> ConsentStatus(ok = true)   // 동의 기능을 아직 설치하지 않은 서버
                else -> null
            }
        } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
        if (mine != turn || me != who()) return
        if (result != null) accept(result)
        // 인터넷이 없을 때: 전에 동의를 확인한 계정이면 그대로 쓴다
        else if (_gate.value != Gate.NEEDED) _gate.value = if (prefs.getString("consentOk", null) == me) Gate.OK else Gate.FAILED
    }

    /** 건강 기록을 읽거나 보내기 직전에 확인한다 (앱이 꺼진 동안의 자동 전송 포함) */
    suspend fun mayCollect(): Boolean { reload(); return _gate.value == Gate.OK }

    fun clear() { turn++; _status.value = null; _gate.value = Gate.CHECKING }

    /** 지금 공개된 문구. 가입 전에도 읽는다. 비어 있으면 묻지 않는다 */
    suspend fun docs(): List<ConsentDoc> {
        val (code, text) = rpc().call("get_consent_documents", anon = true)
        if (code == 404) return emptyList()
        val r = if (code == 200) runCatching { rpc().json.decodeFromString<ConsentDocs>(text) }.getOrNull() else null
        return r?.takeIf { it.ok }?.items ?: throw SupabaseRpc.RpcException(UserText.LOAD)
    }

    /** 성공하면 null, 실패하면 (이유, 화면에 보여줄 문구) */
    suspend fun give(docs: List<ConsentDoc>, on: Map<String, Boolean>, birth: LocalDate?): Pair<String, String>? = save("give_my_consents", buildJsonObject {
        putJsonArray("p_items") { docs.forEach { d -> addJsonObject { put("item", d.item); put("version", d.version); put("agree", on[d.item] == true) } } }
        birth?.let { put("p_birthdate", it.toString()) }
    })

    suspend fun setAi(agree: Boolean, version: Int): String? =
        save("set_my_ai_consent", buildJsonObject { put("p_agree", agree); put("p_version", version) })?.second

    private suspend fun save(name: String, body: JsonObject): Pair<String, String>? = try {
        val (code, text) = rpc().call(name, body)
        val r = if (code == 200) runCatching { rpc().json.decodeFromString<ConsentStatus>(text) }.getOrNull() else null
        if (r?.ok == true) { turn++; accept(r); null }
        else (r?.error ?: "failed") to UserText.clean(r?.message, UserText.SAVE)
    } catch (e: CancellationException) { throw e } catch (e: Exception) { "failed" to UserText.clean(e.message, UserText.SAVE) }
}
