package com.sitng13.strivesync

import android.app.Application
import com.sitng13.strivesync.auth.RoleService
import com.sitng13.strivesync.auth.SupabaseAuth
import com.sitng13.strivesync.body.BodyCompositionService
import com.sitng13.strivesync.center.CenterService
import com.sitng13.strivesync.coach.TeamRosterService
import com.sitng13.strivesync.consent.ConsentService
import com.sitng13.strivesync.signup.InviteService
import com.sitng13.strivesync.condition.ConditionService
import com.sitng13.strivesync.health.HealthConnectService
import com.sitng13.strivesync.net.SupabaseRpc
import com.sitng13.strivesync.schedule.ScheduleService
import com.sitng13.strivesync.push.PushService
import com.sitng13.strivesync.session.PlayerGpsService
import com.sitng13.strivesync.session.SessionInputService
import com.sitng13.strivesync.session.WellnessService
import com.sitng13.strivesync.stats.PlayerStatsService
import com.sitng13.strivesync.stats.TrainingService
import com.sitng13.strivesync.sync.SyncService
import com.sitng13.strivesync.sync.AutoSync
import com.sitng13.strivesync.sync.TimezoneReporter
import com.sitng13.strivesync.theme.ThemeStore
import com.sitng13.strivesync.whoop.WhoopService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

/**
 * 앱 전체 서비스 싱글턴 보관.
 * Hilt/Koin 없이 순수 lazy DI (알파 단계).
 */
class StriveSyncApp : Application() {

    lateinit var auth: SupabaseAuth
    lateinit var theme: ThemeStore
    lateinit var role: RoleService
    lateinit var health: HealthConnectService
    lateinit var sync: SyncService
    lateinit var stats: PlayerStatsService
    lateinit var training: TrainingService
    /** 눌러서 들어온 훈련 데이터 알림의 날짜. 선수 탭이 열고 나서 비운다 */
    val openTraining = MutableStateFlow<String?>(null)
    lateinit var sessionInput: SessionInputService
    lateinit var playerGps: PlayerGpsService
    lateinit var wellness: WellnessService
    lateinit var bodyComp: BodyCompositionService
    lateinit var push: PushService
    lateinit var rpc: SupabaseRpc
    lateinit var timezone: TimezoneReporter
    lateinit var autoSync: AutoSync
    lateinit var schedule: ScheduleService
    lateinit var whoop: WhoopService
    lateinit var condition: ConditionService
    lateinit var roster: TeamRosterService
    lateinit var center: CenterService
    lateinit var consent: ConsentService
    lateinit var invites: InviteService

    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        instance = this

        auth = SupabaseAuth(applicationContext)
        theme = ThemeStore(applicationContext)
        role = RoleService(auth, theme)
        health = HealthConnectService(applicationContext)
        rpc = SupabaseRpc(auth)
        consent = ConsentService(applicationContext, auth) { rpc }
        invites = InviteService { rpc }
        auth.onSignedOut = { theme.reset(); consent.clear() }
        timezone = TimezoneReporter(applicationContext, auth, rpc)
        sync = SyncService(auth, health, timezone, consent)
        autoSync = AutoSync(applicationContext, health, sync)
        schedule = ScheduleService(rpc)
        whoop = WhoopService(auth, rpc)
        condition = ConditionService(rpc)
        roster = TeamRosterService(applicationContext, rpc)
        center = CenterService(rpc)
        stats = PlayerStatsService(auth)
        training = TrainingService(rpc)
        sessionInput = SessionInputService(auth)
        playerGps = PlayerGpsService(auth, applicationContext)
        wellness = WellnessService(auth)
        bodyComp = BodyCompositionService(auth)
        push = PushService(auth, consent)

        // 저장된 세션 복원. 로그인 뒤 할 일(역할 조회, 자동 동기화, 푸시 등록)은 RootScreen 이 한다
        appScope.launch { auth.bootstrap() }
    }

    companion object {
        lateinit var instance: StriveSyncApp
            private set
    }
}
