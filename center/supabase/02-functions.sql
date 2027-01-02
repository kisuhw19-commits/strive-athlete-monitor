-- 센터용 저장·읽기 함수 (2026-12-28). 01-tables.sql 다음에 실행한다. 구단용 DB에는 실행하지 않는다.
-- 잘못된 요청은 모두 오류로 끝나고 아무것도 저장되지 않는다.

-- 센터 레슨은 training_plan.session_type = 'lesson'. 소속팀 훈련('training')과 구분한다.
-- 선수용 일정 수정·삭제 함수가 레슨까지 바꾸지 못하게 막는다
create function public.center_lesson_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare t text := case when tg_op = 'INSERT' then new.team_id else old.team_id end;
begin
  if (tg_op <> 'INSERT' and old.session_type = 'lesson') or (tg_op <> 'DELETE' and new.session_type = 'lesson') then
    if auth.uid() is not null and not current_user_is_coach_of(t) then raise exception '레슨 일정은 코치만 바꿀 수 있습니다.'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger center_lesson_guard before insert or update or delete on public.training_plan for each row execute function public.center_lesson_guard();

create function public.center_need_coach(p_player text) returns text language plpgsql security definer stable set search_path = public as $$
declare t text;
begin
  select team_id into t from players where id = p_player;
  if t is null or not current_user_is_coach_of(t) then raise exception '이 회원을 관리할 권한이 없습니다.' using errcode = '42501'; end if;
  return t;
end $$;
create function public.center_need_player() returns text language plpgsql security definer stable set search_path = public as $$
declare p text;
begin
  select player_id into p from team_members where user_id = auth.uid() and role = 'player' limit 1;
  if p is null then raise exception '회원 계정이 아닙니다.' using errcode = '42501'; end if;
  return p;
end $$;

-- 앱의 통증 부위 이름 → 운동의 부담 부위. 모르는 이름은 'unknown'
create function public.center_area_code(p text) returns text language sql immutable as $$
  select case btrim(p) when '허벅지 앞' then 'quad' when '햄스트링' then 'ham' when '허벅지 뒤' then 'ham' when '사타구니' then 'groin' when '엉덩이' then 'glute' when '무릎' then 'knee'
    when '종아리' then 'calf' when '발목' then 'ankle' when '발' then 'foot' when '허리' then 'back' when '어깨' then 'shoulder' else 'unknown' end $$;
-- 그날의 통증 답과 아직 끝나지 않은 부상
create function public.center_pain_codes(p_player text, p_date date) returns text[] language sql security definer stable set search_path = public as $$
  select coalesce(array_agg(distinct c), '{}') from (
    select center_area_code(a) c from daily_inputs d, jsonb_array_elements_text(case when jsonb_typeof(d.payload->'pain_areas') = 'array' then d.payload->'pain_areas' else '[]' end) a
      where d.player_id = p_player and d.date = p_date and d.injury_reported and btrim(a) not in ('', '없음')
    union select 'unknown' from daily_inputs d where d.player_id = p_player and d.date = p_date and d.injury_reported
      and coalesce(jsonb_typeof(d.payload->'pain_areas') <> 'array' or jsonb_array_length(d.payload->'pain_areas') = 0, true)
    union select center_area_code(area) from injuries where player_id = p_player and closed_on is null and closed_at is null and not voided and occurred_on <= p_date) x $$;
-- null = 확인할 것 없음, area = 아픈 부위에 부담, unknown = 부위를 알 수 없음
create function public.center_risk(p_pain text[], p_areas text[], p_load text) returns text language sql immutable as $$
  select case when cardinality(p_pain) = 0 then null when p_areas is null then 'unknown' when p_areas && p_pain then 'area'
    when p_load is not null and not (p_areas <@ array['shoulder'] and cardinality(p_areas) > 0) and p_pain && array['ham','quad','groin','glute','knee','calf','ankle','foot','back'] then 'area'
    when 'unknown' = any(p_pain) and cardinality(p_areas) > 0 then 'unknown' end $$;

