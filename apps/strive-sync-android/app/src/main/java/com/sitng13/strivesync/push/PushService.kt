package com.sitng13.strivesync.push

import android.util.Log
import com.google.android.gms.tasks.OnCompleteListener
import com.google.firebase.messaging.FirebaseMessaging
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.config.Config
import com.sitng13.strivesync.consent.ConsentService
import io.ktor.client.*
import io.ktor.client.engine.okhttp.*
import io.ktor.client.plugins.contentnegotiation.*
import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.*
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.coroutines.resume

/**
 * FCM 토큰 관리 — Supabase device_tokens 테이블에 등록.
 * iOS PushService 패리티 (device_type='android').
 */
class PushService(private val auth: SupabaseAuth, private val consent: ConsentService) {

    private val client = HttpClient(OkHttp) {
        install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
    }

    /** 앱 시작 시 호출 — 현재 FCM 토큰 조회 → Supabase 등록 */
    suspend fun registerCurrentToken() {
        val token = fetchFcmToken() ?: return
        registerToken(token)
    }

    /** FcmService.onNewToken 에서 호출 */
    suspend fun registerToken(token: String) {
        val jwt = auth.validAccessToken() ?: run {
            Log.i(TAG, "no session — token 보관 후 로그인 시 재등록")
            return
        }
        if (!consent.mayCollect()) return   // 동의한 뒤 RootScreen 이 다시 등록한다
        val body = buildJsonObject {
            put("p_token", token)
            put("p_device_type", "android")
            put("p_bundle_id", "com.sitng13.strivesync")
        }
        try {
            val resp = client.post("${Config.SUPABASE_URL}/rest/v1/rpc/register_device_token") {
                header("apikey", Config.SUPABASE_ANON_KEY)
                header("Authorization", "Bearer $jwt")
                contentType(ContentType.Application.Json)
                setBody(body.toString())
            }
            if (resp.status.value in 200..299) {
                Log.i(TAG, "FCM token registered OK")
            } else {
                Log.w(TAG, "register_device_token HTTP ${resp.status.value} ${resp.bodyAsText().take(200)}")
            }
        } catch (e: Exception) {
            Log.w(TAG, "register_device_token failed: ${e.localizedMessage}")
        }
    }

    private suspend fun fetchFcmToken(): String? = suspendCancellableCoroutine { cont ->
        FirebaseMessaging.getInstance().token.addOnCompleteListener(OnCompleteListener { task ->
            if (task.isSuccessful) cont.resume(task.result)
            else {
                Log.w(TAG, "FCM getToken failed: ${task.exception?.localizedMessage}")
                cont.resume(null)
            }
        })
    }

    companion object { private const val TAG = "PushService" }
}
