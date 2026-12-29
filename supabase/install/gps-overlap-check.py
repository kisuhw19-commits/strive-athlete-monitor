# 코치·선수 GPS 겹침 규칙(명세 §5.5 D-10)이 DB 에서도 화면·자동 분석과 같은지 본다. 가상 값만 쓰고 운영 DB 에 연결하지 않는다.
# 실행: bash supabase/install/check.sh && python3 supabase/install/gps-overlap-check.py
import json, os, pathlib, subprocess, sys
if 'supabase' in os.environ.get('PGHOST', ''): sys.exit('운영 서버에서는 실행하지 않습니다')
def q(sql):
    r = subprocess.run(['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', 'strive_install_check'], input=sql, text=True, capture_output=True)
    return r.stdout.strip() if r.returncode == 0 else 'ERR ' + r.stderr.strip()
P = F = 0
def t(name, got, want):
    global P, F
    if got == want: P += 1
    else: F += 1; print('실패:', name, got, want)
J = lambda x: f"$j${json.dumps(x, ensure_ascii=False)}$j$::jsonb"
for c in json.loads((pathlib.Path(__file__).parents[2] / 'qa/fixtures/gps-overlap.json').read_text())['cases']:
    p = J({'gps_sessions': c['sessions']})
    t(c['name'], json.loads(q(f'select gps_sessions_counted({p})')), [c['sessions'][i] for i in c['counted']])
    d = json.loads(q(f'select agg_gps_day({p})'))
    t(c['name'] + ' 합계', (d.get('total_distance_m'), d.get('duration_min'), d['session_count']), (c['distance'], c['duration'], len(c['counted'])))
    t(c['name'] + ' 원본', json.loads(q(f'select gps_sessions_from_payload({p})')), c['sessions'])
one = {'gps_sessions': json.loads((pathlib.Path(__file__).parents[2] / 'qa/fixtures/gps-overlap.json').read_text())['cases'][0]['sessions'], 'rpe_sessions': [{'period': 'morning', 'rpe': 6}]}
t('sRPE 시간', q(f"select session_loads({J(one)})->0->>'duration_min'"), '80')
t('GPS 없음', q("select agg_gps_day('{}')->>'session_count', gps_sessions_counted('{}')"), '0|[]')
t('옛 형식', q("select agg_gps_day('{\"gps\":{\"total_distance_m\":700}}')->>'total_distance_m'"), '700')
print(f'통과 {P} / 실패 {F}'); sys.exit(1 if F else 0)
