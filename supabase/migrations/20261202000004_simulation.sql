-- Phase 7 — Simulated matches for testnet (docs/HYBRID-WALLET.md §6).
--
--   * competitions.provider / fixtures.provider: 'api_football' | 'simulated'.
--     Simulated fixture ids live at ≥ 9 000 000 000 (CHECK) — API-Football ids
--     can never collide with them, and the sync never touches a simulated row.
--   * "Prediq Testliga" (competition 9001, season 'sim') with eight fictional
--     clubs. A matchday is ~6 minutes long; the scheduler keeps a few upcoming
--     matchdays in stock, so a full league cycle takes ~15 minutes.
--   * fixtures.locked_at: set at kickoff (or first live/finished state) and
--     NEVER cleared. Others' tips are revealed from that moment, so a fixture
--     that gets rescheduled must not become editable again.
--   * Final results are drawn at generation time into sim_fixture_plans
--     (service-only) and revealed progressively while the match is live.

-- ============================================================ provider
alter table public.competitions
  add column if not exists provider text not null default 'api_football'
  check (provider in ('api_football', 'simulated'));

alter table public.fixtures
  add column if not exists provider text not null default 'api_football'
  check (provider in ('api_football', 'simulated'));

alter table public.fixtures
  add constraint fixtures_provider_id_range
  check ((provider = 'simulated') = (external_id >= 9000000000));

-- ============================================================ locked_at
alter table public.fixtures add column if not exists locked_at timestamptz;

update public.fixtures
set locked_at = least(kickoff_at, now())
where locked_at is null and (kickoff_at <= now() or status in ('live', 'finished'));

create or replace function public.fixtures_lock_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and old.locked_at is not null then
    new.locked_at := old.locked_at;
  end if;
  if new.locked_at is null and (new.kickoff_at <= now() or new.status in ('live', 'finished')) then
    new.locked_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists fixtures_lock_guard on public.fixtures;
create trigger fixtures_lock_guard
  before insert or update on public.fixtures
  for each row execute function public.fixtures_lock_guard();

-- Time passes without writes: the scheduler stamps fixtures whose kickoff is due.
create or replace function public.lock_started_fixtures()
returns integer
language sql
security definer
set search_path = public
as $$
  with locked as (
    update public.fixtures
    set locked_at = now()
    where locked_at is null and (kickoff_at <= now() or status in ('live', 'finished'))
    returning 1
  )
  select count(*)::integer from locked;
$$;

-- Reveal others' tips once the fixture is locked (or kickoff passed and the
-- lock job has not run yet).
drop policy if exists predictions_select on public.predictions;
create policy predictions_select on public.predictions
  for select using (
    user_id = auth.uid()
    or (
      public.is_league_member(league_id)
      and exists (
        select 1 from public.fixtures f
        where f.external_id = fixture_id
          and (f.locked_at is not null or f.kickoff_at <= now())
      )
    )
  );

-- ============================================================ catalog
insert into public.competitions
  (competition_id, name, country, logo_url, season_api, season_label, is_active, provider)
values (9001, 'Prediq Testliga', 'Testumgebung', null, 'sim', 'Testsaison', true, 'simulated')
on conflict (competition_id) do update
  set provider = 'simulated', season_api = 'sim', is_active = true;

create table public.sim_teams (
  team_id integer primary key check (team_id between 900001 and 900999),
  name text not null unique,
  strength numeric(4, 2) not null check (strength between 0.5 and 2.0)
);

insert into public.sim_teams (team_id, name, strength) values
  (900001, 'FC Nordhafen', 1.30),
  (900002, 'SV Bergtal', 1.15),
  (900003, 'Union Lindenau', 1.05),
  (900004, 'Rot-Weiß Kaltenbach', 1.00),
  (900005, 'TSV Mühlbach', 0.95),
  (900006, 'Eintracht Seefeld', 0.90),
  (900007, 'SC Altstadt', 0.85),
  (900008, 'VfR Sonnenberg', 0.80)
on conflict (team_id) do nothing;

create table public.sim_fixture_plans (
  fixture_id bigint primary key references public.fixtures (external_id) on delete cascade,
  home integer not null check (home between 0 and 20),
  away integer not null check (away between 0 and 20),
  forced boolean not null default false,
  created_at timestamptz not null default now()
);

