-- Strive Athlete Monitor — 선수 동의 (개인정보, 건강정보, 스태프 열람, AI)
--
-- 이 파일을 실행해도 지금 쓰는 앱은 달라지지 않는다. 두 단계로 켠다 (맨 아래 "켜는 방법").
--   1) 문구를 공개하면(published_at) 새 앱에 동의 화면이 나온다. 공개 전 문구는 초안이고 앱에 보이지 않는다.
--   2) 시작 시각을 정하면(enforce_from) 동의하지 않은 선수의 기록 전송과 WHOOP 수집을 서버가 막는다.
-- AI 는 거부·철회하면 바로 빠지고, 아직 답하지 않은 선수는 2) 부터 빠진다.
--
-- 막는 것은 선수가 보내는 기록이다. 코치가 올리는 GPS 와 대리 입력은 막지 않는다.
-- 동의 기록은 고치거나 지우지 않고 쌓는다 (계정을 지우면 함께 지워진다).
-- 적용 전제: rls.sql, player-rpc.sql, whoop-connections.sql, session-heart-rate.sql, app-timezone.sql

-- =========================================================================
-- 1) 표
-- =========================================================================
create table if not exists public.consent_settings (
  id           boolean primary key default true check (id),   -- 한 줄만
  audience     text not null default 'club' check (audience in ('club', 'center')),
  enforce_from timestamptz                                    -- null 이면 막지 않는다
);
insert into public.consent_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.consent_documents (
  audience     text    not null check (audience in ('club', 'center')),
  item         text    not null check (item in ('info', 'health', 'staff', 'ai')),
  version      int     not null check (version > 0),
  required     boolean not null,
  sort         int     not null,
  title        text    not null,
  summary      text    not null,
  body         jsonb   not null,                              -- [{"k": 제목, "v": 내용}]
  published_at timestamptz,                                   -- null = 초안
  primary key (audience, item, version),
  -- 비워 둔 자리가 남은 문구는 공개할 수 없다
  constraint consent_documents_no_blank check (published_at is null or body::text not like '%정해야 합니다%'),
  -- AI 만 선택이다
  constraint consent_documents_required check (required = (item <> 'ai'))
);

create table if not exists public.player_consents (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  audience   text not null,
  item       text not null,
  version    int  not null,
  action     text not null check (action in ('agree', 'decline', 'withdraw')),
  created_at timestamptz not null default now(),
  foreign key (audience, item, version) references public.consent_documents (audience, item, version)
);
create index if not exists idx_player_consents_user on public.player_consents (user_id, item, id desc);

alter table public.consent_settings  enable row level security;
alter table public.consent_documents enable row level security;
alter table public.player_consents   enable row level security;
-- 읽기와 쓰기는 모두 아래 함수로만 한다
revoke all on public.consent_settings, public.consent_documents, public.player_consents from public, anon, authenticated;

-- 공개한 문구는 바꾸지 않는다. 고칠 때는 version 을 올려 새로 넣는다 (무엇에 동의했는지 남아야 한다)
create or replace function public.consent_documents_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.published_at is not null then
    raise exception '공개한 동의 문구는 바꿀 수 없습니다. version 을 올려 새로 넣어 주세요.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.consent_documents_keep() from public, anon, authenticated;
drop trigger if exists consent_documents_keep on public.consent_documents;
create trigger consent_documents_keep before update or delete on public.consent_documents
  for each row execute function public.consent_documents_keep();

-- =========================================================================
-- 2) 안쪽 계산 (밖에서 부르지 못한다)
-- =========================================================================
-- 지금 쓰는 문구: 항목마다 공개된 것 중 가장 높은 version
create or replace function public.consent_current()
returns setof public.consent_documents
language sql stable security definer set search_path = public as $$
  select distinct on (d.item) d.*
    from public.consent_documents d
    join public.consent_settings s on s.audience = d.audience
   where d.published_at <= now()
   order by d.item, d.version desc;
$$;

-- 서버가 막기 시작했는가
create or replace function public.consent_enforced()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select enforce_from <= now() from public.consent_settings), false)
     and exists (select 1 from public.consent_current() where required);
$$;

