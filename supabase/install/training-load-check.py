# 하루 RPE·훈련 시간·sRPE 가 선수 앱, PERSONAL DATA, 경기·주기 탭에서 모두 같은지 본다. 가상 값만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/training-load-check.py
import json, os, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    if r.returncode: return 'ERR ' + r.stderr.strip()
    return r.stdout.strip()
def t(name, got, want):
    global P, F
    if got == want: P += 1
    else: F += 1; print('실패:', name, got, want)
A, B, C = (f'00000000-0000-0000-0000-0000000008{i:02d}' for i in range(3))
e = q(f"""insert into auth.users(id,email) select x::uuid, x||'@x' from unnest(array['{A}','{B}','{C}']) x;
insert into teams(team_id,team_name) values('tl','부하시험'); insert into players(id,display_name,team_id,position) values('TL-1','가상하나','tl','CB'),('TL-2','가상둘','tl','ST');
insert into team_members(user_id,team_id,role,player_id) values('{A}','tl','player','TL-1'),('{B}','tl','player','TL-2');
insert into team_members(user_id,team_id,role,staff_role) values('{C}','tl','coach','physical_coach');""")
if e: sys.exit('준비 자료를 넣지 못했습니다: ' + e)
T = q("select (now() at time zone app_timezone())::date")
def put(p, payload, back=0): q(f"delete from daily_inputs where player_id='{p}' and date='{T}'::date-{back}; insert into daily_inputs(player_id,date,payload) values('{p}','{T}'::date-{back},$j${json.dumps(payload)}$j$::jsonb)")
G = lambda period, mins, td=5000, typ='training', **k: dict(period=period, duration_min=mins, total_distance_m=td, hsr_distance_m=200, sprint_distance_m=40, session_type=typ, source='coach', **k)
R = lambda period, rpe, **k: dict(period=period, rpe=rpe, **k)
def day(p='TL-1', u=A):
    s = json.loads(q('select get_my_stats()', u)); L = next((v for k, v in s.items() if isinstance(v, list) and v and 'srpe_au' in v[0]), None)
    if L is None: sys.exit(str(s)[:900])
    d = [x for x in L if x['date'] == T][-1]
    c = [x for x in json.loads(q(f"select get_personal_trend('{p}',30)", C))['series'] if x['date'] == T][-1]
    return (d['rpe'], d['srpe_au']), (c['rpe'], c['duration_min'], c['training_load'])
# 이름, 기록, 선수 앱(rpe, srpe), 코치(rpe, 시간, srpe)
for n, pl, app, coach in [
    ('하루 한 번', dict(rpe_sessions=[R('afternoon', 7)], gps_sessions=[G('afternoon', 80)], internal_load=dict(rpe=7)), (7, 560), (7, 80, 560)),
    ('오전과 오후', dict(rpe_sessions=[R('morning', 4), R('afternoon', 6)], gps_sessions=[G('morning', 56), G('afternoon', 82)], internal_load=dict(rpe=6)), (5.2, 716), (5.2, 138, 716)),
    ('오전 RPE, 오후 GPS 는 곱하지 않음', dict(rpe_sessions=[R('morning', 4)], gps_sessions=[G('afternoon', 85)], internal_load=dict(rpe=4)), (4, None), (4, 85, None)),
    ('RPE 만', dict(rpe_sessions=[R('afternoon', 5)], internal_load=dict(rpe=5)), (5, None), (5, None, None)),
    ('GPS 만', dict(gps_sessions=[G('afternoon', 70)]), (None, None), (None, 70, None)),
    ('RPE 0', dict(rpe_sessions=[R('afternoon', 0)], gps_sessions=[G('afternoon', 30)], internal_load=dict(rpe=0)), (0, 0), (0, 30, 0)),
    ('시간대 없는 옛 기록', dict(internal_load=dict(rpe=6), gps_sessions=[G(None, 60)]), (6, 360), (6, 60, 360)),
    ('선수가 적은 시간', dict(rpe_sessions=[R('afternoon', 6, duration_min=50)], internal_load=dict(rpe=6, duration_min=50)), (6, 300), (6, 50, 300))]:
    put('TL-1', pl); a, c = day(); t(n + ' 앱', a, app); t(n + ' 코치', c, coach)
# 경기 탭: 코치가 "경기"로 GPS 를 올리고 선수가 RPE 를 넣은 경우
q(f"insert into match_schedule(team_id,match_date,opponent) values('tl','{T}'::date-1,'가상FC')")
put('TL-1', dict(rpe_sessions=[R('afternoon', 8)], gps_sessions=[G('afternoon', 94, 10200, 'match')]), 1); put('TL-2', dict(rpe_sessions=[R('afternoon', 7)], gps_sessions=[G('afternoon', 60, 7000, 'match')]), 1)
m = json.loads(q("select get_team_matches('tl',60)", C))['matches'][0]
t('경기에 나온 선수', m['n_players'], 2); t('경기 sRPE', sorted(x['training_load'] for x in m['players']), [420, 752]); t('경기 시간', sorted(x['duration_min'] for x in m['players']), [60, 94])
put('TL-2', dict(rpe_sessions=[R('afternoon', 7)], gps_sessions=[G('afternoon', 60)]), 1); t('훈련만 한 선수는 경기에 넣지 않음', json.loads(q("select get_team_matches('tl',60)", C))['matches'][0]['n_players'], 1)
w = json.loads(q("select get_team_periodisation('tl',60)", C)); md = [x for x in w['players'] if x['player_id'] == 'TL-1'][0]['by_md']['0']
t('주기 탭 경기일', (md['rpe'], md['duration_min'], md['training_load']), (8, 94, 752))
t('로그인 전에는 못 부름', 'permission' in q("select * from payload_day_load('{}')", role='anon'), True)
print(f'통과 {P} / 실패 {F}'); sys.exit(1 if F else 0)