create sequence if not exists public.sim_fixture_id_seq start with 9000000001 minvalue 9000000001;

-- ============================================================ engine
-- Knuth's Poisson sampler; capped so a freak draw stays a football score.
create or replace function public.sim_poisson(p_lambda double precision)
returns integer
language plpgsql
volatile
as $$
declare
  v_limit double precision := exp(-p_lambda);
  v_k integer := 0;
  v_p double precision := 1;
begin
  loop
    v_k := v_k + 1;
    v_p := v_p * random();
    exit when v_p <= v_limit or v_k > 9;
  end loop;
  return v_k - 1;
end;
$$;

-- Appends the next matchday of the double round robin (circle method).
create or replace function public.sim_generate_matchday(p_kickoff_at timestamptz default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match bigint := greatest(public.cfg_bigint('sim_match_minutes', 6), 1);
  v_gap bigint := greatest(public.cfg_bigint('sim_matchday_gap_minutes', 10), 1);
  v_per bigint := least(greatest(public.cfg_bigint('sim_fixtures_per_matchday', 4), 1), 4);
  v_md integer;
  v_last timestamptz;
  v_kickoff timestamptz;
  v_round integer;
  v_teams integer[];
  v_names text[];
  v_strength numeric[];
  v_pairs integer[][];
  v_i integer;
  v_h integer;
  v_a integer;
  v_tmp integer;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('prediq.sim_generate'));

  select coalesce(max(matchday), 0) + 1, max(kickoff_at) into v_md, v_last
  from public.fixtures where competition_id = 9001 and season = 'sim';

  v_kickoff := date_trunc('minute', coalesce(
    p_kickoff_at,
    greatest(
      now() + make_interval(mins => v_gap::integer),
      coalesce(v_last + make_interval(mins => (v_match + v_gap)::integer), now())
    )
  ));

  select array_agg(team_id order by team_id), array_agg(name order by team_id),
         array_agg(strength order by team_id)
    into v_teams, v_names, v_strength
  from public.sim_teams;
  if coalesce(array_length(v_teams, 1), 0) <> 8 then
    raise exception 'sim_teams_missing';
  end if;

  -- Round r (0..13): the second half of the season mirrors home/away.
  v_round := (v_md - 1) % 14;
  v_pairs := array[
    array[(v_round % 7), 7],
    array[((v_round % 7) + 1) % 7, ((v_round % 7) + 6) % 7],
    array[((v_round % 7) + 2) % 7, ((v_round % 7) + 5) % 7],
    array[((v_round % 7) + 3) % 7, ((v_round % 7) + 4) % 7]
  ];

  for v_i in 1..v_per loop
    v_h := v_pairs[v_i][1] + 1;
    v_a := v_pairs[v_i][2] + 1;
    if (v_round % 2 = 1) <> (v_round >= 7) then
      v_tmp := v_h; v_h := v_a; v_a := v_tmp;
    end if;

    v_id := nextval('public.sim_fixture_id_seq');
    insert into public.fixtures (
      external_id, competition_id, season, kickoff_at, home, away, status, result,
      round, matchday, home_id, away_id, provider, updated_at
    ) values (
      v_id, 9001, 'sim', v_kickoff, v_names[v_h], v_names[v_a], 'scheduled', null,
      'Spieltag ' || v_md, v_md, v_teams[v_h], v_teams[v_a], 'simulated', now()
    );

    insert into public.sim_fixture_plans (fixture_id, home, away)
    values (
      v_id,
      public.sim_poisson(1.25 * sqrt(v_strength[v_h] / v_strength[v_a]) + 0.20),
      public.sim_poisson(1.05 * sqrt(v_strength[v_a] / v_strength[v_h]))
    );
  end loop;

  insert into public.competition_syncs (competition_id, season, schedule_synced_at, results_synced_at, last_error, updated_at)
  values (9001, 'sim', now(), now(), null, now())
  on conflict (competition_id, season) do update
    set schedule_synced_at = now(), last_error = null, updated_at = now();

  return v_md;
end;
$$;

-- Advances every simulated fixture to the state its clock says it is in.
create or replace function public.sim_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match double precision := greatest(public.cfg_bigint('sim_match_minutes', 6), 1) * 60;
  v_live integer;
  v_finished integer;
  v_progress integer;
