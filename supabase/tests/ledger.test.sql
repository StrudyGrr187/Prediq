-- Prediq Phase 7 — money paths of the hybrid wallet (ledger, faucet, ledger
-- leagues, withdrawals, admin gate). Run: `pnpm test:db` (supabase test db).
-- Everything happens in one transaction that is rolled back at the end, so the
-- suite runs against a live dev database without leaving data behind.
--
-- Actors (fixed UUIDs, created below):
--   a001 Anna  creates the paid league
--   a002 Ben   wins it, then withdraws
--   a003 Cara  is removed once (refund) and rejoins
--   a004 Dora  has no money, frozen for one check
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-00000000a001', 'pgtap-anna@prediq.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a002', 'pgtap-ben@prediq.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a003', 'pgtap-cara@prediq.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-00000000a004', 'pgtap-dora@prediq.test', 'authenticated', 'authenticated');

-- Deterministic config regardless of what the dev database has toggled.
update public.app_config set value = v.value
from (values
  ('faucet_enabled', 'true'::jsonb), ('faucet_amount', '100000000'), ('faucet_cooldown_minutes', '60'),
  ('paid_leagues_enabled', 'true'), ('withdrawals_enabled', 'true'), ('min_withdrawal', '1000000'),
  ('withdrawal_auto_approve_max', '50000000'), ('withdrawal_daily_limit', '500000000'),
  ('default_asset', '"TUSDC"'), ('deposits_enabled', 'true'), ('min_deposit', '1000000')
) as v(key, value)
where app_config.key = v.key;

-- Scheduled fixtures of the simulated competition: matchday 990 (main league,
-- 4 games), 991 (solo league, 2 games), 992 (called-off league, 2 games).
insert into public.fixtures (external_id, competition_id, season, matchday, kickoff_at, home, away, provider)
select 9990000000 + g, 9001, 'sim', case when g <= 4 then 990 when g <= 6 then 991 else 992 end,
       now() + interval '1 day', 'Heim ' || g, 'Gast ' || g, 'simulated'
from generate_series(1, 8) g;

create temp table ctx (k text primary key, v text not null);
grant all on ctx to public;

create function pg_temp.uid(p_name text) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-00000000a00' || case p_name
    when 'anna' then '1' when 'ben' then '2' when 'cara' then '3' else '4' end)::uuid
$$;
create function pg_temp.act(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.uid(p_name), 'role', 'authenticated')::text, true);
end;
$$;
create function pg_temp.bal(p_name text) returns bigint language sql as $$
  select public.user_balance(pg_temp.uid(p_name), 'TUSDC')
$$;
create function pg_temp.league() returns uuid language sql as $$
  select v::uuid from ctx where k = 'league'
$$;
create function pg_temp.pool(p_league uuid) returns bigint language sql as $$
  select coalesce((select balance from public.ledger_accounts
                   where kind = 'league_pool' and league_id = p_league), 0)
$$;

-- ============================================================ ledger_post
insert into ctx values
  ('adj', public.ledger_account('adjustments', 'TUSDC')::text),
  ('anna_cash', public.ledger_account('user_cash', 'TUSDC', pg_temp.uid('anna'))::text);

select throws_ok(
  format($q$select public.ledger_post('adjustment', 'pgtap:unbalanced', jsonb_build_array(
    jsonb_build_object('account_id', %s, 'amount', -5), jsonb_build_object('account_id', %s, 'amount', 4)))$q$,
    (select v from ctx where k = 'adj'), (select v from ctx where k = 'anna_cash')),
  'P0001', 'ledger_unbalanced', 'entries must sum to zero per asset');

select throws_ok(
  format($q$select public.ledger_post('adjustment', 'pgtap:dup', jsonb_build_array(
    jsonb_build_object('account_id', %s, 'amount', -5), jsonb_build_object('account_id', %s, 'amount', 5)))$q$,
    (select v from ctx where k = 'adj'), (select v from ctx where k = 'adj')),
  'P0001', 'ledger_duplicate_account', 'one entry per account');

select throws_ok(
  format($q$select public.ledger_transfer('adjustment', 'pgtap:overdraw', %s, %s, 1)$q$,
    (select v from ctx where k = 'anna_cash'), (select v from ctx where k = 'adj')),
  'P0001', 'insufficient_funds', 'a user account never goes negative');

