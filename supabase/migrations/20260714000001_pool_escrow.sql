-- Prediq — Phase 3: on-chain prize-pool escrow (Devnet only).
-- The Anchor `league_pool` program custodies the USDC. Postgres FOLLOWS the
-- chain: for paid leagues there is NO optimistic join — membership and claims
-- are only recorded here AFTER the corresponding on-chain tx is confirmed, with
-- the tx signature persisted. All writes go through SECURITY DEFINER RPCs
-- (mirroring the Phase 1/2 pattern); no open INSERT/UPDATE policy is added.
--
-- Error contract (exception MESSAGE = stable machine code):
--   not_authenticated | league_not_found | not_paid_league | not_creator |
--   not_on_chain | not_open | already_member | league_full | not_member |
--   already_claimed | invalid_tx | invalid_state | paid_league

-- ============================================= build-time policy audit
-- Phase 1/2/2.1 learning (verbatim): before adding SECURITY DEFINER write paths
-- to an existing table, assert no bypassing INSERT/UPDATE/DELETE policy remains.
-- league_members must have NO write policy (all writes via the RPCs below); a
-- lingering one would let a client fake a paid membership past the chain gate.
do $$
declare
  v_bad integer;
begin
  select count(*) into v_bad
  from pg_policies
  where schemaname = 'public'
    and tablename = 'league_members'
    and cmd in ('INSERT', 'UPDATE', 'DELETE');
  if v_bad > 0 then
    raise exception
      'league_members has % write policy/policies — paid-join gate can be bypassed', v_bad;
  end if;
end;
$$;

-- ================================================ columns: chain bookkeeping
alter table public.leagues
  -- Unix-deadline mirror for the join window (informational; the chain enforces).
  add column if not exists join_deadline timestamptz,
  -- Settlement / cancellation tx signatures for audit + the ClaimBanner.
  add column if not exists settled_tx text,
  add column if not exists cancelled_tx text;

alter table public.league_members
  -- Claim (winnings or refund) bookkeeping — set once, after chain confirmation.
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_tx text;

