// center/exercises.js → center/supabase/exercises-default.sql
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..'), box = {};
vm.runInNewContext(fs.readFileSync(path.join(dir, 'exercises.js'), 'utf8'), box);
const q = (s) => (s == null ? 'null' : `'${String(s).replace(/'/g, "''")}'`), arr = (a) => `'{${a.join(',')}}'`;
const rows = box.CENTER_EXERCISES.map((e, i) => `    (${i + 1}, ${[q(e.name), q(e.kind), arr(e.types), q(e.group), arr(e.areas), q(e.load), q(JSON.stringify(e.sets)), q(e.video), q(e.how_to)].join(', ')})`);
const sql = `-- 센터에 처음 넣는 운동 목록 ${rows.length}개. 자동 생성 파일이다. center/exercises.js 를 고치고 node center/tools/build-exercises.cjs 로 다시 만든다.
-- !! 운동, 세트, 부담 부위, 자세 설명은 성환이 확인하지 않은 예시다. 실제 회원에게 쓰기 전에 확인한다.
-- 실행 방법: 아래 '여기에_센터_ID' 를 teams.team_id 로 바꾼 뒤 실행한다. 이미 있는 이름은 건드리지 않는다. 무게는 넣지 않는다.
-- 구단용 DB에는 실행하지 않는다.
do $$
declare v_team text := '여기에_센터_ID';
begin
  if not exists (select 1 from public.teams where team_id = v_team) then raise exception '센터 ID 를 찾지 못했습니다. 파일 위쪽의 센터 ID 를 바꿔 주세요.'; end if;
  insert into public.exercises (team_id, name, record_kind, program_types, group_name, body_areas, load_type, default_sets, video_query, how_to, created_at)
  select v_team, x.name, x.kind, x.types::text[], x.grp, x.areas::text[], x.load, x.sets::jsonb, x.video, x.how_to, now() + x.no * interval '1 millisecond'
  from (values
${rows.join(',\n')}
  ) x(no, name, kind, types, grp, areas, load, sets, video, how_to)
  on conflict (team_id, name) do nothing;
end $$;
`;
const out = path.join(dir, 'supabase', 'exercises-default.sql');
if (process.argv[2] === '--check') process.exit(fs.readFileSync(out, 'utf8') === sql ? 0 : 1);
fs.writeFileSync(out, sql); console.log(`운동 ${rows.length}개`);
