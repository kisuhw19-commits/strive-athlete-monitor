-- Strive Athlete Monitor — 부상 기록과 복귀 단계 (MEDICAL 탭)
-- 전제: staff-roles.sql, injury-status.sql(표 injury_clearances), app-timezone.sql
-- 적용 순서: 이 파일 → injury-status.sql(get_injury_status 가 아래 medical_state 를 쓴다) → analysis-schedule.sql
--
--   injuries          부위·좌우·다친 날·예상 복귀일·종료일       그 팀 코치 전체, 구단 관계자, 의무 트레이너
--   injury_stage_log  단계·예상 복귀일을 언제 누가 바꿨는지      위와 같음
--   pain_reviews      통증 신고를 어떻게 분류했는지              위와 같음
--   injury_private    진단명                                     의무 트레이너, 피지컬 코치
--   injury_notes      날짜별 의무 메모                           의무 트레이너, 피지컬 코치
--
-- 모든 저장은 아래 함수로만 한다. 권한은 current_user_can_manage_medical 하나로 확인한다.
-- 진단명·메모 표는 화면 로그인으로 직접 읽을 수 없다. get_player_medical 만 돌려준다 (AI 조회에 섞이지 않게).
-- 프로그램은 단계를 자동으로 올리거나 복귀를 판정하지 않는다. 규칙은 명세 §5.5 D-06, D-09.

create table if not exists public.injuries (
  id              uuid primary key default gen_random_uuid(),
  player_id       text not null references public.players(id) on delete cascade,
  area            text not null,
  side            text not null default 'none' check (side in ('left', 'right', 'both', 'none')),
  occurred_on     date not null,
  expected_return date,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  closed_at       timestamptz,
  closed_on       date,
  closed_by       uuid,
  voided          boolean not null default false   -- 잘못 등록해 취소한 기록. 어디에도 세지 않는다
);
create index if not exists idx_injuries_player on public.injuries(player_id, occurred_on desc);

create table if not exists public.injury_private (
  injury_id   uuid primary key references public.injuries(id) on delete cascade,
  diagnosis   text not null,
  updated_at  timestamptz not null default now(),
  by_id       uuid, by_name text, by_role text
);
create table if not exists public.injury_notes (
  id          uuid primary key default gen_random_uuid(),
  injury_id   uuid not null references public.injuries(id) on delete cascade,
  note        text not null,
  created_at  timestamptz not null default now(),
  by_id       uuid, by_name text, by_role text
);
create index if not exists idx_injury_notes on public.injury_notes(injury_id, created_at desc);

create table if not exists public.injury_stage_log (
  id              uuid primary key default gen_random_uuid(),
  injury_id       uuid not null references public.injuries(id) on delete cascade,
  kind            text not null check (kind in ('stage', 'expected', 'close')),
  stage           text check (stage in ('treatment', 'indoor_rehab', 'field_rehab', 'partial', 'full')),
  expected_return date,
  effective_on    date not null,
  created_at      timestamptz not null default clock_timestamp(),
  by_id           uuid, by_name text, by_role text,
  check (kind <> 'stage' or stage is not null)
);
create index if not exists idx_injury_stage_log on public.injury_stage_log(injury_id, effective_on desc, created_at desc);

create table if not exists public.pain_reviews (
  id          uuid primary key default gen_random_uuid(),
  player_id   text not null references public.players(id) on delete cascade,
  decision    text not null check (decision in ('fit', 'watch', 'injury')),
  since       date,
  areas       jsonb not null default '[]'::jsonb,
  injury_id   uuid references public.injuries(id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  by_id       uuid, by_name text, by_role text
);
create index if not exists idx_pain_reviews_player on public.pain_reviews(player_id, reviewed_at desc);

-- =========================================================================
-- 권한
-- =========================================================================
create or replace function public.medical_can_view(p_player_id text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.players p where p.id = p_player_id
    and (public.current_user_can_view_team(p.team_id) or public.current_user_can_manage_medical(p.team_id)))
$$;
create or replace function public.medical_can_manage(p_player_id text)
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from public.players p where p.id = p_player_id
    and not coalesce(p.pending_approval, false) and public.current_user_can_manage_medical(p.team_id))