begin
  with done as (
    update public.fixtures f
    set status = 'finished',
        result = jsonb_build_object('home', p.home, 'away', p.away),
        updated_at = now()
    from public.sim_fixture_plans p
    where p.fixture_id = f.external_id
      and f.provider = 'simulated'
      and f.status in ('scheduled', 'live')
      and f.kickoff_at + make_interval(secs => v_match) <= now()
    returning 1
  )
  select count(*) into v_finished from done;

  with started as (
    update public.fixtures f
    set status = 'live', result = jsonb_build_object('home', 0, 'away', 0), updated_at = now()
    where f.provider = 'simulated' and f.status = 'scheduled' and f.kickoff_at <= now()
    returning 1
  )
  select count(*) into v_live from started;

  -- Reveal goals proportionally to elapsed time (monotonic, ends at the plan).
  with progressed as (
    update public.fixtures f
    set result = x.next_result, updated_at = now()
    from (
      select f2.external_id,
             jsonb_build_object(
               'home', floor(p.home * least(extract(epoch from now() - f2.kickoff_at) / v_match, 1)),
               'away', floor(p.away * least(extract(epoch from now() - f2.kickoff_at) / v_match, 1))
             ) as next_result
      from public.fixtures f2
      join public.sim_fixture_plans p on p.fixture_id = f2.external_id
      where f2.provider = 'simulated' and f2.status = 'live'
    ) x
    where f.external_id = x.external_id and f.result is distinct from x.next_result
    returning 1
  )
  select count(*) into v_progress from progressed;

  if v_live + v_finished + v_progress > 0 then
    update public.competition_syncs
    set results_synced_at = now(), updated_at = now()
    where competition_id = 9001 and season = 'sim';
  end if;

  return jsonb_build_object('started', v_live, 'finished', v_finished, 'progressed', v_progress);
end;
$$;

-- Keeps cfg('sim_upcoming_matchdays') matchdays with a future kickoff in stock.
create or replace function public.sim_ensure_schedule()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_want bigint := least(greatest(public.cfg_bigint('sim_upcoming_matchdays', 3), 1), 10);
  v_have integer;
  v_created integer := 0;
begin
  select count(distinct matchday) into v_have
  from public.fixtures
  where competition_id = 9001 and season = 'sim' and status = 'scheduled' and kickoff_at > now();
  while v_have < v_want loop
    perform public.sim_generate_matchday(null);
    v_have := v_have + 1;
    v_created := v_created + 1;
  end loop;
  return v_created;
end;
$$;

-- One scheduler entry point (pg_cron, every minute).
create or replace function public.sim_run()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tick jsonb;
  v_created integer := 0;
begin
  if public.cfg_bool('sim_enabled', true) then
    v_tick := public.sim_tick();
    v_created := public.sim_ensure_schedule();
  end if;
  return coalesce(v_tick, '{}'::jsonb)
    || jsonb_build_object('created_matchdays', v_created, 'locked', public.lock_started_fixtures());
end;
$$;

insert into public.app_config (key, value, is_public, description)
values ('sim_enabled', 'true', false, 'Simulierte Testspiele laufen')
on conflict (key) do nothing;

