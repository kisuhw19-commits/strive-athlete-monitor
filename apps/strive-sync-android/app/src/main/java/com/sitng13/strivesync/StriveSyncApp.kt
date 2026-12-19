package com.sitng13.strivesync

import android.app.Application
import com.sitng13.strivesync.auth.RoleService
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.body.BodyCompositionService
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.push.PushService
import com.sitng13.strivesync.session.PlayerGpsService
import com.sitng13.strivesync.session.SessionInputService
import com.sitng13.strivesync.session.WellnessService
import com.sitng13.strivesync.stats.PlayerStatsService
import com.sitng13.strivesync.sync.SyncService
import com.sitng13.strivesync.sync.SyncScheduler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * 앱 전체 서비스 싱글턴 보관.
 * Hilt/Koin 없이 순수 lazy DI (알파 단계).
 */
class StriveSyncApp : Application() {

    lateinit var auth: SupabaseAuth
    lateinit var role: RoleService
    lateinit var health: HealthConnectService
    lateinit var sync: SyncService
    lateinit var stats: PlayerStatsService
    lateinit var sessionInput: SessionInputService
    lateinit var playerGps: PlayerGpsService
    lateinit var wellness: WellnessService
    lateinit var bodyComp: BodyCompositionService
    lateinit var push: PushService

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        instance = this

        auth = SupabaseAuth(applicationContext)
        role = RoleService(auth)
        health = HealthConnectService(applicationContext)
        sync = SyncService(auth, health)
        stats = PlayerStatsService(auth)
        sessionInput = SessionInputService(auth)
        playerGps = PlayerGpsService(auth, applicationContext)
        wellness = WellnessService(auth)
        bodyComp = BodyCompositionService(auth)
        push = PushService(auth)

        // 저장된 세션 복원 → 로그인 상태면 자동 동기화 스케줄 + role 조회
        appScope.launch {
            auth.bootstrap()
            if (auth.session.value != null) {
                role.reload()
                SyncScheduler.enqueuePeriodic(applicationContext)
                push.registerCurrentToken()
            }
        }
    }

    companion object {
        lateinit var instance: StriveSyncApp
            private set
    }
}
