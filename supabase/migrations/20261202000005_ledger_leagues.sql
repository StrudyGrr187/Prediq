-- Phase 7 — Leagues paid from the ledger balance (docs/HYBRID-WALLET.md §5).
--
--   custody 'none'    free league (buy-in 0)
--   custody 'ledger'  buy-in moves user_cash → league_pool instantly, payouts
--                     and refunds are ledger postings. Default for paid leagues.
--   custody 'onchain' legacy Anchor escrow; kept isolated, no new leagues.
--
-- A ledger league covers a matchday RANGE. Tips, scoring and settlement only
-- count fixtures inside it. Lifecycle:
--   open ──first kickoff in range (job) or creator start──▶ live ──all fixtures
--   final + fresh scores──▶ settled          open ──creator / too few members──▶ cancelled
-- Settlement order = the leaderboard's compareForRank (packages/shared/src/scoring.ts):
--   points, exact, goal diff, tendency, tips placed (desc), user id (asc, "C").
-- Payout_i = floor(pool × split_i / 10000), rounding dust to position 1 — the
-- same formula as computePayouts.

-- ============================================================ columns
alter table public.leagues
  add column if not exists custody text not null default 'none'
    check (custody in ('none', 'ledger', 'onchain')),
  add column if not exists asset text references public.assets (code),
  add column if not exists matchday_from integer check (matchday_from is null or matchday_from >= 1),
  add column if not exists matchday_to integer,
  add column if not exists locked_at timestamptz,
  add column if not exists scored_at timestamptz,
  add column if not exists settled_at timestamptz;

update public.leagues set custody = 'onchain' where buy_in_lamports > 0 and custody = 'none';

alter table public.leagues
  add constraint leagues_custody_buy_in check ((buy_in_lamports = 0) = (custody = 'none')),
  add constraint leagues_ledger_asset check (custody <> 'ledger' or asset is not null),
  add constraint leagues_ledger_range check (
    custody <> 'ledger' or (matchday_from is not null and matchday_to is not null)
  ),
  add constraint leagues_range_order check (
    (matchday_from is null) = (matchday_to is null)
    and (matchday_to is null or matchday_to >= matchday_from)
  );

alter table public.league_members
  add column if not exists buy_in_tx bigint references public.ledger_transactions (id);

-- Legacy inserts (on-chain path) keep working: a paid row without custody is
-- on-chain and is forced to an unlinked draft as before.
create or replace function public.enforce_paid_league_draft()
returns trigger
language plpgsql
as $$
begin
  if new.buy_in_lamports > 0 and new.custody = 'none' then
    new.custody := 'onchain';
  end if;
  if new.custody = 'onchain' then
    new.status := 'draft';
    new.on_chain_address := null;
  end if;
  return new;
end;
$$;

-- ============================================================ payouts snapshot
create table public.league_payouts (
  league_id uuid not null references public.leagues (id) on delete restrict,
  user_id uuid not null references public.users (id) on delete restrict,
  position integer not null check (position >= 1),
  rank integer,
  points integer not null,
  amount bigint not null check (amount > 0),
  asset text not null references public.assets (code),
  transaction_id bigint not null references public.ledger_transactions (id),
  created_at timestamptz not null default now(),
  primary key (league_id, user_id),
  unique (league_id, position)
);

alter table public.league_payouts enable row level security;
create policy league_payouts_select on public.league_payouts
  for select using (
    public.is_league_member(league_id)
    or exists (select 1 from public.leagues l where l.id = league_id and l.is_public)
  );
revoke all on public.league_payouts from anon, authenticated;
grant select on public.league_payouts to anon, authenticated;
grant all on public.league_payouts to service_role;

-- ============================================================ helpers
create or replace function public.league_fixture_in_range(p_league public.leagues, p_fixture public.fixtures)
returns boolean
language sql
immutable
as $$
  select p_fixture.competition_id = p_league.competition_id
     and p_fixture.season is not distinct from p_league.season
     and (p_league.matchday_from is null
          or p_fixture.matchday between p_league.matchday_from and p_league.matchday_to);
$$;

-- First kickoff inside the league's range (the automatic lock time).
create or replace function public.league_lock_at(p_league_id uuid)
returns timestamptz
language sql
security definer
set search_path = public
stable
as $$
  select min(f.kickoff_at)
  from public.leagues l
  join public.fixtures f on public.league_fixture_in_range(l, f)
  where l.id = p_league_id;