insert into ctx select 'idem1', public.ledger_transfer('adjustment', 'pgtap:idem',
  (select v::bigint from ctx where k = 'adj'), (select v::bigint from ctx where k = 'anna_cash'), 10,
  '{"reason":"pgtap"}', null, pg_temp.uid('anna'))::text;
select is(
  public.ledger_transfer('adjustment', 'pgtap:idem',
    (select v::bigint from ctx where k = 'adj'), (select v::bigint from ctx where k = 'anna_cash'), 10,
    '{"reason":"pgtap"}', null, pg_temp.uid('anna')),
  (select v::bigint from ctx where k = 'idem1'),
  'same key + same payload returns the existing transaction');
select is(pg_temp.bal('anna'), 10::bigint, 'a replay does not post twice');

select throws_ok(
  format($q$select public.ledger_transfer('adjustment', 'pgtap:idem', %s, %s, 11, '{"reason":"pgtap"}', null, %L)$q$,
    (select v from ctx where k = 'adj'), (select v from ctx where k = 'anna_cash'), pg_temp.uid('anna')),
  'P0001', 'idempotency_conflict', 'same key + different amount is a conflict');
select throws_ok(
  format($q$select public.ledger_transfer('adjustment', 'pgtap:idem', %s, %s, 10, '{"reason":"other"}', null, %L)$q$,
    (select v from ctx where k = 'adj'), (select v from ctx where k = 'anna_cash'), pg_temp.uid('anna')),
  'P0001', 'idempotency_conflict', 'same key + different metadata is a conflict');

select throws_ok(
  format('update public.ledger_entries set amount = amount where transaction_id = %s',
    (select v from ctx where k = 'idem1')),
  'P0001', 'ledger_append_only', 'ledger entries are append-only');

-- ============================================================ faucet + grants
set local role anon;
select throws_ok('select public.claim_faucet()', '42501', null, 'anon cannot claim test money');
reset role;

select pg_temp.act('anna');
select lives_ok('select public.claim_faucet()', 'faucet credits a signed-in user');
select is(pg_temp.bal('anna'), 100000010::bigint, 'faucet adds 100 USDC');
select throws_ok('select public.claim_faucet()', 'P0001', 'faucet_cooldown', 'one claim per cooldown window');

select pg_temp.act('ben');
select public.claim_faucet();
select pg_temp.act('cara');
select public.claim_faucet();

update public.users set frozen_at = now() where id = pg_temp.uid('dora');
select pg_temp.act('dora');
select throws_ok('select public.claim_faucet()', 'P0001', 'account_frozen', 'frozen accounts get no test money');
update public.users set frozen_at = null where id = pg_temp.uid('dora');

-- ============================================================ paid league
-- 1.000001 USDC buy-in: 3 members → pool 3_000_003, split 50/30/20 leaves 2 units of dust.
select pg_temp.act('anna');
select throws_ok(
  $q$select public.create_league('pgTAP Liga', null, 9001, 10, null, 1000001, null, null, false)$q$,
  'P0001', 'range_required', 'paid leagues need a matchday range');
insert into ctx select 'league',
  public.create_league('pgTAP Liga', null, 9001, 10, null, 1000001, 990, 990, false) ->> 'id';
select is(pg_temp.bal('anna'), 100000010 - 1000001::bigint, 'creator pays the buy-in on creation');
select is(pg_temp.pool(pg_temp.league()), 1000001::bigint, 'buy-in lands in the league pool');
select is((select custody from public.leagues where id = pg_temp.league()), 'ledger', 'paid league uses the ledger');

insert into ctx select 'code', invite_code from public.leagues where id = pg_temp.league();

select pg_temp.act('ben');
select lives_ok(format('select public.join_league_by_code(%L)', (select v from ctx where k = 'code')), 'Ben joins');
select throws_ok(format('select public.join_league_by_code(%L)', (select v from ctx where k = 'code')),
  'P0001', 'already_member', 'no double join');

select pg_temp.act('dora');
select throws_ok(format('select public.join_league_by_code(%L)', (select v from ctx where k = 'code')),
  'P0001', 'insufficient_funds', 'no join without balance');

select pg_temp.act('cara');
select public.join_league_by_code((select v from ctx where k = 'code'));
select is(pg_temp.pool(pg_temp.league()), 3000003::bigint, 'pool = 3 buy-ins');

