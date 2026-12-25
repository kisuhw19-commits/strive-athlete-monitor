-- Strive Athlete Monitor — 부상 유지와 코치 복귀 확인
-- 전제: rls.sql, app-timezone.sql, player-rpc.sql
--
-- 규칙 (명세 §5.5 D-06): 부상 신고는 코치가 "복귀 확인" 을 누를 때까지 유지된다.
--   · 상태를 따로 저장하지 않고, 신고 기록(daily_inputs)과 복귀 확인 기록을 비교해 계산한다.
--   · 복귀 확인 뒤 다시 신고하면 (같은 날이어도) 새 부상으로 본다.
--   · 규칙 도입일(2026-12-23) 전 신고는 유지 대상이 아니다. 오래된 기록이 갑자기 되살아나지 않게 하기 위함.
--
-- 신고할 때 payload 에 injury_reported_at(시각)과 injury_areas(부위)를 남긴다:
--   submit_my_wellness, submit_my_daily_input, coach_submit_wellness

create table if not exists public.injury_clearances (
  id          uuid primary key default gen_random_uuid(),
  player_id   text not null references public.players(id) on delete cascade,
  cleared_at  timestamptz not null default now(),
  cleared_by  uuid,
  note        text
);
create index if not exists idx_injury_clearances_player on public.injury_clearances(player_id, cleared_at desc);

alter table public.injury_clearances enable row level security;
revoke all on table public.injury_clearances from public, anon, authenticated;
grant select on table public.injury_clearances to authenticated;
grant all on table public.injury_clearances to service_role;
drop policy if exists injury_clearances_read on public.injury_clearances;
create policy injury_clearances_read on public.injury_clearances
  for select to authenticated using (public.current_user_can_read_player(player_id));

-- =========================================================================
-- 1) get_injury_status — p_date 시점의 부상 상태 (자동 분석과 화면이 함께 쓴다)
-- =========================================================================
create or replace function public.get_injury_status(p_player_id text, p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_tz      text := public.app_timezone();
  v_date    date := coalesce(p_date, (now() at time zone v_tz)::date);
  v_cleared timestamptz;
  v_since   date;
  v_areas   jsonb;
begin
  if not public.current_user_can_read_player(p_player_id) then
    raise exception 'unauthorized';
  end if;

  select max(cleared_at) into v_cleared
    from public.injury_clearances
   where player_id = p_player_id
     and (cleared_at at time zone v_tz)::date <= v_date;

  with open_rows as (
    select di.date,
           coalesce(nullif(di.payload->'injury_areas', '[]'::jsonb), nullif(di.payload->'pain_areas', '[]'::jsonb)) as areas
      from public.daily_inputs di
     where di.player_id = p_player_id
       and di.injury_reported
       and di.date between date '2026-12-23' and v_date
       -- 신고 시각이 없는 기록은 그날 0시로 본다
       and (v_cleared is null
            or coalesce((di.payload->>'injury_reported_at')::timestamptz, di.date::timestamp at time zone v_tz) > v_cleared)
  )
  select min(date), (array_agg(areas order by date desc) filter (where areas is not null))[1]
    into v_since, v_areas
    from open_rows;

  return jsonb_build_object(
    'open',       v_since is not null,
    'since',      v_since,
    'areas',      coalesce(v_areas, '[]'::jsonb),
    'cleared_on', (v_cleared at time zone v_tz)::date
  );
end;
$$;
revoke all on function public.get_injury_status(text, date) from public, anon;
grant execute on function public.get_injury_status(text, date) to authenticated, service_role;

-- =========================================================================
-- 2) get_open_injuries — 팀에서 복귀 확인 전인 선수 목록 (코치 HOME)
-- =========================================================================
create or replace function public.get_open_injuries(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  -- 한국보다 빠른 지역 선수는 날짜가 먼저 바뀌므로 하루 뒤까지 본다
  v_today date := (now() at time zone public.app_timezone())::date;
begin
  if not public.current_user_can_view_team(p_team_id) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;
  return jsonb_build_object('ok', true, 'today', v_today, 'players', coalesce((
    select jsonb_agg(jsonb_build_object(
             'player_id', p.id, 'display_name', coalesce(p.display_name, p.id),
             'since', s.st->>'since', 'areas', s.st->'areas'
           ) order by s.st->>'since', p.display_name)
      from public.players p
      cross join lateral (select public.get_injury_status(p.id, v_today + 1) as st) s
     where p.team_id = p_team_id
       and coalesce(p.pending_approval, false) = false
       and (s.st->>'open')::boolean
  ), '[]'::jsonb));
end;
$$;
revoke all on function public.get_open_injuries(text) from public, anon;
grant execute on function public.get_open_injuries(text) to authenticated, service_role;

-- =========================================================================
-- 3) coach_clear_injury — 복귀 확인 (코치 전용)
-- =========================================================================
create or replace function public.coach_clear_injury(p_player_id text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_team text;
begin
  select team_id into v_team from public.players where id = p_player_id;
  if v_team is null or not public.current_user_is_coach_of(v_team) then
    return jsonb_build_object('ok', false, 'error', 'not_coach', 'message', '이 선수를 확인할 권한이 없습니다');
  end if;
  if not (public.get_injury_status(p_player_id, (now() at time zone public.app_timezone())::date + 1)->>'open')::boolean then
    return jsonb_build_object('ok', false, 'error', 'no_open_injury', 'message', '이미 복귀 확인된 선수입니다');
  end if;
  insert into public.injury_clearances (player_id, cleared_by, note)
  values (p_player_id, auth.uid(), nullif(trim(coalesce(p_note, '')), ''));
  return jsonb_build_object('ok', true, 'player_id', p_player_id);
end;
$$;
revoke all on function public.coach_clear_injury(text, text) from public, anon;
grant execute on function public.coach_clear_injury(text, text) to authenticated, service_role;
