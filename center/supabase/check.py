# 센터용 SQL 시험. check.sh 가 부른다. 가상 센터 2곳, 가상 회원만 쓴다. 실패가 1건이라도 있으면 실패로 끝난다.
import subprocess,json,datetime,sys,os
if 'supabase' in os.environ.get('PGHOST',''): sys.exit('운영 서버에서는 실행하지 않습니다')
def q(sql,uid=None,ok=True):
    pre=f"set session authorization default; select set_config('t.uid','{uid or ''}',false) \\g /dev/null\n"+("set role authenticated;\n" if uid else "")
    r=subprocess.run(['psql','-X','-q','-At','-v','ON_ERROR_STOP=1','-d','strive_install_check'],input=pre+sql,text=True,capture_output=True)
    return (r.returncode==0, r.stdout.strip() if r.returncode==0 else r.stderr.split('ERROR:')[-1].split('\n')[0].strip())
P=F=0
def t(name,cond,info=''):
    global P,F
    if cond: P+=1
    else: F+=1; print('실패:',name,info)
U=lambda x:'00000000-0000-0000-0000-0000000000'+x
C1,C2,A1,A2,OF=map(U,('c1','c2','a1','a2','f1'))
T=q("select (now() at time zone app_timezone())::date")[1]; D=lambda n:str(datetime.date.fromisoformat(T)+datetime.timedelta(n))
r=q(f"""insert into auth.users(id,email) select ('00000000-0000-0000-0000-0000000000'||x)::uuid,x||'@x' from unnest(array['c1','c2','a1','a2','f1']) x;
insert into teams(team_id,team_name) values('CA','A'),('CB','B'); insert into players(id,display_name,team_id) values('p1','김가상','CA'),('p2','이예시','CA'),('p3','박견본','CB');
insert into team_members(user_id,team_id,role,player_id,staff_role) values('{C1}','CA','coach',null,'physical_coach'),('{C2}','CB','coach',null,'physical_coach'),('{A1}','CA','player','p1',null),('{A2}','CA','player','p2',null),('{OF}','CA','official',null,'club_official');
insert into daily_inputs(player_id,date,payload,injury_reported) values('p1','{T}','{{"wellness_self_report":{{"fatigue_1_10":3}}}}',false),('p2','{T}','{{"wellness_self_report":{{"fatigue_1_10":5}},"pain_areas":["햄스트링"]}}',true);
insert into training_plan(id,team_id,player_id,plan_date,session_type,title,session_time) values('50000000-0000-0000-0000-000000000001','CA','p1','{T}','lesson','레슨','16:00'),('50000000-0000-0000-0000-000000000002','CA','p1','{D(2)}','training','개인 웨이트','10:00');""")
if not r[0]: sys.exit('준비 자료를 넣지 못했습니다: '+r[1])
lit=lambda o:"'"+json.dumps(o,ensure_ascii=False).replace("'","''")+"'::jsonb"
def ex(u,team,**k): return q(f"select center_save_exercise('{team}',{lit(k)})",u)
g,trap=ex(C1,'CA',name='트랩바',kind='kg',how_to='바닥을 밀어 일어납니다.',video_query='trap bar deadlift',program_types=['train'],body_areas=['ham','back','knee'],load='heavy'); t('운동 저장',g,trap)
_,plank=ex(C1,'CA',name='플랭크',kind='time',program_types=['train','boost'],body_areas=['shoulder'])
_,bug=ex(C1,'CA',name='데드버그',kind='reps',body_areas=[]); _,jump=ex(C1,'CA',name='박스 점프',kind='reps',body_areas=['knee'],load='jump')
_,other=ex(C2,'CB',name='플랭크',kind='time',body_areas=[])
def save(u=C1,**k):
    r=q(f"select center_save_workout({lit(k)})",u); return (r[0],json.loads(r[1]) if r[0] else r[1])
