-- Phase 7 — Custody: on-chain deposits and withdrawals (docs/HYBRID-WALLET.md §3–4).
--
-- Edge functions own the Solana side (keys, RPC); every money/state step is a
-- service-only RPC here, so the DB is the single source of truth.
--
-- WITHDRAWAL STATE MACHINE (no-resend guarantee):
--   held ──admin──▶ approved ──mark_signed──▶ signed ──mark_submitted──▶ submitted
--     │               │  (signature + raw tx      │  (re-send ONLY the stored raw tx)
--     │               │   stored BEFORE sending)  ▼
--     ├─user/admin────┴──▶ cancelled/rejected   settle: finalized on-chain, no error
--     │                    (hold reversed)        → withdrawals_pending → treasury
--     └──────────────────────────────────────▶ failed: on-chain error, or blockhash
--                                                expired with the signature unknown
--                                                → hold reversed to the user
-- A row gets AT MOST ONE signature (unique, set once). A retry after a crash
-- polls/re-sends that signature; it never builds a second transaction.
--
-- DEPOSITS: per-user deposit address (derived key, pubkey stored only). The
-- sweep to the treasury is recorded with its signature BEFORE sending; the
-- credit is keyed 'deposit:<sweep signature>', so it can never post twice.

-- ============================================================ deposit addresses
create table public.deposit_addresses (
  user_id uuid not null references public.users (id) on delete restrict,
  asset text not null references public.assets (code),
  address text not null unique check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  token_account text not null unique check (token_account ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  derivation text not null default 'hmac-sha256:v1',
  last_scanned_at timestamptz,
  last_seen_balance bigint,
  created_at timestamptz not null default now(),
  primary key (user_id, asset)
);

-- ============================================================ deposits
create table public.deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete restrict,
  asset text not null references public.assets (code),
  deposit_address text not null references public.deposit_addresses (address),
  amount bigint not null check (amount > 0),
  status text not null default 'sweeping'
    check (status in ('sweeping', 'credited', 'failed')),
  sweep_signature text unique check (sweep_signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  sweep_raw_tx text,
  last_valid_block_height bigint,
  credit_tx bigint references public.ledger_transactions (id),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'credited' or credit_tx is not null)
);
-- One sweep in flight per address: a second scan waits for the first to resolve.
create unique index deposits_one_open_per_address on public.deposits (deposit_address)
  where status = 'sweeping';
create index deposits_user_idx on public.deposits (user_id, created_at desc);

-- ============================================================ withdrawals
create table public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete restrict,
  asset text not null references public.assets (code),
  amount bigint not null check (amount > 0),
  destination text not null check (destination ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  destination_token_account text not null check (destination_token_account ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  status text not null default 'held' check (
    status in ('held', 'approved', 'signed', 'submitted', 'settled', 'failed', 'rejected', 'cancelled')
  ),
  hold_tx bigint references public.ledger_transactions (id),
  complete_tx bigint references public.ledger_transactions (id),
  reversal_tx bigint references public.ledger_transactions (id),
  signature text unique check (signature ~ '^[1-9A-HJ-NP-Za-km-z]{64,88}$'),
  raw_tx text,
  last_valid_block_height bigint,
  approved_by uuid references public.users (id),
  approved_at timestamptz,
  signed_at timestamptz,
  submitted_at timestamptz,
  settled_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('signed', 'submitted', 'settled')) <= (signature is not null and raw_tx is not null)),
  check (status <> 'settled' or complete_tx is not null),
  check (status not in ('failed', 'rejected', 'cancelled') or reversal_tx is not null)
);
create index withdrawals_status_idx on public.withdrawals (status, created_at);
create index withdrawals_user_idx on public.withdrawals (user_id, created_at desc);

