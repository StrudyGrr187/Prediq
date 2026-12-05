-- Phase 7 — Off-chain ledger (double entry, append-only). docs/HYBRID-WALLET.md §2.
--
-- Sign convention (per asset, every transaction sums to 0):
--   user_cash            ≥ 0  what we owe a user (spendable balance)
--   league_pool          ≥ 0  buy-ins escrowed for one league
--   withdrawals_pending  ≥ 0  held for withdrawals in flight (one row per hold
--                              in public.withdrawals is the hold reference)
--   treasury             ≤ 0  counter-account of funds held ON-CHAIN by the
--                              treasury wallet (deposits −, withdrawals +)
--   faucet               ≤ 0  test money issued without on-chain backing
--   adjustments          any  admin corrections (always with a reason)
-- Entries and transactions are append-only; corrections are counter-postings.

-- ============================================================ assets
create table public.assets (
  code text primary key check (code ~ '^[A-Z0-9_]{2,16}$'),
  name text not null,
  kind text not null check (kind in ('onchain', 'virtual')),
  cluster text check (cluster in ('devnet', 'testnet', 'mainnet', 'localnet')),
  mint text check (mint is null or mint ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  decimals integer not null check (decimals between 0 and 9),
  is_test boolean not null default true,
  created_at timestamptz not null default now(),
  check (kind = 'virtual' or cluster is not null)
);

-- The mint is environment-specific; scripts/setup-testnet.mjs fills it in.
insert into public.assets (code, name, kind, cluster, mint, decimals, is_test)
values ('TUSDC', 'Test-USDC', 'onchain', 'devnet', null, 6, true)
on conflict (code) do nothing;

-- ============================================================ accounts
create table public.ledger_accounts (
  id bigint generated always as identity primary key,
  kind text not null check (
    kind in ('user_cash', 'league_pool', 'withdrawals_pending', 'treasury', 'faucet', 'adjustments')
  ),
  asset text not null references public.assets (code),
  user_id uuid references public.users (id) on delete restrict,
  league_id uuid references public.leagues (id) on delete restrict,
  balance bigint not null default 0,
  created_at timestamptz not null default now(),
  check ((kind = 'user_cash') = (user_id is not null)),
  check ((kind = 'league_pool') = (league_id is not null)),
  constraint ledger_accounts_non_negative check (
    kind in ('treasury', 'faucet', 'adjustments') or balance >= 0
  )
);
create unique index ledger_accounts_user_uq on public.ledger_accounts (asset, user_id)
  where kind = 'user_cash';
create unique index ledger_accounts_league_uq on public.ledger_accounts (asset, league_id)
  where kind = 'league_pool';
create unique index ledger_accounts_system_uq on public.ledger_accounts (kind, asset)
  where kind in ('withdrawals_pending', 'treasury', 'faucet', 'adjustments');

-- ============================================================ transactions
create table public.ledger_transactions (
  id bigint generated always as identity primary key,
  operation text not null check (
    operation in (
      'faucet', 'deposit', 'withdrawal_hold', 'withdrawal_complete', 'withdrawal_reversal',
      'buy_in', 'payout', 'refund', 'adjustment'
    )
  ),
  idempotency_key text not null unique check (char_length(idempotency_key) between 3 and 200),
  payload_hash text not null,
  actor_user_id uuid,
  user_id uuid,
  league_id uuid,
  reversal_of bigint references public.ledger_transactions (id),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index ledger_transactions_user_idx on public.ledger_transactions (user_id, created_at desc);
create index ledger_transactions_league_idx on public.ledger_transactions (league_id);

create table public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id bigint not null references public.ledger_transactions (id),
  account_id bigint not null references public.ledger_accounts (id),
  asset text not null references public.assets (code),
  amount bigint not null check (amount <> 0),
  balance_after bigint not null,
  created_at timestamptz not null default now(),
  unique (transaction_id, account_id)
);
create index ledger_entries_account_idx on public.ledger_entries (account_id, id desc);

-- Append-only: no UPDATE/DELETE on posted money, ever.
create or replace function public.ledger_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'ledger_append_only';
end;
$$;

create trigger ledger_entries_append_only
  before update or delete on public.ledger_entries
  for each row execute function public.ledger_append_only();
create trigger ledger_transactions_append_only
  before update or delete on public.ledger_transactions
  for each row execute function public.ledger_append_only();

-- ============================================================ config
create table public.app_config (
  key text primary key check (key ~ '^[a-z0-9_]{2,64}$'),
  value jsonb not null,
  is_public boolean not null default false,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.app_config (key, value, is_public, description) values
  ('network', '"devnet"', true, 'Solana-Cluster der Umgebung'),
  ('default_asset', '"TUSDC"', true, 'Währung für Guthaben und Einsätze'),
  ('paid_leagues_enabled', 'true', true, 'Ligen mit Einsatz erlaubt'),
  ('onchain_leagues_enabled', 'false', true, 'Legacy-Escrow für neue Ligen'),
  ('faucet_enabled', 'true', true, 'Test-Guthaben abholbar'),
  ('faucet_amount', '100000000', true, 'Test-Guthaben pro Abholung (Base Units)'),
  ('faucet_cooldown_minutes', '60', true, 'Wartezeit zwischen zwei Abholungen'),
  ('min_deposit', '1000000', true, 'Mindesteinzahlung (Base Units)'),
  ('min_withdrawal', '1000000', true, 'Mindestauszahlung (Base Units)'),
  ('withdrawal_daily_limit', '500000000', true, 'Auszahlungslimit pro 24 h (Base Units)'),
  ('withdrawal_auto_approve_max', '50000000', false, 'Bis zu diesem Betrag ohne Freigabe'),
  ('sim_match_minutes', '6', false, 'Dauer eines simulierten Spiels'),
  ('sim_matchday_gap_minutes', '10', false, 'Abstand zwischen simulierten Spieltagen'),
  ('sim_fixtures_per_matchday', '4', false, 'Spiele pro simuliertem Spieltag'),
  ('sim_upcoming_matchdays', '3', false, 'So viele Spieltage hält der Simulator vorrätig')
on conflict (key) do nothing;

create or replace function public.cfg(p_key text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select value from public.app_config where key = p_key;
$$;

create or replace function public.cfg_bigint(p_key text, p_default bigint)
returns bigint
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select (value #>> '{}')::bigint from public.app_config where key = p_key), p_default);
$$;

create or replace function public.cfg_bool(p_key text, p_default boolean)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select coalesce((select (value #>> '{}')::boolean from public.app_config where key = p_key), p_default);
$$;

create or replace function public.get_public_config()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
  from public.app_config where is_public;
$$;

-- ============================================================ freeze
alter table public.users add column if not exists frozen_at timestamptz;

-- ============================================================ core functions
-- Get-or-create the account for a scope. Race-safe (insert … on conflict).
create or replace function public.ledger_account(
  p_kind text,
  p_asset text,
  p_user_id uuid default null,
  p_league_id uuid default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if p_kind = 'user_cash' then
    insert into public.ledger_accounts (kind, asset, user_id) values (p_kind, p_asset, p_user_id)
    on conflict (asset, user_id) where kind = 'user_cash' do nothing;
    select id into v_id from public.ledger_accounts
    where kind = 'user_cash' and asset = p_asset and user_id = p_user_id;
  elsif p_kind = 'league_pool' then
    insert into public.ledger_accounts (kind, asset, league_id) values (p_kind, p_asset, p_league_id)
    on conflict (asset, league_id) where kind = 'league_pool' do nothing;
    select id into v_id from public.ledger_accounts
    where kind = 'league_pool' and asset = p_asset and league_id = p_league_id;
  else
    insert into public.ledger_accounts (kind, asset) values (p_kind, p_asset)
    on conflict (kind, asset) where kind in ('withdrawals_pending', 'treasury', 'faucet', 'adjustments')
    do nothing;
    select id into v_id from public.ledger_accounts where kind = p_kind and asset = p_asset;
  end if;
  if v_id is null then
    raise exception 'ledger_account_failed';
  end if;
  return v_id;
end;
$$;

-- THE only way money moves. p_entries = [{"account_id": n, "amount": n}, …].
--   * same idempotency key + same payload → returns the existing transaction
--   * same key + different payload        → idempotency_conflict
--   * every asset sums to 0, accounts locked in id order (no deadlocks)
--   * a non-negative account going below 0 → insufficient_funds
create or replace function public.ledger_post(
  p_operation text,
  p_idempotency_key text,
  p_entries jsonb,
  p_metadata jsonb default '{}'::jsonb,
  p_actor uuid default null,
  p_user_id uuid default null,
  p_league_id uuid default null,
  p_reversal_of bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_canonical jsonb;
  v_hash text;
  v_tx_id bigint;
  v_existing_hash text;
  v_entry record;
  v_balance bigint;
  v_bad integer;
begin
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) < 2 then
    raise exception 'ledger_invalid_entries';
  end if;

  -- Canonical, order-independent payload for the idempotency hash. Every
  -- business input counts (entries, scope, metadata — jsonb text is canonical),
  -- so a reused key with ANY different payload is a conflict, not a silent
  -- replay. The actor is left out: a retry may come from another worker.
  select jsonb_agg(jsonb_build_object('a', (e ->> 'account_id')::bigint, 'v', (e ->> 'amount')::bigint)
                   order by (e ->> 'account_id')::bigint)
    into v_canonical
  from jsonb_array_elements(p_entries) e;
  v_hash := encode(
    digest(
      p_operation || '|' || v_canonical::text || '|' || coalesce(p_reversal_of::text, '')
        || '|' || coalesce(p_user_id::text, '') || '|' || coalesce(p_league_id::text, '')
        || '|' || coalesce(p_metadata, '{}'::jsonb)::text,
      'sha256'
    ),
    'hex'
  );

  -- Validate amounts + one entry per account + zero sum per asset.
  select count(*) into v_bad
  from jsonb_array_elements(p_entries) e
  where (e ->> 'amount') is null or (e ->> 'amount')::bigint = 0 or (e ->> 'account_id') is null;
  if v_bad > 0 then
    raise exception 'ledger_invalid_entries';
  end if;
  if (select count(distinct (e ->> 'account_id')) from jsonb_array_elements(p_entries) e)
     <> jsonb_array_length(p_entries) then
    raise exception 'ledger_duplicate_account';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_entries) e
    join public.ledger_accounts a on a.id = (e ->> 'account_id')::bigint
    group by a.asset
    having sum((e ->> 'amount')::bigint) <> 0
  ) or (
    select count(*) from jsonb_array_elements(p_entries) e
    left join public.ledger_accounts a on a.id = (e ->> 'account_id')::bigint
    where a.id is null
  ) > 0 then
    raise exception 'ledger_unbalanced';
  end if;

  -- Claim the idempotency key first: a concurrent duplicate waits here, then
  -- sees the committed row and returns it without posting twice.
  insert into public.ledger_transactions (
    operation, idempotency_key, payload_hash, actor_user_id, user_id, league_id, reversal_of, metadata
  )
  values (
    p_operation, p_idempotency_key, v_hash, p_actor, p_user_id, p_league_id, p_reversal_of,
    coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (idempotency_key) do nothing
  returning id into v_tx_id;

  if v_tx_id is null then
    select id, payload_hash into v_tx_id, v_existing_hash
    from public.ledger_transactions where idempotency_key = p_idempotency_key;
    if v_existing_hash <> v_hash then
      raise exception 'idempotency_conflict';
    end if;
    return v_tx_id;
  end if;

  -- Lock every touched account in a stable order.
  perform 1 from public.ledger_accounts
  where id in (select (e ->> 'account_id')::bigint from jsonb_array_elements(p_entries) e)
  order by id
  for update;

  for v_entry in
    select (e ->> 'account_id')::bigint as account_id, (e ->> 'amount')::bigint as amount
    from jsonb_array_elements(p_entries) e
    order by 1
  loop
    begin
      update public.ledger_accounts
      set balance = balance + v_entry.amount
      where id = v_entry.account_id
      returning balance into v_balance;
    exception when check_violation then
      raise exception 'insufficient_funds';
    end;

    insert into public.ledger_entries (transaction_id, account_id, asset, amount, balance_after)
    select v_tx_id, v_entry.account_id, a.asset, v_entry.amount, v_balance
    from public.ledger_accounts a where a.id = v_entry.account_id;
  end loop;

  return v_tx_id;
end;
$$;

-- Two-legged convenience wrapper: move p_amount from one account to another.
create or replace function public.ledger_transfer(
  p_operation text,
  p_idempotency_key text,
  p_from bigint,
  p_to bigint,
  p_amount bigint,
  p_metadata jsonb default '{}'::jsonb,
  p_actor uuid default null,
  p_user_id uuid default null,
  p_league_id uuid default null,
  p_reversal_of bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount';
  end if;
  return public.ledger_post(
    p_operation,
    p_idempotency_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from, 'amount', -p_amount),
      jsonb_build_object('account_id', p_to, 'amount', p_amount)
    ),
    p_metadata, p_actor, p_user_id, p_league_id, p_reversal_of
  );
end;
$$;

create or replace function public.user_balance(p_user_id uuid, p_asset text)
returns bigint
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select balance from public.ledger_accounts
     where kind = 'user_cash' and asset = p_asset and user_id = p_user_id),
    0
  );
$$;

-- ============================================================ faucet
-- Test money, no on-chain backing (faucet account goes negative). One claim per
-- cooldown window, enforced by the idempotency key — concurrent clicks post once.
create or replace function public.claim_faucet()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
  v_amount bigint := public.cfg_bigint('faucet_amount', 100000000);
  v_cooldown bigint := greatest(public.cfg_bigint('faucet_cooldown_minutes', 60), 1);
  v_last timestamptz;
  v_window bigint;
  v_tx bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.cfg_bool('faucet_enabled', false) then
    raise exception 'faucet_disabled';
  end if;
  if exists (select 1 from public.users where id = v_uid and frozen_at is not null) then
    raise exception 'account_frozen';
  end if;

  select max(created_at) into v_last from public.ledger_transactions
  where operation = 'faucet' and user_id = v_uid;
  if v_last is not null and v_last > now() - make_interval(mins => v_cooldown::integer) then
    raise exception 'faucet_cooldown';
  end if;

  v_window := floor(extract(epoch from now()) / (v_cooldown * 60))::bigint;
  v_tx := public.ledger_transfer(
    'faucet',
    'faucet:' || v_uid || ':' || v_window,
    public.ledger_account('faucet', v_asset),
    public.ledger_account('user_cash', v_asset, v_uid),
    v_amount,
    jsonb_build_object('source', 'testnet_faucet'),
    v_uid, v_uid
  );

  return jsonb_build_object(
    'transaction_id', v_tx,
    'amount', v_amount,
    'balance', public.user_balance(v_uid, v_asset)
  );
end;
$$;

-- ============================================================ history
create or replace function public.get_my_ledger(p_limit integer default 50, p_before_id bigint default null)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.id desc), '[]'::jsonb)
  from (
    select e.id, e.amount, e.balance_after, e.asset, e.created_at,
           tx.operation, tx.league_id, l.name as league_name,
           tx.metadata ->> 'withdrawal_id' as withdrawal_id,
           tx.metadata ->> 'reason' as reason
    from public.ledger_entries e
    join public.ledger_accounts a on a.id = e.account_id
    join public.ledger_transactions tx on tx.id = e.transaction_id
    left join public.leagues l on l.id = tx.league_id
    where a.kind = 'user_cash' and a.user_id = auth.uid()
      and (p_before_id is null or e.id < p_before_id)
    order by e.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) t;
$$;

-- ============================================================ RLS + grants
alter table public.assets enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.app_config enable row level security;

create policy assets_select on public.assets for select using (true);

revoke all on public.assets, public.ledger_accounts, public.ledger_transactions,
  public.ledger_entries, public.app_config from anon, authenticated;
grant select on public.assets to anon, authenticated;
grant all on public.assets, public.ledger_accounts, public.ledger_transactions,
  public.ledger_entries, public.app_config to service_role;

revoke execute on function public.ledger_append_only() from public, anon, authenticated;
revoke execute on function public.cfg(text) from public, anon, authenticated;
revoke execute on function public.cfg_bigint(text, bigint) from public, anon, authenticated;
revoke execute on function public.cfg_bool(text, boolean) from public, anon, authenticated;
revoke execute on function public.ledger_account(text, text, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.ledger_post(text, text, jsonb, jsonb, uuid, uuid, uuid, bigint)
  from public, anon, authenticated;
revoke execute on function public.ledger_transfer(text, text, bigint, bigint, bigint, jsonb, uuid, uuid, uuid, bigint)
  from public, anon, authenticated;
revoke execute on function public.user_balance(uuid, text) from public, anon, authenticated;
revoke execute on function public.claim_faucet() from public, anon;
revoke execute on function public.get_my_ledger(integer, bigint) from public, anon;
revoke execute on function public.get_public_config() from public;

grant execute on function public.get_public_config() to anon, authenticated;
grant execute on function public.claim_faucet() to authenticated;
grant execute on function public.get_my_ledger(integer, bigint) to authenticated;
grant execute on all functions in schema public to service_role;