S=lambda *v:[dict(zip(('t1','t2','a1','a2'),x)) for x in v]
no=lambda name,r,word='': t(name,not r[0] and word in str(r[1]),r)
# 레슨
L=dict(player_id='p1',date=T,channel='lesson',plan_id='50000000-0000-0000-0000-000000000001',memo='비밀메모',next_plan='85kg',message='잘했어요',items=[dict(exercise_id=trap,done=True,source='edited',suggested_sets=[[80,5]],sets=S((82.5,5,85,5),(82.5,5,82.5,4))),dict(exercise_id=plank,done=False,sets=S((30,None,None,None)))])
r=save(**L); t('레슨 저장',r[0],r); lid=r[1]['id']; up=r[1]['updated_at']
t('안 한 운동 제외',q(f"select count(*) from workout_items where workout_id='{lid}'")[1]=='1')
no('같은 레슨 두 번',save(**L)); r=save(**{**L,'id':lid,'updated_at':up,'memo':'고침'}); t('레슨 고치기',r[0],r); no('오래된 화면에서 덮어쓰기',save(**{**L,'id':lid,'updated_at':up}),'먼저 고친')
t('한마디 1개',q("select count(*) from coach_messages")[1]=='1')
no('기록 빈 레슨',save(player_id='p1',date=T,channel='lesson',items=[dict(exercise_id=bug,done=True,sets=S((8,None,None,None)))]),'실제 기록')
no('메모도 운동도 없음',save(player_id='p1',date=T,channel='lesson',items=[]),'메모'); r=save(player_id='p1',date=D(-1),channel='lesson',memo='쉼',items=[]); t('메모만',r[0],r)
# 보내기
W=dict(player_id='p1',date=T,channel='sent',message='이것만',items=[dict(exercise_id=plank,source='suggested',sets=S((30,)))])
r=save(**W); t('보내기',r[0],r); sid=r[1]['id']; sup=r[1]['updated_at']
no('무게 없음',save(**{**W,'items':[dict(exercise_id=trap,sets=S((0,5)))]}),'무게'); no('운동 없음',save(**{**W,'items':[]}),'보낼 운동'); no('다른 센터 운동',save(**{**W,'items':[dict(exercise_id=other,sets=S((30,)))]}),'찾지'); no('세트 없음',save(**{**W,'items':[dict(exercise_id=plank,sets=[])]}),'세트')
n=q("select count(*) from workouts")[1]; save(**{**W,'items':[dict(exercise_id=plank,sets=S((30,))),dict(exercise_id=trap,sets=S((0,5)))]}); t('중간 실패는 모두 취소',q("select count(*) from workouts")[1]==n)
no('다른 센터 코치 보내기',save(C2,**W),'권한'); no('선수가 저장',save(A1,**W),'권한'); no('열람 전용 저장',save(OF,**W),'권한')
# 통증
PW=lambda e,**k:dict(player_id='p2',date=T,channel='sent',items=[dict(exercise_id=e,sets=S((20,5)),**k)])
no('햄스트링+트랩바',save(**PW(trap)),'통증 확인'); no('다리 통증+점프',save(**PW(jump)),'통증 확인'); r=save(**PW(plank)); t('플랭크는 바로',r[0],r); r=save(**PW(trap,risk_confirmed=True)); t('확인하면 저장',r[0],r)
t('확인한 사람 남음',q(f"select count(*) from workout_item_private where risk='area' and risk_confirmed_by='{C1}'")[1]=='1')
no('이름만 적은 운동+통증',save(player_id='p2',date=T,channel='sent',items=[dict(name='케틀벨 스윙',kind='kg',sets=S((20,8)))]),'통증 확인'); r=save(**{**W,'items':[dict(name='케틀벨 스윙',kind='kg',sets=S((20,8)))]}); t('이름만 적은 운동',r[0],r); r=save(**{**W,'items':[dict(name='케틀벨 스윙',kind='kg',sets=S((20,8)))]}); t('같은 이름 다시 써도 1개',q("select count(*) from exercises where name='케틀벨 스윙'")[1]=='1')
# 답
mid=q(f"select id from coach_messages where workout_id='{sid}'")[1]
no('남의 운동에 답',q(f"select center_reply('{mid}','done')",A2)); no('맞지 않는 답',q(f"select center_reply('{mid}','ok')",A1)); t('답',q(f"select center_reply('{mid}','hurt')",A1)[0])
r=save(**{**W,'id':sid,'updated_at':sup}); t('다시 보내면 답 초기화',r[0] and q(f"select reply is null from coach_messages where id='{mid}'")[1]=='t',r)
t('취소',q(f"select center_cancel_workout('{sid}')",C1)[0]); no('취소 뒤 답',q(f"select center_reply('{mid}','done')",A1),'취소'); no('취소 뒤 고치기',save(**{**W,'id':sid,'updated_at':r[1]['updated_at']}),'취소')
no('다른 센터가 취소',q(f"select center_cancel_workout('{lid}')",C2)); no('빈 한마디',q("select center_send_message('p1','note',' ')",C1),'적어'); t('일정 부탁',q("select center_send_message('p1','plan_request','일정을 넣어 주세요')",C1)[0])
# 확인
t('확인',q(f"select center_ack('p1','{T}');select center_ack('p1','{T}')",C1)[0]); no('통증 회원 확인',q(f"select center_ack('p2','{T}')",C1),'살펴'); no('답 없는 날',q(f"select center_ack('p1','{D(-1)}')",C1),'답이'); no('다른 센터 확인',q(f"select center_ack('p1','{T}')",C2))
# 일정
week=lambda ks:q(f"select center_save_week({lit([dict(date=D(i),kind=k) for i,k in enumerate(ks)])})",A1)
t('한 주',week(['none','training','training','none','match'])[0]); t('적어 둔 시각 유지',q(f"select title||session_time from training_plan where id='50000000-0000-0000-0000-000000000002'")[1]=='개인 웨이트10:00:00'); t('레슨 유지',q("select count(*) from training_plan where session_type='lesson'")[1]=='1')
q(f"update match_schedule set opponent='B고' where owner_player_id='p1'"); week(['none','training','training','none','match']); t('상대팀 유지, 중복 없음',q("select string_agg(opponent,',') from match_schedule where owner_player_id='p1'")[1]=='B고'); week(['none','none','training','none','training']); t('경기→훈련',q("select count(*) from match_schedule where owner_player_id='p1'")[1]=='0' and q("select count(*) from training_plan where player_id='p1' and session_type='training'")[1]=='2')
no('지난 날',q(f"select center_save_week({lit([dict(date=D(-1),kind='none')])})",A1),'지난'); no('코치가 회원 일정 함수',q(f"select center_save_week({lit([dict(date=T,kind='none')])})",C1),'회원 계정')
r=q("select delete_my_schedule('50000000-0000-0000-0000-000000000001','training')",A1); t('선수는 레슨을 못 지움',q("select count(*) from training_plan where session_type='lesson'")[1]=='1',r)
# 프로그램
pr=lambda u,team,name,e,s:q(f"select center_save_program('{team}','{name}',{lit([dict(exercise_id=e,sets=s)])})",u)
g,pid=pr(C1,'CA','하체',trap,[[80,5]]); t('프로그램 저장',g,pid); t('무게 빠짐',q("select sets::text from saved_program_items")[1]=='[[null, 5]]'); no('같은 이름',pr(C1,'CA','하체',plank,[[30]]),'같은 이름'); no('다른 센터 운동',pr(C1,'CA','x',other,[[30]]),'찾지'); no('다른 센터가 지움',q(f"select center_archive_program('{pid}')",C2)); t('지움',q(f"select center_archive_program('{pid}')",C1)[0]); t('지운 이름 다시',pr(C1,'CA','하체',plank,[[30]])[0])
# 읽기
h=json.loads(q(f"select center_home('CA','{T}')",C1)[1]); t('홈 2명',len(h)==2); a=[x for x in h if x['id']=='p1'][0]; t('홈 내용',a['acked'] and a['next_lesson']['time']=='16:00:00' and len(a['plan_days'])==5 and a['last_care']==T,a); t('홈에 메모 없음','고침' not in json.dumps(h,ensure_ascii=False)); no('다른 센터 홈',q(f"select center_home('CA','{T}')",C2)); no('선수가 홈',q(f"select center_home('CA','{T}')",A1)); t('열람 전용 홈',q(f"select center_home('CA','{T}')",OF)[0])
m=q("select center_my_lessons()",A1)[1]; t('본인 레슨 무게','85' in m and '트랩바' in m and '고침' not in m,m); t('운동 방법과 영상 검색어',any(i['name']=='트랩바' and i['how_to']=='바닥을 밀어 일어납니다.' and i['video']=='trap bar deadlift' for l in json.loads(m) for i in l['items']),m); t('남의 레슨 안 보임',q("select center_my_lessons()",A2)[1]=='[]'); y=json.loads(q("select center_my_today()",A1)[1]); t('오늘 화면',y['acked'] and all(x['id']!=mid for x in y['messages']),y); t('메모 직접 읽기 0',q("select count(*) from workout_private",A1)[1]=='0' and q("select count(*) from workout_private",OF)[1]=='0'); t('레슨 표 직접 읽기는 본인만',q("select count(*) from workouts",A2)[1]=='2' and int(q("select count(*) from workouts where channel='lesson'",A1)[1])==2)
for f in("center_workout_json('"+lid+"')","center_pain_codes('p2','"+T+"')"): no('안쪽 함수 '+f[:20],q('select '+f,A1),'permission')
no('로그인 전',q("set role anon; select center_my_today()"),'permission')
# 한 주 일정: 기타와 경기 내용 (앱 빌드 63). 앞 시험의 자료에 영향을 주지 않게 p2 로 본다
q("delete from player_plan_days where player_id='p2'"); sv=lambda *x,u=A2:q(f"select center_save_week({lit(list(x))})",u); wk=lambda n=0,u=A2:json.loads(q(f"select center_my_week('{D(n)}')",u)[1]); one=lambda s:q(s)[1]; W2=lambda c:one(f"select string_agg(title,',' order by title collate \"C\") from training_plan where player_id='p2' and {c}")
M=dict(date=D(1),kind='match',home_away='away',time='14:00',opponent='가상고'); O=dict(date=D(2),kind='other',title='  학교 시험 ')
t('기타와 경기 저장',sv(dict(date=D(0),kind='none'),M,O,dict(date=D(3),kind='training'))==(True,'4')); w=wk()
t('경기 읽기',len(w)==7 and w[1]=={'date':D(1),'kind':'match','time':'14:00','home_away':'away','opponent':'가상고'},w); t('기타 읽기',w[2]['kind']=='other' and w[2]['title']=='학교 시험',w[2]); t('안 넣은 날','kind' not in w[4]); oid=w[2]['other_id']
t('코치 홈에 홈·원정과 기타',{(e['kind'],e.get('home_away'),e['title']) for e in [x for x in json.loads(q(f"select center_home('CA','{T}')",C1)[1]) if x['id']=='p2'][0]['events']}>={('match','away','가상고'),('other',None,'학교 시험')})
W3=json.loads(q(f"select get_my_week_schedule('{T}')",A2)[1])['days']; t('일정 탭: 기타만 있는 날',W3[2]['type']=='other',W3[2])
sv(dict(date=D(1),kind='match')); t('옛 앱은 경기 내용을 지우지 않음',wk()[1]==w[1]); sv(dict(date=D(2),kind='none')); t('옛 앱은 기타를 지우지 않음',wk()[2]==w[2])
sv({**M,'time':None,'home_away':None,'opponent':None}); t('비우면 비워짐',wk()[1]=={'date':D(1),'kind':'match'},wk()[1]); t('빈 상대팀은 상대 미정',one("select opponent from match_schedule where owner_player_id='p2'")=='상대 미정')
sv({**O,'title':'치과','other_id':oid}); sv({**O,'title':'치과'}); t('기타 고치기, 늘지 않음',W2("session_type='other'")=='치과')
q(f"select submit_my_schedule('{D(2)}','other','가족 행사')",A2); sv(dict(date=D(2),kind='training',other_id=oid)); t('기타→훈련: 그 줄만 지움',W2(f"plan_date='{D(2)}'")=='가족 행사,소속팀 훈련',W2(f"plan_date='{D(2)}'"))
sv({**O,'date':D(1),'title':'이동'}); t('경기→기타',wk()[1]['title']=='이동' and one("select count(*) from match_schedule where owner_player_id='p2'")=='0')
no('빈 기타',sv({**O,'title':' '}),'내용을'); no('홈·원정 값',sv({**M,'home_away':'x'}),'홈과 원정'); no('틀린 시각',sv({**M,'time':'25:00'})); no('너무 먼 주',q(f"select center_my_week('{D(60)}')",A2),'기간')
sig=lambda:one("select md5(string_agg(x::text,'' order by id)) from training_plan x"); b4=sig(); no('하나가 틀리면',sv(dict(date=D(5),kind='training'),{**O,'title':''}),'내용을'); t('모두 취소',b4==sig())
sv(dict(date=D(1),kind='none',other_id=wk()[1]['other_id']),u=A1); t('남의 기타를 못 지움',wk()[1]['title']=='이동'); no('코치가 회원 함수',q(f"select center_my_week('{T}')",C1),'회원 계정'); no('로그인 전 한 주',q(f"set role anon; select center_my_week('{T}')"),'permission')
q("insert into player_configs(player_id,config) values('p2','{\"timezone\":\"Asia/Kuala_Lumpur\"}') on conflict(player_id) do update set config=excluded.config"); sv({**M,'date':D(6)}); t('해외 시간대',one("select timezone from match_schedule where owner_player_id='p2'")=='Asia/Kuala_Lumpur')
q("delete from match_schedule where owner_player_id='p2'; delete from training_plan where player_id='p2'; delete from player_plan_days where player_id='p2'; delete from player_configs where player_id='p2'")
print('02 까지: 통과',P,'실패',F); P0=P

