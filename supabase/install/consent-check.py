# 선수 동의(consent.sql) 시험. 먼저 check.sh 로 시험용 DB 를 만든다. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/consent-check.py
import json, os, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
P = F = 0
def q(sql, uid=None, role=None):
    role = role or ('authenticated' if uid else None)
    pre = f"select set_config('t.uid','{uid or ''}',false), set_config('t.role','{role or 'postgres'}',false) \\g /dev/null\n" + (f'set role {role};\n' if role else '')
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=pre + sql, text=True, capture_output=True)
    return r.returncode == 0, r.stdout.strip() if r.returncode == 0 else r.stderr.split('ERROR:')[-1].strip().split('\n')[0]
def j(sql, uid=None, role=None):
    ok, out = q(sql, uid, role)
    return json.loads(out) if ok and out else {'ok': False, 'error': out}
def t(name, cond, info=''):
    global P, F
    if cond: P += 1
    else: F += 1; print('실패:', name, info)
U = lambda x: '00000000-0000-0000-0000-0000000000' + x
C, C2, A, B, K, OF, N, N2 = map(U, ('c1', 'c2', 'a1', 'b1', 'd1', 'f1', 'e1', 'e2'))
ok, e = q(f"""insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid, x||'@x' from unnest(array['c1','c2','a1','b1','d1','f1','e1','e2']) x;
insert into teams(team_id,team_name) values('T1','A'),('T2','B');
insert into players(id,display_name,team_id,birthdate) values('U16-김가상-가팀','김가상','T1','2010-01-01'),('p2','이예시','T1',null),('p3','박견본','T1',current_date - interval '13 years'),('p4','최앱없음','T1','2009-01-01'),('q1','정타팀','T2','2009-01-01');
insert into player_configs(player_id,config) values('U16-김가상-가팀','{{"name_english":"Gasang Kim","csv_name":"김가상"}}');
insert into team_members(user_id,team_id,role,player_id,staff_role) values('{C}','T1','coach',null,'physical_coach'),('{C2}','T2','coach',null,'physical_coach'),('{OF}','T1','official',null,'club_official'),
 ('{A}','T1','player','U16-김가상-가팀',null),('{B}','T1','player','p2',null),('{K}','T1','player','p3',null);
insert into team_invite_codes(code,team_id,expires_at,max_uses,created_by) values('ABCD12','T1',now()+interval '1 day',9,'{C}');
insert into whoop_connections(player_id,access_token,refresh_token,token_expires_at) values('p2','a','b',now());""")
if not ok: sys.exit('준비 자료를 넣지 못했습니다: ' + e)
well = lambda u: j("select submit_my_wellness(null,7,3,3,null,null,null,null,false)", u)
mine = lambda u: j('select get_my_consents()', u)
def give(u, ai=True, birth='null', ver=1, **over):
    items = [dict(item=i, version=ver, agree=over.get(i, True)) for i in ('info', 'health', 'staff')] + ([] if ai is None else [dict(item='ai', version=over.get('aiver', ver), agree=ai)])
    return j(f"select give_my_consents('{json.dumps(items)}'::jsonb,{birth})", u)
aiof = lambda u=C: {x['id']: x['ai'] for x in j('select get_ai_consent()', u).get('players', [])}
blocked = lambda: q("select consent_blocked_players(array['U16-김가상-가팀','p2','p4'])", role='service_role')[1]
G = 'U16-김가상-가팀'

# 1) 실행만 한 상태: 지금과 같다
t('초안은 앱에 안 보임', j('select get_consent_documents()', role='anon').get('items') == [])
t('동의 화면 안 뜸', mine(A).get('needs_consent') is False and mine(A)['enforced'] is False, mine(A)); t('기록 전송 그대로', well(A).get('ok'), well(A))
t('AI 그대로', aiof() == {G: True, 'p2': True, 'p3': True, 'p4': True}, aiof()); t('WHOOP 그대로', blocked() == '{}', blocked()); t('초안에는 동의 못 함', give(A).get('error') == 'no_documents')
q("update consent_settings set enforce_from=now()"); t('문구 없이 차단만 켜면 막지 않음', well(A).get('ok') and blocked() == '{}'); q("update consent_settings set enforce_from=null")
ok, e = q("update consent_documents set published_at=now() where audience='club'"); t('빈자리가 있으면 공개 못 함', not ok and 'no_blank' in e, e)
q("update consent_documents set body=replace(body::text,'[보관 기간을 정해야 합니다]','1년')::jsonb")