select pg_temp.act('anna');
select public.remove_member(pg_temp.league(), pg_temp.uid('cara'));
select is(pg_temp.bal('cara'), 100000000::bigint, 'removed member is refunded in full');
select is(pg_temp.pool(pg_temp.league()), 2000002::bigint, 'refund leaves the pool');

select pg_temp.act('cara');
select public.join_league_by_code((select v from ctx where k = 'code'));
select is(
  (select count(*)::integer from public.ledger_transactions
   where operation = 'buy_in' and league_id = pg_temp.league() and user_id = pg_temp.uid('cara')),
  2, 'a rejoin after a refund is a new buy-in');

select pg_temp.act('ben');
select throws_ok(format('select public.start_league(%L)', pg_temp.league()), 'P0001', 'not_creator',
  'only the creator starts the league');
select throws_ok(format('select public.settle_league_ledger(%L)', pg_temp.league()), 'P0001', 'invalid_state',
  'an open league cannot be settled');

select pg_temp.act('anna');
select is(public.start_league(pg_temp.league()), 'live', 'creator locks the league');
select throws_ok(format('select public.cancel_league(%L)', pg_temp.league()), 'P0001', 'invalid_state',
  'no creator cancel after the lock');

select pg_temp.act('dora');
select throws_ok(format('select public.join_league_by_code(%L)', (select v from ctx where k = 'code')),
  'P0001', 'not_open', 'no join after the lock');

-- Results in, scores in: Ben 8 pts; Cara and Anna 0 pts, Cara tipped (tie-break).
update public.fixtures set status = 'finished', result = '{"home":1,"away":0}'
where competition_id = 9001 and matchday = 990;
insert into public.scores (league_id, user_id, points, exact_hits, predicted_count, rank) values
  (pg_temp.league(), pg_temp.uid('ben'), 8, 2, 4, 1),
  (pg_temp.league(), pg_temp.uid('cara'), 0, 0, 4, 2),
  (pg_temp.league(), pg_temp.uid('anna'), 0, 0, 0, 2);

select throws_ok(format('select public.settle_league_ledger(%L)', pg_temp.league()), 'P0001', 'scores_stale',
  'no payout before a scoring run after the last result');

update public.leagues set scored_at = now() + interval '1 minute' where id = pg_temp.league();
select is(public.settle_league_ledger(pg_temp.league()) ->> 'status', 'settled', 'settlement runs');
select results_eq(
  format($q$select user_id, position, amount from public.league_payouts where league_id = %L order by position$q$,
    pg_temp.league()),
  $q$values ('00000000-0000-4000-8000-00000000a002'::uuid, 1, 1500003::bigint),
            ('00000000-0000-4000-8000-00000000a003'::uuid, 2, 900000::bigint),
            ('00000000-0000-4000-8000-00000000a001'::uuid, 3, 600000::bigint)$q$,
  'floor(pool x bps / 10000), dust to 1st, tie-break by tips');
select is(
  (select sum(amount)::bigint from public.league_payouts where league_id = pg_temp.league()),
  3000003::bigint, 'payouts add up to the pool');
select is(pg_temp.pool(pg_temp.league()), 0::bigint, 'pool is empty after settlement');
select is(public.settle_league_ledger(pg_temp.league()) ->> 'already', 'true', 'settlement is idempotent');
select is(pg_temp.bal('ben'), 100000000 - 1000001 + 1500003::bigint, 'winner is credited');

-- Too few members at the lock: automatic cancel + refund.
select pg_temp.act('anna');
insert into ctx select 'solo', public.create_league('pgTAP Solo', null, 9001, 10, null, 1000000, 991, 991, false) ->> 'id';
select is(public.league_lock_internal((select v::uuid from ctx where k = 'solo'), true), 'cancelled',
  'lock with fewer members than tiers cancels');
select is(pg_temp.bal('anna'), 100000010 - 1000001 + 600000::bigint, 'cancelled league refunds the creator');

-- Every match called off: refund everybody instead of paying out on 0 points.
select pg_temp.act('anna');
insert into ctx select 'off', public.create_league('pgTAP Abgesagt', null, 9001, 10, null, 1000000, 992, 992, false) ->> 'id';
select pg_temp.act('ben');
select public.join_league_by_code((select invite_code from public.leagues where id = (select v::uuid from ctx where k = 'off')));
select pg_temp.act('cara');
select public.join_league_by_code((select invite_code from public.leagues where id = (select v::uuid from ctx where k = 'off')));
select pg_temp.act('anna');
select public.start_league((select v::uuid from ctx where k = 'off'));
update public.fixtures set status = 'cancelled' where competition_id = 9001 and matchday = 992;
select is(public.settle_league_ledger((select v::uuid from ctx where k = 'off')) ->> 'status', 'cancelled',
  'a league whose matches were all called off is cancelled');