$$;
revoke all on function public.medical_can_view(text)   from public, anon;
revoke all on function public.medical_can_manage(text) from public, anon;
grant execute on function public.medical_can_view(text)   to authenticated, service_role;
grant execute on function public.medical_can_manage(text) to authenticated, service_role;

alter table public.injuries         enable row level security;
alter table public.injury_stage_log enable row level security;
alter table public.pain_reviews     enable row level security;
alter table public.injury_private   enable row level security;
alter table public.injury_notes     enable row level security;
revoke all on table public.injuries, public.injury_stage_log, public.pain_reviews, public.injury_private, public.injury_notes from public, anon, authenticated;
grant select on table public.injuries, public.injury_stage_log, public.pain_reviews to authenticated;
grant all on table public.injuries, public.injury_stage_log, public.pain_reviews, public.injury_private, public.injury_notes to service_role;

drop policy if exists injuries_read on public.injuries;
create policy injuries_read on public.injuries for select to authenticated using (public.medical_can_view(player_id));
drop policy if exists injury_stage_log_read on public.injury_stage_log;
create policy injury_stage_log_read on public.injury_stage_log for select to authenticated
  using (exists (select 1 from public.injuries i where i.id = injury_id));  -- injuries 규칙이 그대로 적용된다
drop policy if exists pain_reviews_read on public.pain_reviews;
create policy pain_reviews_read on public.pain_reviews for select to authenticated using (public.medical_can_view(player_id));

-- 바꾼 사람의 이름과 역할. 이메일은 남기지 않는다
create or replace function public.medical_actor(p_player_id text, out id uuid, out name text, out role text)
language sql security definer stable set search_path = public as $$
  select auth.uid(),
         (select nullif(trim(c.display_name), '') from public.coach_members_pending c where c.user_id = auth.uid()),
         coalesce((select tm.staff_role from public.team_members tm join public.players p on p.team_id = tm.team_id
                    where p.id = p_player_id and tm.user_id = auth.uid() and tm.staff_role in ('medical_trainer', 'physical_coach') limit 1), 'physical_coach')
$$;
revoke all on function public.medical_actor(text) from public, anon, authenticated;

-- 그날의 단계. 지난 날짜로 넣은 변경도 날짜 순서대로 본다
create or replace function public.injury_stage_on(p_injury_id uuid, p_date date)
returns text language sql security definer stable set search_path = public as $$
  select stage from public.injury_stage_log
   where injury_id = p_injury_id and kind = 'stage' and effective_on <= p_date
   order by effective_on desc, created_at desc limit 1
$$;
revoke all on function public.injury_stage_on(uuid, date) from public, anon, authenticated;

-- =========================================================================
-- 상태 계산 — p_date 시점. 권한 확인이 없으므로 다른 함수 안에서만 부른다
--   pending  분류가 필요한 통증 신고
--   watch    지켜보는 중 (마지막 분류가 watch 이고 새 신고가 없음)
--   injuries 열린 부상과 그날의 단계
-- =========================================================================
create or replace function public.medical_state(p_player_id text, p_date date)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  v_tz       text := public.app_timezone();
  v_reviewed timestamptz;
  v_last     public.pain_reviews;
  v_pending  jsonb;
  v_same     jsonb;
  v_inj      jsonb;
  v_front    jsonb;
  v_rehab    boolean;
  v_watch    jsonb;
  v_cleared  date;
