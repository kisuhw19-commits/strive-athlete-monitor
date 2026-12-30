-- Strive Athlete Monitor — WHOOP 연결용 일회용 번호 (빌드 56 부터)
--
-- 빌드 55 까지의 앱은 로그인 값(JWT)을 WHOOP 주소에 넣어 보냈다. 주소가 길고 로그인 값이 밖으로 나간다.
-- 56 부터는 15분 동안 한 번만 쓸 수 있는 번호를 보낸다. DB 에는 번호를 그대로 두지 않고 해시만 남긴다.
-- 55 까지의 앱도 계속 쓰도록 whoop-oauth-callback 은 두 방식을 모두 받는다.
--
-- 전제: whoop-connections.sql. 적용 순서: 이 SQL → whoop-oauth-callback 배포 → 빌드 56

create table if not exists public.whoop_link_states (
  player_id  text        primary key references public.players(id) on delete cascade,
  state_hash text        not null,
  expires_at timestamptz not null
);
alter table public.whoop_link_states enable row level security;
revoke all on public.whoop_link_states from public, anon, authenticated;
grant all on public.whoop_link_states to service_role;

-- 선수 본인: 새 번호를 받는다. 앞서 받은 번호는 못 쓰게 된다.
create or replace function public.start_my_whoop_link()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_player text := public.get_my_player_id();
  v_state  text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if v_player is null then return jsonb_build_object('ok', false, 'error', 'not_a_player'); end if;
  insert into public.whoop_link_states as s (player_id, state_hash, expires_at)
  values (v_player, encode(sha256(v_state::bytea), 'hex'), now() + interval '15 minutes')
  on conflict (player_id) do update set state_hash = excluded.state_hash, expires_at = excluded.expires_at;
  return jsonb_build_object('ok', true, 'state', v_state);
end;
$$;
revoke all on function public.start_my_whoop_link() from public, anon;
grant execute on function public.start_my_whoop_link() to authenticated;

-- 서버 함수 전용: 번호를 쓰고 지운다. 없거나 기한이 지났으면 null
create or replace function public.use_whoop_link(p_state text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_player text;
  v_until  timestamptz;
begin
  delete from public.whoop_link_states s
   where s.state_hash = encode(sha256(p_state::bytea), 'hex')
  returning s.player_id, s.expires_at into v_player, v_until;
  if v_until > now() then return v_player; end if;
  return null;
end;
$$;
revoke all on function public.use_whoop_link(text) from public, anon, authenticated;
grant execute on function public.use_whoop_link(text) to service_role;