select is(pg_temp.pool((select v::uuid from ctx where k = 'off')), 0::bigint, 'its pool is empty');
select is(
  (select count(*)::integer from public.ledger_transactions
   where operation = 'refund' and league_id = (select v::uuid from ctx where k = 'off')),
  3, 'every member got the buy-in back');

-- ============================================================ withdrawals
insert into ctx values
  ('dest', 'PgTapDest' || repeat('1', 33)),
  ('dest_ata', 'PgTapDestToken' || repeat('1', 28)),
  ('dep', 'PgTapDeposit' || repeat('1', 30)),
  ('dep_ata', 'PgTapDepositToken' || repeat('1', 25)),
  ('sig1', 'PgTapSig' || repeat('1', 60)),
  ('sig2', 'PgTapSig' || repeat('2', 60));
insert into ctx select 'w_small', public.withdrawal_request(pg_temp.uid('ben'), 10000000,
  (select v from ctx where k = 'dest'), (select v from ctx where k = 'dest_ata')) ->> 'id';
select is((select status from public.withdrawals where id = (select v::uuid from ctx where k = 'w_small')),
  'approved', 'small withdrawals are approved automatically');
select is(pg_temp.bal('ben'), 100500002 - 10000000::bigint, 'the hold leaves the balance at once');

insert into ctx select 'w_big', public.withdrawal_request(pg_temp.uid('ben'), 60000000,
  (select v from ctx where k = 'dest'), (select v from ctx where k = 'dest_ata')) ->> 'id';
select is((select status from public.withdrawals where id = (select v::uuid from ctx where k = 'w_big')),
  'held', 'large withdrawals wait for an admin');

select throws_ok(format('select public.withdrawal_request(%L, 450000000, %L, %L)',
    pg_temp.uid('ben'), (select v from ctx where k = 'dest'), (select v from ctx where k = 'dest_ata')),
  'P0001', 'daily_limit', '500 USDC per 24 hours');
select throws_ok(format('select public.withdrawal_request(%L, 500000, %L, %L)',
    pg_temp.uid('ben'), (select v from ctx where k = 'dest'), (select v from ctx where k = 'dest_ata')),
  'P0001', 'below_min_withdrawal', 'minimum withdrawal');

select public.register_deposit_address(pg_temp.uid('cara'), 'TUSDC',
  (select v from ctx where k = 'dep'), (select v from ctx where k = 'dep_ata'));
select throws_ok(format('select public.withdrawal_request(%L, 2000000, %L, %L)',
    pg_temp.uid('ben'), (select v from ctx where k = 'dep'), (select v from ctx where k = 'dest_ata')),
  'P0001', 'invalid_destination', 'no withdrawal to a deposit address');

-- Deposits: one sweep in flight per address, credit once, retry after a failed sweep.
insert into ctx values
  ('dsig1', 'PgTapDepSig' || repeat('1', 60)),
  ('dsig2', 'PgTapDepSig' || repeat('2', 60)),
  ('dsig3', 'PgTapDepSig' || repeat('3', 60));
insert into ctx select 'cara_before', pg_temp.bal('cara')::text;
select throws_ok(format('select public.deposit_prepare_sweep(%L, 500000, %L, %L, 1)',
    (select v from ctx where k = 'dep'), (select v from ctx where k = 'dsig1'), 'raw'),
  'P0001', 'below_min_deposit', 'dust below the minimum is not swept');
insert into ctx select 'd1', public.deposit_prepare_sweep((select v from ctx where k = 'dep'), 5000000,
  (select v from ctx where k = 'dsig1'), 'raw', 1)::text;
select throws_ok(format('select public.deposit_prepare_sweep(%L, 5000000, %L, %L, 1)',
    (select v from ctx where k = 'dep'), (select v from ctx where k = 'dsig2'), 'raw'),
  '23505', null, 'only one sweep in flight per address');
select public.deposit_fail((select v::uuid from ctx where k = 'd1'), 'expired');
select is(pg_temp.bal('cara'), (select v::bigint from ctx where k = 'cara_before'),
  'a failed sweep credits nothing');