# ===== 03: 회원 상세, 운동 목록 읽기, 레슨 일정 =====
mem=lambda p,u=C1:q(f"select center_member('{p}','{T}')",u)
g,j=mem('p1'); j=json.loads(j) if g else {}; t('회원 상세',g and j['can_edit'] and j['lesson_count']==2 and [x['date'] for x in j['lessons']]==[T,D(-1)],j)
l0=j['lessons'][0]; t('코치는 메모와 다음에 할 것을 봄',l0['memo']=='고침' and l0['next_plan']=='85kg' and l0['message']=='잘했어요',l0)
t('한 값과 정한 값',l0['items'][0]['sets']==[[85,5],[82.5,4]] and l0['items'][0]['target'][0]==[82.5,5] and l0['items'][0]['source']=='edited',l0)
t('고칠 때 쓸 시각',save(**{**L,'id':lid,'updated_at':l0['updated_at'],'memo':'고침'})[0])
g,o=mem('p1',OF); t('운영자는 메모를 못 봄',g and not json.loads(o)['can_edit'] and '고침' not in o and '85kg' not in o and 'source' not in o,o[:200])
no('다른 센터 회원',mem('p1',C2),'권한'); no('회원이 상세',mem('p1',A1),'권한'); no('없는 회원',mem('zz'),'권한')
g,j=mem('p2'); j=json.loads(j); t('보낸 운동은 가장 최근 것',j['sent']['items'][0]['name']=='트랩바' and j['sent']['items'][0]['risk']=='area' and len(j['messages'])==2,j['sent'])
les=lambda u=C1,**k:q(f"select center_save_lesson({lit(k)})",u)
g,nl=les(player_id='p2',date=D(3),time='17:30',duration_min=60); t('레슨 등록',g,nl); t('레슨으로 저장',q(f"select session_type||team_id||coalesce(title,'') from training_plan where id='{nl}'")[1]=='lessonCA레슨')
no('같은 시각 레슨',les(player_id='p2',date=D(3),time='17:30'),'이미'); no('시각 없음',les(player_id='p2',date=D(3)),'시각'); no('너무 먼 날',les(player_id='p2',date=D(500),time='10:00'),'날짜'); no('시간이 이상함',les(player_id='p2',date=D(4),time='10:00',duration_min=1),'10분')
no('회원이 레슨 등록',les(A2,player_id='p2',date=D(4),time='10:00'),'권한'); no('운영자가 레슨 등록',les(OF,player_id='p2',date=D(4),time='10:00'),'권한'); no('다른 센터가 레슨 등록',les(C2,player_id='p2',date=D(4),time='10:00'),'권한')
t('레슨 옮기기',les(id=nl,player_id='p2',date=D(4),time='18:00')[0]); j=json.loads(mem('p2')[1]); t('옮긴 레슨',[(x['date'],x['time']) for x in j['coming_lessons']]==[(D(4),'18:00:00')],j['coming_lessons'])
no('다른 회원 레슨으로 바꾸기',les(id=nl,player_id='p1',date=D(4),time='18:00'),'찾지'); no('선수 훈련을 레슨 함수로',les(id='50000000-0000-0000-0000-000000000002',player_id='p1',date=D(4),time='18:00'),'찾지')
no('기록한 레슨 옮기기',les(id='50000000-0000-0000-0000-000000000001',player_id='p1',date=D(1),time='18:00'),'기록을 저장'); dl=lambda i,u=C1:q(f"select center_delete_lesson('{i}')",u)
no('기록한 레슨 지우기',dl('50000000-0000-0000-0000-000000000001'),'기록을 저장'); no('다른 센터가 레슨 지우기',dl(nl,C2),'권한'); no('회원이 레슨 지우기',dl(nl,A2),'권한'); no('선수 훈련 지우기',dl('50000000-0000-0000-0000-000000000002'),'찾지'); t('레슨 지우기',dl(nl)[0]); no('두 번 지우기',dl(nl),'찾지')
q(f"insert into coach_members_pending(user_id,display_name,team_id) values('{C1}','한코치','CA')"); g,lib=q("select center_library('CA')",C1); j=json.loads(lib) if g else {}; t('운동 목록',g and j['can_edit'] and {'트랩바','플랭크','케틀벨 스윙'}<={x['name'] for x in j['exercises']} and [x for x in j['exercises'] if x['name']=='케틀벨 스윙'][0]['areas'] is None,lib)
t('저장한 프로그램과 만든 사람',[(p['name'],p['by'],p['items'][0]['name']) for p in j['programs']]==[('하체','한코치','플랭크')],j.get('programs')); g,o=q("select center_library('CA')",OF); t('운영자는 읽기만',g and not json.loads(o)['can_edit']); no('다른 센터 목록',q("select center_library('CA')",C2),'권한'); no('회원이 목록',q("select center_library('CA')",A1),'권한')
no('안쪽 함수 chart',q(f"select center_chart_json('{lid}',true)",A1),'permission')
for f in(f"center_member('p1','{T}')","center_library('CA')","center_save_lesson('{}')",f"center_delete_lesson('{lid}')"): no('로그인 전 '+f[:14],q('set role anon; select '+f),'permission')
g,r=q("select string_agg(p.proname,',') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'center\\_%' and has_function_privilege('anon',p.oid,'execute')"); t('로그인 전에 부를 수 있는 센터 함수 0',r=='',r)

