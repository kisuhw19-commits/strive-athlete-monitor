-- Strive Athlete Monitor — GPS CSV raw 업로드 보관 + 재매칭 RPC
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).
-- 목적:
--   코치가 CSV 업로드 시 매칭 성공/실패 상관없이 모든 row 를 raw 로 보관.
--   추후 선수가 가입하면 미매칭 row 를 재매칭해 daily_inputs 로 반영.

-- =========================================================================
-- 1) 테이블
-- =========================================================================
create table if not exists public.gps_raw_uploads (
  id uuid primary key default gen_random_uuid(),
  team_id text not null,
  date date not null,
  period text,                       -- 'morning'/'afternoon'/'evening'/null
  csv_player_name text not null,     -- CSV 의 선수 이름
  csv_team_tag text,                 -- CSV 의 소속팀 태그
  metrics jsonb not null,            -- 전체 GPS 지표 블록
  matched_player_id text,            -- 매칭된 player.id. null 이면 미매칭
  uploaded_at timestamptz default now(),
  uploaded_by uuid
);
create index if not exists idx_gps_raw_uploads_team_unmatched
  on public.gps_raw_uploads(team_id, matched_player_id) where matched_player_id is null;
create index if not exists idx_gps_raw_uploads_date
  on public.gps_raw_uploads(team_id, date);

alter table public.gps_raw_uploads enable row level security;
drop policy if exists "coaches can read own team raw" on public.gps_raw_uploads;
create policy "coaches can read own team raw" on public.gps_raw_uploads
  for select using (
    exists(select 1 from public.team_members tm
            where tm.user_id = auth.uid() and tm.role = 'coach' and tm.team_id = gps_raw_uploads.team_id)
  );

-- =========================================================================
-- 2) save_gps_raw_upload — 업로드 시 모든 row 보관
-- =========================================================================
drop function if exists public.save_gps_raw_upload(text, date, text, text, text, jsonb, text);

create function public.save_gps_raw_upload(
  p_team_id text,
  p_date date,
  p_period text,
  p_csv_player_name text,
  p_csv_team_tag text,
  p_metrics jsonb,
  p_matched_player_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = p_team_id
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  insert into public.gps_raw_uploads
    (team_id, date, period, csv_player_name, csv_team_tag, metrics, matched_player_id, uploaded_by)
  values
    (p_team_id, p_date,
     nullif(trim(coalesce(p_period, '')), ''),
     p_csv_player_name,
     nullif(trim(coalesce(p_csv_team_tag, '')), ''),
     p_metrics,
     p_matched_player_id,
     v_uid);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.save_gps_raw_upload(text, date, text, text, text, jsonb, text) from public, anon;
grant execute on function public.save_gps_raw_upload(text, date, text, text, text, jsonb, text) to authenticated, service_role;

-- =========================================================================
-- 3) coach_rematch_unmatched_gps — 미매칭 raw 재매칭 → daily_inputs 반영
-- =========================================================================
drop function if exists public.coach_rematch_unmatched_gps(text);

