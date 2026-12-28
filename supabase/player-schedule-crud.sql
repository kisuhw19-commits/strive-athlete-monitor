-- Strive Athlete Monitor — 선수(개인) 자기 일정 CRUD RPC
--
-- 저장 전략:
--   kind='match' → match_schedule (owner_player_id 추가 컬럼)
--   kind IN ('training','rest','other') → training_plan (player_id 사용 — 기존 "개인 보강" 필드)
--
-- 소유권 체크: 선수 본인 or 해당 팀 코치만 수정/삭제 가능
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- =========================================================================
-- 0) match_schedule 에 owner_player_id 컬럼 추가 (팀 소유 vs 개인 소유 구분)
-- =========================================================================
alter table public.match_schedule
  add column if not exists owner_player_id text references public.players(id) on delete cascade;

create index if not exists match_schedule_owner_idx on public.match_schedule(owner_player_id);

-- =========================================================================
-- 1) submit_my_schedule — 신규 일정 추가
-- =========================================================================
drop function if exists public.submit_my_schedule(date, text, text, time, int, text, text, text);

create function public.submit_my_schedule(
  p_date         date,
  p_kind         text,             -- 'match' | 'training' | 'rest' | 'other'
  p_title        text default null, -- 훈련/기타 세션 제목
  p_start_time   time default null,
  p_duration_min int  default null,
  p_location     text default null, -- 경기 venue or 훈련 장소
  p_opponent     text default null, -- kind=match 전용
  p_note         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_player_id text;
  v_team_id   text;
  v_new_id    text;
  v_tz        text;
begin
  select tm.player_id, tm.team_id into v_player_id, v_team_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  if p_kind not in ('match','training','rest','other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_kind');
  end if;

  -- 앱은 휴대폰 시각으로 보내므로 휴대폰 시간대를 장소 시간대로 저장 (player-timezone.sql)
  select coalesce(pc.config->>'phone_timezone', pc.config->>'timezone') into v_tz
    from public.player_configs pc where pc.player_id = v_player_id;

  if p_kind = 'match' then
    insert into public.match_schedule
      (team_id, owner_player_id, match_date, kickoff_time, opponent, home_away, competition, venue, notes, timezone)
    values
      (v_team_id, v_player_id, p_date, p_start_time, coalesce(p_opponent, p_title, '경기'),
       null, null, p_location, p_note, v_tz)
    returning id into v_new_id;
    return jsonb_build_object('ok', true, 'kind', 'match', 'id', v_new_id);
  else
    -- training_plan: session_type 매핑
    insert into public.training_plan
      (team_id, player_id, plan_date, session_type, title, duration_min, description, timezone)
    values
      (v_team_id, v_player_id, p_date,
       case p_kind when 'rest' then 'rest' when 'other' then 'other' else 'training' end,
       coalesce(p_title, case p_kind when 'rest' then '휴식' when 'other' then '기타 일정' else '훈련' end),
       p_duration_min,
       nullif(trim(concat_ws(E'\n',
         case when p_start_time is not null then '⏰ ' || to_char(p_start_time, 'HH24:MI') end,
         case when p_location is not null then '📍 ' || p_location end,
         p_note
       )), ''), v_tz)
    returning id into v_new_id;
    return jsonb_build_object('ok', true, 'kind', p_kind, 'id', v_new_id);
  end if;
exception
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error', 'message', SQLERRM, 'sqlstate', SQLSTATE);
end;
$$;

revoke all on function public.submit_my_schedule(date, text, text, time, int, text, text, text) from public, anon;
grant execute on function public.submit_my_schedule(date, text, text, time, int, text, text, text)
  to authenticated, service_role;

-- =========================================================================
-- 2) update_my_schedule
-- =========================================================================
drop function if exists public.update_my_schedule(bigint, text, date, text, time, integer, text, text, text);  -- 이름이 같은 옛 함수가 남으면 API 가 고르지 못한다
drop function if exists public.update_my_schedule(text, text, date, text, time, int, text, text, text);

