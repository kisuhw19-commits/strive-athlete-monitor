# 선수 앱 "훈련 데이터"(명세 §5.5 D-11)와 업로드 알림. 가상 값만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/training-data-check.py
import datetime, json, os, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    return r.stdout.strip() if r.returncode == 0 else 'ERR ' + r.stderr.strip()
def t(name, got, want=True):
    global P, F
    if got == want: P += 1
    else: F += 1; print('실패:', name, '|', got, '|', want)
A, B, C, O, Z = (f'00000000-0000-0000-0000-0000000009{i:02d}' for i in range(5))
e = q(f"""insert into auth.users(id,email) select x::uuid, x||'@x' from unnest(array['{A}','{B}','{C}','{O}','{Z}']) x;
insert into teams(team_id,team_name) values('td','가상'),('tz','다른'); insert into players(id,display_name,team_id) values('TD-1','가상하나','td'),('TD-2','가상둘','td'),('TD-3','가상셋','td');
insert into team_members(user_id,team_id,role,player_id) values('{A}','td','player','TD-1'),('{B}','td','player','TD-2');
insert into team_members(user_id,team_id,role,staff_role) values('{C}','td','coach','physical_coach'),('{O}','td','official','club_official'),('{Z}','tz','coach','coach');
create table if not exists net.log(id serial, url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text,body jsonb default '{{}}',params jsonb default '{{}}',headers jsonb default '{{}}',timeout_milliseconds int default 0) returns bigint language sql as $$insert into net.log(url,body,headers) values(url,body,headers); select 1::bigint$$;
delete from vault.secrets where name='strive_cron_secret'; insert into vault.secrets values('strive_cron_secret','k');""")
if e.startswith('ERR'): sys.exit('준비 자료를 넣지 못했습니다: ' + e)
T = datetime.date.fromisoformat(q("select (now() at time zone app_timezone())::date")); day = datetime.timedelta
def G(period, td, hsr, sp, acc, dec, mins, v=28.0, typ='training', source='coach'): return dict(period=period, session_type=typ, total_distance_m=td, hsr_distance_m=hsr, sprint_distance_m=sp, accel_b3_efforts=acc, decel_b3_efforts=dec, duration_min=mins, max_velocity_kmh=v, source=source)
def put(d, gps=(), rpe=(), p='TD-1'): q(f"delete from daily_inputs where player_id='{p}' and date='{d}'; insert into daily_inputs(player_id,date,payload) values('{p}','{d}',$j${json.dumps(dict(gps_sessions=list(gps), rpe_sessions=[dict(period=a, rpe=b) for a, b in rpe]))}$j$::jsonb)")
def clear(): q("delete from daily_inputs where player_id like 'TD-%'")
def get(d=None, u=A): r = q(f"select get_my_training({'null' if d is None else chr(39) + str(d) + chr(39)})", u); return json.loads(r) if r.startswith('{') else sys.exit('조회 실패: ' + r)
PM = G('afternoon', 5840, 265, 45, 24, 28, 82, 29.4); AM = G('morning', 3120, 82, 8, 15, 16, 56, 27.0)
pick = lambda x, *k: [x[i] for i in k]; K = ('td', 'hs', 'sp', 'act')
# 하루 값
put(T, [PM], [('afternoon', 6)]); r = get(); t('한 번', pick(r['day'], *K, 'mins', 'srpe', 'acc', 'dec'), [5840, 310, 45, 52, 82, 492, 24, 28]); t('경기 기록이 없으면 비교 없음', (r['matches'], r['match_avg']['td'], r['match_pct']['td'], r['maxv_pct']), (0, None, None, None))
put(T, [PM, AM], [('morning', 4), ('afternoon', 6)]); r = get(); t('두 번 합계', pick(r['day'], *K, 'mins', 'srpe', 'maxv'), [8960, 400, 53, 83, 138, 716, 29.4]); t('오전이 먼저', [x['period'] for x in r['day']['gps']], ['morning', 'afternoon']); t('RPE 는 따로', [(x['rpe'], x['srpe']) for x in r['day']['rpe']], [(4, 224), (6, 492)])
# 경기 평균: 60분 이상 최근 5경기, 3경기부터
M = lambda n, td=10070, mins=90: put(T - day(n), [G('afternoon', td, 882, 118, 40, 48, mins, 31.0, 'match')], [('afternoon', 8)])
M(10); M(17); t('2경기', get()['match_pct']['td'], None); M(24, mins=59); t('59분은 안 셈', get()['matches'], 2)
M(24); r = get(); t('3경기 평균', pick(r['match_avg'], *K, 'srpe'), [10070, 1000, 118, 88, 720]); t('경기 대비 %', pick(r['match_pct'], *K), [89, 40, 45, 94]); t('sRPE %', r['match_pct']['srpe'], 99)
t('최고 속도 %', (r['maxv_pct'], r['maxv_best']), (95, False)); put(T, [G('afternoon', 1, 1, 1, 1, 1, 30, 31.5)]); t('최근 최고 기록', get()['maxv_best'], True)
M(31); M(38); M(45, td=99999); t('최근 5경기만', get()['match_avg']['td'], 10070); M(0, td=11278); r = get(); t('오늘 경기는 평균에서 뺌', (r['match_avg']['td'], r['match_pct']['td']), (10070, 112))
# 빠진 값
put(T, [dict(PM, decel_b3_efforts=None)]); r = get(); t('감속이 없으면 비움', (r['day']['act'], r['day']['acc'], r['day']['td']), (None, 24, 5840)); t('RPE 없는 훈련', r['day']['no_rpe'], ['afternoon'])
put(T, [dict(PM), dict(AM, total_distance_m=None)]); t('일부만 더하지 않음', get()['day']['td'], None)
put(T, [PM], [('morning', 4)]); r = get()['day']; t('오전 RPE, 오후 GPS 는 곱하지 않음', (r['srpe'], r['no_rpe']), (None, ['afternoon']))
put(T, [PM, AM], [('morning', 4)]); r = get(); t('오후 RPE 를 안 넣음', (r['day']['srpe'], r['day']['no_rpe'], r['total_no_rpe'] >= 1), (224, ['afternoon'], True))
put(T, [], [('afternoon', 5)]); r = get()['day']; t('RPE 만', (r['rpe'][0]['rpe'], r['srpe'], r['td']), (5, None, None)); put(T, [PM], [('afternoon', 0)]); t('RPE 0', get()['day']['srpe'], 0)
put(T, [PM, dict(PM, source='player_manual', total_distance_m=9999)]); r = get()['day']; t('코치 것만', (r['td'], len(r['gps'])), (5840, 1))
put(T, [dict(PM, period=None), dict(AM, period=None)]); r = get()['day']; t('시간대 없이 두 번', (r['td'], len(r['gps'])), (8960, 2))
# 이번 주 누적과 지난 4주 (같은 요일까지)
clear(); sun = T - day(T.weekday() + 1); mon = sun - day(6); each = G('afternoon', 1000, 90, 10, 5, 5, 60)
for w in range(5):
    for i in range(7): put(mon - day(7 * w) + day(i), [each], [('afternoon', 5)])