begin
  select * into v_last from public.pain_reviews
   where player_id = p_player_id and (reviewed_at at time zone v_tz)::date <= p_date
   order by reviewed_at desc limit 1;
  select greatest(v_last.reviewed_at, max(cleared_at)) into v_reviewed
    from public.injury_clearances
   where player_id = p_player_id and (cleared_at at time zone v_tz)::date <= p_date;

  select jsonb_agg(jsonb_build_object('id', i.id, 'area', i.area, 'side', i.side, 'occurred_on', i.occurred_on,
           'expected_return', i.expected_return, 'stage', s.stage,
           'rank', array_position(array['treatment', 'indoor_rehab', 'field_rehab', 'partial', 'full'], s.stage),
           'stage_since', (select min(l.effective_on) from public.injury_stage_log l
              where l.injury_id = i.id and l.kind = 'stage' and l.stage = s.stage and l.effective_on <= p_date
                and not exists (select 1 from public.injury_stage_log x where x.injury_id = i.id and x.kind = 'stage' and x.stage <> s.stage
                                 and x.effective_on <= p_date and (x.effective_on, x.created_at) > (l.effective_on, l.created_at))))
         order by array_position(array['treatment', 'indoor_rehab', 'field_rehab', 'partial', 'full'], s.stage), i.occurred_on)
    into v_inj
    from public.injuries i
    cross join lateral (select public.injury_stage_on(i.id, p_date) as stage) s
   where i.player_id = p_player_id and not i.voided and i.occurred_on <= p_date
     and (i.closed_on is null or i.closed_on > p_date) and s.stage is not null;

  with reports as (
    select di.date, di.payload->>'pain_detail' as detail,
           coalesce(nullif(di.payload->'injury_areas', '[]'::jsonb), nullif(di.payload->'pain_areas', '[]'::jsonb), '[]'::jsonb) as areas,
           -- 신고 시각이 없는 기록은 그날 0시로 본다
           coalesce((di.payload->>'injury_reported_at')::timestamptz, di.date::timestamp at time zone v_tz) as ts
      from public.daily_inputs di
     where di.player_id = p_player_id and di.injury_reported and di.date between date '2026-12-23' and p_date
  ), marked as (
    -- 재활 중(1~4단계)인 부위의 신고는 그 부상에 붙인다. "전부 참가" 뒤의 신고와 "기타" 는 새로 분류한다
    select r.*, jsonb_array_length(r.areas) > 0 and not exists (
      select 1 from jsonb_array_elements_text(r.areas) a
       where a = '기타' or not exists (
         select 1 from public.injuries i
          where i.player_id = p_player_id and not i.voided and i.area = a and i.occurred_on <= r.date
            and (i.closed_at is null or r.ts <= i.closed_at)
            and coalesce((select l.stage from public.injury_stage_log l
                           where l.injury_id = i.id and l.kind = 'stage' and l.created_at <= r.ts
                           order by l.effective_on desc, l.created_at desc limit 1), 'treatment') <> 'full')) as attached
      from reports r
  ), pend as (
    select * from marked where not attached and (v_reviewed is null or ts > v_reviewed)
  )
  select (select jsonb_build_object('since', min(date), 'date', max(date), 'reported_at', max(ts),
                   'areas', (select coalesce(jsonb_agg(distinct a), '[]'::jsonb) from pend q, jsonb_array_elements(q.areas) a),
                   'detail', (array_agg(detail order by ts desc))[1]) from pend having count(*) > 0),
         (select jsonb_build_object('date', date, 'areas', areas, 'detail', detail) from marked where attached and date >= p_date - 2 order by ts desc limit 1)
    into v_pending, v_same;

  if v_pending is null and v_last.decision = 'watch' then
    v_watch := jsonb_build_object('since', coalesce(v_last.since, (v_last.reviewed_at at time zone v_tz)::date), 'areas', v_last.areas,
                                  'on', (v_last.reviewed_at at time zone v_tz)::date, 'by_name', v_last.by_name, 'by_role', v_last.by_role);
  elsif v_pending is not null and v_last.decision = 'watch' then
    v_pending := v_pending || jsonb_build_object('watched', v_last.areas);  -- 지켜보다가 다시 신고한 경우
  end if;

  v_front := v_inj->0;
  v_rehab := coalesce((v_front->>'rank')::int <= 4, false);

  -- 통증·부상 처리가 끝난 날 (이 날까지의 부상 표시는 7일 합계에서 뺀다)
  select max(d) into v_cleared from (
    select (cleared_at at time zone v_tz)::date d from public.injury_clearances where player_id = p_player_id
    union all select (reviewed_at at time zone v_tz)::date from public.pain_reviews where player_id = p_player_id and decision in ('fit', 'watch')
    union all select closed_on from public.injuries where player_id = p_player_id and not voided
    union all select l.effective_on from public.injury_stage_log l join public.injuries i on i.id = l.injury_id
               where i.player_id = p_player_id and not i.voided and l.kind = 'stage' and l.stage = 'full'
  ) x where d <= p_date;

  return jsonb_build_object(
    'open',            v_rehab or v_pending is not null,
    'kind',            case when v_rehab then 'injury' when v_pending is not null then 'pain' when v_front is not null then 'injury' when v_watch is not null then 'watch' end,
    'stage',           v_front->>'stage',
    'expected_return', (select max((x->>'expected_return')::date) from jsonb_array_elements(coalesce(v_inj, '[]'::jsonb)) x where (x->>'rank')::int <= 4),
    'since',           case when v_rehab then (select min((x->>'occurred_on')::date) from jsonb_array_elements(v_inj) x where (x->>'rank')::int <= 4)::text
                            else coalesce(v_pending->>'since', v_front->>'occurred_on', v_watch->>'since') end,
    'areas',           (select coalesce(jsonb_agg(distinct a), '[]'::jsonb) from (
                          select x->'area' a from jsonb_array_elements(coalesce(v_inj, '[]'::jsonb)) x
                           where (x->>'rank')::int <= 4 or (not v_rehab and v_pending is null)
                          union all select a from jsonb_array_elements(coalesce(v_pending->'areas', case when v_front is null then v_watch->'areas' end, '[]'::jsonb)) a) z),
    'cleared_on',      v_cleared,
    'pending',         v_pending,
    'watch',           v_watch,
    'injuries',        coalesce(v_inj, '[]'::jsonb),
    'same_area',       case when v_rehab then v_same end
  );
