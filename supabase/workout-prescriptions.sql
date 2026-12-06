-- Strive Athlete Monitor — EXTRA WORKOUT (보강운동 처방)
-- 코치가 선수별로 등록·수정, 선수는 열람.
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

-- =========================================================================
-- 1. workout_prescriptions 테이블
-- =========================================================================
create table if not exists public.workout_prescriptions (
  id              uuid primary key default gen_random_uuid(),
  player_id       text not null references public.players(id) on delete cascade,
  title           text not null,
  description     text,
  from_date       date not null,
  to_date         date,
  status          text not null default 'active'
                    check (status in ('active','completed','cancelled')),
  items           jsonb not null default '[]'::jsonb,
                  -- items: [{ name, sets, reps, duration_s, sides, notes }]
  prescribed_by   uuid references auth.users(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_wkp_player on public.workout_prescriptions(player_id, status, from_date desc);

-- updated_at 트리거
create or replace function public.touch_updated_at_wkp()
returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

drop trigger if exists trg_wkp_touch on public.workout_prescriptions;
create trigger trg_wkp_touch
  before update on public.workout_prescriptions
  for each row execute function public.touch_updated_at_wkp();

-- =========================================================================
-- 2. RLS — 코치 쓰기, 팀 멤버 읽기
-- =========================================================================
alter table public.workout_prescriptions enable row level security;

drop policy if exists wkp_read on public.workout_prescriptions;
create policy wkp_read on public.workout_prescriptions
  for select using (
    public.current_user_can_read_player(player_id)
    or (select auth.role()) = 'service_role'
  );

drop policy if exists wkp_write_coach on public.workout_prescriptions;
create policy wkp_write_coach on public.workout_prescriptions
  for all using (
    exists (
      select 1
        from public.players p
        join public.team_members tm on tm.team_id = p.team_id
       where p.id = workout_prescriptions.player_id
         and tm.user_id = auth.uid()
         and tm.role = 'coach'
    )
    or (select auth.role()) = 'service_role'
  )
  with check (
    exists (
      select 1
        from public.players p
        join public.team_members tm on tm.team_id = p.team_id
       where p.id = workout_prescriptions.player_id
         and tm.user_id = auth.uid()
         and tm.role = 'coach'
    )
    or (select auth.role()) = 'service_role'
  );

-- =========================================================================
-- 3. RPC — get_workout_prescriptions(player, status_filter)
-- =========================================================================
create or replace function public.get_workout_prescriptions(
  p_player  text,
  p_status  text default null  -- 'active' | 'completed' | 'cancelled' | null = all
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare v_result jsonb;
begin
  if not public.current_user_can_read_player(p_player) then
    return jsonb_build_object('ok', false, 'error', 'forbidden_player');
  end if;

  select jsonb_build_object(
    'ok',   true,
    'player', p_player,
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'id',          w.id,
        'title',       w.title,
        'description', w.description,
        'from_date',   to_char(w.from_date, 'YYYY-MM-DD'),
        'to_date',     case when w.to_date is null then null else to_char(w.to_date, 'YYYY-MM-DD') end,
        'status',      w.status,
        'items',       w.items,
        -- auth.users 접근 제거 (403 원인) — prescribed_by 는 UUID 로 노출
        'prescribed_by', w.prescribed_by::text,
        'created_at',  to_char(w.created_at, 'YYYY-MM-DD HH24:MI'),
        'updated_at',  to_char(w.updated_at, 'YYYY-MM-DD HH24:MI')
      )
      order by case w.status when 'active' then 1 when 'completed' then 2 else 3 end,
               w.from_date desc
    ), '[]'::jsonb)
  ) into v_result
  from public.workout_prescriptions w
  where w.player_id = p_player
    and (p_status is null or w.status = p_status);

  return v_result;
end;
$$;

