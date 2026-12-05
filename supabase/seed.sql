-- Local-only deterministic fixtures for browser E2E and manual Devnet flow.
-- The catalog migration maps Bundesliga to season 2024. These rows are not
-- used by production because `supabase db reset` is the only seed runner.

insert into public.fixtures (
  external_id, competition_id, season, round, matchday, kickoff_at,
  home, away, home_id, away_id, status, result
)
values
  (990001, 78, '2024', 'Regular Season - 1', 1, '2027-01-09T18:30:00Z', 'Seed FC', 'Test United', 9901, 9902, 'scheduled', null),
  (990002, 78, '2024', 'Regular Season - 1', 1, '2027-01-10T15:30:00Z', 'Fixture Town', 'Browser City', 9903, 9904, 'scheduled', null),
  (990003, 78, '2024', 'Regular Season - 2', 2, '2027-01-16T18:30:00Z', 'North Test', 'South Test', 9905, 9906, 'scheduled', null),
  (990004, 78, '2024', 'Regular Season - 2', 2, '2027-01-17T15:30:00Z', 'E2E Rovers', 'Local Athletic', 9907, 9908, 'scheduled', null)
on conflict (external_id) do update set
  competition_id = excluded.competition_id,
  season = excluded.season,
  round = excluded.round,
  matchday = excluded.matchday,
  kickoff_at = excluded.kickoff_at,
  home = excluded.home,
  away = excluded.away,
  home_id = excluded.home_id,
  away_id = excluded.away_id,
  status = excluded.status,
  result = excluded.result,
  updated_at = now();

insert into public.competition_syncs (competition_id, season, schedule_synced_at, last_error)
values (78, '2024', now(), null)
on conflict (competition_id, season) do update set
  schedule_synced_at = excluded.schedule_synced_at,
  last_error = null,
  updated_at = now();
