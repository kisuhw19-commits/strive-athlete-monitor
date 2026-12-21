-- Strive Athlete Monitor — WHOOP OAuth 연동 테이블 + RPC
--
-- 선수가 앱에서 WHOOP 연결 시 refresh_token 을 서버에 보관.
-- 매일 cron Edge Function 이 각 선수 token 으로 WHOOP API pull → Supabase 저장.
--
-- 적용: Supabase SQL Editor → 전체 실행 (idempotent)

-- =========================================================================
-- 1) whoop_connections 테이블
-- =========================================================================
create table if not exists public.whoop_connections (
  player_id       text primary key references public.players(id) on delete cascade,
  whoop_user_id   text,
  access_token    text not null,
  refresh_token   text not null,
  token_expires_at timestamptz not null,
  scopes          text,
  connected_at    timestamptz not null default now(),
  last_pull_at    timestamptz,
  last_pull_error text
);

comment on table public.whoop_connections is 'WHOOP OAuth 연동 선수별 토큰 보관. service_role 만 접근.';

-- RLS: service_role 만 접근 (선수 본인도 직접 못 봄 — Edge Function 경유)
alter table public.whoop_connections enable row level security;
drop policy if exists "whoop_conn_service_only_select" on public.whoop_connections;
drop policy if exists "whoop_conn_service_only_write" on public.whoop_connections;
-- RLS enable 상태에서 service_role 은 자동 bypass. authenticated 는 아무 policy 없으면 접근 X.
-- 선수가 "연결 상태" 만 확인하는 RPC 는 아래 is_my_whoop_connected() 로 제공.

-- =========================================================================
-- 2) is_my_whoop_connected — 선수 본인 연결 여부만 리턴 (token 노출 X)
-- =========================================================================
drop function if exists public.is_my_whoop_connected();
create function public.is_my_whoop_connected()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_player_id text;
  v_row record;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;
  select connected_at, last_pull_at, last_pull_error
    into v_row
    from public.whoop_connections
   where player_id = v_player_id;
  if not found then
    return jsonb_build_object('ok', true, 'connected', false);
  end if;
  return jsonb_build_object(
    'ok', true,
    'connected', true,
    'connected_at', v_row.connected_at,
    'last_pull_at', v_row.last_pull_at,
    'last_pull_error', v_row.last_pull_error
  );
end;
$$;
revoke all on function public.is_my_whoop_connected() from public, anon;
grant execute on function public.is_my_whoop_connected() to authenticated, service_role;

-- =========================================================================
-- 3) disconnect_my_whoop — 선수가 "WHOOP 연결 해제" 시
-- =========================================================================
drop function if exists public.disconnect_my_whoop();
create function public.disconnect_my_whoop()
returns jsonb
language plpgsql
security definer
set search_path = public
volatile
as $$
declare v_player_id text;
begin
  v_player_id := public.get_my_player_id();
  if v_player_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_a_player');
  end if;
  delete from public.whoop_connections where player_id = v_player_id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.disconnect_my_whoop() from public, anon;
grant execute on function public.disconnect_my_whoop() to authenticated, service_role;
