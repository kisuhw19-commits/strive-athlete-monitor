# 계정 삭제(account-delete.sql) 시험. 먼저 check.sh 로 시험용 DB 를 만든다. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/account-delete-check.py
import json, os, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    return r.returncode == 0, r.stdout.strip() if r.returncode == 0 else r.stderr.split('ERROR:')[-1].strip().split('\n')[0]
def j(sql, uid=None, role='service_role'):
    ok, out = q(sql, uid, role)
    return json.loads(out) if ok and out else {'ok': False, 'error': out}
def t(name, cond, info=''):
    global P, F
    if cond: P += 1
    else: F += 1; print('실패:', name, info)
U = lambda x: '00000000-0000-0000-0000-0000000001' + x
C, A, B, H, PA, N, X, PC = map(U, ('c1', 'a1', 'b1', 'd1', 'e1', 'f1', 'aa', 'c9'))
A_ID, B_ID, H1, H2 = 'DEL-하늘봄-가팀', 'DEL-이남음-가팀', 'DEL-박동명-1', 'DEL-박동명-2'
ok, e = q(f"""insert into auth.users(id,email) select u::uuid, right(u,2)||'@del' from unnest(array['{C}','{A}','{B}','{H}','{PA}','{N}','{PC}']) u;
insert into teams(team_id,team_name) values('DT','삭제시험'),('DT2','다른팀');
insert into players(id,display_name,team_id,birthdate) values('{A_ID}','하 늘봄','DT','2005-01-01'),('{B_ID}','이남음','DT','2005-01-01'),('{H1}','박동명(가)','DT','2005-01-01'),('{H2}','박동명(나)','DT','2005-01-01');
insert into player_configs(player_id,config) values('{A_ID}','{{"csv_name":"(가팀)하 늘봄"}}');
insert into team_members(user_id,team_id,role,player_id,staff_role) values('{C}','DT','coach',null,'physical_coach'),('{A}','DT','player','{A_ID}',null),('{B}','DT','player','{B_ID}',null),('{H}','DT','player','{H1}',null),('{PA}','DT','parent','{B_ID}',null);
insert into coach_members_pending(user_id,team_id,display_name) values('{PC}','DT','대기');""")
if not ok: sys.exit('준비 자료를 넣지 못했습니다: ' + e)

# 선수에 연결된 모든 표에 한 줄씩. 표가 늘면 여기도 자동으로 따라간다: 필수 칸을 형식에 맞는 값으로 채운다
cols = json.loads(q("""select json_agg(json_build_object('t',c.table_name,'c',c.column_name,'ty',c.data_type,'need',c.is_nullable='NO' and c.column_default is null and c.is_identity='NO'))
 from information_schema.columns c join pg_class r on r.oid=('public.'||quote_ident(c.table_name))::regclass and r.relkind='r' where c.table_schema='public'""")[1])
