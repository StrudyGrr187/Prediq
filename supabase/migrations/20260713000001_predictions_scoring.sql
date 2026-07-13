-- Prediq — Phase 2: predictions + scoring.
-- Extends fixtures (matchday grouping, team crests), scores (rank delta +
-- participation), adds sync bookkeeping, and routes ALL prediction writes
-- through a SECURITY DEFINER RPC (mirroring the Phase 1 membership pattern).

-- ================================================ fixtures: extra columns
-- API-Football gives us a round label ("Regular Season - 24"), team ids and
-- crest URLs. `matchday` is the parsed round number used to group + page the
-- matchday view. All nullable so existing rows and cup rounds stay valid.
alter table public.fixtures
  add column if not exists round text,
  add column if not exists matchday integer,
  add column if not exists home_id integer,
  add column if not exists away_id integer,
  add column if not exists home_crest text,
  add column if not exists away_crest text;

-- Group fixtures by competition + season + matchday for the switcher.
create index if not exists fixtures_competition_matchday_idx
  on public.fixtures (competition_id, season, matchday);

-- ============================================= scores: delta + participation
-- previous_rank powers the ▲/▼ indicator; predicted_count lets the leaderboard
-- tell "0 points, tried" apart from "hasn't tipped yet".
alter table public.scores
  add column if not exists predicted_count integer not null default 0,
  add column if not exists previous_rank integer;

-- ==================================================== competition_syncs
-- Bookkeeping so the cron can rate-limit API-Football (~100 req/day free):
-- one row per bound competition+season, tracking when the schedule and the
-- results were last pulled. Service-role only (RLS on, no policies).
create table if not exists public.competition_syncs (
  competition_id integer not null,
  season text not null,
  schedule_synced_at timestamptz,
  results_synced_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (competition_id, season)
);

alter table public.competition_syncs enable row level security;

-- ============================================= upsert_prediction RPC
-- The Phase 0 insert/update policies let a member write a tip for ANY fixture
-- as long as it was a member's league and kickoff was in the future — with no
-- check that the fixture actually belongs to the league's bound competition.
-- Drop them so every write goes through this function, which additionally:
--   * requires the league to be bound to a competition + season
--   * requires the fixture to belong to exactly that competition + season
--   * enforces the kickoff lock server-side (never trusts client time), and
--     re-opens automatically if the fixture is rescheduled to the future
-- Error contract (exception MESSAGE = stable machine code):
--   not_authenticated | not_member | league_not_bound | fixture_not_in_league |
--   locked
drop policy if exists predictions_insert_own on public.predictions;
drop policy if exists predictions_update_own on public.predictions;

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
  v_competition_id integer;
  v_season text;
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
    select 1 from public.league_members
    where league_id = p_league_id and user_id = v_uid
  ) then
    raise exception 'not_member';
  end if;

  -- FOR SHARE serialises against set_league_competition (which locks this row
  -- FOR UPDATE before its zero-predictions rebind check): either this tip is
  -- committed against the current binding before a rebind can proceed, or the
  -- rebind commits first and this read sees the new competition.
  select competition_id, season into v_competition_id, v_season
  from public.leagues where id = p_league_id for share;
  if v_competition_id is null or v_season is null then
    raise exception 'league_not_bound';
  end if;

  select * into v_fixture from public.fixtures where external_id = p_fixture_id;
  if not found
     or v_fixture.competition_id <> v_competition_id
     or v_fixture.season is distinct from v_season then
    raise exception 'fixture_not_in_league';
  end if;

  -- Server-side lock: tips only while scheduled and kickoff is still ahead.
  if v_fixture.status <> 'scheduled' or v_fixture.kickoff_at <= now() then
    raise exception 'locked';
  end if;

  insert into public.predictions (user_id, league_id, fixture_id, predicted_home, predicted_away)
  values (v_uid, p_league_id, p_fixture_id, p_home, p_away)
  on conflict (user_id, league_id, fixture_id) do update
    set predicted_home = excluded.predicted_home,
        predicted_away = excluded.predicted_away,
        updated_at = now()
  -- Belt-and-braces: never mutate a tip that scoring already locked.
  where predictions.locked_at is null;
end;
$$;

-- ========================================================== grants
grant all on public.competition_syncs to service_role;
grant execute on function public.upsert_prediction(uuid, bigint, integer, integer) to authenticated;
