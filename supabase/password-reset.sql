-- Strive Athlete Monitor — 코치의 선수 비밀번호 초기화 (권한 확인 + 기록)
--
-- 실제 비밀번호 변경은 Edge Function account-password 가 한다. 이 함수는 "초기화해도 되는지" 만 판단하고 기록을 남긴다.
-- 비밀번호 자체는 어디에도 저장하지 않는다.

create table if not exists public.password_reset_log (
  id          bigint generated always as identity primary key,
  player_id   text        not null,
  target_user uuid        not null,
  actor       uuid        not null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_password_reset_log_actor on public.password_reset_log(actor, created_at desc);
alter table public.password_reset_log enable row level security;
revoke all on public.password_reset_log from public, anon, authenticated;

create or replace function public.begin_player_password_reset(p_player_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_team    text;
  v_targets uuid[];
begin
  select team_id into v_team from public.players where id = p_player_id;
  if auth.uid() is null or v_team is null or not public.current_user_is_coach_of(v_team) then
    return jsonb_build_object('ok', false, 'error', 'not_allowed', 'message', '이 선수의 비밀번호를 초기화할 권한이 없습니다.');
  end if;

  select array_agg(distinct tm.user_id) into v_targets
    from public.team_members tm
   where tm.player_id = p_player_id and tm.role = 'player' and tm.user_id is not null;
  if v_targets is null then
    return jsonb_build_object('ok', false, 'error', 'no_account', 'message', '이 선수는 아직 앱에 가입하지 않았습니다.');
  end if;
  if cardinality(v_targets) > 1 then
    return jsonb_build_object('ok', false, 'error', 'multiple_accounts', 'message', '이 선수에 연결된 계정이 여러 개입니다. 관리자에게 문의해 주세요.');
  end if;

  -- 선수 계정만 초기화할 수 있다. 코치·관리자 권한이 함께 있는 계정은 막는다 (코치가 다른 코치 계정을 가져가지 못하게)
  if v_targets[1] = auth.uid()
     or exists (select 1 from public.team_members tm where tm.user_id = v_targets[1] and tm.role <> 'player')
     or exists (select 1 from auth.users u where u.id = v_targets[1] and lower(u.email) = 'kisuhw19@gmail.com') then
    return jsonb_build_object('ok', false, 'error', 'not_player_account', 'message', '선수 전용 계정이 아니라 초기화할 수 없습니다.');
  end if;

  if (select count(*) from public.password_reset_log l
       where l.actor = auth.uid() and l.created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'too_many', 'message', '한 시간에 30번까지만 초기화할 수 있습니다. 잠시 뒤 다시 시도해 주세요.');
  end if;

  insert into public.password_reset_log (player_id, target_user, actor) values (p_player_id, v_targets[1], auth.uid());
  return jsonb_build_object('ok', true, 'user_id', v_targets[1]);
end;
$$;
revoke all on function public.begin_player_password_reset(text) from public, anon;
grant execute on function public.begin_player_password_reset(text) to authenticated;