player_cols = {x['t']: x['c'] for x in cols if x['c'] in ('player_id', 'owner_player_id', 'matched_player_id') and x['t'] not in ('team_members', 'player_configs')}
SPECIAL = {
 'gps_raw_uploads': "insert into gps_raw_uploads(team_id,date,csv_player_name,metrics,matched_player_id) values('DT',current_date,'{n}','{{}}','{p}')",
 'coach_messages': "insert into coach_messages(player_id,kind,body) values('{p}','note','안내')",
 'session_heart_rates': "insert into session_heart_rates(player_id,source,external_id,date,period,local_start,started_at,ended_at,zone_sec) values('{p}','whoop','w'||'{p}',current_date,'morning','10:00',now(),now()+interval '1 hour','{{0,0,0,0,0,0}}')",
 'injuries': "insert into injuries(player_id,team_id,area,occurred_on) values('{p}','DT','발목',current_date)",
}
VAL = {'text': "'x'", 'date': 'current_date', 'uuid': 'gen_random_uuid()', 'jsonb': "'{}'", 'boolean': 'true', 'ARRAY': "'{}'", 'timestamp with time zone': 'now()', 'time without time zone': "'10:00'"}
def fill(tb, pid, name, uid):
    if tb in SPECIAL:
        done, err = q(SPECIAL[tb].format(p=pid, n=name))
        if done: return True, ''
    names, vals = [], []
    for x in (x for x in cols if x['t'] == tb):
        if x['c'] == player_cols[tb]: names.append(x['c']); vals.append(f"'{pid}'")
        elif x['c'] in ('user_id', 'target_user'): names.append(x['c']); vals.append(f"'{uid}'")
        elif x['need']:
            names.append(x['c']); vals.append("'DT'" if x['c'] == 'team_id' else VAL.get(x['ty'], '1'))
    # 정해진 값만 받는 칸은 규칙에서 첫 값을 꺼내 쓴다
    for i, c in enumerate(names):
        chk = q(f"select substring(pg_get_constraintdef(oid) from '''([^'']+)''') from pg_constraint where contype='c' and conrelid='public.{tb}'::regclass and conkey=array[(select attnum from pg_attribute where attrelid='public.{tb}'::regclass and attname='{c}')] and pg_get_constraintdef(oid) ~ 'ANY|IN' limit 1")[1]
        if chk and vals[i] == "'x'": vals[i] = f"'{chk}'"
    return q(f"insert into {tb}({','.join(names)}) values({','.join(vals)}) on conflict do nothing")  # 다른 표의 트리거가 먼저 만든 줄이 있을 수 있다
for tb in sorted(player_cols):
    for pid, nm, uid in ((A_ID, '하늘봄', A), (B_ID, '이남음', B)):
        ok, e = fill(tb, pid, nm, uid); t(f'준비: {tb}', ok, e)
one = lambda s: q(s)[1]
ok, e = q(f"""insert into gps_raw_uploads(team_id,date,csv_player_name,metrics,matched_player_id) values('DT',current_date,'하 늘봄','{{}}',null),('DT2',current_date,'하늘봄','{{}}',null),('DT',current_date,'박동명','{{}}',null);
insert into ai_query_log(question,final_text) values('하늘봄 어때?','좋음'),('팀 요약','하 늘봄 선수는 확인'),('팀 요약','이남음 선수는 확인');
insert into training_plan(team_id,plan_date,session_type,title,player_id,log_paths) values('DT',current_date,'training','개인','{A_ID}',array['DT/only.jpg','DT/both.jpg']),('DT',current_date,'training','팀',null,array['DT/both.jpg']);
insert into storage.objects(bucket_id,name) values('gps-screenshots','{A}/a.jpg'),('gps-screenshots','{B}/b.jpg'),('training-logs','DT/only.jpg'),('training-logs','DT/both.jpg');
update workout_prescriptions set prescribed_by='{C}';
insert into consent_documents(audience,item,version,required,sort,title,summary,body,published_at) values('club','info',99,true,1,'t','s','[]',now()) on conflict do nothing;
insert into player_consents(user_id,audience,item,version,action) values('{A}','club','info',99,'agree'),('{B}','club','info',99,'agree');""")
t('준비: 이름만 있는 자료', ok, e)
inj = q("select id from injuries where player_id='" + A_ID + "' limit 1")[1]
t('준비: 부상', bool(inj)); q(f"insert into injury_notes(injury_id,body,by_name) values('{inj}','메모','트레이너')")

# 1) 부를 수 있는 사람
for f in ('account_delete_plan', 'delete_player_account'):
    for n, u, r in (('선수', A, 'authenticated'), ('코치', C, 'authenticated'), ('로그인 전', None, 'anon')): t(f'{n} {f} 직접 호출 막힘', 'permission' in q(f"select {f}('{B}')", u, r)[1])
plan = lambda u: j(f"select account_delete_plan('{u}')")
dele = lambda u: j(f"select delete_player_account('{u}')")