-- 레슨 기록 저장, 앱으로 보내기, 고쳐서 다시 저장·보내기
-- p = {id?, updated_at?, player_id, date, channel, plan_id?, memo?, next_plan?, message?, suggestion?,
--      items:[{exercise_id? | name+kind, source, done?, suggested_sets?, risk_confirmed?, sets:[{t1,t2,a1,a2}]}]}
create function public.center_save_workout(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_player text := p->>'player_id'; v_date date := (p->>'date')::date; v_ch text := p->>'channel'; v_id uuid := (p->>'id')::uuid; v_team text; v_pain text[]; v_plan uuid := (p->>'plan_id')::uuid;
  v_msg text := btrim(coalesce(p->>'message', '')); it jsonb; st jsonb; e exercises; w workouts; v_item uuid; v_risk text; n int := 0; k int; v_up timestamptz;
begin
  v_team := center_need_coach(v_player);
  if v_date is null or v_ch is null or v_ch not in ('lesson', 'sent') then raise exception '날짜나 종류가 없습니다.'; end if;
  if v_plan is not null and not exists (select 1 from training_plan where id = v_plan and player_id = v_player and session_type = 'lesson') then raise exception '이 회원의 레슨 일정이 아닙니다.'; end if;
  if v_id is null then
    insert into workouts(player_id, workout_date, channel, status, plan_id, created_by) values (v_player, v_date, v_ch, case v_ch when 'sent' then 'sent' else 'saved' end, v_plan, auth.uid()) returning id into v_id;
  else
    select * into w from workouts where id = v_id for update;
    if w.id is null or w.player_id <> v_player or w.channel <> v_ch then raise exception '고칠 기록을 찾지 못했습니다.'; end if;
    if w.status = 'cancelled' then raise exception '취소한 기록은 고칠 수 없습니다.'; end if;
    if (p->>'updated_at') is null or (p->>'updated_at')::timestamptz <> w.updated_at then raise exception '다른 곳에서 먼저 고친 기록입니다. 새로 불러온 뒤 고쳐 주세요.' using errcode = '40001'; end if;
    delete from workout_items where workout_id = v_id;
    update workouts set workout_date = v_date, plan_id = v_plan where id = v_id;
  end if;
  v_pain := center_pain_codes(v_player, v_date);

  for it in select * from jsonb_array_elements(coalesce(p->'items', '[]')) loop
    -- 레슨에서 "했음"을 누르지 않은 운동은 저장하지 않는다
    continue when v_ch = 'lesson' and not coalesce((it->>'done')::boolean, false);
    e := null;
    if it ? 'exercise_id' and it->>'exercise_id' is not null then select * into e from exercises where id = (it->>'exercise_id')::uuid and team_id = v_team;
    else
      insert into exercises(team_id, name, record_kind, created_by) values (v_team, btrim(it->>'name'), it->>'kind', auth.uid()) on conflict (team_id, name) do nothing;
      select * into e from exercises where team_id = v_team and name = btrim(it->>'name');
    end if;
    if e.id is null then raise exception '운동을 찾지 못했습니다.'; end if;
    v_risk := center_risk(v_pain, e.body_areas, e.load_type);
    if v_risk is not null and not coalesce((it->>'risk_confirmed')::boolean, false) then raise exception '% 운동은 통증 확인이 필요합니다.', e.name using errcode = 'P0002', detail = v_risk; end if;
    n := n + 1;
    insert into workout_items(workout_id, position, exercise_id, exercise_name, record_kind, done) values (v_id, n, e.id, e.name, e.record_kind, v_ch = 'lesson') returning id into v_item;
    insert into workout_item_private(item_id, source, suggested_sets, risk, risk_confirmed_by, risk_confirmed_at)
      values (v_item, coalesce(it->>'source', 'coach'), it->'suggested_sets', v_risk, case when v_risk is not null then auth.uid() end, case when v_risk is not null then now() end);
    k := 0;
    for st in select * from jsonb_array_elements(coalesce(it->'sets', '[]')) loop
      k := k + 1;
      if v_ch = 'lesson' and (st->>'a1') is null then raise exception '% 운동의 실제 기록이 비어 있습니다.', e.name; end if;
      if v_ch = 'sent' and (st->>'t1') is null then raise exception '% 운동의 값이 비어 있습니다.', e.name; end if;
      if e.record_kind = 'kg' and coalesce((case v_ch when 'lesson' then st->>'a1' else st->>'t1' end)::numeric, 0) <= 0 then raise exception '% 운동의 무게를 정해 주세요.', e.name; end if;
      insert into workout_sets values (v_item, k, (st->>'t1')::numeric, (st->>'t2')::numeric, case v_ch when 'lesson' then (st->>'a1')::numeric end, case v_ch when 'lesson' then (st->>'a2')::numeric end);
    end loop;
    if k = 0 then raise exception '% 운동의 세트가 없습니다.', e.name; end if;
  end loop;
  if n = 0 and (v_ch = 'sent' or btrim(coalesce(p->>'memo', '')) = '') then raise exception '%', case v_ch when 'sent' then '보낼 운동이 없습니다.' else '한 운동이 없으면 메모를 적어 주세요.' end; end if;

  insert into workout_private values (v_id, nullif(btrim(p->>'memo'), ''), nullif(btrim(p->>'next_plan'), ''), p->'suggestion')
    on conflict (workout_id) do update set memo = excluded.memo, next_plan = excluded.next_plan, suggestion = excluded.suggestion;
  -- 다시 보내면 이전 답과 읽음 표시를 지운다. 레슨은 말이 바뀐 때만
  if v_ch = 'sent' or v_msg <> '' then
    insert into coach_messages(player_id, kind, body, workout_id, sent_by) values (v_player, case v_ch when 'sent' then 'workout' else 'note' end, v_msg, v_id, auth.uid())
      on conflict (workout_id) do update set body = excluded.body, sent_by = excluded.sent_by, sent_at = now(), cancelled_at = null, read_at = null, reply = null, replied_at = null
      where v_ch = 'sent' or coach_messages.body <> excluded.body or coach_messages.cancelled_at is not null;
  else update coach_messages set cancelled_at = now() where workout_id = v_id and cancelled_at is null; end if;
  update workouts set updated_at = clock_timestamp() where id = v_id returning updated_at into v_up;
  return jsonb_build_object('id', v_id, 'updated_at', v_up);
end $$;

create function public.center_cancel_workout(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare w workouts;
begin
  select * into w from workouts where id = p_id for update; perform center_need_coach(w.player_id);
  update workouts set status = 'cancelled', updated_at = clock_timestamp() where id = p_id;
  update coach_messages set cancelled_at = now() where workout_id = p_id and cancelled_at is null;
end $$;

create function public.center_send_message(p_player text, p_kind text, p_body text) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  perform center_need_coach(p_player);
  if p_kind is null or p_kind not in ('note', 'plan_request') then raise exception '보낼 종류가 맞지 않습니다.'; end if;
  if btrim(coalesce(p_body, '')) = '' then raise exception '보낼 말을 적어 주세요.'; end if;
  insert into coach_messages(player_id, kind, body, sent_by) values (p_player, p_kind, btrim(p_body), auth.uid()) returning id into v; return v;
end $$;
create function public.center_cancel_message(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare m coach_messages;
begin
  select * into m from coach_messages where id = p_id for update; perform center_need_coach(m.player_id);
  if m.kind = 'workout' then raise exception '운동은 운동 보내기 취소를 쓰세요.'; end if;
  update coach_messages set cancelled_at = now() where id = p_id and cancelled_at is null;
end $$;

create function public.center_ack(p_player text, p_date date) returns void language plpgsql security definer set search_path = public as $$
begin
  perform center_need_coach(p_player);
  if not exists (select 1 from daily_inputs where player_id = p_player and date = p_date and jsonb_typeof(payload->'wellness_self_report') = 'object') then raise exception '이 날은 회원의 아침 답이 없습니다.'; end if;
  if cardinality(center_pain_codes(p_player, p_date)) > 0 then raise exception '통증이 있는 회원은 먼저 살펴봐 주세요.'; end if;
  insert into morning_acks values (p_player, p_date, auth.uid()) on conflict do nothing;
end $$;

-- 운동 목록과 저장한 프로그램. 같은 센터 트레이너가 함께 쓰고 만든 사람을 남긴다(2026-12-28, 성환)
create function public.center_save_exercise(p_team text, p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid := (p->>'id')::uuid; a text[] := case when jsonb_typeof(p->'body_areas') = 'array' then array(select jsonb_array_elements_text(p->'body_areas')) end;
  t text[] := array(select jsonb_array_elements_text(coalesce(p->'program_types', '[]')));
begin
  if not current_user_is_coach_of(p_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  if v is null then
    insert into exercises(team_id, name, record_kind, program_types, group_name, body_areas, load_type, default_sets, how_to, video_query, created_by)
      values (p_team, btrim(p->>'name'), p->>'kind', t, p->>'group', a, p->>'load', coalesce(p->'default_sets', '[]'), p->>'how_to', p->>'video_query', auth.uid()) returning id into v;
  else
    -- 기록 방식은 바꾸지 않는다. 지난 기록의 뜻이 달라진다
    update exercises set name = btrim(p->>'name'), program_types = t, group_name = p->>'group', body_areas = a, load_type = p->>'load', default_sets = coalesce(p->'default_sets', '[]'), how_to = p->>'how_to', video_query = p->>'video_query',
      archived_at = case when coalesce((p->>'archived')::boolean, false) then coalesce(archived_at, now()) end where id = v and team_id = p_team;
    if not found then raise exception '운동을 찾지 못했습니다.'; end if;
  end if; return v;
end $$;
create function public.center_save_program(p_team text, p_name text, p_items jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; it jsonb; e exercises; n int := 0; s jsonb;
begin
  if not current_user_is_coach_of(p_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  if jsonb_array_length(coalesce(p_items, '[]')) = 0 then raise exception '저장할 운동이 없습니다.'; end if;
  insert into saved_programs(team_id, name, created_by) values (p_team, btrim(p_name), auth.uid()) returning id into v;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into e from exercises where id = (it->>'exercise_id')::uuid and team_id = p_team;
    if e.id is null then raise exception '운동을 찾지 못했습니다.'; end if;
    n := n + 1; select jsonb_agg(case when e.record_kind = 'kg' then jsonb_set(x, '{0}', 'null') else x end) into s from jsonb_array_elements(it->'sets') x;
    insert into saved_program_items values (v, p_team, n, e.id, s);
  end loop; return v;
exception when unique_violation then raise exception '같은 이름의 프로그램이 있습니다.';
end $$;
create function public.center_archive_program(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update saved_programs set archived_at = now() where id = p_id and archived_at is null and current_user_is_coach_of(team_id);
  if not found then raise exception '지울 프로그램을 찾지 못했습니다.'; end if;
end $$;

-- ===== 회원 앱 =====
create function public.center_reply(p_id uuid, p_reply text) returns void language plpgsql security definer set search_path = public as $$
declare m coach_messages; v text := center_need_player();
begin
  select * into m from coach_messages where id = p_id for update;
  if m.id is null or m.player_id <> v then raise exception '받은 내용을 찾지 못했습니다.' using errcode = '42501'; end if;
  if m.cancelled_at is not null then raise exception '코치가 취소한 내용입니다.'; end if;
  update coach_messages set reply = p_reply, replied_at = now(), read_at = coalesce(read_at, now()) where id = p_id;
end $$;
create function public.center_mark_read(p_ids uuid[]) returns void language sql security definer set search_path = public as $$
  update coach_messages set read_at = now() where id = any(p_ids) and player_id = center_need_player() and read_at is null and cancelled_at is null $$;

-- 한 주 입력 화면을 채울 값. 하루에 하나만 준다 (경기 > 훈련 > 기타). 앱 빌드 63 부터 쓴다
create function public.center_my_week(p_start date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := center_need_player(); t date := (now() at time zone app_timezone())::date;
begin
  if p_start is null or p_start not between t - 31 and t + 31 then raise exception '볼 수 있는 기간이 아닙니다.'; end if;
  return (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('date', g.d::date, 'kind', case when m.id is not null then 'match' when r.id is not null then 'training' when o.id is not null then 'other' end,
      'time', case when m.id is not null then to_char(m.kickoff_time, 'HH24:MI') end, 'home_away', m.home_away, 'opponent', nullif(m.opponent, '상대 미정'),
      'title', case when m.id is null and r.id is null then o.title end, 'other_id', case when m.id is null and r.id is null then o.id end, 'lesson', to_char(l.session_time, 'HH24:MI'))) order by g.d)
    from generate_series(p_start::timestamp, p_start + 6, interval '1 day') g(d)
    left join lateral (select * from match_schedule where owner_player_id = v and match_date = g.d::date order by created_at, id limit 1) m on true
    left join lateral (select id from training_plan where player_id = v and plan_date = g.d::date and session_type = 'training' order by created_at, id limit 1) r on true
    left join lateral (select id, title from training_plan where player_id = v and plan_date = g.d::date and session_type = 'other' order by created_at, id limit 1) o on true
    left join lateral (select session_time from training_plan where player_id = v and plan_date = g.d::date and session_type = 'lesson' order by session_time limit 1) l on true);
end $$;

-- 저장. p_days = [{date, kind: training | match | other | none}]. 경기는 time·home_away·opponent, 기타는 title 을 더한다. 레슨은 건드리지 않는다
-- 62 까지의 앱이 보내는 {date, kind} 는 전과 똑같이 동작한다. 보낸 칸만 바꾼다
create function public.center_save_week(p_days jsonb) returns int language plpgsql security definer set search_path = public as $$
declare v text := center_need_player(); t text; d jsonb; dt date; k text; n int := 0; today date; tz text; c text; h text; tm time; o uuid; m uuid;
begin
  select team_id into t from players where id = v;
  select coalesce(config->>'phone_timezone', config->>'timezone') into tz from player_configs where player_id = v;
  today := (now() at time zone app_timezone())::date;
  if jsonb_array_length(coalesce(p_days, '[]')) not between 1 and 14 then raise exception '1일부터 14일까지 저장할 수 있습니다.'; end if;
  for d in select * from jsonb_array_elements(p_days) loop
    dt := (d->>'date')::date; k := d->>'kind'; o := nullif(d->>'other_id', '')::uuid;
    if dt is null or k is null or k not in ('training', 'match', 'other', 'none') then raise exception '일정 종류가 맞지 않습니다.'; end if;
    if dt < today then raise exception '지난 날의 일정은 바꿀 수 없습니다.'; end if;
    -- 화면이 "기타"로 보여 준 그 한 줄만 다룬다. 따로 더한 다른 기타는 건드리지 않는다
    if o is not null and k <> 'other' then delete from training_plan where id = o and player_id = v and plan_date = dt and session_type = 'other'; end if;
    if k = 'match' then
      h := nullif(d->>'home_away', ''); c := left(btrim(coalesce(d->>'opponent', '')), 30); tm := nullif(d->>'time', '')::time;
      if h is not null and h not in ('home', 'away') then raise exception '홈과 원정 가운데 골라 주세요.'; end if;
      select id into m from match_schedule where owner_player_id = v and match_date = dt order by created_at, id limit 1;
      if m is null then
        delete from training_plan where player_id = v and plan_date = dt and session_type in ('training', 'rest');
        insert into match_schedule(team_id, owner_player_id, match_date, opponent, home_away, kickoff_time, timezone) values (t, v, dt, coalesce(nullif(c, ''), '상대 미정'), h, tm, case when tm is not null then tz end);
      else
        update match_schedule set home_away = case when d ? 'home_away' then h else home_away end,
          opponent = case when d ? 'opponent' then coalesce(nullif(c, ''), '상대 미정') else opponent end,
          timezone = case when d ? 'time' and tm is distinct from kickoff_time then tz else timezone end,
          kickoff_time = case when d ? 'time' then tm else kickoff_time end where id = m;
      end if;
    else
      delete from match_schedule where owner_player_id = v and match_date = dt;
      delete from training_plan where player_id = v and plan_date = dt and session_type = any(case k when 'none' then array['training'] when 'other' then array['training', 'rest'] else array['rest'] end);
      if k = 'training' and not exists (select 1 from training_plan where player_id = v and plan_date = dt and session_type = 'training') then
        insert into training_plan(team_id, player_id, plan_date, session_type, title) values (t, v, dt, 'training', '소속팀 훈련');
      elsif k = 'other' then
        c := left(btrim(coalesce(d->>'title', '')), 40);
        if c = '' then raise exception '기타 일정의 내용을 적어 주세요.'; end if;
        update training_plan set title = c where id = o and player_id = v and plan_date = dt and session_type = 'other';
        if not found and not exists (select 1 from training_plan where player_id = v and plan_date = dt and session_type = 'other' and title = c) then
          insert into training_plan(team_id, player_id, plan_date, session_type, title) values (t, v, dt, 'other', c);
        end if;
      end if;
    end if;
    insert into player_plan_days(player_id, plan_date) values (v, dt) on conflict (player_id, plan_date) do update set confirmed_at = now(); n := n + 1;
  end loop; return n;
end $$;

-- ===== 읽기 =====
-- how_to·video: 운동 목록의 하는 방법과 영상 검색어. 앱 빌드 61 부터 운동을 누르면 보인다(2027-01-01, 성환)
create function public.center_workout_json(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', w.id, 'date', w.workout_date, 'channel', w.channel, 'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.exercise_name, 'kind', i.record_kind, 'how_to', nullif(btrim(e.how_to), ''), 'video', nullif(btrim(e.video_query), ''), 'sets',
    (select jsonb_agg(case w.channel when 'lesson' then jsonb_build_array(s.actual1, s.actual2) else jsonb_build_array(s.target1, s.target2) end order by s.set_no) from workout_sets s where s.item_id = i.id)) order by i.position) from workout_items i left join exercises e on e.id = i.exercise_id where i.workout_id = w.id), '[]')) from workouts w where w.id = p_id $$;

-- 홈 카드. 회원 전체를 한 번에
create function public.center_home(p_team text, p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not current_user_can_view_team(p_team) then raise exception '권한이 없습니다.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'position', p.position,
    'inputs', (select jsonb_agg(jsonb_build_object('date', d.date, 'injury', d.injury_reported, 'payload', d.payload) order by d.date) from daily_inputs d where d.player_id = p.id and d.date between p_date - 28 and p_date),
    'plan_days', (select jsonb_agg(plan_date order by plan_date) from player_plan_days where player_id = p.id and plan_date between p_date and p_date + 6),
    'events', (select jsonb_agg(x order by x->>'date') from (
      select jsonb_build_object('date', plan_date, 'kind', session_type, 'time', session_time, 'title', title, 'id', id) x from training_plan where player_id = p.id and plan_date between p_date - 1 and p_date + 6
      union all select jsonb_build_object('date', match_date, 'kind', 'match', 'time', kickoff_time, 'title', opponent, 'home_away', home_away, 'id', id) from match_schedule where owner_player_id = p.id and match_date between p_date - 1 and p_date + 6) e),
    'next_lesson', (select jsonb_build_object('date', plan_date, 'time', session_time) from training_plan where player_id = p.id and session_type = 'lesson' and plan_date >= p_date order by plan_date, session_time nulls last limit 1),
    'acked', exists (select 1 from morning_acks where player_id = p.id and answer_date = p_date),
    'last_care', greatest((select max(workout_date) from workouts where player_id = p.id and status = 'saved' and workout_date <= p_date), (select max((sent_at at time zone app_timezone())::date) from coach_messages where player_id = p.id and kind <> 'plan_request' and cancelled_at is null)),
    'message', (select jsonb_build_object('id', m.id, 'kind', m.kind, 'sent_at', m.sent_at, 'read_at', m.read_at, 'reply', m.reply) from coach_messages m where m.player_id = p.id and m.cancelled_at is null and (m.sent_at at time zone app_timezone())::date = p_date order by m.sent_at desc limit 1)
  ) order by p.display_name), '[]') from players p where p.team_id = p_team);
end $$;

create function public.center_my_today() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := center_need_player(); d date := (now() at time zone app_timezone())::date;
begin
  return jsonb_build_object('date', d, 'acked', exists (select 1 from morning_acks where player_id = v and answer_date = d),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'body', m.body, 'sent_at', m.sent_at, 'reply', m.reply, 'workout', case when m.kind = 'workout' then center_workout_json(m.workout_id) end) order by m.sent_at desc)
      from coach_messages m where m.player_id = v and m.cancelled_at is null and m.sent_at > now() - interval '7 days'), '[]'));
end $$;
create function public.center_my_lessons(p_limit int default 20) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v text := center_need_player();
begin
  return coalesce((select jsonb_agg(center_workout_json(id) order by workout_date desc) from (select id, workout_date from workouts where player_id = v and channel = 'lesson' and status = 'saved' order by workout_date desc limit least(p_limit, 100)) x), '[]');
end $$;

-- 안에서만 쓰는 함수는 밖에서 부르지 못하게 한다
do $$ declare f regprocedure; begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname like 'center\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if split_part(f::text, '(', 1) not in ('center_lesson_guard','center_need_coach','center_need_player','center_pain_codes','center_workout_json') then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;
