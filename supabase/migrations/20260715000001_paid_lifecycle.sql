-- Prediq — Phase 3.1: paid-league lifecycle wiring (Devnet only).
-- Scharfschaltung des bezahlten Flows: create (co-sign) → open → join → settle.
-- Postgres FOLLOWS the chain. New pieces:
--   * add_creator_as_member: paid leagues do NOT auto-add the creator (they pay
--     into the pool like everyone else — a DB member without an on-chain Member
--     PDA would break settlement; the Fake-Member DoS class from the learnings).
--   * enforce_paid_league_draft: a paid league can ONLY be inserted as an
--     unlinked draft — the on_chain_address + open status are set solely by
--     confirm_league_created after the co-signed create tx confirms. Blocks a
--     client from faking an "open, on-chain" paid league via a direct insert.
--   * confirm_league_created: draft→open + records the escrow address.
--   * get_settlement_winners: DETERMINISTIC total order for the winner ranking
--     (points desc, wallet_address asc) — the join lives in SQL so ordering on
--     the foreign users.wallet_address column is reliable (settle-league can't
--     order on a foreign column via PostgREST). Service-role only.
--
-- Error contract (exception MESSAGE = stable machine code):
--   not_authenticated | league_not_found | not_creator | not_paid_league |
--   invalid_address | invalid_tx | invalid_state | already_created

-- ============================================= build-time policy audit
-- Phase 1/2/2.1/3 learning (verbatim): before adding SECURITY DEFINER write
-- paths, assert no bypassing write policy remains. league_members must stay
-- write-policy-free (paid-join gate); leagues must have NO open UPDATE policy
-- (all status/address transitions go through the SECURITY DEFINER RPCs) — the
-- Phase-2.1 drop of leagues_update_creator is the load-bearing precondition here.
do $$
declare
  v_members_writes integer;
  v_leagues_update integer;
begin
  select count(*) into v_members_writes
  from pg_policies
  where schemaname = 'public' and tablename = 'league_members'
    and cmd in ('INSERT', 'UPDATE', 'DELETE');
  if v_members_writes > 0 then
    raise exception
      'league_members has % write policy/policies — paid-join gate can be bypassed', v_members_writes;
  end if;

  select count(*) into v_leagues_update
  from pg_policies
  where schemaname = 'public' and tablename = 'leagues'
    and cmd in ('UPDATE', 'ALL');
  if v_leagues_update > 0 then
    raise exception
      'leagues has % UPDATE/ALL policy/policies — confirm_league_created can be bypassed via REST PATCH', v_leagues_update;
  end if;
end;
$$;

-- ================================== creator membership: free leagues only
-- Re-create the Phase 1 trigger function so paid leagues skip the auto-membership
-- (see header). Free-league behaviour is unchanged: creator is added atomically.
create or replace function public.add_creator_as_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Paid league: no optimistic membership. The creator joins + pays on-chain via
  -- the normal paid-join flow, which records their membership post-confirmation.
  if new.buy_in_lamports > 0 then
    return new;
  end if;
  insert into public.league_members (league_id, user_id)
  values (new.id, new.creator_id)
  on conflict do nothing;
  return new;
end;
$$;

-- ================================ paid leagues start as unlinked drafts
-- BEFORE INSERT guard: whatever the client sends, a paid league is forced to
-- status='draft' with on_chain_address=null. Only confirm_league_created (below)
-- may later link + open it — a client cannot insert a fake "open, on-chain" paid
-- league to sidestep the co-sign / on-chain create.
create or replace function public.enforce_paid_league_draft()
returns trigger
language plpgsql
as $$
begin
  if new.buy_in_lamports > 0 then
    new.status := 'draft';
    new.on_chain_address := null;
  end if;
  return new;
end;
$$;

drop trigger if exists leagues_paid_draft_guard on public.leagues;
create trigger leagues_paid_draft_guard
  before insert on public.leagues
  for each row execute function public.enforce_paid_league_draft();

-- ======================================= confirm_league_created RPC
-- Flips a paid draft league to 'open' and records its escrow address AFTER the
-- co-signed create tx is confirmed on-chain. Also the reconciliation target:
-- if the PDA exists on-chain but the DB never linked it (tab closed mid-flow),
-- the creator replays this to "verknüpfen". Idempotent on the same address.
-- FOR UPDATE serialises a double-confirm. The League PDA is deterministic from
-- the league id, so the address the client passes is independently verifiable;
-- settle/join derive the PDA from the id themselves and never trust this column.
create or replace function public.confirm_league_created(
  p_league_id uuid,
  p_on_chain_address text,
  p_tx_signature text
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
  if p_on_chain_address is null
     or p_on_chain_address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then
    raise exception 'invalid_address';
  end if;
  if p_tx_signature is null
     or p_tx_signature !~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$' then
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

  -- Idempotent: already linked. Same address → ensure it is open, no-op otherwise.
  if v_league.on_chain_address is not null then
    if v_league.on_chain_address is distinct from p_on_chain_address then
      raise exception 'already_created';
    end if;
    if v_league.status = 'draft' then
      update public.leagues set status = 'open' where id = p_league_id;
    end if;
    return;
  end if;

  -- Only a fresh draft may be linked + opened.
  if v_league.status <> 'draft' then
    raise exception 'invalid_state';
  end if;

  update public.leagues
  set on_chain_address = p_on_chain_address, status = 'open'
  where id = p_league_id;
end;
$$;

-- ======================================= get_settlement_winners RPC
-- The winner ranking with a TOTAL order identical to the leaderboard:
--   points desc, wallet_address asc
-- The join to users lives in SQL so the tie-break on the foreign wallet column
-- is deterministic (PostgREST cannot order on an embedded column reliably). A
-- gleichstand that spans the payout boundary is resolved by wallet_address asc —
-- reproducible across runs. Service-role only (settle-league).
create or replace function public.get_settlement_winners(
  p_league_id uuid,
  p_limit integer
)
returns table (user_id uuid, wallet_address text, points integer)
language sql
security definer
set search_path = public
stable
as $$
  select s.user_id, u.wallet_address, s.points
  from public.scores s
  join public.users u on u.id = s.user_id
  where s.league_id = p_league_id
  order by s.points desc, u.wallet_address asc
  limit greatest(p_limit, 0);
$$;

-- ========================================================== grants
grant execute on function public.confirm_league_created(uuid, text, text) to authenticated;
-- Winner ranking is service-role only — never callable by users.
grant execute on function public.get_settlement_winners(uuid, integer) to service_role;