# 2) 지우면 안 되는 계정
for n, u in (('코치', C), ('가입 대기 스태프', PC)): t(n + ' 거절', dele(u).get('error') == 'staff_account' and one(f"select count(*) from auth.users where id='{u}'") == '1')
q(f"insert into team_members(user_id,team_id,role,player_id,staff_role) values('{H}','DT2','coach',null,'coach')"); t('선수이면서 코치인 계정 거절', dele(H).get('error') == 'staff_account' and one(f"select count(*) from players where id='{H1}'") == '1'); q(f"delete from team_members where user_id='{H}' and role='coach'")
t('없는 계정', dele(X).get('error') == 'no_account')

# 3) 파일 목록
p = plan(A); t('지울 파일', sorted((x['bucket'], x['path']) for x in p.get('files', [])) == [('gps-screenshots', A + '/a.jpg'), ('training-logs', 'DT/only.jpg')], p); t('WHOOP 연결 정보', len(p.get('whoop', [])) == 1)

# 4) 중간에 실패하면 모두 그대로
snap = lambda pid: {tb: one(f"select count(*) from {tb} where {c}='{pid}'") for tb, c in player_cols.items()}
before_a, before_b = snap(A_ID), snap(B_ID)
q("create function t_fail() returns trigger language plpgsql as $$begin raise exception 'stop'; end$$; create trigger t_fail before delete on auth.users for each row execute function t_fail()")
t('실패하면 그대로 남음', not dele(A).get('ok') and snap(A_ID) == before_a and one(f"select count(*) from team_members where user_id='{A}'") == '1'); q('drop trigger t_fail on auth.users; drop function t_fail()')

# 5) 삭제
r = dele(A); t('삭제', r.get('ok'), r)
text_cols = [(x['t'], x['c']) for x in cols if x['ty'] in ('text', 'jsonb', 'uuid', 'ARRAY')]
left = [f'{tb}.{c}' for tb, c in text_cols if not (tb == 'gps_raw_uploads') and one(f"select count(*) from {tb} where {c}::text like '%{A_ID}%' or {c}::text like '%{A}%' or replace({c}::text,' ','') like '%하늘봄%'") != '0']
t('모든 표에 번호·이름·계정이 남지 않음', left == [], left)
t('로그인 계정 삭제', one(f"select count(*) from auth.users where id='{A}'") == '0'); t('부상 메모도 삭제', one(f"select count(*) from injury_notes where injury_id='{inj}'") == '0')
t('GPS 원본은 그 선수 줄만', one("select string_agg(team_id||':'||csv_player_name,',' order by team_id,csv_player_name) from gps_raw_uploads where team_id in ('DT','DT2')") == 'DT:박동명,DT:이남음,DT2:하늘봄', one("select string_agg(team_id||':'||csv_player_name,',' order by 1) from gps_raw_uploads"))
t('다른 선수의 기록은 그대로', snap(B_ID) == before_b, (snap(B_ID), before_b)); t('팀 일정은 그대로', one("select count(*) from training_plan where title='팀'") == '1'); t('다른 선수의 AI 기록은 그대로', one("select count(*) from ai_query_log where final_text like '%이남음%'") == '1')
t('다시 불러도 안전', dele(A).get('error') == 'no_account')

# 6) 같은 이메일로 다시 가입, 보호자, 이름이 같은 선수
t('같은 이메일로 다시 만들기', q("insert into auth.users(id,email) values(gen_random_uuid(),'a1@del')")[0])
t('보호자 계정은 자기 계정만', dele(PA).get('ok') and snap(B_ID) == before_b and one(f"select count(*) from auth.users where id='{PA}'") == '0')
t('선수 정보 없이 계정만 있는 경우', dele(N).get('ok') and one(f"select count(*) from auth.users where id='{N}'") == '0')
t('이름이 같은 선수가 있으면 주인 모를 GPS 줄은 남김', dele(H).get('ok') and one("select count(*) from gps_raw_uploads where csv_player_name='박동명'") == '1' and one(f"select count(*) from players where id='{H2}'") == '1')
ok, e = q(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'account-delete.sql')).read()); t('두 번 실행해도 됨', ok, e)
print('계정 삭제 시험: 통과', P, '실패', F); sys.exit(1 if F else 0)