# 2) 문구 공개, 차단 전
t('공개', q("update consent_documents set published_at=now() where audience='club'")[0])
d = j('select get_consent_documents()', role='anon'); t('로그인 전에 문구 읽기', [x['item'] for x in d['items']] == ['info', 'health', 'staff', 'ai'] and [x['required'] for x in d['items']] == [True, True, True, False], d)
ok, e = q("update consent_documents set title='x' where item='info'"); t('공개한 문구는 못 고침', not ok, e); t('공개한 문구는 못 지움', not q("delete from consent_documents where item='info'")[0])
t('동의 화면이 뜸', mine(A)['needs_consent'] and not mine(A)['needs_birthdate'], mine(A)); t('생년월일 없는 선수', mine(B)['needs_birthdate']); t('스태프에게는 안 물음', not mine(C)['needs_consent'] and not mine(OF)['needs_consent'])
t('가입 전 계정에는 물음', mine(N)['needs_consent']); t('차단 전 옛 앱은 전송됨', well(A).get('ok')); t('차단 전 답 없는 선수의 AI 는 그대로', aiof()[G])
t('필수를 빼면 거절', give(A, health=False).get('error') == 'required_item'); t('AI 답이 없으면 거절', give(A, ai=None).get('error') == 'missing_item'); t('옛 문구면 거절', give(A, ver=2).get('error') == 'document_changed')
t('마지막 항목만 틀려도 하나도 저장 안 됨', give(A, aiver=9).get('error') == 'document_changed' and q('select count(*) from player_consents')[1] == '0')
t('14세 미만 거절', give(K).get('error') == 'under_14'); t('나이를 바꿔 적어도 거절', give(K, birth="'2000-01-01'").get('error') == 'under_14'); t('생년월일 필요', give(B).get('error') == 'birthdate_required'); t('적은 나이가 14세 미만', give(B, birth="((now() at time zone app_timezone())::date - interval '14 years' + interval '1 day')::date").get('error') == 'under_14')
t('엉뚱한 값', j("select give_my_consents('{}'::jsonb)", A).get('error') == 'bad_items' and j("select give_my_consents('[{\"item\":\"info\",\"version\":1,\"agree\":\"true\"}]'::jsonb)", A).get('error') == 'missing_item')
r = give(A, ai=False); t('필수만 동의', r.get('ok') and not r['needs_consent'] and [x['agreed'] for x in r['items'] if x['item'] == 'ai'] == [False], r)
t('AI 거부는 바로 빠짐', aiof() == {G: False, 'p2': True, 'p3': True, 'p4': True}, aiof())
t('오늘 14세 생일이면 됨', give(B, birth="((now() at time zone app_timezone())::date - interval '14 years')::date").get('ok'), ''); t('AI 켜기', j('select set_my_ai_consent(true,1)', A).get('ok') and aiof()[G]); t('옛 문구로 켜기 거절', j('select set_my_ai_consent(true,2)', A).get('error') == 'document_changed')
j('select set_my_ai_consent(false,1)', B); t('철회하면 바로 빠짐', not aiof()['p2']); j('select set_my_ai_consent(false,1)', B)
t('기록은 쌓임, 같은 답은 한 번', q(f"select string_agg(action,',' order by id) from player_consents where item='ai' and user_id='{B}'")[1] == 'agree,withdraw', q(f"select string_agg(action,',' order by id) from player_consents where user_id='{B}'")[1])

# 3) 차단
q(f"delete from player_consents where user_id='{B}'"); q("update consent_settings set enforce_from=now()-interval '1 minute'")
t('동의한 선수는 전송됨', well(A).get('ok'), well(A)); r = well(B); t('동의 안 한 선수는 막힘', not r.get('ok') and '동의해 주세요' in r.get('message', '') and r.get('sqlstate') == 'PC001', r)
for n, s in (('RPE', "submit_my_daily_input(current_date,'{\"session\":{\"session_period\":\"morning\"},\"internal_load\":{\"rpe\":5}}'::jsonb)"), ('건강 앱', "submit_my_wearable_data(current_date,'apple_health','{\"sleep_hours\":7}'::jsonb)"), ('GPS', "submit_my_gps_session(current_date)")):
    r = j('select ' + s, B); t(n + ' 막힘', not r.get('ok') and '동의' in str(r), r)
