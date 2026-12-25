-- Strive Athlete Monitor — GPS 업로드 배치 (CSV 파일 단위) 관리
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).
-- 전제: supabase/gps-raw-uploads.sql 선행.

-- =========================================================================
-- 1) 스키마 확장 — 배치 ID + 라벨
-- =========================================================================
alter table public.gps_raw_uploads
  add column if not exists upload_batch_id uuid,
  add column if not exists upload_label text;

create index if not exists idx_gps_raw_uploads_batch
  on public.gps_raw_uploads(team_id, upload_batch_id);

-- =========================================================================
-- 2) save_gps_raw_upload 확장 — batch_id, label 추가 (하위호환)
-- =========================================================================
drop function if exists public.save_gps_raw_upload(text, date, text, text, text, jsonb, text);
drop function if exists public.save_gps_raw_upload(text, date, text, text, text, jsonb, text, uuid, text);

create function public.save_gps_raw_upload(
  p_team_id text,
  p_date date,
  p_period text,
  p_csv_player_name text,
  p_csv_team_tag text,
  p_metrics jsonb,
  p_matched_player_id text default null,
  p_upload_batch_id uuid default null,
  p_upload_label text default null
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
    (team_id, date, period, csv_player_name, csv_team_tag, metrics,
     matched_player_id, uploaded_by, upload_batch_id, upload_label)
  values
    (p_team_id, p_date,
     nullif(trim(coalesce(p_period, '')), ''),
     p_csv_player_name,
     nullif(trim(coalesce(p_csv_team_tag, '')), ''),
     p_metrics,
     p_matched_player_id,
     v_uid,
     p_upload_batch_id,
     nullif(trim(coalesce(p_upload_label, '')), ''));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.save_gps_raw_upload(text, date, text, text, text, jsonb, text, uuid, text) from public, anon;
grant execute on function public.save_gps_raw_upload(text, date, text, text, text, jsonb, text, uuid, text) to authenticated, service_role;

-- =========================================================================
-- 3) list_gps_upload_batches — 업로드 배치 목록
-- =========================================================================
drop function if exists public.list_gps_upload_batches(text, integer);

create function public.list_gps_upload_batches(
  p_team_id text,
  p_days integer default 30
) returns jsonb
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
     where tm.user_id = auth.uid() and tm.role in ('coach', 'official') and tm.team_id = p_team_id
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  with agg as (
    select
      upload_batch_id,
      min(upload_label) as label,
      max(date) as date,
      min(period) as period,
      min(uploaded_at) as uploaded_at,
      count(*) as row_count,
      count(matched_player_id) as matched_count,
      count(*) filter (where matched_player_id is null) as unmatched_count
    from public.gps_raw_uploads
    where team_id = p_team_id
      and upload_batch_id is not null
      and uploaded_at >= now() - (greatest(p_days, 1) || ' days')::interval
    group by upload_batch_id
  )
  select jsonb_build_object(
    'ok', true,
    'batches', coalesce(jsonb_agg(
      jsonb_build_object(
        'batch_id',        upload_batch_id,
        'label',           label,
        'date',            to_char(date, 'YYYY-MM-DD'),
        'period',          period,
        'uploaded_at',     to_char(uploaded_at at time zone public.app_timezone(), 'YYYY-MM-DD HH24:MI'),
        'row_count',       row_count,
        'matched_count',   matched_count,
        'unmatched_count', unmatched_count
      ) order by uploaded_at desc
    ), '[]'::jsonb)
  ) into v_result
  from agg;

  return v_result;
end;
$$;

revoke all on function public.list_gps_upload_batches(text, integer) from public, anon;
grant execute on function public.list_gps_upload_batches(text, integer) to authenticated, service_role;

-- =========================================================================
-- 4) coach_delete_gps_upload_batch — 배치 통째 삭제 (daily_inputs 반영)
-- =========================================================================
drop function if exists public.coach_delete_gps_upload_batch(uuid);

create function public.coach_delete_gps_upload_batch(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id text;
  v_rec record;
  v_payload jsonb;
  v_sessions jsonb;
  v_removed_sessions int := 0;
  v_removed_raws int := 0;
begin
  -- 배치 소유 팀 확인
  select distinct team_id into v_team_id
    from public.gps_raw_uploads
   where upload_batch_id = p_batch_id
   limit 1;

  if v_team_id is null then
    return jsonb_build_object('ok', false, 'error', 'batch_not_found');
  end if;

  if not exists (
    select 1 from public.team_members tm
     where tm.user_id = v_uid and tm.role = 'coach' and tm.team_id = v_team_id
  ) and (select auth.role()) != 'service_role' then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  -- 각 matched row: daily_inputs.payload.gps_sessions 에서 해당 period 제거
  for v_rec in
    select matched_player_id, date, period
      from public.gps_raw_uploads
     where upload_batch_id = p_batch_id
       and matched_player_id is not null
  loop
    select payload into v_payload
      from public.daily_inputs
     where player_id = v_rec.matched_player_id and date = v_rec.date;

    if v_payload is null then continue; end if;

    v_sessions := coalesce(v_payload->'gps_sessions', '[]'::jsonb);
    v_sessions := (
      select coalesce(jsonb_agg(s), '[]'::jsonb)
        from jsonb_array_elements(v_sessions) s
       where (s->>'period') is distinct from v_rec.period
    );

    update public.daily_inputs
       set payload = (v_payload - 'gps') || jsonb_build_object('gps_sessions', v_sessions)  -- 옛 gps 블록이 남으면 삭제한 기록이 다시 보인다
     where player_id = v_rec.matched_player_id and date = v_rec.date;

    v_removed_sessions := v_removed_sessions + 1;
  end loop;

  -- raw 삭제
  with del as (
    delete from public.gps_raw_uploads
     where upload_batch_id = p_batch_id
    returning id
  )
  select count(*) into v_removed_raws from del;

  return jsonb_build_object(
    'ok', true,
    'removed_sessions', v_removed_sessions,
    'removed_raw_rows', v_removed_raws
  );
end;
$$;

revoke all on function public.coach_delete_gps_upload_batch(uuid) from public, anon;
grant execute on function public.coach_delete_gps_upload_batch(uuid) to authenticated, service_role;