end;
$$;
revoke all on function public.medical_state(text, date) from public, anon, authenticated;
grant execute on function public.medical_state(text, date) to service_role;

-- =========================================================================
-- 읽기 1) 팀 전체 — MEDICAL 탭, HOME 부상 카드, 아침 컨디션. 진단명과 메모는 없다
-- =========================================================================
create or replace function public.get_medical_board(p_team_id text)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  v_today  date := (now() at time zone public.app_timezone())::date;
  v_manage boolean := public.current_user_can_manage_medical(p_team_id);
begin
  if not (v_manage or public.current_user_can_view_team(p_team_id)) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 팀의 부상 기록을 볼 권한이 없습니다');
  end if;
  return jsonb_build_object('ok', true, 'today', v_today, 'can_manage', v_manage, 'players', coalesce((
    -- 한국보다 빠른 지역 선수는 날짜가 먼저 바뀌므로 하루 뒤까지 본다
    select jsonb_agg(jsonb_build_object('player_id', p.id, 'display_name', coalesce(p.display_name, p.id),
             'jersey', pc.config->>'jersey', 'position', p.position) || public.medical_state(p.id, v_today + 1)
           order by p.display_name, p.id)
      from public.players p
      left join public.player_configs pc on pc.player_id = p.id
     where p.team_id = p_team_id and not coalesce(p.pending_approval, false)
       and coalesce((pc.config->>'is_active')::boolean, true)
  ), '[]'::jsonb));
end;
$$;

-- 읽기 2) 선수 한 명의 부상 기록 전체. 진단명·메모는 의무 트레이너와 피지컬 코치에게만 넣는다
create or replace function public.get_player_medical(p_player_id text)
returns jsonb language plpgsql security definer stable set search_path = public as $$
declare
  v_today  date := (now() at time zone public.app_timezone())::date;
  v_manage boolean := public.medical_can_manage(p_player_id);
begin
  if not public.medical_can_view(p_player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 선수의 부상 기록을 볼 권한이 없습니다');
  end if;
  return jsonb_build_object('ok', true, 'today', v_today, 'can_manage', v_manage, 'player_id', p_player_id,
    'injuries', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'area', i.area, 'side', i.side, 'occurred_on', i.occurred_on,
               'expected_return', i.expected_return, 'closed_on', i.closed_on, 'stage', public.injury_stage_on(i.id, v_today + 1),
               'log', (select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'stage', l.stage, 'expected_return', l.expected_return, 'on', l.effective_on,
                                'at', l.created_at, 'by_name', l.by_name, 'by_role', l.by_role) order by l.effective_on desc, l.created_at desc), '[]'::jsonb)
                         from public.injury_stage_log l where l.injury_id = i.id))
             || case when v_manage then jsonb_build_object(
                  'diagnosis', (select jsonb_build_object('text', d.diagnosis, 'at', d.updated_at, 'by_name', d.by_name, 'by_role', d.by_role)
                                  from public.injury_private d where d.injury_id = i.id),
                  'notes', (select coalesce(jsonb_agg(jsonb_build_object('text', n.note, 'at', n.created_at, 'by_name', n.by_name, 'by_role', n.by_role)
                                   order by n.created_at desc), '[]'::jsonb) from public.injury_notes n where n.injury_id = i.id))
                else '{}'::jsonb end
             order by i.closed_on desc nulls first, i.occurred_on desc)
        from public.injuries i where i.player_id = p_player_id and not i.voided), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object('decision', r.decision, 'since', r.since, 'areas', r.areas, 'at', r.reviewed_at,
               'by_name', r.by_name, 'by_role', r.by_role) order by r.reviewed_at desc)
        from (select * from public.pain_reviews where player_id = p_player_id order by reviewed_at desc limit 20) r), '[]'::jsonb));