t('표에 바로 넣기도 막힘', not q("insert into daily_inputs(player_id,date,payload) values('p2',current_date,'{}')", B)[0]); t('막힌 기록 0', q("select count(*) from daily_inputs where player_id='p2'")[1] == '0')
t('코치 입력은 막지 않음', q("insert into daily_inputs(player_id,date,payload) values('p2',current_date,'{}')", C)[0]); t('서버 수집 대상에서 빠짐', blocked() == '{p2,p4}', blocked())
t('새 WHOOP 연결 막힘', not q("insert into whoop_connections(player_id,access_token,refresh_token,token_expires_at) values('p4','a','b',now())", role='service_role')[0]); t('이미 연결된 토큰 갱신은 됨', q("update whoop_connections set access_token='z' where player_id='p2'", role='service_role')[0])
t('차단 뒤 답 없는 선수의 AI 빠짐', aiof() == {G: True, 'p2': False, 'p3': False, 'p4': False}, aiof())
reg = lambda u, name, birth: j(f"select alpha_self_register('ABCD12','{name}','가팀','MU16',7,'MF',{birth})", u)
t('동의 없이 가입 막힘', '동의해 주세요' in str(reg(N, '한새로', "'2010-01-01'")) and q("select count(*) from players where display_name='한새로'")[1] == '0'); t('가입 전에 동의', give(N, birth="'2010-01-01'").get('ok')); t('동의 뒤 가입', reg(N, '한새로', "'2010-01-01'").get('ok')); t('가입 뒤 전송', well(N).get('ok'))
give(N2, birth="'2010-01-01'"); r = reg(N2, '어린이', "(current_date - interval '12 years')::date"); t('가입 때 14세 미만이면 막힘', '보호자' in str(r), r)
t('코치는 명단에 넣을 수 있음', q("insert into players(id,display_name,team_id,birthdate) values('kid','명단','T1',(current_date - interval '12 years')::date)", C)[0])

# 4) 문구 버전이 바뀜
j('select set_my_ai_consent(false,1)', A)
q("insert into consent_documents select audience,item,2,required,sort,title,summary,body,now() from consent_documents where audience='club' and version=1")
t('새 문구면 다시 물음', mine(A)['needs_consent'] and mine(A)['items'][0]['version'] == 2); t('다시 동의하기 전에는 막힘', not well(A).get('ok')); q("update consent_settings set enforce_from=null"); t('전에 거부한 AI 는 새 문구에서도 빠짐', not aiof()[G], aiof()); t('차단을 끄면 다시 됨', well(A).get('ok'))
t('새 문구에 동의', give(A, ver=2).get('ok') and not mine(A)['needs_consent'] and aiof()[G])

# 5) 권한
r = j("select get_team_consents('T1')", C); t('코치는 동의 여부만', r.get('ok') and set(r['players'][0]) == {'player_id', 'has_account', 'agreed', 'ai'} and [x for x in r['players'] if x['player_id'] == G][0]['agreed'] and not [x for x in r['players'] if x['player_id'] == 'p4'][0]['has_account'], r)
for n, u in (('다른 팀 코치', C2), ('구단 관계자', OF), ('선수', A)): t(n + '는 팀 동의를 못 봄', j("select get_team_consents('T1')", u).get('error') == 'not_allowed')
t('선수는 본인만', set(aiof(A)) == {G}, aiof(A)); t('다른 팀 선수 안 보임', set(aiof(C2)) == {'q1'})
for tb in ('player_consents', 'consent_documents', 'consent_settings'):
    for n, u, ro in (('선수', A, None), ('로그인 전', None, 'anon')): t(f'{n} {tb} 직접 읽기', not q(f'select * from {tb}', u, ro)[0])
t('직접 넣기', not q(f"insert into player_consents(user_id,audience,item,version,action) values('{B}','club','ai',2,'agree')", B)[0])
for f in ("consent_answers('" + A + "')", "consent_player_state('p2')", "consent_required_ok('" + A + "')", 'consent_enforced()', "consent_blocked_players(array['p2'])", 'consent_current()'): t('안쪽 함수 ' + f[:22], 'permission' in q('select ' + f, A)[1], q('select ' + f, A))
for f in ('get_my_consents()', "give_my_consents('[]')", 'set_my_ai_consent(true,1)', "get_team_consents('T1')", 'get_ai_consent()'): t('로그인 전 ' + f[:18], 'permission' in q('select ' + f, role='anon')[1])
n0 = q(f"select count(*) from player_consents where user_id='{A}'")[1]; q(f"delete from team_members where user_id='{A}'; delete from auth.users where id='{A}'"); t('계정을 지우면 동의 기록도 지워짐', n0 != '0' and q(f"select count(*) from player_consents where user_id='{A}'")[1] == '0')
ok, e = q(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'consent.sql')).read()); t('두 번 실행해도 됨', ok and q("select count(*) from consent_documents where published_at is not null")[1] == '8', e)
print('동의 시험: 통과', P, '실패', F); sys.exit(1 if F else 0)