-- 한 계정의 항목별 마지막 답. 지금 문구에 대한 답만 센다
create or replace function public.consent_answers(p_user_id uuid)
returns table (item text, required boolean, version int, action text, decided_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.item, c.required, c.version, a.action, a.created_at
    from public.consent_current() c
    left join lateral (
      select pc.action, pc.created_at from public.player_consents pc
       where pc.user_id = p_user_id and pc.audience = c.audience and pc.item = c.item and pc.version = c.version
       order by pc.id desc limit 1
    ) a on true;
$$;

-- 필수 항목에 모두 동의했는가
create or replace function public.consent_required_ok(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(bool_and(coalesce(action = 'agree', false)) filter (where required), true)
    from public.consent_answers(p_user_id);
$$;

-- 선수 한 명의 상태. 앱 계정이 없으면 linked = false
create or replace function public.consent_player_state(p_player_id text)
returns table (linked boolean, required_ok boolean, ai_action text)
language sql stable security definer set search_path = public as $$
  select count(u.user_id) > 0,
         coalesce(bool_and(public.consent_required_ok(u.user_id)), false),
         -- 계정이 둘이면 하나라도 거부한 쪽을 따른다
         case when bool_or(x.action in ('decline', 'withdraw')) then 'decline'
              when count(u.user_id) > 0 and bool_and(coalesce(x.action = 'agree', false)) then 'agree' end
    from (select distinct tm.user_id from public.team_members tm
           where tm.player_id = p_player_id and tm.role = 'player' and tm.user_id is not null) u
    -- 문구가 바뀌어 아직 답하지 않았어도 전에 거부·철회했으면 거부로 본다
    left join lateral (select coalesce(
        (select a.action from public.consent_answers(u.user_id) a where a.item = 'ai'),
        (select l.action from (select pc.action from public.player_consents pc
          where pc.user_id = u.user_id and pc.item = 'ai' order by pc.id desc limit 1) l where l.action <> 'agree')) as action) x on true;
$$;

create or replace function public.is_under_14(p_birthdate date)
returns boolean
language sql stable set search_path = public as $$
  select p_birthdate > ((now() at time zone public.app_timezone())::date - interval '14 years')::date;
$$;

revoke all on function public.consent_current(), public.consent_enforced(), public.consent_answers(uuid),
  public.consent_required_ok(uuid), public.consent_player_state(text), public.is_under_14(date) from public, anon, authenticated;

-- =========================================================================
-- 3) 선수 앱이 부르는 함수
-- =========================================================================
-- 동의 화면의 글. 가입 전에도 읽어야 해서 로그인 없이 연다 (공개한 문구만)
create or replace function public.get_consent_documents()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'audience', (select audience from public.consent_settings), 'items', coalesce(jsonb_agg(
    jsonb_build_object('item', item, 'version', version, 'required', required, 'title', title, 'summary', summary, 'body', body) order by sort), '[]'::jsonb))
    from public.consent_current();
$$;
revoke all on function public.get_consent_documents() from public;
grant execute on function public.get_consent_documents() to anon, authenticated, service_role;

-- 내 동의 상태. needs_consent = true 면 앱이 동의 화면을 먼저 보인다
create or replace function public.get_my_consents()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_staff boolean;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'error', 'not_authenticated'); end if;
  -- 스태프 전용 계정에는 선수 동의를 묻지 않는다. 가입을 마치기 전 계정에는 묻는다
  v_staff := exists (select 1 from public.team_members where user_id = v_uid)
         and not exists (select 1 from public.team_members where user_id = v_uid and role = 'player');
  return (select jsonb_build_object(
    'ok', true,
    'needs_consent', not v_staff and coalesce(bool_or(case when a.required then a.action is distinct from 'agree' else a.action is null end), false),
    'enforced', public.consent_enforced(),
    'needs_birthdate', not v_staff and not exists (
      select 1 from public.team_members tm join public.players p on p.id = tm.player_id
       where tm.user_id = v_uid and tm.role = 'player' and p.birthdate is not null),
    'items', coalesce(jsonb_agg(jsonb_build_object('item', a.item, 'required', a.required, 'version', a.version,
      'agreed', coalesce(a.action = 'agree', false), 'decided_at', a.decided_at) order by a.required desc, a.item), '[]'::jsonb))
    from public.consent_answers(v_uid) a);
end;
$$;