end;
$$;
revoke all on function public.get_medical_board(text)  from public, anon;
revoke all on function public.get_player_medical(text) from public, anon;
grant execute on function public.get_medical_board(text)  to authenticated, service_role;
grant execute on function public.get_player_medical(text) to authenticated, service_role;

-- =========================================================================
-- 저장 1) 통증 분류 — 훈련 가능 / 지켜보기
--   p_seen: 화면에서 본 마지막 신고 시각. 그 사이 새 신고가 왔으면 저장하지 않고 다시 보여준다
-- =========================================================================
create or replace function public.medical_review_pain(p_player_id text, p_decision text, p_seen timestamptz default null)
returns jsonb language plpgsql security definer volatile set search_path = public as $$
declare
  v_st jsonb; v_src jsonb; a record;
begin
  if not public.medical_can_manage(p_player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '의무 트레이너와 피지컬 코치만 분류할 수 있습니다');
  end if;
  if p_decision is null or p_decision not in ('fit', 'watch') then
    return jsonb_build_object('ok', false, 'error', 'bad_decision', 'message', '분류를 다시 골라 주세요');
  end if;
  perform 1 from public.players where id = p_player_id for update;
  v_st := public.medical_state(p_player_id, (now() at time zone public.app_timezone())::date + 1);
  v_src := coalesce(nullif(v_st->'pending', 'null'::jsonb), nullif(v_st->'watch', 'null'::jsonb));
  if v_src is null or (p_decision = 'watch' and v_st->'pending' = 'null'::jsonb) then
    return jsonb_build_object('ok', false, 'error', 'no_open_injury', 'message', '이미 분류한 신고입니다. 새로고침해 주세요');
  end if;
  if p_seen is not null and (v_st->'pending'->>'reported_at')::timestamptz > p_seen then
    return jsonb_build_object('ok', false, 'error', 'changed', 'message', '그 사이 새 통증 신고가 들어왔습니다. 내용을 다시 확인해 주세요');
  end if;
  select * into a from public.medical_actor(p_player_id);
  insert into public.pain_reviews (player_id, decision, since, areas, by_id, by_name, by_role)
  values (p_player_id, p_decision, (v_src->>'since')::date, coalesce(v_src->'areas', '[]'::jsonb), a.id, a.name, a.role);
  if p_decision = 'fit' then
    insert into public.injury_clearances (player_id, cleared_by) values (p_player_id, a.id);
  end if;
  return jsonb_build_object('ok', true, 'player_id', p_player_id);
end;
$$;

-- 저장 2) 부상 등록. p_from_report = true 면 통증 신고(또는 지켜보던 통증)를 부상으로 분류한 것
create or replace function public.medical_open_injury(
  p_player_id text, p_area text, p_side text, p_occurred_on date, p_stage text,
  p_expected_return date default null, p_diagnosis text default null, p_note text default null,
  p_from_report boolean default false, p_seen timestamptz default null)
returns jsonb language plpgsql security definer volatile set search_path = public as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v_id uuid; v_st jsonb; v_src jsonb; a record;
  c_areas constant text[] := array['머리', '목', '어깨', '팔·손', '가슴·갈비', '허리', '엉덩이', '사타구니', '허벅지 앞', '햄스트링', '무릎', '종아리', '발목', '발', '기타'];