for i in (0, 5, 6): r = get(mon + day(i)); t(f'{i + 1}일째: 매일 같은 양이면 같음', (r['total']['td'], r['vs']['td'], r['vs']['srpe']), (1000 * (i + 1), 0, 0))
put(mon + day(6), [dict(each, total_distance_m=1700)], [('afternoon', 5)]); t('10% 많음', get(sun)['vs']['td'], 10)
r = get(sun); t('한 주는 월~일', [x['date'] for x in r['week']], [str(mon + day(i)) for i in range(7)]); t('4주 차트', ([x['td'] for x in r['weeks']], r['weeks'][0]['rpe']), ([7000, 7000, 7000, 7700], 5)); t('주 시작은 월요일', r['weeks'][-1]['start'], str(mon))
for w in range(2, 5): q(f"delete from daily_inputs where player_id='TD-1' and date between '{mon - day(7 * w)}' and '{mon - day(7 * w) + day(6)}'")
r = get(sun); t('지난 기록이 1주면 비교 없음', (r['total']['td'], r['vs']['td']), (7700, None))
# 일정
clear(); q(f"insert into training_plan(team_id,plan_date,session_type,title) values('td','{T}','training','가상 훈련'),('td','{T - day(1)}','rest','휴식'); insert into training_plan(team_id,player_id,plan_date,session_type,title) values('td','TD-2','{T - day(2)}','training','개인')")
t('일정', [get(T - day(i))['plan'] for i in range(3)], ['work', 'rest', None]); t('팀 훈련만 GPS 를 기다림', (get(T)['team_plan'], get(T - day(1))['team_plan'], json.loads(q(f"select get_my_training('{T - day(2)}')", B))['plan'], json.loads(q(f"select get_my_training('{T - day(2)}')", B))['team_plan']), (True, False, 'work', False)); t('기록 없는 날', get()['day'], None)
# 권한과 날짜
t('내일은 못 봄', get(T + day(1))['error'], 'bad_date'); t('91일 전은 못 봄', get(T - day(91))['error'], 'bad_date'); t('90일 전', get(T - day(90))['ok']); t('코치 계정', get(u=C)['error'], 'no_player_mapping'); t('로그인 전', 'permission' in q('select get_my_training()', role='anon'))
put(T, [PM], p='TD-2'); t('남의 기록은 안 보임', get()['day'], None)
# 알림
calls = lambda: json.loads(q("select coalesce(jsonb_agg(body order by id),'[]') from net.log")); q('delete from net.log'); put(T, [PM]); ids = "array['TD-1','TD-2','TD-3']"
say = lambda d=T, per="'afternoon'", u=C, who=ids, team='td': q(f"select notify_gps_uploaded('{team}','{d}',{per},{who})", u)
t('저장된 선수에게만', say(), '2'); t('한 사람에 한 번', sorted(x['player_id'] for x in calls()), ['TD-1', 'TD-2']); t('종류와 날짜만 보냄', calls()[0], {'player_id': calls()[0]['player_id'], 'kind': 'training', 'date': str(T)})
t('다시 올리면 안 감', say(), '0'); put(T, [PM, AM]); t('오전은 따로 한 번', say(per="'morning'"), '1'); t('시간대가 다르면 안 감', say(per="'evening'"), '0')
put(T - day(1), [PM]); put(T - day(2), [PM]); t('어제', say(T - day(1)), '1'); t('그제는 안 감', say(T - day(2)), '0')
put(T, [dict(PM, period='evening', source='player_manual')]); t('선수가 올린 것은 안 알림', say(per="'evening'"), '0')
for n, u in (('선수', A), ('구단 관계자', O), ('다른 팀 코치', Z)): t(n + '는 못 부름', '코치만' in say(u=u))
t('다른 팀 선수는 안 감', say(u=Z, team='tz'), '0'); t('운동 도착 알림과 따로', q("select count(*) from workout_push_log where player_id like 'TD-%'"), '0'); t('표 직접 읽기', 'permission' in q('select * from training_push_log', A))
print(f'훈련 데이터 시험: 통과 {P} 실패 {F}'); sys.exit(1 if F else 0)
