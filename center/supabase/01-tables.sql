-- 센터용 새 표 (2026-12-28). 구단용 DB에는 실행하지 않는다.
-- 전제: 공통 SQL(supabase/install/order.txt)을 먼저 설치한 센터용 새 DB
-- 표와 읽기 권한. 저장은 02-functions.sql 의 함수로만 한다. 선수는 저장된 레슨 기록과 받은 운동을 본다(2026-12-28, 성환). 코치 메모는 보지 않는다

-- 1) 운동 목록. 센터가 이름을 직접 넣는다. body_areas 가 null 이면 "부위 정보 없음", 빈 배열이면 "부담 가는 부위 없음"
create table public.exercises (
  id uuid primary key default gen_random_uuid(),
  team_id text not null references public.teams(team_id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  record_kind text not null check (record_kind in ('kg','reps','time','min','run')),
  program_types text[] not null default '{}' check (program_types <@ array['train','boost','act','rest']),
  group_name text,
  body_areas text[] check (body_areas <@ array['ham','quad','groin','glute','knee','calf','ankle','foot','back','shoulder']),
  load_type text check (load_type in ('heavy','jump','eccentric')),
  default_sets jsonb not null default '[]',
  how_to text, video_query text,
  archived_at timestamptz, created_by uuid, created_at timestamptz not null default now(),
  unique (team_id, name), unique (id, team_id)
);

-- 2) 저장한 프로그램. 무게는 저장하지 않는다
create table public.saved_programs (
  id uuid primary key default gen_random_uuid(),
  team_id text not null references public.teams(team_id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  archived_at timestamptz, created_by uuid, created_at timestamptz not null default now(),
  unique (id, team_id)
);
create unique index saved_programs_name on public.saved_programs(team_id, name) where archived_at is null;
create table public.saved_program_items (
  program_id uuid not null, team_id text not null, position smallint not null check (position > 0),
  exercise_id uuid not null,
  sets jsonb not null check (jsonb_typeof(sets) = 'array' and jsonb_array_length(sets) between 1 and 10),
  primary key (program_id, position),
  foreign key (program_id, team_id) references public.saved_programs(id, team_id) on delete cascade,
  foreign key (exercise_id, team_id) references public.exercises(id, team_id)
);

-- 3) 선수 한 명의 하루 프로그램. lesson = 센터 레슨 기록, sent = 앱으로 보낸 운동
create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  workout_date date not null,
  channel text not null check (channel in ('lesson','sent')),
  status text not null default 'draft' check (status in ('draft','saved','sent','cancelled')),
  plan_id uuid references public.training_plan(id) on delete set null,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((channel = 'lesson' and status <> 'sent') or (channel = 'sent' and status <> 'saved'))
);
create index workouts_player on public.workouts(player_id, workout_date desc);
create unique index workouts_lesson_once on public.workouts(player_id, plan_id) where plan_id is not null and status <> 'cancelled';

-- 코치만 보는 내용. 선수가 읽는 표와 나눈다
create table public.workout_private (
  workout_id uuid primary key references public.workouts(id) on delete cascade,
  memo text, next_plan text,
  suggestion jsonb   -- 제안할 때의 상태, 추천 종류, 규칙이 뺀 운동, 코치가 뺀 운동
);
create table public.workout_items (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts(id) on delete cascade,
  position smallint not null check (position > 0),
  exercise_id uuid references public.exercises(id) on delete set null,
  exercise_name text not null,   -- 나중에 운동 이름이 바뀌어도 기록은 그대로
  record_kind text not null check (record_kind in ('kg','reps','time','min','run')),
  done boolean not null default false,
  unique (workout_id, position)
);
-- 값 1, 값 2의 뜻은 record_kind 로 정한다. target = 정한 값, actual = 실제로 한 값
create table public.workout_sets (
  item_id uuid not null references public.workout_items(id) on delete cascade,
  set_no smallint not null check (set_no between 1 and 10),
  target1 numeric check (target1 >= 0), target2 numeric check (target2 >= 0),
  actual1 numeric check (actual1 >= 0), actual2 numeric check (actual2 >= 0),
  primary key (item_id, set_no)
);
-- 운동마다의 출처와 코치 확인. 선수에게는 보이지 않는다
create table public.workout_item_private (
  item_id uuid primary key references public.workout_items(id) on delete cascade,
  source text not null check (source in ('suggested','edited','coach','saved_program','past')),
  suggested_sets jsonb,
  risk text, risk_confirmed_by uuid, risk_confirmed_at timestamptz
);