-- =========================================================================
-- 4. RPC — create_workout_prescription
-- =========================================================================
create or replace function public.create_workout_prescription(
  p_player     text,
  p_title      text,
  p_from_date  date,
  p_to_date    date,
  p_items      jsonb,
  p_description text default null
)
returns jsonb
language plpgsql
security invoker
as $$
declare v_id uuid;
begin
  -- 코치 권한 체크 (RLS 가 걸러주지만 에러 메시지 명확화)
  if not exists (
    select 1 from public.players p
      join public.team_members tm on tm.team_id = p.team_id
     where p.id = p_player and tm.user_id = auth.uid() and tm.role = 'coach'
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_a_coach',
      'message', '해당 선수 팀 코치만 처방 생성 가능');
  end if;

  insert into public.workout_prescriptions
    (player_id, title, description, from_date, to_date, items, prescribed_by)
  values
    (p_player, p_title, p_description, p_from_date, p_to_date, coalesce(p_items, '[]'::jsonb), auth.uid())
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

-- =========================================================================
-- 5. RPC — update_workout_prescription
-- =========================================================================
create or replace function public.update_workout_prescription(
  p_id          uuid,
  p_title       text default null,
  p_description text default null,
  p_from_date   date default null,
  p_to_date     date default null,
  p_status      text default null,
  p_items       jsonb default null
)
returns jsonb
language plpgsql
security invoker
as $$
begin
  update public.workout_prescriptions set
    title       = coalesce(p_title, title),
    description = case when p_description is null then description else p_description end,
    from_date   = coalesce(p_from_date, from_date),
    to_date     = case when p_to_date is null then to_date else p_to_date end,
    status      = coalesce(p_status, status),
    items       = case when p_items is null then items else p_items end
  where id = p_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found_or_forbidden');
  end if;
  return jsonb_build_object('ok', true, 'id', p_id);
end;
$$;

-- =========================================================================
-- 6. RPC — delete_workout_prescription
-- =========================================================================
create or replace function public.delete_workout_prescription(p_id uuid)
returns jsonb
language plpgsql
security invoker
as $$
begin
  delete from public.workout_prescriptions where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found_or_forbidden');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- =========================================================================
-- Grants
-- =========================================================================
-- =========================================================================
-- 7. get_team_workout_prescriptions — 팀 전원 처방 (날짜 범위 overlap)
-- =========================================================================
-- 주간/월간 스케줄 뷰 등에서 사용. active 처방 중 from_date..to_date 가 입력 범위와 겹치는 것.

create or replace function public.get_team_workout_prescriptions(
  p_team_id  text,
  p_from     date,
  p_to       date
)
returns jsonb
language plpgsql
security invoker
stable
as $$
declare v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.team_id = p_team_id and tm.user_id = auth.uid()
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'forbidden_team');
  end if;

  select jsonb_build_object(
    'ok',   true,
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'id',          w.id,
        'player_id',   w.player_id,
        'player_name', coalesce(pl.display_name, w.player_id),
        'title',       w.title,
        'from_date',   to_char(w.from_date, 'YYYY-MM-DD'),
        'to_date',     case when w.to_date is null then null else to_char(w.to_date, 'YYYY-MM-DD') end,
        'status',      w.status
      )
    ), '[]'::jsonb)
  ) into v_result
  from public.workout_prescriptions w
  join public.players pl on pl.id = w.player_id
  where pl.team_id = p_team_id
    and w.status = 'active'
    and w.from_date <= p_to
    and (w.to_date is null or w.to_date >= p_from);

  return v_result;
end;
$$;

revoke all on function public.get_team_workout_prescriptions(text, date, date) from public, anon;
grant execute on function public.get_team_workout_prescriptions(text, date, date) to authenticated, service_role;

revoke all on function public.get_workout_prescriptions(text, text)                                      from public, anon;
revoke all on function public.create_workout_prescription(text, text, date, date, jsonb, text)            from public, anon;
revoke all on function public.update_workout_prescription(uuid, text, text, date, date, text, jsonb)      from public, anon;
revoke all on function public.delete_workout_prescription(uuid)                                           from public, anon;

grant execute on function public.get_workout_prescriptions(text, text)                                   to authenticated, service_role;
grant execute on function public.create_workout_prescription(text, text, date, date, jsonb, text)        to authenticated, service_role;
grant execute on function public.update_workout_prescription(uuid, text, text, date, date, text, jsonb)  to authenticated, service_role;
grant execute on function public.delete_workout_prescription(uuid)                                       to authenticated, service_role;