create function public.coach_rematch_unmatched_gps(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_rec record;
  v_name_clean text;
  v_matched_id text;
  v_match_count int;
  v_rematched int := 0;
  v_ambiguous int := 0;
  v_still_unmatched int := 0;
  v_existing jsonb;
  v_sessions jsonb;
  v_new_session jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = p_team_id
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  for v_rec in
    select id, date, period, csv_player_name, csv_team_tag, metrics
      from public.gps_raw_uploads
     where team_id = p_team_id and matched_player_id is null
     order by date
  loop
    v_name_clean := regexp_replace(coalesce(v_rec.csv_player_name, ''), '\s+', '', 'g');
    if length(v_name_clean) < 1 then
      v_still_unmatched := v_still_unmatched + 1;
      continue;
    end if;

    -- 1차: display_name 일치 (승인된 선수 only)
    select count(*) into v_match_count
      from public.players p
     where p.team_id = p_team_id
       and coalesce(p.pending_approval, false) = false
       and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean;

    if v_match_count = 1 then
      select p.id into v_matched_id
        from public.players p
       where p.team_id = p_team_id
         and coalesce(p.pending_approval, false) = false
         and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean
       limit 1;
    elsif v_match_count > 1 then
      -- 2차: origin_team 까지 매칭
      select p.id into v_matched_id
        from public.players p
        join public.player_configs pc on pc.player_id = p.id
       where p.team_id = p_team_id
         and coalesce(p.pending_approval, false) = false
         and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean
         and v_rec.csv_team_tag is not null
         and lower(regexp_replace(coalesce(pc.config->>'origin_team',''), '\s+', '', 'g'))
             like '%' || lower(regexp_replace(v_rec.csv_team_tag, '\s+', '', 'g')) || '%'
       limit 1;
      if v_matched_id is null then
        v_ambiguous := v_ambiguous + 1;
        continue;
      end if;
    else
      v_matched_id := null;
    end if;

    if v_matched_id is null then
      v_still_unmatched := v_still_unmatched + 1;
      continue;
    end if;

    -- daily_inputs 에 세션 upsert (submit_gps_session 과 유사)
    v_new_session := v_rec.metrics || jsonb_build_object(
      'period',       v_rec.period,
      'uploaded_at',  now(),
      'rematched',    true
    );

    select payload into v_existing
      from public.daily_inputs
     where player_id = v_matched_id and date = v_rec.date;

    if v_existing is null then
      insert into public.daily_inputs (player_id, date, payload)
      values (v_matched_id, v_rec.date, jsonb_build_object('gps_sessions', jsonb_build_array(v_new_session)));
    else
      v_sessions := coalesce(v_existing->'gps_sessions', '[]'::jsonb);
      -- 같은 period 있으면 교체
      if v_rec.period is not null then
        v_sessions := (
          select coalesce(jsonb_agg(s), '[]'::jsonb)
            from jsonb_array_elements(v_sessions) s
           where (s->>'period') is distinct from v_rec.period
        );
      end if;
      v_sessions := v_sessions || jsonb_build_array(v_new_session);
      update public.daily_inputs
         set payload = v_existing || jsonb_build_object('gps_sessions', v_sessions)
       where player_id = v_matched_id and date = v_rec.date;
    end if;

    -- raw 업데이트
    update public.gps_raw_uploads
       set matched_player_id = v_matched_id
     where id = v_rec.id;

    v_rematched := v_rematched + 1;
  end loop;

  return jsonb_build_object(
    'ok',              true,
    'rematched',       v_rematched,
    'ambiguous',       v_ambiguous,
    'still_unmatched', v_still_unmatched
  );
end;
$$;

revoke all on function public.coach_rematch_unmatched_gps(text) from public, anon;
grant execute on function public.coach_rematch_unmatched_gps(text) to authenticated, service_role;

-- =========================================================================
-- 4) 미매칭 raw 조회 (관리 UI 용)
-- =========================================================================
drop function if exists public.list_unmatched_gps_uploads(text);

create function public.list_unmatched_gps_uploads(p_team_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_result jsonb;
begin
  if not exists (
    select 1 from public.team_members tm
     where tm.user_id = auth.uid() and tm.role = 'coach' and tm.team_id = p_team_id
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select jsonb_build_object(
    'ok', true,
    'entries', coalesce(jsonb_agg(
      jsonb_build_object(
        'id',              id,
        'date',            to_char(date, 'YYYY-MM-DD'),
        'period',          period,
        'csv_player_name', csv_player_name,
        'csv_team_tag',    csv_team_tag,
        'total_distance_m',(metrics->>'total_distance_m')::numeric,
        'uploaded_at',     uploaded_at
      ) order by date desc, csv_player_name
    ), '[]'::jsonb)
  ) into v_result
  from public.gps_raw_uploads
  where team_id = p_team_id and matched_player_id is null;

  return v_result;
end;
$$;

revoke all on function public.list_unmatched_gps_uploads(text) from public, anon;
grant execute on function public.list_unmatched_gps_uploads(text) to authenticated, service_role;