-- The signature and raw tx are written exactly once.
create or replace function public.withdrawals_signature_once()
returns trigger
language plpgsql
as $$
begin
  if old.signature is not null and new.signature is distinct from old.signature then
    raise exception 'signature_immutable';
  end if;
  if old.raw_tx is not null and new.raw_tx is distinct from old.raw_tx then
    raise exception 'signature_immutable';
  end if;
  if old.status in ('settled', 'failed', 'rejected', 'cancelled') and new.status <> old.status then
    raise exception 'withdrawal_final';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger withdrawals_signature_once
  before update on public.withdrawals
  for each row execute function public.withdrawals_signature_once();

insert into public.app_config (key, value, is_public, description) values
  ('deposits_enabled', 'true', true, 'Einzahlungen aktiv'),
  ('withdrawals_enabled', 'true', true, 'Auszahlungen aktiv'),
  ('treasury_address', 'null', true, 'Treasury-Wallet (öffentlicher Schlüssel)')
on conflict (key) do nothing;

-- ============================================================ deposits RPCs (service)
create or replace function public.register_deposit_address(
  p_user_id uuid,
  p_asset text,
  p_address text,
  p_token_account text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.deposit_addresses;
begin
  insert into public.deposit_addresses (user_id, asset, address, token_account)
  values (p_user_id, p_asset, p_address, p_token_account)
  on conflict (user_id, asset) do nothing;
  select * into v_row from public.deposit_addresses where user_id = p_user_id and asset = p_asset;
  -- Derivation is deterministic: a different address for the same user means
  -- the master secret changed — refuse rather than silently re-point deposits.
  if v_row.address <> p_address or v_row.token_account <> p_token_account then
    raise exception 'deposit_address_mismatch';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- Step 1 of a sweep: claim the address and persist the signed tx BEFORE sending.
create or replace function public.deposit_prepare_sweep(
  p_address text,
  p_amount bigint,
  p_signature text,
  p_raw_tx text,
  p_last_valid_block_height bigint
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_addr public.deposit_addresses;
  v_id uuid;
begin
  select * into v_addr from public.deposit_addresses where address = p_address for update;
  if not found then
    raise exception 'unknown_deposit_address';
  end if;
  if not public.cfg_bool('deposits_enabled', false) then
    raise exception 'deposits_disabled';
  end if;
  if p_amount < public.cfg_bigint('min_deposit', 1000000) then
    raise exception 'below_min_deposit';
  end if;
  insert into public.deposits (
    user_id, asset, deposit_address, amount, status, sweep_signature, sweep_raw_tx, last_valid_block_height
  ) values (
    v_addr.user_id, v_addr.asset, p_address, p_amount, 'sweeping', p_signature, p_raw_tx, p_last_valid_block_height
  )
  returning id into v_id;
  update public.deposit_addresses set last_scanned_at = now(), last_seen_balance = p_amount
  where address = p_address;
  return v_id;
end;
$$;

-- Step 2: the sweep is finalized without error → credit the user once.
create or replace function public.deposit_credit(p_deposit_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dep public.deposits;
  v_tx bigint;
begin
  select * into v_dep from public.deposits where id = p_deposit_id for update;
  if not found then
    raise exception 'deposit_not_found';
  end if;
  if v_dep.status = 'credited' then
    return v_dep.credit_tx;
  end if;
  if v_dep.status <> 'sweeping' or v_dep.sweep_signature is null then
    raise exception 'invalid_state';
  end if;
  v_tx := public.ledger_transfer(
    'deposit',
    'deposit:' || v_dep.sweep_signature,
    public.ledger_account('treasury', v_dep.asset),
    public.ledger_account('user_cash', v_dep.asset, v_dep.user_id),
    v_dep.amount,
    jsonb_build_object('deposit_id', v_dep.id, 'signature', v_dep.sweep_signature),
    null, v_dep.user_id
  );
  update public.deposits set status = 'credited', credit_tx = v_tx, updated_at = now()
  where id = p_deposit_id;
  return v_tx;
end;
$$;

-- The sweep failed on-chain or expired unseen: no money moved, tokens are still
-- on the deposit address and the next scan sweeps them again.
create or replace function public.deposit_fail(p_deposit_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.deposits
  set status = 'failed', error = left(coalesce(p_error, 'unknown'), 300), updated_at = now()
  where id = p_deposit_id and status = 'sweeping';
  if not found then
    raise exception 'invalid_state';
  end if;
end;
$$;

-- ============================================================ withdrawal RPCs (service)
create or replace function public.withdrawal_request(
  p_user_id uuid,
  p_amount bigint,
  p_destination text,
  p_destination_token_account text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
  v_used bigint;
  v_id uuid := gen_random_uuid();
  v_tx bigint;
  v_status text;
begin
  if not public.cfg_bool('withdrawals_enabled', false) then
    raise exception 'withdrawals_disabled';
  end if;
  -- One request at a time per user (serialises the daily-limit check).
  perform 1 from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found';
  end if;
  if exists (select 1 from public.users where id = p_user_id and frozen_at is not null) then
    raise exception 'account_frozen';
  end if;
  if p_amount is null or p_amount < public.cfg_bigint('min_withdrawal', 1000000) then
    raise exception 'below_min_withdrawal';
  end if;
  if exists (select 1 from public.deposit_addresses where address = p_destination) then
    raise exception 'invalid_destination';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.withdrawals
  where user_id = p_user_id and created_at > now() - interval '24 hours'
    and status not in ('failed', 'rejected', 'cancelled');
  if v_used + p_amount > public.cfg_bigint('withdrawal_daily_limit', 500000000) then
    raise exception 'daily_limit';
  end if;

  v_status := case when p_amount <= public.cfg_bigint('withdrawal_auto_approve_max', 0)
                   then 'approved' else 'held' end;

  insert into public.withdrawals (id, user_id, asset, amount, destination, destination_token_account, status,
                                  approved_at)
  values (v_id, p_user_id, v_asset, p_amount, p_destination, p_destination_token_account, v_status,
          case when v_status = 'approved' then now() end);

  v_tx := public.ledger_transfer(
    'withdrawal_hold',
    'withdrawal_hold:' || v_id,
    public.ledger_account('user_cash', v_asset, p_user_id),
    public.ledger_account('withdrawals_pending', v_asset),
    p_amount,
    jsonb_build_object('withdrawal_id', v_id, 'destination', p_destination),
    p_user_id, p_user_id
  );
  update public.withdrawals set hold_tx = v_tx where id = v_id;

  return jsonb_build_object('id', v_id, 'status', v_status, 'amount', p_amount);
end;
$$;

-- Reverses the hold of a withdrawal that will never be paid out.
create or replace function public.withdrawal_reverse_internal(p_id uuid, p_status text, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w public.withdrawals;
  v_tx bigint;
begin
  select * into v_w from public.withdrawals where id = p_id for update;
  v_tx := public.ledger_transfer(
    'withdrawal_reversal',
    'withdrawal_reversal:' || p_id,
    public.ledger_account('withdrawals_pending', v_w.asset),
    public.ledger_account('user_cash', v_w.asset, v_w.user_id),
    v_w.amount,
    jsonb_build_object('withdrawal_id', p_id, 'reason', p_status),
    auth.uid(), v_w.user_id, null, v_w.hold_tx
  );
  update public.withdrawals
  set status = p_status, reversal_tx = v_tx, error = left(p_error, 300)
  where id = p_id;
end;
$$;

-- Worker: rows that need work, oldest first. Concurrency safety does NOT rely
-- on this read (its lock ends with the RPC): the job lease keeps one worker
-- running, and withdrawal_mark_signed lets only one signature ever be stored.
create or replace function public.withdrawals_next_batch(p_limit integer default 5)
returns setof public.withdrawals
language sql
security definer
set search_path = public
stable
as $$
  select * from public.withdrawals
  where status in ('approved', 'signed', 'submitted')
  order by created_at
  limit least(greatest(coalesce(p_limit, 5), 1), 25);
$$;

-- Worker step: persist signature + raw tx. Only ONE caller can win this; a
-- worker sends ONLY if this call succeeded for its signature.
create or replace function public.withdrawal_mark_signed(
  p_id uuid,
  p_signature text,
  p_raw_tx text,
  p_last_valid_block_height bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.withdrawals
  set status = 'signed', signature = p_signature, raw_tx = p_raw_tx,
      last_valid_block_height = p_last_valid_block_height, signed_at = now()
  where id = p_id and status = 'approved' and signature is null;
  if not found then
    raise exception 'invalid_state';
  end if;
end;
$$;

create or replace function public.withdrawal_mark_submitted(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.withdrawals set status = 'submitted', submitted_at = coalesce(submitted_at, now())
  where id = p_id and status in ('signed', 'submitted');
  if not found then
    raise exception 'invalid_state';
  end if;
end;
$$;

-- Finalized on-chain without error → book the payout and close the row.
create or replace function public.withdrawal_settle(p_id uuid)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w public.withdrawals;
  v_tx bigint;
begin
  select * into v_w from public.withdrawals where id = p_id for update;
  if not found then
    raise exception 'withdrawal_not_found';
  end if;
  if v_w.status = 'settled' then
    return v_w.complete_tx;
  end if;
  if v_w.status not in ('signed', 'submitted') then
    raise exception 'invalid_state';
  end if;
  v_tx := public.ledger_transfer(
    'withdrawal_complete',
    'withdrawal_complete:' || p_id,
    public.ledger_account('withdrawals_pending', v_w.asset),
    public.ledger_account('treasury', v_w.asset),
    v_w.amount,
    jsonb_build_object('withdrawal_id', p_id, 'signature', v_w.signature),
    null, v_w.user_id
  );
  update public.withdrawals set status = 'settled', complete_tx = v_tx, settled_at = now()
  where id = p_id;
  return v_tx;
end;
$$;

-- On-chain error, or blockhash expired with the signature unknown (proved by
-- the worker at 'finalized' commitment). No funds left the treasury.
create or replace function public.withdrawal_fail(p_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select status into v_status from public.withdrawals where id = p_id for update;
  if v_status not in ('signed', 'submitted') then
    raise exception 'invalid_state';
  end if;
  perform public.withdrawal_reverse_internal(p_id, 'failed', coalesce(p_error, 'unknown'));
end;
$$;

-- ============================================================ user RPCs
create or replace function public.cancel_my_withdrawal(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w public.withdrawals;
begin
  select * into v_w from public.withdrawals where id = p_id for update;
  if not found or v_w.user_id is distinct from auth.uid() then
    raise exception 'withdrawal_not_found';
  end if;
  if v_w.status not in ('held', 'approved') then
    raise exception 'invalid_state';
  end if;
  perform public.withdrawal_reverse_internal(p_id, 'cancelled', 'cancelled_by_user');
end;
$$;

-- Everything the wallet page ("Kasse") needs in one round trip.
create or replace function public.get_my_wallet()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
  v_cooldown bigint := greatest(public.cfg_bigint('faucet_cooldown_minutes', 60), 1);
  v_last_faucet timestamptz;
  v_used bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select max(created_at) into v_last_faucet from public.ledger_transactions
  where operation = 'faucet' and user_id = v_uid;
  select coalesce(sum(amount), 0) into v_used from public.withdrawals
  where user_id = v_uid and created_at > now() - interval '24 hours'
    and status not in ('failed', 'rejected', 'cancelled');

  return jsonb_build_object(
    'asset', (select to_jsonb(a) - 'created_at' from public.assets a where a.code = v_asset),
    'balance', public.user_balance(v_uid, v_asset),
    'pending_withdrawals', coalesce((
      select sum(amount) from public.withdrawals
      where user_id = v_uid and status in ('held', 'approved', 'signed', 'submitted')
    ), 0),
    'in_leagues', coalesce((
      select sum(l.buy_in_lamports) from public.league_members m
      join public.leagues l on l.id = m.league_id
      where m.user_id = v_uid and l.custody = 'ledger' and l.status in ('open', 'live')
        and m.buy_in_tx is not null
    ), 0),
    'frozen', exists (select 1 from public.users where id = v_uid and frozen_at is not null),
    'deposit_address', (
      select jsonb_build_object('address', d.address, 'token_account', d.token_account,
                                'last_scanned_at', d.last_scanned_at)
      from public.deposit_addresses d where d.user_id = v_uid and d.asset = v_asset
    ),
    'faucet', jsonb_build_object(
      'enabled', public.cfg_bool('faucet_enabled', false),
      'amount', public.cfg_bigint('faucet_amount', 0),
      'next_claim_at', case when v_last_faucet is null then null
                            else v_last_faucet + make_interval(mins => v_cooldown::integer) end
    ),
    'limits', jsonb_build_object(
      'min_deposit', public.cfg_bigint('min_deposit', 1000000),
      'min_withdrawal', public.cfg_bigint('min_withdrawal', 1000000),
      'daily_limit', public.cfg_bigint('withdrawal_daily_limit', 0),
      'daily_remaining', greatest(public.cfg_bigint('withdrawal_daily_limit', 0) - v_used, 0)
    ),
    'deposits', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'amount', d.amount, 'status', d.status,
               'signature', d.sweep_signature, 'created_at', d.created_at) order by d.created_at desc)
      from (select * from public.deposits where user_id = v_uid order by created_at desc limit 20) d
    ), '[]'::jsonb),
    'withdrawals', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'amount', w.amount, 'status', w.status,
               'destination', w.destination, 'signature', w.signature,
               'created_at', w.created_at, 'settled_at', w.settled_at) order by w.created_at desc)
      from (select * from public.withdrawals where user_id = v_uid order by created_at desc limit 20) w
    ), '[]'::jsonb)
  );
end;
$$;

-- ============================================================ RLS + grants
alter table public.deposit_addresses enable row level security;
alter table public.deposits enable row level security;
alter table public.withdrawals enable row level security;
revoke all on public.deposit_addresses, public.deposits, public.withdrawals from anon, authenticated;
grant all on public.deposit_addresses, public.deposits, public.withdrawals to service_role;

revoke execute on function public.withdrawals_signature_once() from public, anon, authenticated;
revoke execute on function public.register_deposit_address(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.deposit_prepare_sweep(text, bigint, text, text, bigint) from public, anon, authenticated;
revoke execute on function public.deposit_credit(uuid) from public, anon, authenticated;
revoke execute on function public.deposit_fail(uuid, text) from public, anon, authenticated;
revoke execute on function public.withdrawal_request(uuid, bigint, text, text) from public, anon, authenticated;
revoke execute on function public.withdrawal_reverse_internal(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.withdrawals_next_batch(integer) from public, anon, authenticated;
revoke execute on function public.withdrawal_mark_signed(uuid, text, text, bigint) from public, anon, authenticated;
revoke execute on function public.withdrawal_mark_submitted(uuid) from public, anon, authenticated;
revoke execute on function public.withdrawal_settle(uuid) from public, anon, authenticated;
revoke execute on function public.withdrawal_fail(uuid, text) from public, anon, authenticated;
revoke execute on function public.cancel_my_withdrawal(uuid) from public, anon;
revoke execute on function public.get_my_wallet() from public, anon;

grant execute on function public.cancel_my_withdrawal(uuid) to authenticated;
grant execute on function public.get_my_wallet() to authenticated;
grant execute on all functions in schema public to service_role;
