# 운동 요청과 알림 시험. 먼저 check.sh 로 시험용 DB 를 만든다. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/workout-requests-check.py
import json, os, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    return r.returncode == 0, r.stdout.strip() if r.returncode == 0 else r.stderr.split('ERROR:')[-1].strip().split('\n')[0]
def t(name, cond, info=''):
    global P, F
    if cond: P += 1
    else: F += 1; print('실패:', name, info)
def no(name, r, word): t(name, not r[0] and word in r[1], r)
A, B, C, O, X, Z = (f'00000000-0000-0000-0000-0000000007{i:02d}' for i in range(6))
ok, e = q(f"""insert into auth.users(id,email) select x::uuid, x||'@x' from unnest(array['{A}','{B}','{C}','{O}','{X}','{Z}']) x;
insert into teams(team_id,team_name) values('rq','요청시험'),('rz','다른시험'); insert into players(id,display_name,team_id) values('RQ-1','가상하나','rq'),('RQ-2','가상둘','rq');
insert into team_members(user_id,team_id,role,player_id) values('{A}','rq','player','RQ-1'),('{B}','rq','player','RQ-2');
insert into team_members(user_id,team_id,role,staff_role) values('{C}','rq','coach','physical_coach'),('{O}','rq','official','club_official'),('{X}','rq','medical','medical_trainer'),('{Z}','rz','coach','coach');
insert into device_tokens(user_id,player_id,device_type,token,bundle_id,revoked) values('{A}','RQ-1','ios','tok1','b',false),('{A}','RQ-1','ios','old','b',true),('{B}','RQ-2','android','tok2','b',false),('{C}',null,'ios','coach','b',false);
-- 시험용 DB 에서만: 알림 호출을 적어 둔다
create table net.log(id serial, url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text,body jsonb default '{{}}',params jsonb default '{{}}',headers jsonb default '{{}}',timeout_milliseconds int default 0) returns bigint language sql as $$insert into net.log(url,body,headers) values(url,body,headers); select 1::bigint$$;
delete from vault.secrets where name='strive_cron_secret'; insert into vault.secrets values('strive_cron_secret','k');""")
if not ok: sys.exit('준비 자료를 넣지 못했습니다: ' + e)
calls = lambda: json.loads(q("select coalesce(jsonb_agg(body order by id),'[]') from net.log")[1])
ask = lambda b, u=A: q(f"select request_workout('{b}')", u); mine = lambda u=A: json.loads(q("select coalesce(get_my_workout_request(),'null')", u)[1]); reqs = lambda u=C, tm='rq': q(f"select get_workout_requests('{tm}')", u)
rx = lambda p, u=C, st='active': q(f"select create_workout_prescription('{p}','보강',current_date,current_date,'[]'::jsonb)", u)
g, r = ask('상체 30분'); t('구단 선수도 요청', g and json.loads(r)['status'] == 'open', r); rid = json.loads(reqs()[1])[0]['id']
t('요청하면 알림 함수를 부름', calls() == [{'request_id': rid}], calls()); t('구단 주소로 부름', q("select url from net.log limit 1")[1] == 'https://zxmminqdsmyoafpudtqr.supabase.co/functions/v1/workout-push')
t('코치에게 이름과 글', [(x['name'], x['body']) for x in json.loads(reqs()[1])] == [('가상하나', '상체 30분')])
for n, u in (('구단 관계자', O), ('의무 트레이너', X), ('다른 팀 코치', Z), ('선수', A)): no(n + '는 요청을 못 봄', reqs(u), '권한'); no(n + '는 못 끝냄', q(f"select close_workout_request('{rid}')", u), '권한')
no('코치는 요청할 수 없음', ask('가', C), '선수 계정'); no('로그인 전', q("select request_workout('가')", role='anon'), 'permission')
g, r = rx('RQ-1'); t('처방 저장', g and json.loads(r)['ok'], r); t('처방하면 요청이 끝남', mine()['status'] == 'sent' and reqs()[1] == '[]'); t('선수에게 알림', calls()[-1] == {'player_id': 'RQ-1'} and len(calls()) == 2, calls())
for _ in range(5): rx('RQ-1')
t('여러 개를 저장해도 알림은 한 번', len(calls()) == 2, calls()); rx('RQ-2'); t('다른 선수에게는 따로', calls()[-1] == {'player_id': 'RQ-2'} and len(calls()) == 3)
q("update workout_push_log set sent_at=now()-interval '6 minutes' where player_id='RQ-1'"); rx('RQ-1'); t('5분이 지나면 다시 알림', len(calls()) == 4)
q("update workout_push_log set sent_at=now()-interval '1 hour'"); q("update workout_prescriptions set title='고침' where player_id='RQ-1'", C); q("insert into workout_prescriptions(player_id,title,from_date,status) values('RQ-1','지난 것',current_date,'completed')"); t('고치거나 끝난 처방은 알리지 않음', len(calls()) == 4, calls())
dev = lambda p: json.loads(q(f"select workout_player_devices('{p}')", role='service_role')[1]); t('선수 본인의 켜진 기기만', dev('RQ-1') == [{'type': 'ios', 'token': 'tok1', 'bundle': 'b'}], dev('RQ-1')); t('안드로이드', dev('RQ-2')[0]['type'] == 'android'); t('없는 선수', dev('없음') == [])
for f in ("workout_player_devices('RQ-1')", f"workout_request_targets('{rid}')", "workout_sent('RQ-1')", "call_workout_push('{}')", 'workout_push_url()'): no('밖에서 못 부름 ' + f, q('select ' + f, C), 'permission')
K = 'B' + 'a' * 86; EP = 'https://web.push.apple.com/a'; sv = lambda u: q(f"select save_coach_push('{json.dumps(dict(endpoint=EP, p256dh=K, auth='c' * 22))}'::jsonb)", u)
no('관계자는 알림 등록 못 함', sv(O), '코치만'); t('코치 알림 등록', sv(C)[0]); ask('하체'); rid = json.loads(reqs()[1])[0]['id']; r = json.loads(q(f"select workout_request_targets('{rid}')")[1]); t('그 팀 코치에게, 요청 글은 빼고', [x['endpoint'] for x in r['to']] == [EP] and r['team_id'] == 'rq' and '하체' not in json.dumps(r, ensure_ascii=False), r)
q("delete from vault.secrets where name='strive_cron_secret'"); q("select cancel_workout_request()", A); g, r = ask('코어'); t('알림을 못 불러도 요청은 저장됨', g, r); q("create or replace function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds int default 0) returns bigint language plpgsql as $$begin raise exception 'x'; end$$; insert into vault.secrets values('strive_cron_secret','k'); update workout_push_log set sent_at=now()-interval '1 hour'"); g, r = rx('RQ-1'); t('알림이 실패해도 처방은 저장됨', g and json.loads(r)['ok'], r)
for tb in ('workout_requests', 'coach_push_subscriptions', 'push_vapid', 'workout_push_log'): no('표 직접 읽기 ' + tb, q('select * from ' + tb, C), 'permission')
if q("select count(*) from consent_documents where audience='club' and item='ai'")[1] != '0': t('AI 동의 초안에 요청 글이 들어감', q("select count(*) from consent_documents where audience='club' and item='ai' and body::text like '%내가 적은 운동 요청, 훈련, 컨디션, 통증%'")[1] == '1')
q("delete from players where team_id='rq'"); t('선수를 지우면 함께 지워짐', q("select (select count(*) from workout_requests where player_id like 'RQ-%')+(select count(*) from workout_push_log where player_id like 'RQ-%')")[1] == '0')
q(f"drop table net.log; delete from device_tokens where user_id in ('{A}','{B}','{C}'); delete from team_members where team_id in ('rq','rz'); delete from teams where team_id in ('rq','rz'); delete from auth.users where id in ('{A}','{B}','{C}','{O}','{X}','{Z}')")
print('운동 요청 시험: 통과', P, '실패', F); sys.exit(1 if F else 0)