-- 동의 저장. p_items = [{"item":"info","version":1,"agree":true}, ...] 화면에 나온 항목을 모두 보낸다
create or replace function public.give_my_consents(p_items jsonb, p_birthdate date default null)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_birth date;
  v_doc   record;
  v_in    jsonb;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if jsonb_typeof(p_items) is distinct from 'array' then return jsonb_build_object('ok', false, 'error', 'bad_items'); end if;
  if not exists (select 1 from public.consent_current()) then
    return jsonb_build_object('ok', false, 'error', 'no_documents', 'message', '아직 동의를 받지 않습니다.');
  end if;

  -- 등록된 생년월일이 있으면 그것을 따른다 (다시 적어서 나이를 바꾸지 못하게)
  select min(p.birthdate) into v_birth from public.team_members tm join public.players p on p.id = tm.player_id
   where tm.user_id = v_uid and tm.role = 'player';
  v_birth := coalesce(v_birth, p_birthdate);
  if v_birth is null then return jsonb_build_object('ok', false, 'error', 'birthdate_required', 'message', '생년월일을 입력해 주세요.'); end if;
  if public.is_under_14(v_birth) then
    return jsonb_build_object('ok', false, 'error', 'under_14', 'message', '만 14세 미만은 보호자 동의가 필요합니다. 코치에게 말해 주세요.');
  end if;

  -- 모두 확인한 뒤에 저장한다 (일부만 저장되지 않게)
  for v_doc in select * from public.consent_current() loop
    select i into v_in from jsonb_array_elements(p_items) i where i->>'item' = v_doc.item limit 1;
    if v_in is null or jsonb_typeof(v_in->'agree') is distinct from 'boolean' then
      return jsonb_build_object('ok', false, 'error', 'missing_item', 'item', v_doc.item, 'message', '모든 항목을 확인해 주세요.');
    end if;
    if v_in->>'version' is distinct from v_doc.version::text then
      return jsonb_build_object('ok', false, 'error', 'document_changed', 'message', '동의 내용이 바뀌었습니다. 다시 확인해 주세요.');
    end if;
    if v_doc.required and v_in->'agree' <> 'true'::jsonb then
      return jsonb_build_object('ok', false, 'error', 'required_item', 'item', v_doc.item, 'message', '필수 항목에 동의해야 앱을 쓸 수 있습니다.');
    end if;
  end loop;

  insert into public.player_consents (user_id, audience, item, version, action)
  select v_uid, c.audience, c.item, c.version, case when i->'agree' = 'true'::jsonb then 'agree' else 'decline' end
    from public.consent_current() c
    cross join lateral (select x as i from jsonb_array_elements(p_items) x where x->>'item' = c.item limit 1) j;
  return public.get_my_consents();
end;
$$;

-- 설정에서 AI 동의 켜기·끄기. 필수 항목은 여기서 바꿀 수 없다
create or replace function public.set_my_ai_consent(p_agree boolean, p_version int)
returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_doc record;
  v_now text;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'error', 'not_authenticated'); end if;
  if p_agree is null then return jsonb_build_object('ok', false, 'error', 'bad_items'); end if;
  select * into v_doc from public.consent_current() where item = 'ai';
  if v_doc.item is null then return jsonb_build_object('ok', false, 'error', 'no_documents', 'message', '바꿀 수 있는 항목이 없습니다.'); end if;
  if p_agree then
    -- 끄는 것은 언제나 되고, 켜는 것은 지금 문구를 본 경우와 필수 동의를 마친 경우만 된다
    if p_version is distinct from v_doc.version then
      return jsonb_build_object('ok', false, 'error', 'document_changed', 'message', '동의 내용이 바뀌었습니다. 다시 확인해 주세요.');
    end if;
    if not public.consent_required_ok(v_uid) then
      return jsonb_build_object('ok', false, 'error', 'required_item', 'message', '필수 항목에 먼저 동의해 주세요.');
    end if;
  end if;
  select a.action into v_now from public.consent_answers(v_uid) a where a.item = 'ai';
  if (coalesce(v_now, '') = 'agree') is distinct from p_agree or v_now is null then
    insert into public.player_consents (user_id, audience, item, version, action)
    values (v_uid, v_doc.audience, 'ai', v_doc.version,
            case when p_agree then 'agree' when v_now = 'agree' then 'withdraw' else 'decline' end);
  end if;
  return public.get_my_consents();
end;
$$;

revoke all on function public.get_my_consents(), public.give_my_consents(jsonb, date), public.set_my_ai_consent(boolean, int) from public, anon;
grant execute on function public.get_my_consents(), public.give_my_consents(jsonb, date), public.set_my_ai_consent(boolean, int) to authenticated;

