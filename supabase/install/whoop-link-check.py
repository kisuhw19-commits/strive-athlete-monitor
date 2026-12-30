# WHOOP 연결용 일회용 번호 시험. 먼저 check.sh 로 시험용 DB 를 만든다. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/whoop-link-check.py
import json, os, re, subprocess, sys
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
A, B, C = (f'00000000-0000-0000-0000-0000000005{i:02d}' for i in range(3))
ok, e = q(f"""insert into auth.users(id,email) values('{A}','w1@x'),('{B}','w2@x'),('{C}','w3@x');
insert into teams(team_id,team_name) values('wl','연결시험'); insert into players(id,display_name,team_id) values('WL-1','가상하나','wl'),('WL-2','가상둘','wl');
insert into team_members(user_id,team_id,role,player_id) values('{A}','wl','player','WL-1'),('{B}','wl','player','WL-2'); insert into team_members(user_id,team_id,role,staff_role) values('{C}','wl','coach','physical_coach');""")
if not ok: sys.exit('준비 자료를 넣지 못했습니다: ' + e)
start = lambda u: json.loads(q('select start_my_whoop_link()', u)[1])
use = lambda s: q(f"select coalesce(use_whoop_link('{s}'),'없음')", role='service_role')[1]
s1 = start(A)['state']; t('번호는 64자', re.fullmatch('[0-9a-f]{64}', s1), s1)
t('DB 에 번호가 그대로 남지 않음', q(f"select count(*) from whoop_link_states where state_hash='{s1}'")[1] == '0')
s2 = start(B)['state']; t('선수마다 다른 번호', s1 != s2)
t('본인 선수로 연결', use(s1) == 'WL-1'); t('두 번은 못 씀', use(s1) == '없음'); t('다른 선수 번호는 그대로', use(s2) == 'WL-2')
old = start(A)['state']; new = start(A)['state']; t('새로 받으면 앞 번호는 못 씀', use(old) == '없음' and use(new) == 'WL-1')
s = start(A)['state']; q("update whoop_link_states set expires_at=now()-interval '1 second' where player_id='WL-1'"); t('15분이 지나면 못 씀', use(s) == '없음')
t('기한은 15분', start(A)['ok'] and q("select expires_at between now()+interval '14 minutes' and now()+interval '15 minutes' from whoop_link_states where player_id='WL-1'")[1] == 't')
t('없는 번호', use('0' * 64) == '없음'); t('코치는 번호를 못 받음', start(C) == {'ok': False, 'error': 'not_a_player'})
t('로그인 전에는 못 받음', not q('select start_my_whoop_link()', role='anon')[0])
t('선수는 번호를 직접 쓰지 못함', not q(f"select use_whoop_link('{s2}')", A)[0]); t('선수는 표를 못 봄', not q('select * from whoop_link_states', A)[0])
t('선수를 지우면 함께 지워짐', q("delete from players where id='WL-1'; select count(*) from whoop_link_states where player_id='WL-1'")[1] == '0')
q(f"delete from team_members where team_id='wl'; delete from players where team_id='wl'; delete from teams where team_id='wl'; delete from auth.users where id in ('{A}','{B}','{C}')")
print('WHOOP 연결 번호 시험: 통과', P, '실패', F); sys.exit(1 if F else 0)
