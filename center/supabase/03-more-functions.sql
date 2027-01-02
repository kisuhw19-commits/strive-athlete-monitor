-- 센터 화면에 필요한 나머지 함수 (2026-12-28). 02-functions.sql 다음에 실행한다. 구단용 DB에는 실행하지 않는다.
-- 02 와 같은 방식: 권한 확인, 잘못된 요청은 오류로 끝나고 아무것도 저장되지 않음, 로그인 전 차단

-- 회원 한 명의 차트. 코치와 센터 운영자(열람 전용)가 본다. 메모와 다음에 할 것은 코치에게만 넣는다
--   inputs    최근 92일: 통증 이력 3개월, 훈련·GPS·워치, ACWR 계산(56일)
--   events    레슨, 소속팀 훈련, 경기: 62일 전부터 6일 뒤까지
--   lessons   저장한 레슨 기록, 최근 10개. target = 정한 값, sets = 실제로 한 값
create function public.center_member(p_player text, p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_coach boolean := center_is_coach(p_player); v_name text;
begin
  if p_date is null or not center_can_view(p_player) then raise exception '이 회원을 볼 권한이 없습니다.' using errcode = '42501'; end if;
  return (select jsonb_build_object('id', p.id, 'name', p.display_name, 'position', p.position, 'can_edit', v_coach,
    'inputs', (select coalesce(jsonb_agg(jsonb_build_object('date', d.date, 'injury', d.injury_reported, 'payload', d.payload) order by d.date), '[]') from daily_inputs d where d.player_id = p.id and d.date between p_date - 91 and p_date),
    'plan_days', (select coalesce(jsonb_agg(plan_date order by plan_date), '[]') from player_plan_days where player_id = p.id and plan_date between p_date - 62 and p_date + 6),
    'events', (select coalesce(jsonb_agg(x order by x->>'date', x->>'time'), '[]') from (
      select jsonb_build_object('date', plan_date, 'kind', session_type, 'time', session_time, 'title', title, 'id', id, 'duration_min', duration_min) x from training_plan where player_id = p.id and plan_date between p_date - 62 and p_date + 6
      union all select jsonb_build_object('date', match_date, 'kind', 'match', 'time', kickoff_time, 'title', opponent, 'home_away', home_away, 'id', id) from match_schedule where owner_player_id = p.id and match_date between p_date - 62 and p_date + 6) e),
    'coming_lessons', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'date', plan_date, 'time', session_time, 'duration_min', duration_min, 'title', title,
        'recorded', exists (select 1 from workouts w where w.plan_id = t.id and w.status = 'saved')) order by plan_date, session_time nulls last), '[]')
      from training_plan t where player_id = p.id and session_type = 'lesson' and plan_date between p_date and p_date + 60),
    'lesson_count', (select count(*) from workouts where player_id = p.id and channel = 'lesson' and status = 'saved'),
    'lessons', (select coalesce(jsonb_agg(center_chart_json(id, v_coach) order by workout_date desc, created_at desc), '[]') from
      (select id, workout_date, created_at from workouts where player_id = p.id and channel = 'lesson' and status = 'saved' and workout_date <= p_date order by workout_date desc, created_at desc limit 10) l),
    'sent', (select center_chart_json(id, v_coach) from workouts where player_id = p.id and channel = 'sent' and status = 'sent' and workout_date = p_date order by created_at desc limit 1),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'body', m.body, 'workout_id', m.workout_id, 'sent_at', m.sent_at, 'read_at', m.read_at, 'reply', m.reply, 'replied_at', m.replied_at) order by m.sent_at desc), '[]')
      from coach_messages m where m.player_id = p.id and m.cancelled_at is null and (m.sent_at at time zone app_timezone())::date = p_date)
  ) from players p where p.id = p_player);
end $$;