# ===== 04: 동의 (자세한 시험은 supabase/install/consent-check.py) =====
docs=lambda:json.loads(q("select get_consent_documents()")[1]); t('센터 문구는 초안이라 안 보임',docs()['audience']=='center' and docs()['items']==[])
q("update consent_documents set body=replace(body::text,'[보관 기간을 정해야 합니다]','1년')::jsonb; update consent_documents set published_at=now() where audience='center'; update consent_settings set enforce_from=now()-interval '1 minute'")
t('센터 동의 4개, AI 는 선택',[(x['item'],x['required']) for x in docs()['items']]==[('info',True),('health',True),('staff',True),('ai',False)],docs())
m2=q("insert into coach_messages(player_id,kind,body,sent_by) values('p1','note','시험','"+C1+"') returning id")[1]
no('동의 전 답 막힘',q(f"select center_reply('{m2}','ok')",A1),'동의'); t('동의 전에도 코치는 취소·기록',q(f"update coach_messages set cancelled_at=now() where id='{m2}'; update coach_messages set cancelled_at=null where id='{m2}'")[0])
g,r=q("select give_my_consents('"+json.dumps([dict(item=i,version=1,agree=True) for i in('info','health','staff','ai')])+"'::jsonb,'2000-01-01')",A1); t('센터 회원 동의',g and json.loads(r)['ok'] and not json.loads(r)['needs_consent'],r); t('동의 뒤 답',q(f"select center_reply('{m2}','ok')",A1)[0])
no('동의하지 않은 회원의 요청도 막힘',q("select center_request_workout('하체')",A2),'동의')
q("update consent_settings set enforce_from=null")

