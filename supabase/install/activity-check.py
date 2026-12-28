# 워치 운동 저장(session-activity.sql) 시험. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/activity-check.py
import json, os, subprocess, sys
from datetime import datetime, timedelta, timezone
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    return r.stdout.strip() if r.returncode == 0 else 'ERR ' + r.stderr.split('ERROR:')[-1].strip().split('\n')[0]
def t(name, cond, info=''):
    global P, F
    if cond: P += 1
    else: F += 1; print('실패:', name, info)
U = lambda x: '00000000-0000-0000-0000-0000000002' + x
C, A, B, O = map(U, ('c1', 'a1', 'b1', 'd1'))
q(f"""delete from players where team_id='ACT'; delete from teams where team_id='ACT'; delete from auth.users where id in ('{C}','{A}','{B}','{O}');
insert into auth.users(id,email) select u::uuid, right(u,2)||'@act' from unnest(array['{C}','{A}','{B}','{O}']) u;
insert into teams(team_id,team_name) values('ACT','운동시험');
insert into players(id,display_name,team_id,birthdate) values('ACT-1','가상하나','ACT',current_date - interval '20 years 10 days'),('ACT-2','가상둘','ACT','2005-01-01') on conflict do nothing;
insert into team_members(user_id,team_id,role,player_id,staff_role) values('{C}','ACT','coach',null,'physical_coach'),('{A}','ACT','player','ACT-1',null),('{B}','ACT','player','ACT-2',null),('{O}','ACT','official',null,'club_official');""")
now = datetime.now(timezone.utc).replace(microsecond=0)
def hist(d):
    h = [0] * 191
    for bpm, s in d.items(): h[bpm - 30] = s
    return h
def act(id='run', days=1, mins=40, **o):
    s = now - timedelta(days=days)
    return {'external_id': id, 'started_at': s.isoformat(), 'ended_at': (s + timedelta(minutes=mins)).isoformat(), 'timezone': 'Asia/Seoul', 'sport': 'running', 'distance_m': 6200, 'moving_sec': 2400,
            'avg_hr': 148, 'max_hr': 172, 'recorded_pct': 98, 'hr_hist': hist({90: 60, 98: 100, 120: 300, 140: 900, 160: 800, 180: 240}), 'app_name': 'Workout', **o}
def save(rows, uid=A, src='apple', frm=None, done='true', role=None):
    r = q(f"select save_my_activities('{src}','{(frm or now - timedelta(days=7)).isoformat()}',{done},$j${json.dumps(rows)}$j$::jsonb)", uid, role)
    return json.loads(r) if r.startswith('{') else {'ok': False, 'error': r}