-- 프로그램 한 개를 화면이 다시 고칠 수 있는 모양으로
create function public.center_chart_json(p_id uuid, p_private boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'date', w.workout_date, 'channel', w.channel, 'plan_id', w.plan_id, 'updated_at', w.updated_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('exercise_id', i.exercise_id, 'name', i.exercise_name, 'kind', i.record_kind,
        'sets', (select jsonb_agg(case w.channel when 'lesson' then jsonb_build_array(s.actual1, s.actual2) else jsonb_build_array(s.target1, s.target2) end order by s.set_no) from workout_sets s where s.item_id = i.id),
        'target', (select jsonb_agg(jsonb_build_array(s.target1, s.target2) order by s.set_no) from workout_sets s where s.item_id = i.id))
      || case when p_private then (select jsonb_build_object('source', v.source, 'suggested_sets', v.suggested_sets, 'risk', v.risk) from workout_item_private v where v.item_id = i.id) else '{}'::jsonb end
      order by i.position) from workout_items i where i.workout_id = w.id), '[]'))
    || case when p_private then (select jsonb_build_object('memo', v.memo, 'next_plan', v.next_plan) from workout_private v where v.workout_id = w.id) else '{}'::jsonb end
    || jsonb_build_object('message', (select m.body from coach_messages m where m.workout_id = w.id and m.cancelled_at is null))
  from workouts w where w.id = p_id $$;

-- 운동 목록과 저장한 프로그램. 만든 사람 이름을 함께 준다(2026-12-28, 성환)
create function public.center_library(p_team text) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not current_user_can_view_team(p_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  return jsonb_build_object('can_edit', current_user_is_coach_of(p_team),
    'exercises', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'kind', record_kind, 'types', program_types, 'group', group_name, 'areas', body_areas, 'load', load_type, 'sets', default_sets, 'how_to', how_to, 'video', video_query) order by created_at, name), '[]')
      from exercises where team_id = p_team and archived_at is null),
    'programs', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'by', (select max(nullif(btrim(c.display_name), '')) from coach_members_pending c where c.user_id = s.created_by),
        'items', (select jsonb_agg(jsonb_build_object('exercise_id', e.id, 'name', e.name, 'kind', e.record_kind, 'sets', i.sets) order by i.position) from saved_program_items i join exercises e on e.id = i.exercise_id where i.program_id = s.id)) order by s.created_at), '[]')
      from saved_programs s where s.team_id = p_team and s.archived_at is null));
end $$;

-- 레슨 일정 등록·수정. p = {id?, player_id, date, time, duration_min?, title?}. 코치만
create function public.center_save_lesson(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := (p->>'id')::uuid; v_player text := p->>'player_id'; t text; d date := (p->>'date')::date; h time := (p->>'time')::time; m int := (p->>'duration_min')::int; today date := (now() at time zone app_timezone())::date;
begin
  t := center_need_coach(v_player);
  if d is null or h is null then raise exception '레슨 날짜와 시각을 넣어 주세요.'; end if;
  if d < today - 7 or d > today + 365 then raise exception '레슨 날짜를 다시 확인해 주세요.'; end if;
  if m is not null and m not between 10 and 300 then raise exception '레슨 시간은 10분부터 300분까지 넣을 수 있습니다.'; end if;
  if exists (select 1 from training_plan where player_id = v_player and session_type = 'lesson' and plan_date = d and session_time = h and id is distinct from v) then raise exception '같은 시각에 이미 레슨이 있습니다.'; end if;
  if v is null then
    insert into training_plan(team_id, player_id, plan_date, session_type, title, session_time, duration_min)
      values (t, v_player, d, 'lesson', coalesce(nullif(btrim(p->>'title'), ''), '레슨'), h, m) returning id into v;
  else
    if exists (select 1 from workouts where plan_id = v and status = 'saved') then raise exception '이미 기록을 저장한 레슨은 바꿀 수 없습니다.'; end if;
    update training_plan set plan_date = d, session_time = h, duration_min = m, title = coalesce(nullif(btrim(p->>'title'), ''), title)
      where id = v and player_id = v_player and session_type = 'lesson';
    if not found then raise exception '레슨을 찾지 못했습니다.'; end if;
  end if;
  return v;
end $$;
create function public.center_delete_lesson(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r training_plan;
begin
  select * into r from training_plan where id = p_id and session_type = 'lesson' for update;
  if r.id is null then raise exception '레슨을 찾지 못했습니다.'; end if;
  perform center_need_coach(r.player_id);
  if exists (select 1 from workouts where plan_id = p_id and status = 'saved') then raise exception '이미 기록을 저장한 레슨은 지울 수 없습니다.'; end if;
  delete from training_plan where id = p_id;
end $$;

do $$ declare f regprocedure; begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname in ('center_member','center_chart_json','center_library','center_save_lesson','center_delete_lesson') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if split_part(f::text, '(', 1) <> 'center_chart_json' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