insert into ctx select 'd2', public.deposit_prepare_sweep((select v from ctx where k = 'dep'), 5000000,
  (select v from ctx where k = 'dsig3'), 'raw', 1)::text;
insert into ctx select 'd2_tx', public.deposit_credit((select v::uuid from ctx where k = 'd2'))::text;
select is(pg_temp.bal('cara'), (select v::bigint from ctx where k = 'cara_before') + 5000000,
  'the retried sweep is credited');
select is(public.deposit_credit((select v::uuid from ctx where k = 'd2')),
  (select v::bigint from ctx where k = 'd2_tx'), 'crediting twice returns the same transaction');
select is(pg_temp.bal('cara'), (select v::bigint from ctx where k = 'cara_before') + 5000000,
  'and credits only once');
select throws_ok(format('select public.deposit_fail(%L, %L)', (select v from ctx where k = 'd2'), 'late'),
  'P0001', 'invalid_state', 'a credited deposit cannot fail any more');

select pg_temp.act('cara');
select throws_ok(format('select public.cancel_my_withdrawal(%L)', (select v from ctx where k = 'w_big')),
  'P0001', 'withdrawal_not_found', 'nobody cancels a foreign withdrawal');
select pg_temp.act('ben');
select public.cancel_my_withdrawal((select v::uuid from ctx where k = 'w_big'));
select is(pg_temp.bal('ben'), 100500002 - 10000000::bigint, 'cancel books the hold back');

select lives_ok(format('select public.withdrawal_mark_signed(%L, %L, %L, 1)',
  (select v from ctx where k = 'w_small'), (select v from ctx where k = 'sig1'), 'raw'),
  'worker stores the signature');
select throws_ok(format('select public.withdrawal_mark_signed(%L, %L, %L, 1)',
    (select v from ctx where k = 'w_small'), (select v from ctx where k = 'sig2'), 'raw'),
  'P0001', 'invalid_state', 'only one signature per withdrawal (no double send)');
select throws_ok(format('select public.cancel_my_withdrawal(%L)', (select v from ctx where k = 'w_small')),
  'P0001', 'invalid_state', 'no cancel once signed');
select public.withdrawal_settle((select v::uuid from ctx where k = 'w_small'));
select is((select status from public.withdrawals where id = (select v::uuid from ctx where k = 'w_small')),
  'settled', 'finalized withdrawal is settled');
select throws_ok(format('select public.withdrawal_fail(%L, %L)', (select v from ctx where k = 'w_small'), 'late'),
  'P0001', 'invalid_state', 'a settled withdrawal cannot fail any more');

-- Signed but never landed (expired blockhash): the hold goes back to the user.
insert into ctx values ('sig3', 'PgTapSig' || repeat('3', 60));
insert into ctx select 'ben_before', pg_temp.bal('ben')::text;
insert into ctx select 'w_lost', public.withdrawal_request(pg_temp.uid('ben'), 2000000,
  (select v from ctx where k = 'dest'), (select v from ctx where k = 'dest_ata')) ->> 'id';
select public.withdrawal_mark_signed((select v::uuid from ctx where k = 'w_lost'),
  (select v from ctx where k = 'sig3'), 'raw', 1);
select public.withdrawal_fail((select v::uuid from ctx where k = 'w_lost'), 'expired');
select is((select status from public.withdrawals where id = (select v::uuid from ctx where k = 'w_lost')),
  'failed', 'an expired withdrawal is marked failed');
select is(pg_temp.bal('ben'), (select v::bigint from ctx where k = 'ben_before'),
  'and its hold is booked back');

-- ============================================================ admin + privacy
select pg_temp.act('ben');
select throws_ok(format('select public.admin_adjust_balance(%L, 1000000, %L, gen_random_uuid())',
    pg_temp.uid('ben'), 'pgtap reason'),
  'P0001', 'not_admin', 'non-admins cannot move money');
select throws_ok(format('select public.admin_cancel_league(%L, %L)', gen_random_uuid(), 'pgtap reason'),
  'P0001', 'not_admin', 'the admin check comes before any lookup');
select throws_ok(format('select public.get_user_stats(%L)', pg_temp.uid('anna')),
  'P0001', 'forbidden', 'no access to foreign stats');

-- ============================================================ invariants
select is(public.ledger_check_invariants() ->> 'ok', 'true', 'all ledger invariants hold');

select * from finish();
rollback;
