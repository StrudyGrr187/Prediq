-- Phase 7 — Security hardening (LAUNCH-PLAN.md: SEC-01, SEC-02, SEC-03, SEC-04,
-- SEC-05 policy part, SEC-11). Verified live before this migration:
--   * users_update_self + a global UPDATE grant let any user overwrite their own
--     wallet_address (identity spoofing / settlement DoS).
--   * every SECURITY DEFINER function was EXECUTE-able by anon (PUBLIC default),
--     incl. get_settlement_winners (no auth check) and confirm_paid_join
--     (bypasses the on-chain gate in verify-paid-join).
--   * leagues_insert let clients set any column (status, payout_splits,
--     scoring_ruleset JSON) — one malformed ruleset aborted scoring globally.
-- Principle restored: clients READ via RLS, WRITE only via SECURITY DEFINER RPCs.

-- ============================================================ SEC-01
drop policy if exists users_update_self on public.users;

-- ============================================================ SEC-05 (policy)
-- League creation moves to the validated create_league RPC (ledger migration).
drop policy if exists leagues_insert on public.leagues;
-- Notifications are marked read via mark_notification_read / _all.
drop policy if exists notifications_update_own on public.notifications;

-- ============================================================ SEC-11
-- Table privileges: no direct client writes anywhere. RLS still gates reads.
revoke all on all tables in schema public from anon, authenticated;
grant select on
  public.competitions, public.fixtures, public.leagues, public.league_members, public.scores
  to anon;
grant select on
  public.users, public.competitions, public.fixtures, public.leagues, public.league_members,
  public.predictions, public.scores, public.notifications
  to authenticated;
grant all on all tables in schema public to service_role;
revoke all on all sequences in schema public from anon, authenticated;

-- New tables created by migrations must opt in explicitly.
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;

-- ============================================================ SEC-03
-- The paid join is recorded ONLY by verify-paid-join (service role) after it has
-- read the caller's Member PDA on-chain. Clients can no longer call it directly.
drop function if exists public.confirm_paid_join(uuid, text);

create or replace function public.record_verified_paid_join(
  p_league_id uuid,
  p_user_id uuid,
  p_tx_signature text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
  v_count integer;
begin
  if p_user_id is null then
    raise exception 'not_authenticated';
  end if;
  if p_tx_signature is null or p_tx_signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
    raise exception 'invalid_tx';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.buy_in_lamports <= 0 then
    raise exception 'not_paid_league';
  end if;
  if v_league.on_chain_address is null then
    raise exception 'not_on_chain';
  end if;
  if v_league.status <> 'open' then
    raise exception 'not_open';
  end if;

  if exists (
    select 1 from public.league_members where league_id = p_league_id and user_id = p_user_id
  ) then
    return p_league_id;
  end if;

  select count(*) into v_count from public.league_members where league_id = p_league_id;
  if v_count >= v_league.max_members then
    raise exception 'league_full';
  end if;

  insert into public.league_members (league_id, user_id, tx_signature)
  values (p_league_id, p_user_id, p_tx_signature);
  return p_league_id;
end;
$$;

-- ============================================================ SEC-04
-- DB status mirrors a CONFIRMED on-chain lock/cancel; only league-lifecycle
-- (service role, after reading the chain) may call it, naming the creator.
drop function if exists public.update_paid_league_state(uuid, text, text);

create or replace function public.update_paid_league_state(
  p_league_id uuid,
  p_actor uuid,
  p_status text,
  p_tx text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
begin
  if p_status not in ('live', 'cancelled') then
    raise exception 'invalid_state';
  end if;
  if p_tx is null or p_tx !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
    raise exception 'invalid_tx';
  end if;

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.creator_id <> p_actor then
    raise exception 'not_creator';
  end if;
  if v_league.buy_in_lamports <= 0 then
    raise exception 'not_paid_league';
  end if;

  if p_status = 'live' then
    if v_league.status <> 'open' then
      raise exception 'invalid_state';
    end if;
    update public.leagues set status = 'live' where id = p_league_id;
  else
    if v_league.status not in ('open', 'live') then
      raise exception 'invalid_state';
    end if;
    update public.leagues set status = 'cancelled', cancelled_tx = p_tx where id = p_league_id;
  end if;
end;
$$;

-- ============================================================ stats privacy
-- get_user_stats(p_user_id) returned any user's aggregates (leagues, points,
-- ranks, pool totals) for an arbitrary UUID. The app only ever reads its own,
-- so the public RPC now serves auth.uid() only; the body lives on internally.
alter function public.get_user_stats(uuid) rename to user_stats_internal;

create function public.get_user_stats(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return null;
  end if;
  if p_user_id is not null and p_user_id <> auth.uid() then
    raise exception 'forbidden';
  end if;
  return public.user_stats_internal(auth.uid());
end;
$$;

-- ============================================================ SEC-02
-- Close every function, then re-open an explicit allowlist. Trigger functions
-- need no EXECUTE grant to fire.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

-- Used inside RLS policies that also apply to anon (public leagues).
grant execute on function public.is_league_member(uuid) to anon, authenticated;
-- Join preview before login.
grant execute on function public.get_league_preview(text) to anon, authenticated;

grant execute on function public.get_dashboard_feed(integer) to authenticated;
grant execute on function public.get_user_recent_activity(integer) to authenticated;
grant execute on function public.get_user_stats(uuid) to authenticated;
grant execute on function public.join_league_by_code(text) to authenticated;
grant execute on function public.league_binding_status(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.record_claim(uuid, text) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.set_league_competition(uuid, integer) to authenticated;
grant execute on function public.update_league_settings(uuid, text, text) to authenticated;
grant execute on function public.update_username(text) to authenticated;
grant execute on function public.upsert_prediction(uuid, bigint, integer, integer) to authenticated;
-- confirm_league_created, get_settlement_winners, record_verified_paid_join and
-- update_paid_league_state stay service_role-only (legacy on-chain escrow).
