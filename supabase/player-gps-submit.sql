-- Strive Athlete Monitor — submit_my_gps_session RPC (선수 본인용)
--
-- 선수가 모바일 앱에서 자기 GPS 데이터를 직접 입력 또는 이미지 업로드 시 호출.
-- 자기 player_id 고정 (security invoker, team_members 조회), payload.gps_sessions[] 에 append.
-- 코치가 업로드한 GPS 와 동일 저장소 → PERSONAL DATA 탭/AI 쿼리 자동 반영.
--
-- 입력 source:
--   'player_manual' = 선수 직접 수치 입력 (6개 수치)
--   'player_image'  = 선수가 스크린샷 이미지 업로드 (image_path 필수, 수치 선택)
--   'player_ocr'    = (Phase 2) Claude Vision OCR 자동 추출
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent).

drop function if exists public.submit_my_gps_session(date, text, text, jsonb, text, text);

create function public.submit_my_gps_session(
  p_date           date,
  p_session_type   text default 'training',
  p_session_period text default null,  -- 'morning' | 'afternoon' | 'evening' | null
  p_metrics        jsonb default '{}'::jsonb,  -- {td_m, hsr_m, sprint_m, acc_count, dec_count, max_v_kph, duration_min?}
  p_image_path     text default null,  -- Supabase Storage 경로 (gps-screenshots bucket)
  p_source         text default 'player_manual'
)
returns jsonb
language plpgsql
security invoker
set search_path = public
volatile
as $$
declare
  v_player_id   text;
  v_existing    jsonb;
  v_sessions    jsonb;
  v_new_session jsonb;
  v_period      text := nullif(trim(coalesce(p_session_period, '')), '');
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;

  if p_session_type not in ('training', 'match', 'return_training', 'other') then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_type');
  end if;
  if v_period is not null and v_period not in ('morning', 'afternoon', 'evening') then
    return jsonb_build_object('ok', false, 'error', 'invalid_session_period');
  end if;
  if p_source not in ('player_manual', 'player_image', 'player_ocr') then
    return jsonb_build_object('ok', false, 'error', 'invalid_source');
  end if;
  -- 이미지 업로드면 path 필수
  if p_source = 'player_image' and nullif(trim(coalesce(p_image_path, '')), '') is null then
    return jsonb_build_object('ok', false, 'error', 'image_path_required');
  end if;

  -- 새 세션 오브젝트 (코치 업로드와 동일한 gps_sessions 스키마 + 선수 전용 필드)
  v_new_session := jsonb_build_object(
    'period',             v_period,
    'session_type',       p_session_type,
    'source',             p_source,                  -- 선수 입력 구분
    'total_distance_m',   nullif(p_metrics->>'td_m',       '')::numeric,
    'hsr_distance_m',     nullif(p_metrics->>'hsr_m',      '')::numeric,
    'sprint_distance_m',  nullif(p_metrics->>'sprint_m',   '')::numeric,
    'accel_b3_efforts',   nullif(p_metrics->>'acc_count',  '')::numeric,
    'decel_b3_efforts',   nullif(p_metrics->>'dec_count',  '')::numeric,
    'max_velocity_kmh',   nullif(p_metrics->>'max_v_kph',  '')::numeric,
    'duration_min',       nullif(p_metrics->>'duration_min','')::numeric,
    'image_path',         nullif(trim(coalesce(p_image_path, '')), ''),
    'verified_at',        null,   -- 코치가 확인 후 지정
    'submitted_at',       now()
  );

  select payload into v_existing
    from public.daily_inputs
   where player_id = v_player_id and date = p_date;

  v_sessions := coalesce(v_existing->'gps_sessions', '[]'::jsonb);

  -- 같은 period 중 선수 자가 업로드 건은 교체, 다른 source (코치 CSV) 는 유지
  if v_period is not null then
    v_sessions := (
      select coalesce(jsonb_agg(s), '[]'::jsonb)
        from jsonb_array_elements(v_sessions) s
       where not (
         (s->>'period') = v_period
         and (s->>'source') like 'player_%'
       )
    );
  end if;
  v_sessions := v_sessions || jsonb_build_array(v_new_session);

  -- upsert
  insert into public.daily_inputs (player_id, date, payload)
  values (v_player_id, p_date, jsonb_build_object('gps_sessions', v_sessions))
  on conflict (player_id, date) do update
    set payload      = coalesce(public.daily_inputs.payload, '{}'::jsonb)
                       || jsonb_build_object('gps_sessions', v_sessions),
        submitted_at = now();

  return jsonb_build_object(
    'ok', true,
    'player_id', v_player_id,
    'date', to_char(p_date, 'YYYY-MM-DD'),
    'session_count', jsonb_array_length(v_sessions),
    'source', p_source
  );
exception
  when others then
    return jsonb_build_object(
      'ok', false,
      'error', 'db_error',
      'message', SQLERRM,
      'sqlstate', SQLSTATE
    );
end;
$$;

revoke all on function public.submit_my_gps_session(date, text, text, jsonb, text, text) from public, anon;
grant execute on function public.submit_my_gps_session(date, text, text, jsonb, text, text)
  to authenticated, service_role;

-- =========================================================================
-- Storage bucket + RLS 정책
-- Supabase Dashboard → Storage → bucket 'gps-screenshots' private 생성 후
-- 아래 정책 SQL Editor 에서 실행
-- =========================================================================

-- 경로 규약: {로그인 계정 ID}/{yyyy-mm-dd}-{uuid}.jpg
-- 선수 ID 에는 한글이 있어 저장 공간이 폴더 이름으로 받지 않는다. 그래서 계정 ID 를 쓴다.

