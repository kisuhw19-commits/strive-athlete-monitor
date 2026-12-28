-- Strive Athlete Monitor — Self-Registration v2 (기존 선수 재사용 + display_name 정리)
-- 2026-12-08
--
-- 변경 사항:
--   (A) 기존 player 매칭 → 재사용 (GPS/웰니스 데이터 자동 연결)
--       1차: display_name "이름(소속팀)" 공백제거 일치
--       2차: display_name "이름" (core) 단일 일치 — 동명이인 다수면 에러
--   (B) display_name 저장: 신규 생성 시 기본 "이름" (깔끔). 팀 내 중복이면 "이름(소속팀)".
--   (C) pending_approval 로직: 신규 → true (코치 승인 대기). 재사용 → true 로 재설정.
--   (D) 이미 다른 Auth user 가 claim 한 player 는 'player_already_claimed' 반환.
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent — 기존 함수 drop 후 재생성).

drop function if exists public.alpha_self_register(text, text, text, text, integer, text, date);

create or replace function public.alpha_self_register(
  p_code         text,     -- 초대 코드. NULL 이면 p_team_id 로 직접 가입 (앱 내 회원가입 플로우).
  p_display_name text,     -- "김민준" 또는 "가상선수"
  p_origin_team  text,     -- "울산HDU18"
  p_age_group    text,     -- "MU16"
  p_jersey       integer,
  p_position     text,
  p_birthdate    date default null,
  p_team_id      text default null,  -- p_code 없을 때 직접 지정 (예: 'fc-strive')
  p_name_english text default null   -- 영문 이름 (선택, player_configs.config.name_english)
)
returns jsonb
language plpgsql
security definer
volatile
set search_path = public
as $$
declare
  v_uid           uuid := auth.uid();
  v_invite_row    public.team_invite_codes%rowtype;
  v_team_id       text;
  v_use_code      boolean := false;
  v_player_id     text;
  v_matched_id    text;
  v_match_count   int;
  v_suffix        int := 1;
  v_exists        boolean;
  v_name_clean    text;
  v_origin_clean  text;
  v_display       text;
  v_full_norm     text;
  v_action        text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'error', 'not_authenticated');
  end if;

  -- 이미 가입한 user 인지
  if exists(select 1 from public.team_members where user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'already_registered');
  end if;

  -- 분기: p_code 있으면 초대 코드 검증, 없으면 p_team_id 로 직접 가입
  if p_code is not null and trim(p_code) <> '' then
    select * into v_invite_row from public.team_invite_codes where code = upper(trim(p_code)) and is_active for update;
    if v_invite_row.code is null then
      return jsonb_build_object('ok', false, 'error', 'invalid_code', 'hint', '초대 코드를 확인해 주세요.');
    end if;
    if coalesce(v_invite_row.role, 'player') <> 'player' then
      return jsonb_build_object('ok', false, 'error', 'coach_code_not_allowed', 'hint', '스태프용 코드입니다. 선수용 코드를 받아 주세요.');
    end if;
    if v_invite_row.expires_at < now() then
      return jsonb_build_object('ok', false, 'error', 'code_expired', 'hint', '기한이 지난 코드입니다. 코치에게 새 코드를 받아 주세요.');
    end if;
    if v_invite_row.uses_count >= v_invite_row.max_uses then
      return jsonb_build_object('ok', false, 'error', 'code_exhausted', 'hint', '사용 인원이 찬 코드입니다. 코치에게 새 코드를 받아 주세요.');
    end if;
    v_team_id := v_invite_row.team_id;
    v_use_code := true;
  else
    -- 코드 없이 직접 team_id 지정 (앱 회원가입)
    if coalesce(trim(p_team_id), '') = '' then
      return jsonb_build_object('ok', false, 'error', 'missing_team_id');
    end if;
    v_team_id := lower(trim(p_team_id));
    -- 코드를 보내지 않는 앱(빌드 54 까지)도 쓸 수 있는 선수 코드가 있는 구단으로만 신청한다
    if not exists (select 1 from public.team_invite_codes c join public.teams t on t.team_id = c.team_id
                    where c.team_id = v_team_id and c.is_active and coalesce(c.role, 'player') = 'player'
                      and (c.expires_at is null or c.expires_at > now())
                      and (c.max_uses is null or c.uses_count < c.max_uses)) then
      return jsonb_build_object('ok', false, 'error', 'no_active_code', 'hint', '지금 쓸 수 있는 초대 코드가 없습니다. 코치에게 새 코드를 받아 주세요.');
    end if;
  end if;

  -- 입력 검증
  if coalesce(trim(p_display_name), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_display_name');
  end if;
  if coalesce(trim(p_origin_team), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_origin_team');
  end if;
  if coalesce(trim(p_age_group), '') = '' then
    return jsonb_build_object('ok', false, 'error', 'missing_age_group');
  end if;
  if p_jersey is null or p_jersey < 1 or p_jersey > 99 then
    return jsonb_build_object('ok', false, 'error', 'invalid_jersey');
  end if;
  if p_position not in ('GK', 'CB', 'FB', 'MF', 'WF', 'CF') then
    return jsonb_build_object('ok', false, 'error', 'invalid_position');
  end if;

  -- 이름/소속 정규화
  v_name_clean   := regexp_replace(regexp_replace(trim(p_display_name), '[()]', '', 'g'), '\s+', '', 'g');
  v_origin_clean := regexp_replace(regexp_replace(trim(p_origin_team),  '[()]', '', 'g'), '\s+', '', 'g');
  v_full_norm    := v_name_clean || '(' || v_origin_clean || ')';

  -- =============================================================
  -- (A) 기존 player 매칭 시도
  -- =============================================================
  -- 1차: display_name 공백제거 = "이름(소속팀)" 전체 일치
  select p.id into v_matched_id
    from public.players p
   where p.team_id = v_team_id
     and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_full_norm
   limit 1;

  -- 2차: display_name 공백제거 = "이름" (core) 단일 일치
  if v_matched_id is null then
    select count(*) into v_match_count
      from public.players p
     where p.team_id = v_team_id
       and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean
       and not exists (select 1 from public.team_members m where m.player_id = p.id and m.role = 'player');  -- 이미 가입한 동명이인은 다른 사람으로 본다

    if v_match_count = 1 then
      select p.id into v_matched_id
        from public.players p
       where p.team_id = v_team_id
         and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean
         and not exists (select 1 from public.team_members m where m.player_id = p.id and m.role = 'player')
       limit 1;
    elsif v_match_count > 1 then
      -- 동명이인 복수 — 코치가 수동 매핑하거나 origin_team 명시 가입 필요
      return jsonb_build_object(
        'ok', false,
        'error', 'ambiguous_existing_name',
        'hint', '기존 명단에 동명이인이 있습니다. 코치에게 문의하세요.',
        'match_count', v_match_count
      );
    end if;
  end if;

  if v_matched_id is not null then
    -- =============================================================
    -- 기존 선수 재사용 경로
    -- =============================================================
    v_player_id := v_matched_id;
    v_action    := 'reused_existing';

    -- 다른 Auth user 가 이미 claim 했는지
    if exists(select 1 from public.team_members
               where player_id = v_matched_id and role = 'player') then
      return jsonb_build_object(
        'ok', false, 'error', 'player_already_claimed',
        'player_id', v_matched_id,
        'hint', '해당 선수는 이미 다른 계정으로 가입되어 있습니다.'
      );
    end if;

    -- players 정보 갱신 — position/birthdate 보강, pending_approval=true 로 재설정
    update public.players
       set position         = coalesce(p_position, position),
           birthdate        = coalesce(p_birthdate, birthdate),
           pending_approval = true
     where id = v_player_id;

    -- player_configs 보강 (merge)
    insert into public.player_configs (player_id, config)
    values (v_player_id, jsonb_build_object(
      'jersey',             p_jersey,
      'origin_team',        trim(p_origin_team),
      'age_group',          trim(p_age_group),
      'csv_name',           trim(p_display_name),
      'name_english',       nullif(trim(coalesce(p_name_english, '')), ''),
      'self_registered_at', now()
    ))
    on conflict (player_id) do update
      set config = public.player_configs.config || excluded.config;

  else
    -- =============================================================
    -- 신규 생성 경로
    -- =============================================================
    v_action := 'created_new';

    -- display_name — 기본은 "이름" (깔끔). 팀 내 동명 선수 있으면 "이름(소속팀)" 으로.
    -- 추가: 기존 "이름" 1명과 충돌 시 그 선수도 "이름(그선수의소속팀)" 으로 소급 업데이트.
    if exists(select 1 from public.players p
               where p.team_id = v_team_id
                 and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean) then
      -- 기존 동명 선수들의 display_name 을 "이름(그선수의origin_team)" 으로 일괄 소급
      update public.players p
         set display_name = v_name_clean || '(' || coalesce(pc.config->>'origin_team', '팀미상') || ')'
        from public.player_configs pc
       where pc.player_id = p.id
         and p.team_id = v_team_id
         and regexp_replace(coalesce(p.display_name, ''), '\s+', '', 'g') = v_name_clean;
      -- 신규 선수도 "이름(소속팀)" 형식으로
      v_display := v_name_clean || '(' || trim(p_origin_team) || ')';
    else
      v_display := v_name_clean;
    end if;

    -- player_id = <AGE_GROUP>-<이름> (중복 시 -2, -3). origin_team 은 config 에만 저장.
    v_player_id := upper(regexp_replace(trim(p_age_group), '[^a-zA-Z0-9가-힣]+', '', 'g'))
                   || '-' || v_name_clean;
    loop
      select exists(select 1 from public.players where id = v_player_id) into v_exists;
      exit when not v_exists;
      v_suffix := v_suffix + 1;
      v_player_id := upper(regexp_replace(trim(p_age_group), '[^a-zA-Z0-9가-힣]+', '', 'g'))
                     || '-' || v_name_clean || '-' || v_suffix;
    end loop;

    insert into public.players (id, display_name, team_id, position, birthdate, pending_approval)
    values (v_player_id, v_display, v_team_id, p_position, p_birthdate, true);

    insert into public.player_configs (player_id, config)
    values (v_player_id, jsonb_build_object(
      'jersey',             p_jersey,
      'origin_team',        trim(p_origin_team),
      'age_group',          trim(p_age_group),
      'csv_name',           trim(p_display_name),
      'name_english',       nullif(trim(coalesce(p_name_english, '')), ''),
      'self_registered_at', now()
    ))
    on conflict (player_id) do update
      set config = public.player_configs.config || excluded.config;
  end if;

  -- team_members (role=player) — pending_approval 플래그는 players 측에 보관
  insert into public.team_members (user_id, team_id, role, player_id)
  values (v_uid, v_team_id, 'player', v_player_id);

  -- 코드 사용 수 +1 (코드 경로일 때만)
  if v_invite_row.code is not null then
    update public.team_invite_codes set uses_count = uses_count + 1 where code = v_invite_row.code;
  end if;

  return jsonb_build_object(
    'ok',                true,
    'action',            v_action,          -- reused_existing / created_new
    'player_id',         v_player_id,
    'team_id',           v_team_id,
    'pending_approval',  true,
    'message',           '가입 완료. 코치 승인 대기 중.'
  );
end;
$$;

drop function if exists public.alpha_self_register(text, text, text, text, integer, text, date, text);

revoke all on function public.alpha_self_register(text, text, text, text, integer, text, date, text, text)
  from public, anon;
grant execute on function public.alpha_self_register(text, text, text, text, integer, text, date, text, text)
  to authenticated, service_role;

-- =========================================================================
-- alpha_approve_player 수정 — 재사용 거절 시 데이터 보존
-- =========================================================================
create or replace function public.alpha_approve_player(
  p_player_id text,
  p_approve   boolean default true
)
returns jsonb
language plpgsql
security definer
volatile
set search_path = public
as $$
declare
  v_player       record;
  v_has_history  boolean;
  v_rematch      jsonb;
begin
  select * into v_player from public.players where id = p_player_id;
  if v_player.id is null then
    return jsonb_build_object('ok', false, 'error', 'player_not_found');
  end if;
  if not public.current_user_is_coach_of(v_player.team_id) then
    return jsonb_build_object('ok', false, 'error', 'not_coach');
  end if;

  if p_approve then
    update public.players set pending_approval = false where id = p_player_id;
    -- 자동 재매칭: 승인된 선수 이름과 매칭되는 raw CSV 자동 반영
    begin
      v_rematch := public.coach_rematch_unmatched_gps(v_player.team_id);
    exception when others then
      v_rematch := jsonb_build_object('ok', false, 'error', SQLERRM);
    end;
    return jsonb_build_object(
      'ok', true, 'action', 'approved', 'player_id', p_player_id,
      'auto_rematch', v_rematch
    );
  end if;

  -- 거절 — 과거 데이터 있으면 선수 row 보존, Auth 매핑만 끊음
  select exists(select 1 from public.daily_inputs where player_id = p_player_id)
    into v_has_history;

  delete from public.team_members where player_id = p_player_id;

  if v_has_history then
    -- 기존 선수 — 재승인 대기 상태로 유지하지 않고 approved 상태로 되돌림
    update public.players set pending_approval = false where id = p_player_id;
    return jsonb_build_object(
      'ok', true, 'action', 'rejected_kept_history', 'player_id', p_player_id,
      'note', '과거 데이터 보존. Auth 매핑만 해제.'
    );
  else
    -- 과거 데이터 없는 신규 자가가입 — 완전 삭제
    delete from public.player_configs where player_id = p_player_id;
    delete from public.players where id = p_player_id;
    return jsonb_build_object(
      'ok', true, 'action', 'rejected_deleted', 'player_id', p_player_id
    );
  end if;
end;
$$;

revoke all on function public.alpha_approve_player(text, boolean) from public, anon;
grant execute on function public.alpha_approve_player(text, boolean) to authenticated, service_role;

-- =========================================================================
-- Verify — 재사용 경로 간이 테스트
-- =========================================================================
-- 전제: SQL Editor 가 service_role 로 돌면 auth.uid()=null 이라 실패. 아래는 참고용.
--
-- 코치 로그인 상태:
--   select public.generate_team_invite_code('u16-select', 30, 24, 'U16 자가가입 테스트');
--   → { code: 'U16-SELECT-XXXXXX' }
--
-- 선수 "가상선수" (기존 FCSTRIVE-가상선수 보유) 로그인 후:
--   select public.alpha_self_register(
--     'U16-SELECT-XXXXXX', '가상선수', '가상FC U18', 'MU16', 10, 'CF'
--   );
--   → { ok:true, action:'reused_existing', player_id:'FCSTRIVE-가상선수', pending_approval:true }
--
-- 신규 선수 "홍길동":
--   select public.alpha_self_register(
--     'U16-SELECT-XXXXXX', '홍길동', 'FC스트라이브', 'MU16', 99, 'MF'
--   );
--   → { ok:true, action:'created_new', player_id:'U16SELECT-홍길동-FC스트라이브' }