begin
  if not public.medical_can_manage(p_player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '의무 트레이너와 피지컬 코치만 등록할 수 있습니다');
  end if;
  if p_area is null or p_area <> all (c_areas) or p_side is null or p_side not in ('left', 'right', 'both', 'none')
     or p_stage is null or p_stage not in ('treatment', 'indoor_rehab', 'field_rehab', 'partial', 'full') then
    return jsonb_build_object('ok', false, 'error', 'bad_input', 'message', '부위, 좌우, 단계를 모두 골라 주세요');
  end if;
  if p_occurred_on is null or p_occurred_on > v_today + 1 or p_occurred_on < v_today - 730 then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '다친 날을 확인해 주세요');
  end if;
  if p_expected_return < p_occurred_on then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '예상 복귀일이 다친 날보다 빠릅니다');
  end if;
  perform 1 from public.players where id = p_player_id for update;
  if exists (select 1 from public.injuries where player_id = p_player_id and area = p_area and side = p_side and closed_on is null and not voided) then
    return jsonb_build_object('ok', false, 'error', 'duplicate', 'message', '같은 부위 부상이 이미 등록돼 있습니다');
  end if;
  v_st := public.medical_state(p_player_id, v_today + 1);
  v_src := coalesce(nullif(v_st->'pending', 'null'::jsonb), nullif(v_st->'watch', 'null'::jsonb));
  if p_from_report and v_src is null then
    return jsonb_build_object('ok', false, 'error', 'no_open_injury', 'message', '이미 분류한 신고입니다. 새로고침해 주세요');
  end if;
  if p_from_report and p_seen is not null and (v_st->'pending'->>'reported_at')::timestamptz > p_seen then
    return jsonb_build_object('ok', false, 'error', 'changed', 'message', '그 사이 새 통증 신고가 들어왔습니다. 내용을 다시 확인해 주세요');
  end if;

  select * into a from public.medical_actor(p_player_id);
  insert into public.injuries (player_id, area, side, occurred_on, expected_return, created_by)
  values (p_player_id, p_area, p_side, p_occurred_on, p_expected_return, a.id) returning id into v_id;
  insert into public.injury_stage_log (injury_id, kind, stage, expected_return, effective_on, by_id, by_name, by_role)
  values (v_id, 'stage', p_stage, p_expected_return, p_occurred_on, a.id, a.name, a.role);
  if nullif(trim(p_diagnosis), '') is not null then
    insert into public.injury_private (injury_id, diagnosis, by_id, by_name, by_role) values (v_id, left(trim(p_diagnosis), 500), a.id, a.name, a.role);
  end if;
  if nullif(trim(p_note), '') is not null then
    insert into public.injury_notes (injury_id, note, by_id, by_name, by_role) values (v_id, left(trim(p_note), 2000), a.id, a.name, a.role);
  end if;
  if p_from_report then
    insert into public.pain_reviews (player_id, decision, since, areas, injury_id, by_id, by_name, by_role)
    values (p_player_id, 'injury', (v_src->>'since')::date, coalesce(v_src->'areas', '[]'::jsonb), v_id, a.id, a.name, a.role);
  end if;
  return jsonb_build_object('ok', true, 'injury_id', v_id);
end;
$$;

-- 저장 3) 단계, 예상 복귀일, 진단명, 메모. 넘긴 항목만 바꾼다. 단계는 건너뛰기·되돌리기·지난 날짜를 허용한다
create or replace function public.medical_update_injury(
  p_injury_id uuid, p_stage text default null, p_on date default null,
  p_set_expected boolean default false, p_expected_return date default null,
  p_diagnosis text default null, p_note text default null)