-- =========================================================================
-- 4) 코치와 서버가 부르는 함수
-- =========================================================================
-- 코치: 동의했는지만 본다 (문구 버전, 시각은 주지 않는다)
create or replace function public.get_team_consents(p_team_id text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not coalesce(public.current_user_is_coach_of(p_team_id), false) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 팀을 볼 권한이 없습니다.');
  end if;
  return jsonb_build_object('ok', true, 'enforced', public.consent_enforced(),
    'open', exists (select 1 from public.consent_current()),
    'players', coalesce((select jsonb_agg(jsonb_build_object('player_id', p.id, 'has_account', s.linked,
        'agreed', s.linked and s.required_ok, 'ai', coalesce(s.ai_action = 'agree', false)) order by p.id)
      from public.players p cross join lateral public.consent_player_state(p.id) s
     where p.team_id = p_team_id), '[]'::jsonb));
end;
$$;

-- AI 서버: 호출한 사람이 볼 수 있는 선수와, AI 에 보내도 되는지. 이름은 AI 에 보내기 전에 번호로 바꾸는 데 쓴다
create or replace function public.get_ai_consent()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_enforced boolean := public.consent_enforced();
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'error', 'not_authenticated'); end if;
  return jsonb_build_object('ok', true, 'players', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'team_id', p.team_id, 'name', p.display_name,
        'aliases', jsonb_build_array(pc.config->>'csv_name', pc.config->>'name_english'),
        'pending', coalesce(p.pending_approval, false),
        'ai', case when s.ai_action = 'agree' then s.required_ok when s.ai_action = 'decline' then false else not v_enforced end) order by p.id)
      from public.players p
      left join public.player_configs pc on pc.player_id = p.id
      cross join lateral public.consent_player_state(p.id) s
     where public.current_user_can_read_player(p.id)), '[]'::jsonb));
end;
$$;

-- WHOOP 서버: 이 가운데 수집하면 안 되는 선수
create or replace function public.consent_blocked_players(p_player_ids text[])
returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(x.id), '{}') from unnest(p_player_ids) x(id)
    cross join lateral public.consent_player_state(x.id) s
   where public.consent_enforced() and not s.required_ok;
$$;

revoke all on function public.get_team_consents(text), public.get_ai_consent(), public.consent_blocked_players(text[]) from public, anon, authenticated;
grant execute on function public.get_team_consents(text), public.get_ai_consent() to authenticated;
grant execute on function public.consent_blocked_players(text[]) to service_role;

-- =========================================================================
-- 5) 서버 차단. 저장 함수마다 넣지 않고 표에서 막아 빠지는 길이 없게 한다
-- =========================================================================
-- 선수 본인이 보내는 기록 (컨디션, RPE, 건강 앱, GPS)
create or replace function public.consent_guard_player_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.team_members tm where tm.user_id = auth.uid() and tm.role = 'player' and tm.player_id = new.player_id)
     and public.consent_enforced() and not public.consent_required_ok(auth.uid()) then
    raise exception using errcode = 'PC001', message = '앱을 최신 버전으로 업데이트하고 개인정보 이용에 동의해 주세요.';
  end if;
  return new;
end;
$$;
drop trigger if exists consent_guard on public.daily_inputs;
create trigger consent_guard before insert or update on public.daily_inputs
  for each row execute function public.consent_guard_player_write();

-- 새 WHOOP 연결. 이미 연결된 토큰의 갱신은 막지 않는다 (막으면 연결이 끊긴다. 수집은 함수가 건너뛴다)
create or replace function public.consent_guard_whoop()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if cardinality(public.consent_blocked_players(array[new.player_id])) > 0 then
    raise exception using errcode = 'PC001', message = '개인정보 이용에 동의한 뒤 WHOOP을 연결해 주세요.';
  end if;
  return new;
end;
$$;
drop trigger if exists consent_guard on public.whoop_connections;
create trigger consent_guard before insert on public.whoop_connections
  for each row execute function public.consent_guard_whoop();

-- 앱 가입: 막기 시작한 뒤에는 동의가 먼저다
create or replace function public.consent_guard_join()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.role = 'player' and auth.uid() = new.user_id
     and public.consent_enforced() and not public.consent_required_ok(new.user_id) then
    raise exception using errcode = 'PC001', message = '앱을 최신 버전으로 업데이트하고 개인정보 이용에 동의해 주세요.';
  end if;
  return new;
end;
$$;
drop trigger if exists consent_guard on public.team_members;
create trigger consent_guard before insert on public.team_members
  for each row execute function public.consent_guard_join();

-- 앱 가입: 만 14세 미만. 문구를 공개한 뒤부터 막는다. 코치가 명단에 넣는 것은 막지 않는다
create or replace function public.consent_guard_age()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and new.birthdate is not null and public.is_under_14(new.birthdate)
     and exists (select 1 from public.consent_current())
     and not coalesce(public.current_user_is_coach_of(new.team_id), false) then
    raise exception using errcode = 'PC014', message = '만 14세 미만은 보호자 동의가 필요합니다. 코치에게 말해 주세요.';
  end if;
  return new;