-- 이 사진을 볼 수 있는가: 본인, 그 선수 팀의 코치
create or replace function public.can_read_gps_photo(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    split_part(p_path, '/', 1) = auth.uid()::text
    or exists (select 1 from public.team_members m join public.team_members c on c.team_id = m.team_id
                where m.user_id::text = split_part(p_path, '/', 1) and m.role = 'player'
                  and c.user_id = auth.uid() and c.role = 'coach'));
$$;
revoke all on function public.can_read_gps_photo(text) from public, anon;
grant execute on function public.can_read_gps_photo(text) to authenticated;

-- 1) 선수: 자기 폴더에만 올린다 (팀에 등록된 선수만)
drop policy if exists "gps_screenshots_player_insert" on storage.objects;
create policy "gps_screenshots_player_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'gps-screenshots' and (storage.foldername(name))[1] = auth.uid()::text and public.get_my_player_id() is not null);

-- 2) 보기: 본인과 그 팀의 코치
drop policy if exists "gps_screenshots_player_select" on storage.objects;
create policy "gps_screenshots_player_select" on storage.objects for select to authenticated
  using (bucket_id = 'gps-screenshots' and public.can_read_gps_photo(name));

-- 3) 선수: 자기 사진 삭제 (업로드 취소용)
drop policy if exists "gps_screenshots_player_delete" on storage.objects;
create policy "gps_screenshots_player_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'gps-screenshots' and (storage.foldername(name))[1] = auth.uid()::text);

-- =========================================================================
-- 코치: 선수 자가 업로드 승인 (payload.gps_sessions[i].verified_at = now())
-- =========================================================================
drop function if exists public.coach_verify_player_gps(text, date, text, text);

create function public.coach_verify_player_gps(
  p_player_id      text,
  p_date           date,
  p_session_period text,
  p_source         text default 'player_image'
)
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare
  v_uid       uuid := auth.uid();
  v_payload   jsonb;
  v_sessions  jsonb;
  v_new       jsonb;
begin
  -- 권한: 해당 선수 팀의 coach 여야
  if not exists(
    select 1 from public.players p
     where p.id = p_player_id
       and public.current_user_is_coach_of(p.team_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_coach_for_player');
  end if;

  select payload into v_payload
    from public.daily_inputs
   where player_id = p_player_id and date = p_date;
  if v_payload is null then
    return jsonb_build_object('ok', false, 'error', 'no_data');
  end if;

  v_sessions := coalesce(v_payload->'gps_sessions', '[]'::jsonb);
  v_new := (
    select coalesce(jsonb_agg(
      case
        when (s->>'period') = p_session_period and (s->>'source') = p_source
          then s || jsonb_build_object('verified_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'))
        else s
      end
    ), '[]'::jsonb)
    from jsonb_array_elements(v_sessions) s
  );

  update public.daily_inputs
     set payload = v_payload || jsonb_build_object('gps_sessions', v_new)
   where player_id = p_player_id and date = p_date;

  return jsonb_build_object('ok', true, 'player_id', p_player_id, 'date', p_date, 'period', p_session_period);
end;
$$;

revoke all on function public.coach_verify_player_gps(text, date, text, text) from public, anon;
grant execute on function public.coach_verify_player_gps(text, date, text, text)
  to authenticated, service_role;

-- =========================================================================
-- 코치: 미승인 선수 자가 GPS 목록 조회
-- =========================================================================
drop function if exists public.list_pending_player_gps(text);

create function public.list_pending_player_gps(p_team_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb;
begin
  if not exists(
    select 1 from public.team_members
     where user_id = v_uid and role = 'coach'
       and (p_team_id is null or team_id = p_team_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  select jsonb_build_object(
    'ok', true,
    'items', coalesce(jsonb_agg(
      jsonb_build_object(
        'player_id', di.player_id,
        'display_name', p.display_name,
        'team_id', p.team_id,
        'date', to_char(di.date, 'YYYY-MM-DD'),
        'period', s->>'period',
        'source', s->>'source',
        'image_path', s->>'image_path',
        'duration_min', (s->>'duration_min')::numeric,
        'td_m', (s->>'total_distance_m')::numeric,
        'hsr_m', (s->>'hsr_distance_m')::numeric,
        'sprint_m', (s->>'sprint_distance_m')::numeric,
        'acc_count', (s->>'accel_b3_efforts')::numeric,
        'dec_count', (s->>'decel_b3_efforts')::numeric,
        'max_v_kph', (s->>'max_velocity_kmh')::numeric,
        'submitted_at', s->>'submitted_at'
      ) order by (s->>'submitted_at') desc
    ), '[]'::jsonb)
  ) into v_result
  from public.daily_inputs di
  join public.players p on p.id = di.player_id
  cross join lateral jsonb_array_elements(coalesce(di.payload->'gps_sessions', '[]'::jsonb)) s
  where (s->>'source') like 'player_%'
    and (s->>'verified_at') is null
    and (p_team_id is null or p.team_id = p_team_id)
    and exists(
      select 1 from public.team_members tm
       where tm.user_id = v_uid and tm.role = 'coach'
         and (tm.team_id = p.team_id)
    );

  return v_result;
end;
$$;

revoke all on function public.list_pending_player_gps(text) from public, anon;
grant execute on function public.list_pending_player_gps(text)
  to authenticated, service_role;

-- 사용 예
--   select public.submit_my_gps_session('2026-12-19', 'training', 'morning',
--     '{"td_m": 5280, "hsr_m": 272, "sprint_m": 59, "acc_count": 18, "dec_count": 20, "max_v_kph": 27.7}'::jsonb);
--   select public.list_pending_player_gps();
--   select public.coach_verify_player_gps('MU16-가상선수', '2026-12-19', 'morning', 'player_image');