returns jsonb language plpgsql security definer volatile set search_path = public as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v public.injuries; a record;
begin
  select * into v from public.injuries where id = p_injury_id and not voided for update;
  if v.id is null or not public.medical_can_manage(v.player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 부상 기록을 바꿀 권한이 없습니다');
  end if;
  if v.closed_on is not null and (p_stage is not null or p_set_expected) then
    return jsonb_build_object('ok', false, 'error', 'closed', 'message', '이미 복귀 완료한 부상입니다');
  end if;
  if p_stage is not null and (p_stage not in ('treatment', 'indoor_rehab', 'field_rehab', 'partial', 'full')
     or coalesce(p_on, v_today) > v_today + 1 or coalesce(p_on, v_today) < v.occurred_on) then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '날짜는 다친 날부터 오늘까지 고를 수 있습니다');
  end if;
  if p_set_expected and p_expected_return < v.occurred_on then
    return jsonb_build_object('ok', false, 'error', 'bad_date', 'message', '예상 복귀일이 다친 날보다 빠릅니다');
  end if;
  select * into a from public.medical_actor(v.player_id);
  if p_stage is not null then
    insert into public.injury_stage_log (injury_id, kind, stage, effective_on, by_id, by_name, by_role)
    values (v.id, 'stage', p_stage, coalesce(p_on, v_today), a.id, a.name, a.role);
  end if;
  if p_set_expected and p_expected_return is distinct from v.expected_return then
    update public.injuries set expected_return = p_expected_return where id = v.id;
    insert into public.injury_stage_log (injury_id, kind, expected_return, effective_on, by_id, by_name, by_role)
    values (v.id, 'expected', p_expected_return, v_today, a.id, a.name, a.role);
  end if;
  if nullif(trim(p_diagnosis), '') is not null then
    insert into public.injury_private as t (injury_id, diagnosis, by_id, by_name, by_role)
    values (v.id, left(trim(p_diagnosis), 500), a.id, a.name, a.role)
    on conflict (injury_id) do update set diagnosis = excluded.diagnosis, updated_at = now(), by_id = excluded.by_id, by_name = excluded.by_name, by_role = excluded.by_role;
  end if;
  if nullif(trim(p_note), '') is not null then
    insert into public.injury_notes (injury_id, note, by_id, by_name, by_role) values (v.id, left(trim(p_note), 2000), a.id, a.name, a.role);
  end if;
  return jsonb_build_object('ok', true, 'injury_id', v.id);
end;
$$;

-- 저장 4) 복귀 완료 ("전부 참가" 단계에서만) / 잘못 등록 취소
create or replace function public.medical_close_injury(p_injury_id uuid, p_void boolean default false)
returns jsonb language plpgsql security definer volatile set search_path = public as $$
declare
  v_today date := (now() at time zone public.app_timezone())::date;
  v public.injuries; a record;
begin
  select * into v from public.injuries where id = p_injury_id and not voided for update;
  if v.id is null or not public.medical_can_manage(v.player_id) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 부상 기록을 바꿀 권한이 없습니다');
  end if;
  if p_void then
    update public.injuries set voided = true, closed_by = auth.uid(), closed_at = now(), closed_on = v_today where id = v.id;
    delete from public.pain_reviews where injury_id = v.id;  -- 이 등록으로 정리됐던 통증 신고를 다시 "분류 필요"로 돌린다
    return jsonb_build_object('ok', true, 'voided', true);
  end if;
  if v.closed_on is not null then
    return jsonb_build_object('ok', false, 'error', 'closed', 'message', '이미 복귀 완료한 부상입니다');
  end if;
  if public.injury_stage_on(v.id, v_today + 1) is distinct from 'full' then
    return jsonb_build_object('ok', false, 'error', 'not_full', 'message', '"전부 참가" 단계에서만 복귀 완료할 수 있습니다');
  end if;
  select * into a from public.medical_actor(v.player_id);
  update public.injuries set closed_at = now(), closed_on = v_today, closed_by = a.id where id = v.id;
  insert into public.injury_stage_log (injury_id, kind, effective_on, by_id, by_name, by_role) values (v.id, 'close', v_today, a.id, a.name, a.role);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.medical_review_pain(text, text, timestamptz) from public, anon;
revoke all on function public.medical_open_injury(text, text, text, date, text, date, text, text, boolean, timestamptz) from public, anon;
revoke all on function public.medical_update_injury(uuid, text, date, boolean, date, text, text) from public, anon;
revoke all on function public.medical_close_injury(uuid, boolean) from public, anon;
grant execute on function public.medical_review_pain(text, text, timestamptz) to authenticated;
grant execute on function public.medical_open_injury(text, text, text, date, text, date, text, text, boolean, timestamptz) to authenticated;
grant execute on function public.medical_update_injury(uuid, text, date, boolean, date, text, text) to authenticated;
grant execute on function public.medical_close_injury(uuid, boolean) to authenticated;