end;
$$;
drop trigger if exists consent_guard_age on public.players;
create trigger consent_guard_age before insert or update of birthdate on public.players
  for each row execute function public.consent_guard_age();

revoke all on function public.consent_guard_player_write(), public.consent_guard_whoop(), public.consent_guard_join(), public.consent_guard_age()
  from public, anon, authenticated;

-- =========================================================================
-- 6) 구단용 문구 초안 (공개하지 않은 상태). 법률 전문가 확인 전에는 공개하지 않는다
-- =========================================================================
insert into public.consent_documents (audience, item, version, required, sort, title, summary, body) values
('club', 'info', 1, true, 1, '개인정보 수집·이용', '이름, 생년월일, 이메일, 일정 등', '[
  {"k":"모으는 정보","v":"이름, 영문 이름, 생년월일, 이메일, 포지션, 등번호, 원 소속팀, 훈련·경기 일정, 휴대폰 시간대, 알림을 보내기 위한 기기 번호"},
  {"k":"쓰는 목적","v":"본인 확인, 선수 관리, 일정 안내, 알림"},
  {"k":"보관 기간","v":"[보관 기간을 정해야 합니다] 또는 계정을 삭제할 때까지"},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]'),
('club', 'health', 1, true, 2, '건강정보 수집·이용', '컨디션, 통증·부상, 수면, 심박, 체중, 훈련 기록', '[
  {"k":"모으는 정보","v":"피로도, 근육통, 통증 부위와 메모, 부상 기록, 수면, 심박수, HRV, 체중과 신체 기록, 훈련 강도(RPE), 훈련 심박 구간, GPS 이동 거리와 속도, 체력 측정 결과. WHOOP을 연결하면 회복 점수와 활동 기록도 모읍니다."},
  {"k":"쓰는 목적","v":"컨디션 확인, 훈련량 조절, 부상 관리"},
  {"k":"보관 기간","v":"[보관 기간을 정해야 합니다] 또는 계정을 삭제할 때까지"},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]'),
('club', 'staff', 1, true, 3, '소속 팀 스태프 열람', '코치진, 구단 관계자, 의무 트레이너가 봅니다', '[
  {"k":"피지컬 코치, 감독, 코치, 구단 관계자","v":"컨디션 답변, 통증 메모, 수면, 심박, 체중, 훈련 기록. 훈련 심박 구간은 구단 관계자에게 보이지 않습니다."},
  {"k":"의무 트레이너","v":"통증과 부상 기록"},
  {"k":"진단명과 의무 메모","v":"의무 트레이너와 피지컬 코치만 봅니다."},
  {"k":"동의하지 않으면","v":"동의하지 않을 수 있습니다. 다만 이 정보가 없으면 앱을 쓸 수 없습니다."}]'),
('club', 'ai', 1, false, 4, 'AI 분석 이용', '코치가 AI를 쓸 때 기록이 미국으로 전송됩니다', '[
  {"k":"언제","v":"코치가 AI에게 질문하거나 AI 운동 처방을 만들 때"},
  {"k":"보내는 정보","v":"훈련, 컨디션, 통증 기록과 메모, 경기 일정, 체력 측정 결과. 이름 대신 번호로 보냅니다."},
  {"k":"받는 곳","v":"Anthropic (미국). 인터넷으로 전송합니다."},
  {"k":"받는 곳의 보관 기간","v":"보통 30일 안에 삭제합니다. 안전 정책이나 법에 따라 더 보관할 수 있습니다."},
  {"k":"동의하지 않으면","v":"앱은 그대로 쓸 수 있고 내 기록은 AI에 보내지 않습니다. \"내 정보\"에서 언제든 바꿀 수 있습니다."}]')
on conflict (audience, item, version) do nothing;

-- =========================================================================
-- 켜는 방법 (승인받은 뒤 SQL Editor 에서 한 줄씩)
-- =========================================================================
-- 0) 초안 고치기: update public.consent_documents set body = '...' where audience = 'club' and item = 'info' and version = 1;
-- 1) 문구 공개:    update public.consent_documents set published_at = now() where audience = 'club' and version = 1;
-- 2) 서버 차단:    update public.consent_settings set enforce_from = '2027-01-31 00:00+09';   -- 선수들이 업데이트한 뒤
--    차단 끄기:    update public.consent_settings set enforce_from = null;