-- ============================================================ admin tools
create or replace function public.admin_sim_generate(p_minutes_from_now integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_md integer;
begin
  if p_minutes_from_now is null or p_minutes_from_now < 1 or p_minutes_from_now > 10080 then
    raise exception 'invalid_minutes';
  end if;
  perform public.admin_begin('sim_generate', 'competition', '9001', null,
    jsonb_build_object('minutes_from_now', p_minutes_from_now));
  v_md := public.sim_generate_matchday(now() + make_interval(mins => p_minutes_from_now));
  return v_md;
end;
$$;

-- Pulls a matchday's kickoff to now (it goes live on the next tick).
create or replace function public.admin_sim_kickoff_now(p_matchday integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform public.admin_begin('sim_kickoff_now', 'matchday', p_matchday::text);
  with moved as (
    update public.fixtures
    set kickoff_at = now(), updated_at = now()
    where competition_id = 9001 and season = 'sim' and matchday = p_matchday
      and status = 'scheduled'
    returning 1
  )
  select count(*) into v_count from moved;
  perform public.sim_tick();
  perform public.lock_started_fixtures();
  return v_count;
end;
$$;

-- Fast-forward: finishes every open fixture of a matchday with its planned result.
create or replace function public.admin_sim_finish_matchday(p_matchday integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match bigint := greatest(public.cfg_bigint('sim_match_minutes', 6), 1);
  v_count integer;
begin
  perform public.admin_begin('sim_finish_matchday', 'matchday', p_matchday::text);
  with done as (
    update public.fixtures f
    set status = 'finished',
        kickoff_at = least(f.kickoff_at, now() - make_interval(mins => v_match::integer)),
        result = jsonb_build_object('home', p.home, 'away', p.away),
        updated_at = now()
    from public.sim_fixture_plans p
    where p.fixture_id = f.external_id
      and f.competition_id = 9001 and f.season = 'sim' and f.matchday = p_matchday
      and f.status in ('scheduled', 'live')
    returning 1
  )
  select count(*) into v_count from done;
  update public.competition_syncs set results_synced_at = now(), updated_at = now()
  where competition_id = 9001 and season = 'sim';
  return v_count;
end;
$$;

-- Overrides the planned result of a fixture that has not finished yet.
create or replace function public.admin_sim_set_result(
  p_fixture_id bigint,
  p_home integer,
  p_away integer,
  p_finish boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fixture public.fixtures;
begin
  -- Admin check first: non-admins must not take row locks or probe for rows.
  perform public.assert_admin();
  if p_home is null or p_away is null or p_home not between 0 and 20 or p_away not between 0 and 20 then
    raise exception 'invalid_score';
  end if;
  select * into v_fixture from public.fixtures where external_id = p_fixture_id for update;
  if not found or v_fixture.provider <> 'simulated' then
    raise exception 'fixture_not_simulated';
  end if;
  if v_fixture.status = 'finished' then
    raise exception 'fixture_finished';
  end if;
  perform public.admin_begin('sim_set_result', 'fixture', p_fixture_id::text, null,
    jsonb_build_object('home', p_home, 'away', p_away, 'finish', p_finish));

  insert into public.sim_fixture_plans (fixture_id, home, away, forced)
  values (p_fixture_id, p_home, p_away, true)
  on conflict (fixture_id) do update set home = excluded.home, away = excluded.away, forced = true;

  if p_finish then
    update public.fixtures
    set status = 'finished',
        kickoff_at = least(kickoff_at, now()),
        result = jsonb_build_object('home', p_home, 'away', p_away),
        updated_at = now()
    where external_id = p_fixture_id;
  end if;
end;
$$;

-- ============================================================ RLS + grants
alter table public.sim_teams enable row level security;
alter table public.sim_fixture_plans enable row level security;
revoke all on public.sim_teams, public.sim_fixture_plans from anon, authenticated;
grant all on public.sim_teams, public.sim_fixture_plans to service_role;
revoke all on sequence public.sim_fixture_id_seq from anon, authenticated;
grant usage, select on sequence public.sim_fixture_id_seq to service_role;

revoke execute on function public.fixtures_lock_guard() from public, anon, authenticated;
revoke execute on function public.lock_started_fixtures() from public, anon, authenticated;
revoke execute on function public.sim_poisson(double precision) from public, anon, authenticated;
revoke execute on function public.sim_generate_matchday(timestamptz) from public, anon, authenticated;
revoke execute on function public.sim_tick() from public, anon, authenticated;
revoke execute on function public.sim_ensure_schedule() from public, anon, authenticated;
revoke execute on function public.sim_run() from public, anon, authenticated;
revoke execute on function public.admin_sim_generate(integer) from public, anon;
revoke execute on function public.admin_sim_kickoff_now(integer) from public, anon;
revoke execute on function public.admin_sim_finish_matchday(integer) from public, anon;
revoke execute on function public.admin_sim_set_result(bigint, integer, integer, boolean) from public, anon;

grant execute on function public.admin_sim_generate(integer) to authenticated;
grant execute on function public.admin_sim_kickoff_now(integer) to authenticated;
grant execute on function public.admin_sim_finish_matchday(integer) to authenticated;
grant execute on function public.admin_sim_set_result(bigint, integer, integer, boolean) to authenticated;
grant execute on all functions in schema public to service_role;