$$;

create or replace function public.league_range_started(p_league_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1
    from public.leagues l
    join public.fixtures f on public.league_fixture_in_range(l, f)
    where l.id = p_league_id and (f.locked_at is not null or f.kickoff_at <= now())
  );
$$;

-- Moves one member's buy-in from their balance into the league pool and
-- records the membership. Caller holds the league row FOR UPDATE.
create or replace function public.league_buy_in(p_league public.leagues, p_user_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
  v_tx bigint;
begin
  if exists (select 1 from public.users where id = p_user_id and frozen_at is not null) then
    raise exception 'account_frozen';
  end if;
  -- A re-join after a refund is a NEW buy-in, so the key carries a counter.
  select count(*) + 1 into v_n from public.ledger_transactions
  where operation = 'buy_in' and league_id = p_league.id and user_id = p_user_id;

  v_tx := public.ledger_transfer(
    'buy_in',
    'buy_in:' || p_league.id || ':' || p_user_id || ':' || v_n,
    public.ledger_account('user_cash', p_league.asset, p_user_id),
    public.ledger_account('league_pool', p_league.asset, null, p_league.id),
    p_league.buy_in_lamports,
    jsonb_build_object('league_name', p_league.name),
    p_user_id, p_user_id, p_league.id
  );
  insert into public.league_members (league_id, user_id, buy_in_tx)
  values (p_league.id, p_user_id, v_tx);
  return v_tx;
end;
$$;

-- Pays one member's buy-in back (idempotent per buy-in transaction).
create or replace function public.league_refund_member(p_league_id uuid, p_user_id uuid, p_reason text)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_buy_in_tx bigint;
  v_amount bigint;
  v_asset text;
begin
  select buy_in_tx into v_buy_in_tx from public.league_members
  where league_id = p_league_id and user_id = p_user_id;
  if v_buy_in_tx is null then
    return null;
  end if;
  select e.amount, e.asset into v_amount, v_asset
  from public.ledger_entries e
  join public.ledger_accounts a on a.id = e.account_id
  where e.transaction_id = v_buy_in_tx and a.kind = 'league_pool';
  if v_amount is null or v_amount <= 0 then
    raise exception 'refund_source_missing';
  end if;
  return public.ledger_transfer(
    'refund',
    'refund:' || v_buy_in_tx,
    public.ledger_account('league_pool', v_asset, null, p_league_id),
    public.ledger_account('user_cash', v_asset, p_user_id),
    v_amount,
    jsonb_build_object('reason', p_reason, 'buy_in_tx', v_buy_in_tx),
    null, p_user_id, p_league_id
  );
end;
$$;

-- Refunds everybody and cancels. Caller holds the league row FOR UPDATE.
create or replace function public.league_cancel_internal(p_league_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member record;
  v_count integer := 0;
begin
  for v_member in
    select user_id from public.league_members where league_id = p_league_id order by user_id
  loop
    if public.league_refund_member(p_league_id, v_member.user_id, p_reason) is not null then
      v_count := v_count + 1;
    end if;
  end loop;
  update public.leagues set status = 'cancelled' where id = p_league_id;
  return v_count;
end;
$$;

-- open → live. Too few members for the payout tiers: refund + cancel instead
-- (p_auto) or refuse (creator start).
create or replace function public.league_lock_internal(p_league_id uuid, p_auto boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
  v_members integer;
begin
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.custody <> 'ledger' then
    raise exception 'not_ledger_league';
  end if;
  if v_league.status <> 'open' then
    raise exception 'invalid_state';
  end if;
  select count(*) into v_members from public.league_members where league_id = p_league_id;
  if v_members < greatest(jsonb_array_length(v_league.payout_splits), 2) then
    if p_auto then
      perform public.league_cancel_internal(p_league_id, 'not_enough_members');
      return 'cancelled';
    end if;
    raise exception 'not_enough_members';
  end if;
  update public.leagues set status = 'live', locked_at = now() where id = p_league_id;
  return 'live';
end;
$$;

-- ============================================================ create
create or replace function public.create_league(
  p_name text,
  p_description text default null,
  p_competition_id integer default null,
  p_max_members integer default 50,
  p_scoring_ruleset jsonb default null,
  p_buy_in bigint default 0,
  p_matchday_from integer default null,
  p_matchday_to integer default null,
  p_is_public boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
  v_season text;
  v_ruleset jsonb := coalesce(p_scoring_ruleset, '{}'::jsonb);
  v_rules jsonb := '{}'::jsonb;
  v_key text;
  v_val jsonb;
  v_splits jsonb := '[5000, 3000, 2000]'::jsonb;
  v_buy_in bigint := coalesce(p_buy_in, 0);
  v_custody text := 'none';
  v_asset text;
  v_league public.leagues;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if exists (select 1 from public.users where id = v_uid and frozen_at is not null) then
    raise exception 'account_frozen';
  end if;
  if char_length(v_name) < 3 or char_length(v_name) > 64 then
    raise exception 'invalid_name';
  end if;
  if v_description is not null and char_length(v_description) > 500 then
    raise exception 'invalid_description';
  end if;
  if p_max_members is null or p_max_members < 2 or p_max_members > 500 then
    raise exception 'invalid_max_members';
  end if;

  -- Ruleset: exactly exact/goal_diff/tendency, integers 0..20 (scoringRulesetSchema).
  if jsonb_typeof(v_ruleset) <> 'object' then
    raise exception 'invalid_ruleset';
  end if;
  foreach v_key in array array['exact', 'goal_diff', 'tendency'] loop
    v_val := coalesce(
      v_ruleset -> v_key,
      case v_key when 'exact' then '4' when 'goal_diff' then '3' else '2' end::jsonb
    );
    if jsonb_typeof(v_val) <> 'number'
       or (v_val #>> '{}')::numeric <> floor((v_val #>> '{}')::numeric)
       or (v_val #>> '{}')::numeric not between 0 and 20 then
      raise exception 'invalid_ruleset';
    end if;
    v_rules := v_rules || jsonb_build_object(v_key, (v_val #>> '{}')::integer);
  end loop;

  if p_competition_id is not null then
    select season_api into v_season from public.competitions
    where competition_id = p_competition_id and is_active;
    if v_season is null then
      raise exception 'unknown_competition';
    end if;
  end if;

  if (p_matchday_from is null) <> (p_matchday_to is null) then
    raise exception 'invalid_range';
  end if;
  if p_matchday_from is not null then
    if p_competition_id is null or p_matchday_from < 1 or p_matchday_to < p_matchday_from
       or p_matchday_to - p_matchday_from > 50 then
      raise exception 'invalid_range';
    end if;
    if not exists (
      select 1 from public.fixtures
      where competition_id = p_competition_id and season = v_season
        and matchday between p_matchday_from and p_matchday_to
    ) then
      raise exception 'range_without_fixtures';
    end if;
  end if;

  if v_buy_in <> 0 then
    if v_buy_in < 500000 or v_buy_in > 1000000000 then
      raise exception 'invalid_buy_in';
    end if;
    if not public.cfg_bool('paid_leagues_enabled', false) then
      raise exception 'paid_disabled';
    end if;
    if p_matchday_from is null then
      raise exception 'range_required';
    end if;
    if p_max_members < jsonb_array_length(v_splits) then
      raise exception 'invalid_max_members';
    end if;
    if exists (
      select 1 from public.fixtures
      where competition_id = p_competition_id and season = v_season
        and matchday between p_matchday_from and p_matchday_to
        and (locked_at is not null or kickoff_at <= now() + interval '2 minutes')
    ) then
      raise exception 'range_started';
    end if;
    v_custody := 'ledger';
    v_asset := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
  end if;

  insert into public.leagues (
    creator_id, name, description, competition_id, season, max_members, scoring_ruleset,
    payout_splits, buy_in_lamports, custody, asset, matchday_from, matchday_to, status, is_public
  ) values (
    v_uid, v_name, v_description, p_competition_id, v_season, p_max_members, v_rules,
    v_splits, v_buy_in, v_custody, v_asset, p_matchday_from, p_matchday_to, 'open',
    coalesce(p_is_public, false)
  )
  returning * into v_league;

  -- Free: the creator was added by the leagues_add_creator_member trigger.
  -- Paid: the creator pays like everybody else, atomically with the creation.
  if v_custody = 'ledger' then
    perform public.league_buy_in(v_league, v_uid);
  end if;

  return jsonb_build_object('id', v_league.id, 'invite_code', v_league.invite_code);
end;
$$;

-- ============================================================ join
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

  -- FOR UPDATE serialises concurrent joins (member limit TOCTOU, Phase 1).
  select * into v_league from public.leagues where invite_code = p_invite_code for update;
  if not found then
    raise exception 'invalid_code';
  end if;
  if v_league.custody = 'onchain' then
    raise exception 'paid_league';
  end if;
  if v_league.status not in ('draft', 'open') then
    raise exception 'not_open';
  end if;
  if exists (
    select 1 from public.league_members where league_id = v_league.id and user_id = v_uid
  ) then
    raise exception 'already_member';
  end if;
  select count(*) into v_count from public.league_members where league_id = v_league.id;
  if v_count >= v_league.max_members then
    raise exception 'league_full';
  end if;

  if v_league.custody = 'ledger' then
    if v_league.status <> 'open' or public.league_range_started(v_league.id) then
      raise exception 'not_open';
    end if;
    perform public.league_buy_in(v_league, v_uid);
  else
    insert into public.league_members (league_id, user_id) values (v_league.id, v_uid);
  end if;
  return v_league.id;
end;
$$;

-- ============================================================ creator actions
create or replace function public.remove_member(p_league_id uuid, p_user_id uuid)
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
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'invalid_code';
  end if;
  if v_league.creator_id <> v_uid then
    raise exception 'not_creator';
  end if;
  if p_user_id = v_league.creator_id then
    raise exception 'cannot_remove_creator';
  end if;
  if v_league.custody = 'ledger' then
    if v_league.status <> 'open' then
      raise exception 'league_locked';
    end if;
    perform public.league_refund_member(p_league_id, p_user_id, 'removed_by_creator');
  end if;
  delete from public.league_members where league_id = p_league_id and user_id = p_user_id;
end;
$$;

create or replace function public.start_league(p_league_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_creator uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select creator_id into v_creator from public.leagues where id = p_league_id;
  if v_creator is null then
    raise exception 'league_not_found';
  end if;
  if v_creator <> auth.uid() then
    raise exception 'not_creator';
  end if;
  return public.league_lock_internal(p_league_id, false);
end;
$$;

-- Creator cancel: only before the league is locked (no rage-cancel when losing).
create or replace function public.cancel_league(p_league_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.creator_id <> auth.uid() then
    raise exception 'not_creator';
  end if;
  if v_league.custody = 'onchain' then
    raise exception 'onchain_league';
  end if;
  if v_league.status not in ('draft', 'open') then
    raise exception 'invalid_state';
  end if;
  return public.league_cancel_internal(p_league_id, 'cancelled_by_creator');
end;
$$;

-- ============================================================ settlement
create or replace function public.settle_league_ledger(p_league_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
  v_pool_account bigint;
  v_pool bigint;
  v_splits integer[];
  v_winner record;
  v_amounts bigint[] := '{}';
  v_users uuid[] := '{}';
  v_points integer[] := '{}';
  v_ranks integer[] := '{}';
  v_distributed bigint := 0;
  v_entries jsonb;
  v_tx bigint;
  v_i integer;
  v_last_change timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('prediq.settle'), hashtext(p_league_id::text));

  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.custody <> 'ledger' then
    raise exception 'not_ledger_league';
  end if;
  if v_league.status = 'settled' then
    return jsonb_build_object('status', 'settled', 'already', true);
  end if;
  if v_league.status <> 'live' then
    raise exception 'invalid_state';
  end if;

  if not exists (
    select 1 from public.fixtures f where public.league_fixture_in_range(v_league, f)
  ) then
    raise exception 'no_fixtures';
  end if;
  if exists (
    select 1 from public.fixtures f
    where public.league_fixture_in_range(v_league, f) and f.status not in ('finished', 'cancelled')
  ) then
    raise exception 'fixtures_pending';
  end if;
  -- Every match called off: there is nothing to rank (all 0 points, the
  -- tie-break would hand out the pool by tip count). Refund instead.
  if not exists (
    select 1 from public.fixtures f
    where public.league_fixture_in_range(v_league, f) and f.status = 'finished'
  ) then
    perform public.league_cancel_internal(p_league_id, 'no_matches_played');
    return jsonb_build_object('status', 'cancelled', 'reason', 'no_matches_played');
  end if;
  -- Scores must come from a scoring run that STARTED after the last result
  -- change in the range (score-leagues stamps scored_at with its start time;
  -- the 5 s margin covers a result write still in flight when the run began).
  select max(f.updated_at) into v_last_change
  from public.fixtures f where public.league_fixture_in_range(v_league, f);
  if v_league.scored_at is null or v_league.scored_at < v_last_change + interval '5 seconds' then
    raise exception 'scores_stale';
  end if;

  v_pool_account := public.ledger_account('league_pool', v_league.asset, null, p_league_id);
  select balance into v_pool from public.ledger_accounts where id = v_pool_account for update;

  select array_agg((x #>> '{}')::integer order by ord) into v_splits
  from jsonb_array_elements(v_league.payout_splits) with ordinality as t(x, ord);

  if v_pool > 0 then
    for v_winner in
      select m.user_id, coalesce(s.points, 0) as points, s.rank
      from public.league_members m
      left join public.scores s on s.league_id = m.league_id and s.user_id = m.user_id
      where m.league_id = p_league_id
      order by coalesce(s.points, 0) desc,
               coalesce(s.exact_hits, 0) desc,
               coalesce(s.goal_diff_hits, 0) desc,
               coalesce(s.tendency_hits, 0) desc,
               coalesce(s.predicted_count, 0) desc,
               m.user_id::text collate "C" asc
      limit array_length(v_splits, 1)
    loop
      v_i := coalesce(array_length(v_users, 1), 0) + 1;
      v_users := v_users || v_winner.user_id;
      v_points := v_points || v_winner.points;
      v_ranks := v_ranks || v_winner.rank;
      v_amounts := v_amounts || ((v_pool * v_splits[v_i]) / 10000);
      v_distributed := v_distributed + (v_pool * v_splits[v_i]) / 10000;
    end loop;

    if coalesce(array_length(v_users, 1), 0) = 0 then
      raise exception 'no_members';
    end if;
    -- Rounding dust (and tiers without a member) go to position 1.
    v_amounts[1] := v_amounts[1] + (v_pool - v_distributed);

    v_entries := jsonb_build_array(jsonb_build_object('account_id', v_pool_account, 'amount', -v_pool));
    for v_i in 1..array_length(v_users, 1) loop
      if v_amounts[v_i] > 0 then
        v_entries := v_entries || jsonb_build_array(jsonb_build_object(
          'account_id', public.ledger_account('user_cash', v_league.asset, v_users[v_i]),
          'amount', v_amounts[v_i]
        ));
      end if;
    end loop;

    v_tx := public.ledger_post(
      'payout', 'payout:' || p_league_id, v_entries,
      jsonb_build_object('league_name', v_league.name, 'pool', v_pool),
      null, null, p_league_id
    );

    for v_i in 1..array_length(v_users, 1) loop
      if v_amounts[v_i] > 0 then
        insert into public.league_payouts (league_id, user_id, position, rank, points, amount, asset, transaction_id)
        values (p_league_id, v_users[v_i], v_i, v_ranks[v_i], v_points[v_i], v_amounts[v_i], v_league.asset, v_tx)
        on conflict (league_id, user_id) do nothing;
      end if;
    end loop;
  end if;

  update public.leagues set status = 'settled', settled_at = now() where id = p_league_id;

  return jsonb_build_object(
    'status', 'settled', 'pool', v_pool, 'transaction_id', v_tx,
    'winners', coalesce(array_length(v_users, 1), 0)
  );
end;
$$;

-- Scheduler entry point: lock due leagues, then settle finished ones. Each
-- league runs in its own subtransaction, so one failure never blocks the rest.
create or replace function public.run_league_lifecycle()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_locked integer := 0;
  v_cancelled integer := 0;
  v_settled integer := 0;
  v_waiting integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_result text;
begin
  for v_id in
    select l.id from public.leagues l
    where l.custody = 'ledger' and l.status = 'open' and public.league_range_started(l.id)
    order by l.id
  loop
    begin
      v_result := public.league_lock_internal(v_id, true);
      if v_result = 'cancelled' then v_cancelled := v_cancelled + 1; else v_locked := v_locked + 1; end if;
    exception when others then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object('league_id', v_id, 'step', 'lock', 'error', sqlerrm));
    end;
  end loop;

  for v_id in
    select l.id from public.leagues l
    where l.custody = 'ledger' and l.status = 'live'
      and not exists (
        select 1 from public.fixtures f
        where public.league_fixture_in_range(l, f) and f.status not in ('finished', 'cancelled')
      )
    order by l.id
  loop
    begin
      -- 'cancelled' = every match was called off and the pool was refunded.
      if public.settle_league_ledger(v_id) ->> 'status' = 'cancelled' then
        v_cancelled := v_cancelled + 1;
      else
        v_settled := v_settled + 1;
      end if;
    exception when others then
      if sqlerrm in ('scores_stale', 'fixtures_pending') then
        v_waiting := v_waiting + 1;
      else
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('league_id', v_id, 'step', 'settle', 'error', sqlerrm));
      end if;
    end;
  end loop;

  return jsonb_build_object(
    'locked', v_locked, 'cancelled', v_cancelled, 'settled', v_settled,
    'waiting_for_scores', v_waiting, 'errors', v_errors
  );
end;
$$;

-- ============================================================ tips
create or replace function public.upsert_prediction(
  p_league_id uuid,
  p_fixture_id bigint,
  p_home integer,
  p_away integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
  v_fixture public.fixtures;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if p_home is null or p_home < 0 or p_home > 99
     or p_away is null or p_away < 0 or p_away > 99 then
    raise exception 'invalid_score';
  end if;
  if not exists (
    select 1 from public.league_members where league_id = p_league_id and user_id = v_uid
  ) then
    raise exception 'not_member';
  end if;

  -- FOR SHARE serialises against set_league_competition (rebind TOCTOU).
  select * into v_league from public.leagues where id = p_league_id for share;
  if v_league.competition_id is null or v_league.season is null then
    raise exception 'league_not_bound';
  end if;
  if v_league.status in ('settled', 'cancelled') then
    raise exception 'league_closed';
  end if;

  select * into v_fixture from public.fixtures where external_id = p_fixture_id;
  if not found or not public.league_fixture_in_range(v_league, v_fixture) then
    raise exception 'fixture_not_in_league';
  end if;
  -- Locked once kicked off — never re-opened, even if the fixture moves.
  if v_fixture.locked_at is not null or v_fixture.status <> 'scheduled'
     or v_fixture.kickoff_at <= now() then
    raise exception 'locked';
  end if;

  insert into public.predictions (user_id, league_id, fixture_id, predicted_home, predicted_away)
  values (v_uid, p_league_id, p_fixture_id, p_home, p_away)
  on conflict (user_id, league_id, fixture_id) do update
    set predicted_home = excluded.predicted_home,
        predicted_away = excluded.predicted_away,
        updated_at = now()
  where predictions.locked_at is null;
end;
$$;

-- A ledger league's competition is fixed at creation (its range and money
-- depend on it). Free/legacy leagues keep the Phase 2 rebind rules.
create or replace function public.set_league_competition(
  p_league_id uuid,
  p_competition_id integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
  v_season text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.creator_id <> v_uid then
    raise exception 'not_creator';
  end if;
  select season_api into v_season from public.competitions
  where competition_id = p_competition_id and is_active;
  if v_season is null then
    raise exception 'unknown_competition';
  end if;
  if v_league.competition_id is not null and v_league.competition_id <> p_competition_id then
    if v_league.custody = 'ledger' or v_league.matchday_from is not null then
      raise exception 'binding_fixed';
    end if;
    if exists (select 1 from public.predictions where league_id = p_league_id) then
      raise exception 'has_predictions';
    end if;
  end if;
  update public.leagues set competition_id = p_competition_id, season = v_season
  where id = p_league_id;
  return jsonb_build_object('competition_id', p_competition_id, 'season', v_season);
end;
$$;

-- ============================================================ reads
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
    'on_chain_address', l.on_chain_address,
    'custody', l.custody,
    'asset', l.asset,
    'competition_name', c.name,
    'matchday_from', l.matchday_from,
    'matchday_to', l.matchday_to,
    'lock_at', public.league_lock_at(l.id),
    'join_open', l.status = 'open' and not public.league_range_started(l.id),
    'pool', case when l.custody = 'ledger' then coalesce((
      select a.balance from public.ledger_accounts a
      where a.kind = 'league_pool' and a.league_id = l.id and a.asset = l.asset
    ), 0) end
  )
  from public.leagues l
  join public.users u on u.id = l.creator_id
  left join public.competitions c on c.competition_id = l.competition_id
  where l.invite_code = p_invite_code
    and l.status in ('draft', 'open');
$$;

-- Money view of one league for its detail page (members, creator, public).
create or replace function public.get_league_money(p_league_id uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'custody', l.custody,
    'asset', l.asset,
    'buy_in', l.buy_in_lamports,
    'status', l.status,
    'pool', coalesce((
      select a.balance from public.ledger_accounts a
      where a.kind = 'league_pool' and a.league_id = l.id and a.asset = l.asset
    ), 0),
    'member_count', (select count(*) from public.league_members m where m.league_id = l.id),
    'payout_splits', l.payout_splits,
    'matchday_from', l.matchday_from,
    'matchday_to', l.matchday_to,
    'lock_at', public.league_lock_at(l.id),
    'locked_at', l.locked_at,
    'settled_at', l.settled_at,
    'scored_at', l.scored_at,
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'position', p.position, 'user_id', p.user_id, 'username', u.username,
        'amount', p.amount, 'points', p.points
      ) order by p.position)
      from public.league_payouts p join public.users u on u.id = p.user_id
      where p.league_id = l.id
    ), '[]'::jsonb),
    'refunded', exists (
      select 1 from public.ledger_transactions t
      where t.league_id = l.id and t.operation = 'refund' and t.user_id = auth.uid()
    )
  )
  from public.leagues l
  where l.id = p_league_id
    and (l.is_public or l.creator_id = auth.uid() or public.is_league_member(l.id));
$$;

-- Matchdays of a catalog competition, for the wizard's range picker.
create or replace function public.get_competition_matchdays(p_competition_id integer)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.matchday), '[]'::jsonb)
  from (
    select f.matchday,
           min(f.kickoff_at) as first_kickoff,
           max(f.kickoff_at) as last_kickoff,
           count(*)::integer as fixtures,
           bool_or(f.locked_at is not null or f.kickoff_at <= now()) as started,
           bool_and(f.status in ('finished', 'cancelled')) as finished
    from public.fixtures f
    join public.competitions c
      on c.competition_id = f.competition_id and c.season_api = f.season and c.is_active
    where f.competition_id = p_competition_id and f.matchday is not null
    group by f.matchday
  ) t;
$$;

-- ============================================================ grants
revoke execute on function public.enforce_paid_league_draft() from public, anon, authenticated;
revoke execute on function public.league_fixture_in_range(public.leagues, public.fixtures) from public, anon, authenticated;
revoke execute on function public.league_lock_at(uuid) from public, anon, authenticated;
revoke execute on function public.league_range_started(uuid) from public, anon, authenticated;
revoke execute on function public.league_buy_in(public.leagues, uuid) from public, anon, authenticated;
revoke execute on function public.league_refund_member(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.league_cancel_internal(uuid, text) from public, anon, authenticated;
revoke execute on function public.league_lock_internal(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.settle_league_ledger(uuid) from public, anon, authenticated;
revoke execute on function public.run_league_lifecycle() from public, anon, authenticated;
revoke execute on function public.create_league(text, text, integer, integer, jsonb, bigint, integer, integer, boolean) from public, anon;
revoke execute on function public.start_league(uuid) from public, anon;
revoke execute on function public.cancel_league(uuid) from public, anon;
revoke execute on function public.get_league_money(uuid) from public;
revoke execute on function public.get_competition_matchdays(integer) from public;
-- Recreated with CREATE OR REPLACE: grants persist, restated for clarity.
revoke execute on function public.join_league_by_code(text) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.upsert_prediction(uuid, bigint, integer, integer) from public, anon;
revoke execute on function public.set_league_competition(uuid, integer) from public, anon;
revoke execute on function public.get_league_preview(text) from public;

grant execute on function public.create_league(text, text, integer, integer, jsonb, bigint, integer, integer, boolean) to authenticated;
grant execute on function public.start_league(uuid) to authenticated;
grant execute on function public.cancel_league(uuid) to authenticated;
grant execute on function public.join_league_by_code(text) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.upsert_prediction(uuid, bigint, integer, integer) to authenticated;
grant execute on function public.set_league_competition(uuid, integer) to authenticated;
grant execute on function public.get_league_preview(text) to anon, authenticated;
grant execute on function public.get_league_money(uuid) to anon, authenticated;
grant execute on function public.get_competition_matchdays(integer) to anon, authenticated;
grant execute on all functions in schema public to service_role;
