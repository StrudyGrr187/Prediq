-- Phase 7 — Operations: job bookkeeping, invariants, health, admin RPCs and the
-- pg_cron schedule (docs/HYBRID-WALLET.md §7–8).
--
-- Scheduler: one pg_cron job per domain. SQL jobs run in-database via run_job();
-- edge-function jobs are called through pg_net with x-cron-secret. URL and
-- secret live in Supabase Vault ('prediq_functions_url', 'prediq_cron_secret',
-- set by scripts/setup-testnet.mjs); without them the edge calls are no-ops.

-- ============================================================ jobs
create table public.job_runs (
  id bigint generated always as identity primary key,
  job text not null check (char_length(job) between 2 and 64),
  holder text,
  status text not null check (status in ('running', 'ok', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  details jsonb not null default '{}'::jsonb,
  error text
);
create index job_runs_job_idx on public.job_runs (job, started_at desc);

create table public.job_leases (
  job text primary key,
  holder text not null,
  expires_at timestamptz not null
);

-- Takes the lease for a job (or returns null if another run still holds it)
-- and opens a job_runs row. Edge functions call this first.
create or replace function public.job_start(p_job text, p_lease_seconds integer default 120)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_holder text := gen_random_uuid()::text;
  v_got text;
  v_run bigint;
begin
  insert into public.job_leases (job, holder, expires_at)
  values (p_job, v_holder, now() + make_interval(secs => greatest(coalesce(p_lease_seconds, 120), 10)))
  on conflict (job) do update
    set holder = excluded.holder, expires_at = excluded.expires_at
    where public.job_leases.expires_at < now()
  returning holder into v_got;
  if v_got is distinct from v_holder then
    return null;
  end if;
  insert into public.job_runs (job, holder, status) values (p_job, v_holder, 'running')
  returning id into v_run;
  return v_run;
end;
$$;

create or replace function public.job_finish(
  p_run_id bigint,
  p_ok boolean,
  p_details jsonb default '{}'::jsonb,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run public.job_runs;
begin
  update public.job_runs
  set status = case when p_ok then 'ok' else 'error' end,
      finished_at = now(),
      duration_ms = (extract(epoch from now() - started_at) * 1000)::integer,
      details = coalesce(p_details, '{}'::jsonb),
      error = left(p_error, 1000)
  where id = p_run_id and status = 'running'
  returning * into v_run;
  if found then
    delete from public.job_leases where job = v_run.job and holder = v_run.holder;
  end if;
end;
$$;

-- ============================================================ invariants
create or replace function public.ledger_check_invariants()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
    'unbalanced_transactions', (
      select count(*) from (
        select transaction_id from public.ledger_entries
        group by transaction_id, asset having sum(amount) <> 0
      ) x
    ),
    'transactions_without_entries', (
      select count(*) from public.ledger_transactions t
      where (select count(*) from public.ledger_entries e where e.transaction_id = t.id) < 2
    ),
    'balance_drift', (
      select count(*) from public.ledger_accounts a
      where a.balance <> coalesce((select sum(e.amount) from public.ledger_entries e where e.account_id = a.id), 0)
    ),
    'negative_accounts', (
      select count(*) from public.ledger_accounts
      where kind in ('user_cash', 'league_pool', 'withdrawals_pending') and balance < 0
    ),
    'pending_mismatch', (
      select count(*) from public.assets s
      where coalesce((select balance from public.ledger_accounts
                      where kind = 'withdrawals_pending' and asset = s.code), 0)
         <> coalesce((select sum(amount) from public.withdrawals
                      where asset = s.code and status in ('held', 'approved', 'signed', 'submitted')), 0)
    ),
    'closed_pools_with_balance', (
      select count(*) from public.ledger_accounts a
      join public.leagues l on l.id = a.league_id
      where a.kind = 'league_pool' and l.status in ('settled', 'cancelled') and a.balance <> 0
    ),
    'pool_member_mismatch', (
      select count(*) from public.leagues l
      join public.ledger_accounts a on a.kind = 'league_pool' and a.league_id = l.id
      where l.custody = 'ledger' and l.status in ('open', 'live')
        and a.balance <> l.buy_in_lamports * (
          select count(*) from public.league_members m where m.league_id = l.id and m.buy_in_tx is not null
        )
    )
  ) into v;
  return v || jsonb_build_object(
    'ok', not exists (select 1 from jsonb_each(v) where value::text <> '0'),
    'checked_at', now()
  );
end;
$$;

-- What the platform owes, split by what backs it. Compare total_liabilities with
-- the on-chain treasury balance (the health function does that with an RPC read).
create or replace function public.ledger_liabilities(p_asset text default 'TUSDC')
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'asset', p_asset,
    'user_balances', coalesce(sum(balance) filter (where kind = 'user_cash'), 0),
    'league_pools', coalesce(sum(balance) filter (where kind = 'league_pool'), 0),
    'pending_withdrawals', coalesce(sum(balance) filter (where kind = 'withdrawals_pending'), 0),
    'total_liabilities', coalesce(sum(balance) filter (where kind in ('user_cash', 'league_pool', 'withdrawals_pending')), 0),
    -- Exact copy as a decimal string for the solvency check: JSON numbers lose
    -- precision in JavaScript above 2^53 base units.
    'total_liabilities_units', coalesce(sum(balance) filter (where kind in ('user_cash', 'league_pool', 'withdrawals_pending')), 0)::text,
    'deposited_net', -coalesce(sum(balance) filter (where kind = 'treasury'), 0),
    'faucet_issued', -coalesce(sum(balance) filter (where kind = 'faucet'), 0),
    'adjustments_net', -coalesce(sum(balance) filter (where kind = 'adjustments'), 0)
  )
  from public.ledger_accounts where asset = p_asset;
$$;

-- ============================================================ health
create or replace function public.system_health()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_inv jsonb := public.ledger_check_invariants();
  v_jobs jsonb;
  v_stale integer;
  v_stuck_w integer;
  v_stuck_d integer;
begin
  with expected(job, max_age_minutes, critical) as (
    values ('sim', 5, true), ('league_lifecycle', 5, true), ('score-leagues', 5, true),
           ('deposit-scan', 10, false), ('process-withdrawals', 10, false),
           ('sync-fixtures', 90, false), ('invariants', 15, false)
  ), last as (
    select e.job, e.max_age_minutes, e.critical,
           (select max(finished_at) from public.job_runs r where r.job = e.job and r.status = 'ok') as last_ok,
           (select r.error from public.job_runs r where r.job = e.job and r.status = 'error'
              order by r.started_at desc limit 1) as last_error,
           (select r.status from public.job_runs r where r.job = e.job and r.status <> 'running'
              order by r.started_at desc limit 1) as last_status
    from expected e
  )
  select jsonb_agg(jsonb_build_object(
           'job', job, 'last_ok', last_ok, 'last_status', last_status, 'last_error', last_error,
           'critical', critical,
           'stale', last_ok is null or last_ok < now() - make_interval(mins => max_age_minutes)
         ) order by job),
         count(*) filter (where critical and (last_ok is null or last_ok < now() - make_interval(mins => max_age_minutes)))
    into v_jobs, v_stale
  from last;

  select count(*) into v_stuck_w from public.withdrawals
  where status in ('signed', 'submitted') and updated_at < now() - interval '15 minutes';
  select count(*) into v_stuck_d from public.deposits
  where status = 'sweeping' and updated_at < now() - interval '15 minutes';

  return jsonb_build_object(
    'ok', (v_inv ->> 'ok')::boolean and v_stale = 0 and v_stuck_w = 0 and v_stuck_d = 0,
    'checked_at', now(),
    'invariants', v_inv,
    'jobs', coalesce(v_jobs, '[]'::jsonb),
    'stale_critical_jobs', v_stale,
    'stuck_withdrawals', v_stuck_w,
    'stuck_deposits', v_stuck_d,
    'withdrawals_waiting_approval', (select count(*) from public.withdrawals where status = 'held'),
    'liabilities', public.ledger_liabilities(coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC'))
  );
end;
$$;

-- ============================================================ SQL jobs
create or replace function public.run_job(p_job text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run bigint;
  v_result jsonb;
begin
  v_run := public.job_start(p_job, 110);
  if v_run is null then
    return jsonb_build_object('skipped', 'lease_held');
  end if;
  begin
    case p_job
      when 'sim' then
        v_result := public.sim_run();
      when 'league_lifecycle' then
        v_result := public.run_league_lifecycle();
      when 'invariants' then
        v_result := public.ledger_check_invariants();
        if not (v_result ->> 'ok')::boolean then
          perform public.job_finish(v_run, false, v_result, 'ledger_invariant_violation');
          return v_result;
        end if;
      when 'maintenance' then
        delete from public.auth_nonces where expires_at < now() - interval '1 day';
        delete from public.job_runs where started_at < now() - interval '14 days';
        v_result := jsonb_build_object('done', true);
      else
        raise exception 'unknown_job';
    end case;
    perform public.job_finish(v_run, true, coalesce(v_result, '{}'::jsonb));
    return v_result;
  exception when others then
    perform public.job_finish(v_run, false, '{}'::jsonb, sqlerrm);
    return jsonb_build_object('error', sqlerrm);
  end;
end;
$$;

-- Fire-and-forget call of an edge function from pg_cron.
create or replace function public.call_edge_job(p_function text, p_body jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
begin
  if p_function !~ '^[a-z0-9-]{2,64}$' then
    raise exception 'invalid_function';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'prediq_functions_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'prediq_cron_secret';
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/' || p_function,
    body := coalesce(p_body, '{}'::jsonb),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 55000
  );
end;
$$;

-- ============================================================ admin: reads
create or replace function public.admin_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'health', public.system_health(),
    'kpis', jsonb_build_object(
      'users', (select count(*) from public.users),
      'users_24h', (select count(*) from public.users where created_at > now() - interval '24 hours'),
      'leagues_open', (select count(*) from public.leagues where status = 'open'),
      'leagues_live', (select count(*) from public.leagues where status = 'live'),
      'leagues_settled', (select count(*) from public.leagues where status = 'settled'),
      'paid_leagues', (select count(*) from public.leagues where custody = 'ledger'),
      'predictions_24h', (select count(*) from public.predictions where updated_at > now() - interval '24 hours'),
      'buy_in_volume_24h', coalesce((
        select sum(e.amount) from public.ledger_entries e
        join public.ledger_transactions t on t.id = e.transaction_id
        join public.ledger_accounts a on a.id = e.account_id
        where t.operation = 'buy_in' and a.kind = 'league_pool' and t.created_at > now() - interval '24 hours'
      ), 0),
      'deposits_24h', (select count(*) from public.deposits where status = 'credited' and created_at > now() - interval '24 hours'),
      'withdrawals_24h', (select count(*) from public.withdrawals where status = 'settled' and created_at > now() - interval '24 hours')
    )
  );
end;
$$;

create or replace function public.admin_list_users(p_query text default null, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select u.id, u.username, u.wallet_address, u.created_at, u.frozen_at,
             case when a.email like '%@wallet.prediq.internal' then null else a.email end as email,
             a.last_sign_in_at,
             coalesce(a.raw_app_meta_data -> 'providers', '[]'::jsonb) as providers,
             public.user_balance(u.id, v_asset) as balance,
             exists (select 1 from public.admin_users x where x.user_id = u.id) as is_admin,
             (select count(*) from public.league_members m where m.user_id = u.id) as leagues
      from public.users u
      join auth.users a on a.id = u.id
      where v_q is null
         or u.username ilike '%' || v_q || '%'
         or u.wallet_address ilike v_q || '%'
         or a.email ilike '%' || v_q || '%'
         or u.id::text = v_q
      order by u.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_user_detail(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'user', (
      select to_jsonb(x) from (
        select u.id, u.username, u.wallet_address, u.created_at, u.frozen_at,
               case when a.email like '%@wallet.prediq.internal' then null else a.email end as email,
               coalesce(a.raw_app_meta_data -> 'providers', '[]'::jsonb) as providers,
               a.last_sign_in_at
        from public.users u join auth.users a on a.id = u.id where u.id = p_user_id
      ) x
    ),
    'balance', public.user_balance(p_user_id, v_asset),
    'ledger', coalesce((
      select jsonb_agg(row_to_json(t)::jsonb order by t.id desc)
      from (
        select e.id, e.amount, e.balance_after, e.created_at, tx.operation, tx.idempotency_key,
               tx.league_id, tx.metadata
        from public.ledger_entries e
        join public.ledger_accounts a on a.id = e.account_id
        join public.ledger_transactions tx on tx.id = e.transaction_id
        where a.kind = 'user_cash' and a.user_id = p_user_id
        order by e.id desc limit 100
      ) t
    ), '[]'::jsonb),
    'leagues', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'status', l.status,
               'custody', l.custody, 'buy_in', l.buy_in_lamports, 'joined_at', m.joined_at))
      from public.league_members m join public.leagues l on l.id = m.league_id
      where m.user_id = p_user_id
    ), '[]'::jsonb),
    'deposits', coalesce((
      select jsonb_agg(to_jsonb(d) - 'sweep_raw_tx' order by d.created_at desc)
      from public.deposits d where d.user_id = p_user_id
    ), '[]'::jsonb),
    'withdrawals', coalesce((
      select jsonb_agg(to_jsonb(w) - 'raw_tx' order by w.created_at desc)
      from public.withdrawals w where w.user_id = p_user_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_list_withdrawals(p_status text default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select w.id, w.user_id, u.username, w.amount, w.asset, w.destination, w.status, w.signature,
             w.error, w.created_at, w.updated_at, w.approved_at, w.settled_at
      from public.withdrawals w join public.users u on u.id = w.user_id
      where p_status is null or w.status = p_status
      order by w.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_list_deposits(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select d.id, d.user_id, u.username, d.amount, d.asset, d.deposit_address, d.status,
             d.sweep_signature, d.error, d.created_at, d.updated_at
      from public.deposits d join public.users u on u.id = d.user_id
      order by d.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_list_leagues(p_status text default null, p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select l.id, l.name, l.status, l.custody, l.asset, l.buy_in_lamports, l.created_at,
             l.competition_id, c.name as competition_name, l.matchday_from, l.matchday_to,
             l.locked_at, l.scored_at, l.settled_at, u.username as creator_username,
             (select count(*) from public.league_members m where m.league_id = l.id) as members,
             coalesce((select a.balance from public.ledger_accounts a
                       where a.kind = 'league_pool' and a.league_id = l.id), 0) as pool,
             public.league_lock_at(l.id) as lock_at
      from public.leagues l
      join public.users u on u.id = l.creator_id
      left join public.competitions c on c.competition_id = l.competition_id
      where p_status is null or l.status = p_status
      order by l.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_list_jobs(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'health', public.system_health(),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r) - 'holder' order by r.started_at desc)
      from (select * from public.job_runs order by started_at desc
            limit least(greatest(coalesce(p_limit, 100), 1), 500)) r
    ), '[]'::jsonb),
    'config', coalesce((
      select jsonb_agg(jsonb_build_object('key', key, 'value', value, 'is_public', is_public,
               'description', description, 'updated_at', updated_at) order by key)
      from public.app_config
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_audit(p_limit integer default 100)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.id desc)
    from (
      select g.id, g.admin_id, u.username as admin_username, g.action, g.target_type, g.target_id,
             g.reason, g.details, g.created_at
      from public.admin_audit_log g join public.users u on u.id = g.admin_id
      order by g.id desc
      limit least(greatest(coalesce(p_limit, 100), 1), 500)
    ) t
  ), '[]'::jsonb);
end;
$$;

-- Testspiele page: recent + upcoming simulated matchdays with the planned result.
create or replace function public.admin_sim_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  perform public.assert_admin();
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.matchday, t.external_id)
    from (
      select f.external_id, f.matchday, f.kickoff_at, f.home, f.away, f.status, f.result,
             f.locked_at, p.home as plan_home, p.away as plan_away, p.forced
      from public.fixtures f
      left join public.sim_fixture_plans p on p.fixture_id = f.external_id
      where f.provider = 'simulated'
        and f.matchday >= coalesce((
          select max(matchday) - 2 from public.fixtures
          where provider = 'simulated' and status = 'finished'
        ), 1)
    ) t
  ), '[]'::jsonb);
