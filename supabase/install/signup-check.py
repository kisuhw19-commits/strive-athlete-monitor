# 가입·일정·체성분 시험. 먼저 check.sh 로 시험용 DB 를 만든다. 가상 계정만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/signup-check.py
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
U = [f'00000000-0000-0000-0000-0000000002{i:02d}' for i in range(20)]
ok, e = q("insert into auth.users(id,email) select u::uuid, 's'||right(u,2)||'@x' from unnest(array['" + "','".join(U) + "']) u;" + f"""
insert into teams(team_id,team_name) values('sg1','가입시험'),('sg2','코드없음');
insert into team_members(user_id,team_id,role,staff_role) values('{U[19]}','sg1','coach','physical_coach');
insert into team_invite_codes(code,team_id,role,expires_at,max_uses,created_by) values('SGOK','sg1','player',null,3,'{U[19]}'),('SGOLD','sg1','player',now()-interval '1 day',9,'{U[19]}'),('SGSTAFF','sg1','coach',null,9,'{U[19]}'),('SGMORE','sg1','player',null,null,'{U[19]}');
insert into team_invite_codes(code,team_id,role,is_active,created_by) values('SGOFF','sg1','player',false,'{U[19]}');
insert into players(id,display_name,team_id) values('SG-명단선수','명단선수','sg1');""")
if not ok: sys.exit('준비 자료를 넣지 못했습니다: ' + e)
reg = lambda u, name, code="'SGMORE'", origin='가고교', team='null': j(f"select alpha_self_register({code},'{name}','{origin}','U18',7,'MF','2008-01-01',{team})", u)
used = lambda c: q(f"select uses_count from team_invite_codes where code='{c}'")[1]
for c, err in (('SGNONE', 'invalid_code'), ('SGOFF', 'invalid_code'), ('SGOLD', 'code_expired'), ('SGSTAFF', 'coach_code_not_allowed')):
    r = reg(U[0], '거절', f"'{c}'"); t('코드 ' + c, r.get('error') == err and r.get('hint'), r)
t('소문자와 빈칸도 됨', reg(U[0], '하나선', "' sgok '").get('ok')); t('두 번째', reg(U[1], '둘째선', "'SGOK'").get('ok')); t('세 번째', reg(U[2], '셋째선', "'SGOK'").get('ok'))
r = reg(U[3], '넷째선', "'SGOK'"); t('3명 코드의 네 번째는 거절', r.get('error') == 'code_exhausted' and used('SGOK') == '3', r); t('거절되면 남는 것이 없음', q(f"select count(*) from players where display_name='넷째선'")[1] == '0' and q(f"select count(*) from team_members where user_id='{U[3]}'")[1] == '0')
t('거절된 뒤 다른 코드로 다시 신청', reg(U[3], '넷째선').get('ok')); t('이미 가입한 계정', reg(U[3], '넷째선').get('error') == 'already_registered')
r = reg(U[4], '명단선수'); t('코치가 만든 명단에 연결', r.get('action') == 'reused_existing' and r.get('player_id') == 'SG-명단선수', r)
a, b = reg(U[5], '이두리', origin='우리FC U18'), reg(U[6], '이두리', origin='새고교')
t('이름이 같은 두 선수', a.get('ok') and b.get('ok') and a['player_id'] != b['player_id'], (a, b)); t('이름이 구분됨', q("select string_agg(display_name,'/' order by display_name) from players where display_name like '이두리%'")[1] == '이두리(새고교)/이두리(우리FC U18)')
t('다시 신청하면 같은 소속의 같은 이름은 거절', reg(U[7], '이두리', origin='새고교').get('error') == 'player_already_claimed')
t('코드 없이도 코드가 있는 구단은 됨 (옛 앱)', reg(U[8], '옛앱선', 'null', team="'SG1'").get('ok')); t('코드 없는 구단은 거절', reg(U[9], '몰래선', 'null', team="'sg2'").get('error') == 'no_active_code'); t('없는 구단도 거절', reg(U[9], '몰래선', 'null', team="'zzz'").get('error') == 'no_active_code'); t('로그인 전에는 못 부름', not q("select alpha_self_register('SGMORE','x','x','x',1,'MF')", role='anon')[0])
q("update players set pending_approval=false where team_id='sg1'")
# 체성분
r = j("select submit_my_body_composition(current_date,70.5,178,null,12.1,null,'아침')", U[0]); t('체성분 저장', r.get('ok') and set(r['fields']) >= {'weight_kg', 'height_cm', 'fat_pct', 'note'}, r)
j("select submit_my_body_composition(current_date-1,71)", U[0]); r = j('select get_my_body_composition_history(1)', U[0]); t('이력은 최근부터', r.get('ok') and [x['weight_kg'] for x in r['entries']] == [70.5], r); t('기록이 없으면 빈 목록', j('select get_my_body_composition_history()', U[1]).get('entries') == [])
# 일정
r = j("select submit_my_schedule(current_date,'training','웨이트','10:00',60)", U[0]); t('일정 추가', r.get('ok'), r)
sid = q("select id from training_plan where title='웨이트'")[1]
r = j(f"select update_my_schedule('{sid}','training',current_date,'러닝','11:00',30)", U[0]); t('일정 수정', r.get('ok') and q(f"select title from training_plan where id='{sid}'")[1] == '러닝', r); t('다른 선수는 수정 못 함', not j(f"select update_my_schedule('{sid}','training',current_date,'x')", U[1]).get('ok'))
t('일정 삭제', j(f"select delete_my_schedule('{sid}','training')", U[0]).get('ok') and q(f"select count(*) from training_plan where id='{sid}'")[1] == '0'); t('일정 함수는 하나씩', q("select count(*) from pg_proc where proname in ('update_my_schedule','delete_my_schedule')")[1] == '2')
# GPS 사진
q("insert into teams(team_id,team_name) values('sg3','다른팀')"); q(f"insert into team_members(user_id,team_id,role,staff_role) values('{U[18]}','sg3','coach','coach'),('{U[17]}','sg1','official','club_official')")
put = lambda u, folder: q(f"insert into storage.objects(bucket_id,name) values('gps-screenshots','{folder}/2026-12-29-a.jpg')", u)[0]
see = lambda u: q("select count(*) from storage.objects where bucket_id='gps-screenshots'", u)[1]
t('자기 폴더에 올림', put(U[0], U[0])); t('남의 폴더에는 못 올림', not put(U[1], U[0])); t('선수가 아닌 계정은 못 올림', not put(U[9], U[9]))
t('사진은 본인과 그 팀 코치만 봄', [see(U[0]), see(U[19]), see(U[1]), see(U[18]), see(U[17]), see(U[9])] == ['1', '1', '0', '0', '0', '0'], [see(U[i]) for i in (0, 19, 1, 18, 17, 9)])
print('가입 시험: 통과', P, '실패', F); sys.exit(1 if F else 0)