# ===== 06: 운동 요청과 코치 알림 =====
ask=lambda b,u=A1:q("select center_request_workout("+("null" if b is None else "'"+b+"'")+")",u); mine=lambda u=A1:json.loads(q("select coalesce(center_my_request(),'null')",u)[1]); reqs=lambda u=C1,team='CA':q(f"select center_requests('{team}')",u)
t('요청 없음',mine() is None); no('빈 요청',ask('  '),'적어'); no('빈 값',ask(None),'적어'); no('너무 긴 요청',ask('가'*201),'200자'); no('코치가 요청',ask('하체',C1),'선수 계정')
g,r=ask(' 상체 30분 '); t('요청',g and json.loads(r)['status']=='open' and json.loads(r)['body']=='상체 30분',r); no('기다리는 요청은 하나',ask('또'),'이미')
g,r=reqs(); L6=json.loads(r); t('코치에게 보임',g and [(x['player_id'],x['body']) for x in L6]==[('p1','상체 30분')],r); t('다른 회원은 안 보임',mine(A2) is None); no('다른 센터 코치',reqs(C2),'권한'); no('회원이 목록',reqs(A1),'권한'); t('다른 센터는 비어 있음',reqs(C2,'CB')[1]=='[]')
rid=L6[0]['id']; no('다른 센터가 닫기',q(f"select center_close_request('{rid}')",C2),'권한'); no('회원이 닫기',q(f"select center_close_request('{rid}')",A1),'권한'); no('운영자가 닫기',q(f"select center_close_request('{rid}')",OF),'권한')
save(player_id='p1',date=T,channel='lesson',memo='레슨만'); t('레슨 기록으로는 끝나지 않음',mine()['status']=='open')
r=save(player_id='p1',date=T,channel='sent',items=[dict(exercise_id=bug,source='suggested',sets=[dict(t1=8)])]); t('운동을 보내면 끝남',r[0] and mine()['status']=='sent' and reqs()[1]=='[]',(r,mine()))
t('다시 요청',ask('하체')[0]); u6=save(player_id='p1',date=T,channel='sent',id=r[1]['id'],updated_at=r[1]['updated_at'],items=[dict(exercise_id=bug,source='edited',sets=[dict(t1=10)])]); t('고쳐서 다시 보내도 끝남',u6[0] and mine()['status']=='sent',u6)
ask('취소할 것'); q("select center_cancel_request()",A1); t('회원이 취소',reqs()[1]=='[]' and mine()['status']=='sent'); ask('닫을 것'); rid=json.loads(reqs()[1])[0]['id']; t('코치가 닫기',q(f"select center_close_request('{rid}')",C1)[0] and mine()['status']=='closed')
ask('다섯'); q("select center_cancel_request()",A1); no('하루 5번까지',ask('여섯'),'5번')
K='B'+'a'*86; AU='c'*22; sub=lambda u,ep,**k:q(f"select center_save_push({lit(dict(dict(endpoint=ep,p256dh=K,auth=AU),**k))})",u); EP='https://web.push.apple.com/abc'
t('알림 등록',sub(C1,EP)[0]); t('두 번 등록해도 한 줄',sub(C1,EP)[0] and q('select count(*) from coach_push_subscriptions')[1]=='1'); no('회원은 알림 등록 못 함',sub(A1,EP),'코치만'); no('운영자는 알림 등록 못 함',sub(OF,EP),'코치만')
for bad in('https://evil.example/x','http://web.push.apple.com/x','https://web.push.apple.com.evil.example/x','https://169.254.169.254/x','https://evilpush.apple.com@evil.example/x'): no('알림 주소 '+bad,sub(C1,bad),'브라우저')
no('열쇠 모양',sub(C1,EP,auth='x'),'브라우저'); sub(C2,'https://fcm.googleapis.com/fcm/send/z')
q("insert into workout_requests(player_id,body) values('p2','무릎 조심해서')"); rid=json.loads(reqs()[1])[0]['id']
t('센터 주소로 알린다',q('select workout_push_url()')[1].startswith('https://ujddfrkvilnzoaomgfiz.')); no('운영자가 요청 읽기',reqs(OF),'권한')
no('밖에서 받을 사람 읽기',q(f"select workout_request_targets('{rid}')",C1),'permission'); g,r=q(f"select workout_request_targets('{rid}')"); r=json.loads(r); t('그 센터 코치에게만, 내용은 빼고',[x['endpoint'] for x in r['to']]==[EP] and r['name']=='이예시' and '무릎' not in json.dumps(r,ensure_ascii=False),r); t('두 번 알리지 않음',q(f"select workout_request_targets('{rid}')")[1]=='')
for tb in('workout_requests','coach_push_subscriptions','push_vapid'): no('표 직접 읽기 '+tb,q('select * from '+tb,C1),'permission')
t('다른 사람 등록은 못 지움',q(f"select center_delete_push('{EP}')",C2)[0] and q('select count(*) from coach_push_subscriptions')[1]=='2'); q(f"select center_delete_push('{EP}')",C1); t('알림 끄기',q('select count(*) from coach_push_subscriptions')[1]=='1')
g,r=q("select string_agg(p.proname,',') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'center\\_%' and has_function_privilege('anon',p.oid,'execute')"); t('로그인 전에 부를 수 있는 함수 0',r=='',r)