-- 4) 코치 한마디와 선수의 답. 운동을 보낼 때도 한 줄이 생긴다
create table public.coach_messages (
  id uuid primary key default gen_random_uuid(),
  player_id text not null references public.players(id) on delete cascade,
  kind text not null check (kind in ('note','workout','plan_request')),
  body text not null default '',
  workout_id uuid unique references public.workouts(id) on delete cascade,
  sent_by uuid, sent_at timestamptz not null default now(), cancelled_at timestamptz, read_at timestamptz,
  reply text check (reply in ('done','hurt','ok','bad')), replied_at timestamptz,
  check (kind <> 'workout' or workout_id is not null), check (kind <> 'plan_request' or workout_id is null),  -- 레슨 기록에 붙인 한마디는 note + workout_id
  check (kind = 'workout' or btrim(body) <> ''),
  check ((reply is null) = (replied_at is null)),
  check (reply is null or (kind = 'workout' and reply in ('done','hurt')) or (kind = 'note' and reply in ('ok','bad')))
);
create index coach_messages_player on public.coach_messages(player_id, sent_at desc);

-- 5) "확인했어요". 답이 있는 날에만 남길 수 있다
create table public.morning_acks (
  player_id text not null, answer_date date not null,
  acked_by uuid not null, acked_at timestamptz not null default now(),
  primary key (player_id, answer_date),
  foreign key (player_id, answer_date) references public.daily_inputs(player_id, date) on delete cascade
);

-- 6) 선수가 일정을 확인한 날. 줄이 없으면 "입력 안 함", 줄이 있고 일정이 없으면 "일정 없음"
create table public.player_plan_days (
  player_id text not null references public.players(id) on delete cascade,
  plan_date date not null, confirmed_at timestamptz not null default now(),
  primary key (player_id, plan_date)
);

-- ===== 읽기 권한 =====
create function public.center_can_view(_player text) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from players p where p.id = _player and public.current_user_can_view_team(p.team_id)) $$;
create function public.center_is_coach(_player text) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from players p where p.id = _player and public.current_user_is_coach_of(p.team_id)) $$;
create function public.center_can_read_workout(_w uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from workouts w where w.id = _w and (public.center_can_view(w.player_id)
    or (public.current_user_is_player(w.player_id) and w.status in ('sent','saved')))) $$;
create function public.center_is_workout_coach(_w uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from workouts w where w.id = _w and public.center_is_coach(w.player_id)) $$;
create function public.center_item_workout(_i uuid) returns uuid
language sql security definer stable set search_path = public as $$ select workout_id from workout_items where id = _i $$;

do $$ declare t text; begin
  foreach t in array array['exercises','saved_programs','saved_program_items','workouts','workout_private','workout_items','workout_sets','workout_item_private','coach_messages','morning_acks','player_plan_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke all on function public.center_can_view(text), public.center_is_coach(text), public.center_can_read_workout(uuid), public.center_is_workout_coach(uuid), public.center_item_workout(uuid) from public, anon;
grant execute on function public.center_can_view(text), public.center_is_coach(text), public.center_can_read_workout(uuid), public.center_is_workout_coach(uuid), public.center_item_workout(uuid) to authenticated, service_role;

create policy r on public.exercises for select to authenticated using (public.current_user_can_view_team(team_id));
create policy r on public.saved_programs for select to authenticated using (public.current_user_can_view_team(team_id));
create policy r on public.saved_program_items for select to authenticated using (public.current_user_can_view_team(team_id));
create policy r on public.workouts for select to authenticated using (public.center_can_view(player_id) or (public.current_user_is_player(player_id) and status in ('sent','saved')));
create policy r on public.workout_items for select to authenticated using (public.center_can_read_workout(workout_id));
create policy r on public.workout_sets for select to authenticated using (public.center_can_read_workout(public.center_item_workout(item_id)));
create policy r on public.workout_private for select to authenticated using (public.center_is_workout_coach(workout_id));
create policy r on public.workout_item_private for select to authenticated using (public.center_is_workout_coach(public.center_item_workout(item_id)));
create policy r on public.coach_messages for select to authenticated using (public.center_can_view(player_id) or (public.current_user_is_player(player_id) and cancelled_at is null));
create policy r on public.morning_acks for select to authenticated using (public.center_can_view(player_id) or public.current_user_is_player(player_id));
create policy r on public.player_plan_days for select to authenticated using (public.center_can_view(player_id) or public.current_user_is_player(player_id));