row = lambda col, id='run', pid='ACT-1': q(f"select {col} from session_heart_rates where player_id='{pid}' and external_id='{id}'")
r = save([act()]); t('저장', r == {'ok': True, 'saved': 1}, r)
# 20세: 208 - 14 = 194. 경계 97·116.4·135.8·155.2·174.6
t('구간 계산', row('zone_sec') == '{60,100,300,900,800,240}', row('zone_sec')); t('최대 심박 추정', row("hr_max_used||'/'||hr_max_guess") == '194/true', row('hr_max_used')); t('거리', row('distance_m') == '6200')
save([act()]); t('다시 보내도 한 건', q("select count(*) from session_heart_rates where player_id='ACT-1'") == '1')
q("insert into player_configs(player_id,config) values('ACT-1','{\"hr_max\":200}') on conflict(player_id) do update set config=excluded.config"); save([act()])
t('실측 최대 심박과 경계', row("hr_max_used||'/'||hr_max_guess||zone_sec::text") == '200/false{160,0,300,900,800,240}', row('zone_sec'))
q("delete from player_configs where player_id='ACT-1'")
save([act(), act('spike', 2, max_hr=225)]); save([act(), act('spike', 2, max_hr=225)]); t('튀는 최고값은 쓰지 않음', row('hr_max_used') == '194', row('hr_max_used'))
save([act(), act('spike', 2, max_hr=199)]); save([act(), act('spike', 2, max_hr=199)]); t('기기 최고값 사용', row('hr_max_used') == '199', row('hr_max_used'))
r = save([act('nohr', 1, hr_hist=None, avg_hr=None, max_hr=None, recorded_pct=None), act()]); t('심박 없는 러닝', r['ok'] and row("(zone_sec is null)||'/'||distance_m", 'nohr') == 'true/6200', r)
t('심박이 모두 0초', save([act('zero', hr_hist=[0] * 191), act()])['ok'] and row('zone_sec is null', 'zero') == 't')
t('웨이트는 거리 없음', save([act('gym', sport='weightlifting', distance_m=None), act()])['ok'] and row('distance_m is null', 'gym') == 't')
t('지운 운동 정리', row('1', 'zero') == '')
save([]); t('빈 결과로 지우지 않음', row('1') == '1'); save([act('gym')], done='false'); t('읽기 오류면 지우지 않음', row('1') == '1')
q(f"insert into session_heart_rates(player_id,source,external_id,date,period,local_start,started_at,ended_at,zone_sec) values('ACT-1','whoop','w1',current_date-1,'morning','10:00',now()-interval '1 day',now()-interval '23 hours','{{0,0,0,0,0,9}}')")
save([act()]); t('WHOOP 줄은 그대로', row('zone_sec', 'w1') == '{0,0,0,0,0,9}'); t('WHOOP 으로 저장 거부', save([act()], src='whoop')['error'] == 'invalid_source')
s = datetime(now.year, now.month, now.day, 23, 30, tzinfo=timezone.utc) - timedelta(days=2); e = s + timedelta(minutes=30)
save([act('la', started_at=s.isoformat(), ended_at=e.isoformat(), timezone='America/Los_Angeles'), act()]); t('현지 날짜·시각', row("date||' '||local_start||period", 'la') in (f'{s.date()} 15:30:00afternoon', f'{s.date()} 16:30:00afternoon'), row("date||' '||local_start||period", 'la'))
for n, o in {'거꾸로 된 시간': {'ended_at': (now - timedelta(days=2)).isoformat()}, '24시간 초과': {'mins': 1500, 'days': 2}, '음수 거리': {'distance_m': -1}, '칸 개수': {'hr_hist': [1, 2]}, '음수 심박 시간': {'hr_hist': [-1] + [0] * 190}, '빈 칸': {'hr_hist': [None] * 191},
             '없는 시간대': {'timezone': 'Mars/A'}, '시간대 없음': {'timezone': None}, '앞으로 할 운동': {'days': -1}, '범위 밖': {'days': 9}, '글자 거리': {'distance_m': 'abc'}, '번호 없음': {'external_id': None}}.items():
    t(n + ' 거부', save([act(**o)])['error'] == 'invalid_rows', save([act(**o)]))
t('번호 중복 거부', save([act(), act()])['error'] == 'invalid_rows'); t('거부 뒤에도 기록 유지', row('1') == '1')
save([act('mine')], uid=B); t('다른 선수 줄은 안 바뀜', row('1', 'mine') == '' and row('1', 'mine', 'ACT-2') == '1' and row('1') == '1')
t('코치는 저장 못 함', save([act()], uid=C)['error'] == 'not_a_player'); t('로그인 전 저장 못 함', 'permission' in save([act()], uid=None, role='anon')['error'])
t('직접 저장 막힘', 'permission' in q("insert into session_heart_rates(player_id) values('ACT-1')", A)); t('최대 심박 직접 조회 막힘', 'permission' in q("select player_hr_max('ACT-1')", A))
see = lambda u: q("select count(*) from session_heart_rates where player_id='ACT-1' and distance_m is not null", u)
t('코치는 봄', int(see(C)) > 0, see(C)); t('본인은 봄', int(see(A)) > 0); t('구단 관계자는 못 봄', see(O) == '0', see(O)); t('다른 선수는 못 봄', see(B) == '0')
q("insert into consent_documents(audience,item,version,required,sort,title,summary,body,published_at) values('club','info',98,true,1,'t','s','[]',now()) on conflict do nothing; update consent_settings set enforce_from=now() - interval '1 day'"); blocked = save([act('late')]); q("update consent_settings set enforce_from=null")
t('동의하지 않으면 저장 안 함', blocked.get('error') == 'consent_required' and row('1', 'late') == '', blocked)
print(f'통과 {P} / 실패 {F}'); sys.exit(1 if F else 0)