# 기본 운동 목록
sql=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'exercises-default.sql')).read()
no('센터 ID 를 안 바꾸면 멈춤',q(sql),'센터'); g,r=q(sql.replace("'여기에_센터_ID'","'CB'")); t('기본 운동 넣기',g,r); g,r=q(sql.replace("'여기에_센터_ID'","'CB'")); t('두 번 넣어도 같음',g and q("select count(*)=count(distinct name) and count(*)>=28 from exercises where team_id='CB'")[1]=='t',r); t('이미 있던 운동은 그대로',q("select body_areas::text from exercises where team_id='CB' and name='플랭크'")[1]=='{}')
t('부위 정보가 없는 기본 운동 0',q("select count(*) from exercises where team_id='CB' and body_areas is null")[1]=='0')

# 화면의 통증 확인과 서버의 확인이 같은지 (화면 파일이 있을 때)
sug=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','suggest.js')
if os.path.exists(sug):
    js="require(process.argv[1]);const S=globalThis.CenterSuggest;const A=['ham','quad','groin','glute','knee','calf','ankle','foot','back','shoulder'];const P=[[],...[...A,'unknown'].map(x=>[x]),['ham','shoulder'],['unknown','shoulder'],['back','unknown']];const E=[null,[],...A.map(x=>[x]),...A.flatMap((x,i)=>A.slice(i+1).map(y=>[x,y])),['ham','quad','groin','knee','ankle','back']];const o=[];for(const p of P)for(const e of E)for(const l of [null,'heavy','jump','eccentric'])o.push([p,e,l,S.risk(p,e,l)]);console.log(JSON.stringify(o))"
    rows=json.loads(subprocess.run(['node','-e',js,os.path.abspath(sug)],text=True,capture_output=True,check=True).stdout)
    g,r=q(f"select count(*) from jsonb_array_elements({lit(rows)}) x where center_risk(array(select jsonb_array_elements_text(x->0)), case when jsonb_typeof(x->1)='array' then array(select jsonb_array_elements_text(x->1)) end, x->>2) is distinct from x->>3"); t(f'화면과 서버의 통증 확인 {len(rows)}가지',g and r=='0',r)
    names=['허벅지 앞','햄스트링','허벅지 뒤','사타구니','엉덩이','무릎','종아리','발목','발','허리','어깨','기타','목',' 발목 ']
    js2=json.loads(subprocess.run(['node','-e',"require(process.argv[1]);const S=globalThis.CenterSuggest;console.log(JSON.stringify(JSON.parse(process.argv[2]).map(S.areaCode)))",os.path.abspath(sug),json.dumps(names)],text=True,capture_output=True,check=True).stdout)
    g,r=q(f"select jsonb_agg(center_area_code(x) order by o) from jsonb_array_elements_text({lit(names)}) with ordinality z(x,o)"); t('부위 이름',json.loads(r)==js2,(r,js2))
else: print('화면 파일이 없어 화면과 서버의 통증 확인 비교는 건너뜁니다')

q("insert into players(id,display_name,team_id) select 'x'||i,'x'||i,'CA' from generate_series(1,30) i; insert into daily_inputs(player_id,date,payload) select 'x'||i,current_date-d,jsonb_build_object('wellness_self_report',jsonb_build_object('fatigue_1_10',3)) from generate_series(1,30) i,generate_series(0,27) d"); s=q(f"\\timing on\nselect length(center_home('CA','{T}')::text)",C1); print('회원 32명 홈:',s[1].replace('\n',' '))
print('모두: 통과',P,'실패',F)
sys.exit(1 if F else 0)