end;
$$;

-- ============================================================ admin: writes
create or replace function public.admin_adjust_balance(
  p_user_id uuid,
  p_amount bigint,
  p_reason text,
  p_request_id uuid
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_asset text := coalesce(public.cfg('default_asset') #>> '{}', 'TUSDC');
  v_admin uuid;
  v_user_account bigint;
  v_adj bigint;
begin
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000000000 then
    raise exception 'invalid_amount';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required';
  end if;
  if p_request_id is null then
    raise exception 'request_id_required';
  end if;
  if not exists (select 1 from public.users where id = p_user_id) then
    raise exception 'user_not_found';
  end if;
  v_admin := public.admin_begin('adjust_balance', 'user', p_user_id::text, p_reason,
    jsonb_build_object('amount', p_amount, 'request_id', p_request_id));
  v_user_account := public.ledger_account('user_cash', v_asset, p_user_id);
  v_adj := public.ledger_account('adjustments', v_asset);
  return public.ledger_post(
    'adjustment', 'adjustment:' || p_request_id,
    jsonb_build_array(
      jsonb_build_object('account_id', v_adj, 'amount', -p_amount),
      jsonb_build_object('account_id', v_user_account, 'amount', p_amount)
    ),
    jsonb_build_object('reason', btrim(p_reason)), v_admin, p_user_id
  );
end;
$$;

create or replace function public.admin_set_frozen(p_user_id uuid, p_frozen boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required';
  end if;
  perform public.admin_begin(case when p_frozen then 'freeze_user' else 'unfreeze_user' end,
    'user', p_user_id::text, p_reason);
  update public.users set frozen_at = case when p_frozen then coalesce(frozen_at, now()) end
  where id = p_user_id;
  if not found then
    raise exception 'user_not_found';
  end if;
end;
$$;

create or replace function public.admin_approve_withdrawal(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid;
begin
  v_admin := public.admin_begin('approve_withdrawal', 'withdrawal', p_id::text);
  update public.withdrawals set status = 'approved', approved_by = v_admin, approved_at = now()
  where id = p_id and status = 'held';
  if not found then
    raise exception 'invalid_state';
  end if;
end;
$$;

create or replace function public.admin_reject_withdrawal(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  -- Admin check first: non-admins must not take row locks or probe for rows.
  perform public.assert_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required';
  end if;
  select status into v_status from public.withdrawals where id = p_id for update;
  if v_status is null or v_status not in ('held', 'approved') then
    raise exception 'invalid_state';
  end if;
  perform public.admin_begin('reject_withdrawal', 'withdrawal', p_id::text, p_reason);
  perform public.withdrawal_reverse_internal(p_id, 'rejected', btrim(p_reason));
end;
$$;

create or replace function public.admin_cancel_league(p_league_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_league public.leagues;
begin
  -- Admin check first: non-admins must not take row locks or probe for rows.
  perform public.assert_admin();
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required';
  end if;
  select * into v_league from public.leagues where id = p_league_id for update;
  if not found then
    raise exception 'league_not_found';
  end if;
  if v_league.custody = 'onchain' then
    raise exception 'onchain_league';
  end if;
  if v_league.status not in ('draft', 'open', 'live') then
    raise exception 'invalid_state';
  end if;
  perform public.admin_begin('cancel_league', 'league', p_league_id::text, p_reason);
  return public.league_cancel_internal(p_league_id, 'cancelled_by_admin');
end;
$$;

create or replace function public.admin_run_lifecycle()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.admin_begin('run_lifecycle');
  return public.run_league_lifecycle();
end;
$$;

-- Only existing keys; the JSON type must stay the same (treasury_address may be null).
create or replace function public.admin_set_config(p_key text, p_value jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
  v_admin uuid;
begin
  -- Admin check first: non-admins must not take row locks or probe for rows.
  perform public.assert_admin();
  select value into v_old from public.app_config where key = p_key for update;
  if not found then
    raise exception 'unknown_key';
  end if;
  if p_value is null
     or (jsonb_typeof(v_old) <> jsonb_typeof(p_value)
         and not (p_key = 'treasury_address' and jsonb_typeof(p_value) in ('string', 'null'))) then
    raise exception 'invalid_value';
  end if;
  if jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric < 0 then
    raise exception 'invalid_value';
  end if;
  v_admin := public.admin_begin('set_config', 'config', p_key, p_reason,
    jsonb_build_object('old', v_old, 'new', p_value));
  update public.app_config set value = p_value, updated_at = now(), updated_by = v_admin
  where key = p_key;
end;
$$;

-- ============================================================ RLS + grants
alter table public.job_runs enable row level security;
alter table public.job_leases enable row level security;
revoke all on public.job_runs, public.job_leases from anon, authenticated;
grant all on public.job_runs, public.job_leases to service_role;

revoke execute on function public.job_start(text, integer) from public, anon, authenticated;
revoke execute on function public.job_finish(bigint, boolean, jsonb, text) from public, anon, authenticated;
revoke execute on function public.ledger_check_invariants() from public, anon, authenticated;
revoke execute on function public.ledger_liabilities(text) from public, anon, authenticated;
revoke execute on function public.system_health() from public, anon, authenticated;
revoke execute on function public.run_job(text) from public, anon, authenticated;
revoke execute on function public.call_edge_job(text, jsonb) from public, anon, authenticated;

do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'admin_overview()', 'admin_list_users(text, integer)', 'admin_user_detail(uuid)',
    'admin_list_withdrawals(text, integer)', 'admin_list_deposits(integer)',
    'admin_list_leagues(text, integer)', 'admin_list_jobs(integer)', 'admin_audit(integer)',
    'admin_sim_overview()', 'admin_adjust_balance(uuid, bigint, text, uuid)',
    'admin_set_frozen(uuid, boolean, text)', 'admin_approve_withdrawal(uuid)',
    'admin_reject_withdrawal(uuid, text)', 'admin_cancel_league(uuid, text)',
    'admin_run_lifecycle()', 'admin_set_config(text, jsonb, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', v_fn);
    execute format('grant execute on function public.%s to authenticated', v_fn);
  end loop;
end;
$$;
grant execute on all functions in schema public to service_role;

-- ============================================================ schedule
create extension if not exists pg_cron;

select cron.schedule('prediq-sim', '* * * * *', $$select public.run_job('sim')$$);
select cron.schedule('prediq-lifecycle', '* * * * *', $$select public.run_job('league_lifecycle')$$);
select cron.schedule('prediq-invariants', '*/5 * * * *', $$select public.run_job('invariants')$$);
select cron.schedule('prediq-maintenance', '17 * * * *', $$select public.run_job('maintenance')$$);
select cron.schedule('prediq-score', '* * * * *', $$select public.call_edge_job('score-leagues')$$);
select cron.schedule('prediq-sync-results', '*/15 * * * *', $$select public.call_edge_job('sync-fixtures', '{"mode":"results"}')$$);
select cron.schedule('prediq-sync-schedule', '41 */6 * * *', $$select public.call_edge_job('sync-fixtures', '{"mode":"schedule"}')$$);
select cron.schedule('prediq-deposits', '* * * * *', $$select public.call_edge_job('deposit-scan')$$);
select cron.schedule('prediq-withdrawals', '* * * * *', $$select public.call_edge_job('process-withdrawals')$$);