create function public.update_my_schedule(
  p_id           text,
  p_kind         text,              -- 'match' | 'training' | 'rest' | 'other'
  p_date         date default null,
  p_title        text default null,
  p_start_time   time default null,
  p_duration_min int  default null,
  p_location     text default null,
  p_opponent     text default null,
  p_note         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_player_id text;
  v_owner     text;
begin
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  if p_kind = 'match' then
    select owner_player_id into v_owner from public.match_schedule where id::text = p_id;
    if v_owner is null then
      return jsonb_build_object('ok', false, 'error', 'team_match_not_owned');
    end if;
    if v_owner <> v_player_id then
      return jsonb_build_object('ok', false, 'error', 'not_owner');
    end if;
    update public.match_schedule set
      match_date   = coalesce(p_date, match_date),
      kickoff_time = coalesce(p_start_time, kickoff_time),
      opponent     = coalesce(p_opponent, p_title, opponent),
      venue        = coalesce(p_location, venue),
      notes        = coalesce(p_note, notes)
    where id::text = p_id;
    return jsonb_build_object('ok', true, 'kind', 'match', 'id', p_id);
  else
    select player_id into v_owner from public.training_plan where id::text = p_id;
    if v_owner is null or v_owner <> v_player_id then
      return jsonb_build_object('ok', false, 'error', 'not_owner');
    end if;
    update public.training_plan set
      plan_date    = coalesce(p_date, plan_date),
      session_type = case p_kind when 'rest' then 'rest' when 'other' then 'other' else 'training' end,
      title        = coalesce(p_title, title),
      duration_min = coalesce(p_duration_min, duration_min),
      description  = coalesce(
        nullif(trim(concat_ws(E'\n',
          case when p_start_time is not null then '⏰ ' || to_char(p_start_time, 'HH24:MI') end,
          case when p_location is not null then '📍 ' || p_location end,
          p_note
        )), ''),
        description
      )
    where id::text = p_id;
    return jsonb_build_object('ok', true, 'kind', p_kind, 'id', p_id);
  end if;
exception
  when others then
    return jsonb_build_object('ok', false, 'error', 'db_error', 'message', SQLERRM, 'sqlstate', SQLSTATE);
end;
$$;

revoke all on function public.update_my_schedule(text, text, date, text, time, int, text, text, text) from public, anon;
grant execute on function public.update_my_schedule(text, text, date, text, time, int, text, text, text)
  to authenticated, service_role;

-- =========================================================================
-- 3) delete_my_schedule
-- =========================================================================
drop function if exists public.delete_my_schedule(bigint, text);
drop function if exists public.delete_my_schedule(text, text);

create function public.delete_my_schedule(
  p_id   text,
  p_kind text   -- 'match' | 'training' | 'rest' | 'other'
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_player_id text;
  v_owner     text;
begin
  select tm.player_id into v_player_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player'
   limit 1;
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  if p_kind = 'match' then
    select owner_player_id into v_owner from public.match_schedule where id::text = p_id;
    if v_owner is null or v_owner <> v_player_id then
      return jsonb_build_object('ok', false, 'error', 'not_owner');
    end if;
    delete from public.match_schedule where id::text = p_id;
  else
    select player_id into v_owner from public.training_plan where id::text = p_id;
    if v_owner is null or v_owner <> v_player_id then
      return jsonb_build_object('ok', false, 'error', 'not_owner');
    end if;
    delete from public.training_plan where id::text = p_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.delete_my_schedule(text, text) from public, anon;
grant execute on function public.delete_my_schedule(text, text)
  to authenticated, service_role;

-- =========================================================================
-- 4) get_my_week_schedule 확장 — id/kind 반환해 수정/삭제 가능하게
--    (기존 get_my_week_schedule 가 id 를 안 돌려주므로 확장 뷰 1개 더)
-- =========================================================================
drop function if exists public.get_my_week_schedule_editable(date);

create function public.get_my_week_schedule_editable(
  p_week_start date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
stable
as $$
declare
  v_player_id text;
  v_team_id   text;
  v_today     date := (now() at time zone public.app_timezone())::date;
  v_start     date;
  v_end       date;
  v_result    jsonb;
begin
  select tm.player_id, tm.team_id into v_player_id, v_team_id
    from public.team_members tm
   where tm.user_id = auth.uid() and tm.role = 'player' limit 1;
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'no_player_mapping');
  end if;

  v_start := coalesce(p_week_start, v_today - (extract(dow from v_today)::int));
  v_end   := v_start + 6;

  with items as (
    select match_date as d, id, 'match'::text as kind,
      jsonb_build_object(
        'id',          id,
        'kind',        'match',
        'owned',       (owner_player_id = v_player_id),
        'time',        to_char(kickoff_time, 'HH24:MI'),
        'title',       opponent,
        'location',    venue,
        'note',        notes
      ) as item
      from public.match_schedule
     where match_date between v_start and v_end
       and (team_id = v_team_id or owner_player_id = v_player_id)
    union all
    select plan_date as d, id,
      case session_type when 'rest' then 'rest' when 'other' then 'other' else 'training' end,
      jsonb_build_object(
        'id',          id,
        'kind',        case session_type when 'rest' then 'rest' when 'other' then 'other' else 'training' end,
        'owned',       (player_id = v_player_id),
        'title',       title,
        'duration_min', duration_min,
        'planned_rpe',  planned_rpe,
        'description',  description
      )
      from public.training_plan
     where plan_date between v_start and v_end
       and (team_id = v_team_id or player_id = v_player_id)
       and (player_id is null or player_id = v_player_id)
  )
  select jsonb_build_object(
    'ok', true,
    'week_start', v_start,
    'week_end',   v_end,
    'today',      v_today,
    'days',       (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'date',  d::text,
          'items', coalesce((select jsonb_agg(item) from items i where i.d = g.d), '[]'::jsonb)
        ) order by d
      ), '[]'::jsonb)
      from generate_series(v_start, v_end, interval '1 day') g(d)
    )
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_my_week_schedule_editable(date) from public, anon;
grant execute on function public.get_my_week_schedule_editable(date)
  to authenticated, service_role;
