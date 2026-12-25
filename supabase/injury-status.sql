-- Strive Athlete Monitor — 부상 유지와 코치 복귀 확인
-- 전제: rls.sql, app-timezone.sql, player-rpc.sql, medical.sql (상태 계산 medical_state)
--
-- 규칙 (명세 §5.5 D-06·D-09): 통증 신고는 의무 트레이너나 피지컬 코치가 분류할 때까지, 부상은 "전부 참가" 가 될 때까지 유지된다.
--   · 상태를 따로 저장하지 않고, 신고 기록(daily_inputs)과 분류·부상 기록을 비교해 계산한다 (medical.sql).
--   · 분류 뒤 다시 신고하면 (같은 날이어도) 새 신고로 본다. 재활 중인 부위의 신고는 그 부상에 붙인다.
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
-- 1) get_injury_status — p_date 시점의 부상 상태 (자동 분석, AI 처방, 화면이 함께 쓰는 유일한 기준)
--    open   분류 전 통증, 또는 1~4단계 부상 → 회복 처방
--    kind   pain(분류 전) / watch(지켜보기) / injury(부상, "전부 참가" 포함) / null
--    진단명과 의무 메모는 넣지 않는다
-- =========================================================================
create or replace function public.get_injury_status(p_player_id text, p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_st jsonb;
begin
  if not (public.current_user_can_read_player(p_player_id) or public.medical_can_manage(p_player_id)) then
    raise exception 'unauthorized';
  end if;
  v_st := public.medical_state(p_player_id, coalesce(p_date, (now() at time zone public.app_timezone())::date));
  return jsonb_build_object('open', v_st->'open', 'since', v_st->'since', 'areas', v_st->'areas', 'cleared_on', v_st->'cleared_on')
    -- 단계와 예상 복귀일은 스태프에게만. 선수·학부모 계정에는 아직 열지 않는다
    || case when public.medical_can_view(p_player_id) then jsonb_build_object('kind', v_st->'kind', 'stage', v_st->'stage',
         'expected_return', v_st->'expected_return', 'pending', v_st->'pending' <> 'null'::jsonb) else '{}'::jsonb end;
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
-- 3) coach_clear_injury — 옛 화면의 "복귀 확인". 지금은 통증 신고를 "훈련 가능" 으로 분류하는 것과 같다
-- =========================================================================
create or replace function public.coach_clear_injury(p_player_id text, p_note text default null)
returns jsonb
language sql
security definer
set search_path = public
volatile
as $$
  select public.medical_review_pain(p_player_id, 'fit')
$$;
revoke all on function public.coach_clear_injury(text, text) from public, anon;
grant execute on function public.coach_clear_injury(text, text) to authenticated, service_role;