-- ======================================= guard: free join RPC rejects paid leagues
-- The Phase 1 join_league_by_code does an OPTIMISTIC insert — correct for FREE
-- leagues, but a paid league must go through the chain (confirm_paid_join). Re-
-- create the function with a buy-in guard so a paid league can never be joined
-- for free via the invite-code path. (Body otherwise identical to Phase 1.)
create or replace function public.join_league_by_code(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_league from public.leagues where invite_code = p_invite_code for update;
  if not found then
    raise exception 'invalid_code';
  end if;

  -- Paid leagues are joined on-chain, then recorded via confirm_paid_join.
  if v_league.buy_in_lamports > 0 then
    raise exception 'paid_league';
  end if;

  if v_league.status not in ('draft', 'open') then
    raise exception 'not_open';
  end if;

  if exists (
    select 1 from public.league_members
    where league_id = v_league.id and user_id = v_uid
  ) then
    raise exception 'already_member';
  end if;

  select count(*) into v_count from public.league_members where league_id = v_league.id;
  if v_count >= v_league.max_members then
    raise exception 'league_full';
  end if;

  insert into public.league_members (league_id, user_id) values (v_league.id, v_uid);
  return v_league.id;
end;
$$;

-- ============================================= confirm_paid_join RPC
-- Records a paid membership AFTER the on-chain buy-in tx is confirmed. The
-- caller passes the confirmed tx signature (format-validated + persisted). The
-- on-chain Member PDA remains the hard gate for claiming funds; this row mirrors
-- the membership for RLS + the leaderboard. FOR UPDATE on the league row closes
-- the member-limit TOCTOU race (Phase 1 learning).
create or replace function public.confirm_paid_join(
  p_league_id uuid,
  p_tx_signature text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- Base58 tx signature, 64..88 chars (mirrors txSignatureSchema in @prediq/shared).
  if p_tx_signature is null
     or p_tx_signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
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

  -- Idempotent: a confirmed join replayed with the same tx is a no-op.
  if exists (
    select 1 from public.league_members
    where league_id = p_league_id and user_id = v_uid
  ) then
    return p_league_id;
  end if;

  select count(*) into v_count from public.league_members where league_id = p_league_id;
  if v_count >= v_league.max_members then
    raise exception 'league_full';
  end if;

  insert into public.league_members (league_id, user_id, tx_signature)
  values (p_league_id, v_uid, p_tx_signature);

  return p_league_id;
end;
$$;

-- ============================================= record_claim RPC
-- Records that the caller has claimed their winnings OR refund, AFTER the
-- on-chain claim tx is confirmed. Set-once, idempotent on the same tx. FOR
-- UPDATE locks the member row so two concurrent confirmations can't both write.
create or replace function public.record_claim(
  p_league_id uuid,
  p_tx_signature text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_status text;
  v_member public.league_members;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_tx_signature is null
     or p_tx_signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
    raise exception 'invalid_tx';
  end if;

  select status into v_status from public.leagues where id = p_league_id;
  if v_status is null then
    raise exception 'league_not_found';
  end if;
  -- Claims only make sense once the league is settled or cancelled.
  if v_status not in ('settled', 'cancelled') then
    raise exception 'invalid_state';
  end if;

  select * into v_member from public.league_members
  where league_id = p_league_id and user_id = v_uid for update;
  if not found then
    raise exception 'not_member';
  end if;

  -- Idempotent: same tx replayed → no-op; a different tx after a claim → error.
  if v_member.claimed_at is not null then
    if v_member.claim_tx is distinct from p_tx_signature then
      raise exception 'already_claimed';
    end if;
    return;
  end if;

  update public.league_members
  set claimed_at = now(), claim_tx = p_tx_signature
  where league_id = p_league_id and user_id = v_uid;
end;
$$;

-- ======================================= update_paid_league_state RPC
-- Creator mirrors an on-chain lock/cancel into the DB status AFTER the tx is
-- confirmed. Only two creator-driven transitions are allowed here; the
-- settling→settled transition is service-role only (settle-league edge fn).
-- Allowed: open→live (lock), open|live→cancelled (cancel, records cancelled_tx).
create or replace function public.update_paid_league_state(
  p_league_id uuid,
  p_status text,
  p_tx text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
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
  if v_league.creator_id <> v_uid then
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
  else -- cancelled
    if v_league.status not in ('open', 'live') then
      raise exception 'invalid_state';
    end if;
    update public.leagues set status = 'cancelled', cancelled_tx = p_tx where id = p_league_id;
  end if;
end;
$$;

-- ======================================= extend get_league_preview (buy-in)
-- The paid join sheet needs the buy-in + on-chain address + live pool context.
-- Re-create the Phase 1 preview adding buy_in_lamports + on_chain_address; the
-- member_count already doubles as the "N Teilnehmer" pool context. Still anon-
-- readable and still resolves only draft/open leagues.
create or replace function public.get_league_preview(p_invite_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'id', l.id,
    'name', l.name,
    'description', l.description,
    'sport', l.sport,
    'season', l.season,
    'member_count', (select count(*) from public.league_members m where m.league_id = l.id),
    'max_members', l.max_members,
    'scoring_ruleset', l.scoring_ruleset,
    'status', l.status,
    'creator_username', u.username,
    'buy_in_lamports', l.buy_in_lamports,
    'on_chain_address', l.on_chain_address
  )
  from public.leagues l
  join public.users u on u.id = l.creator_id
  where l.invite_code = p_invite_code
    and l.status in ('draft', 'open');
$$;

-- ========================================================== grants
grant execute on function public.confirm_paid_join(uuid, text) to authenticated;
grant execute on function public.record_claim(uuid, text) to authenticated;
grant execute on function public.update_paid_league_state(uuid, text, text) to authenticated;
-- join_league_by_code + get_league_preview grants persist from Phase 1 (CREATE
-- OR REPLACE keeps them), re-granted here defensively.
grant execute on function public.join_league_by_code(text) to authenticated;
grant execute on function public.get_league_preview(text) to anon, authenticated;
