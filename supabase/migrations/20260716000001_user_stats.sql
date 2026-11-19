-- Prediq — Phase 4: user stats & dashboard queries
-- Provides SECURITY DEFINER RPCs for:
--   1. get_user_stats: Aggregated statistics for profile and dashboard
--   2. get_dashboard_feed: Upcoming fixtures with tipping status across user's leagues
--   3. get_user_recent_activity: Scored fixture history with user tips and results
--   4. update_username: Atomic username update with length, character and uniqueness checks

-- ==================================================== 1. get_user_stats
create or replace function public.get_user_stats(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := coalesce(p_user_id, auth.uid());
  v_stats jsonb;
begin
  if v_user_id is null then
    return null;
  end if;

  with user_leagues as (
    select l.id, l.status, l.buy_in_lamports, l.competition_id, l.season
    from public.league_members lm
    join public.leagues l on l.id = lm.league_id
    where lm.user_id = v_user_id
  ),
  user_scores as (
    select
      coalesce(sum(points), 0)::int as total_points,
      coalesce(sum(exact_hits), 0)::int as exact_hits,
      coalesce(sum(goal_diff_hits), 0)::int as goal_diff_hits,
      coalesce(sum(tendency_hits), 0)::int as tendency_hits,
      coalesce(sum(predicted_count), 0)::int as total_scored_predictions,
      min(rank) as best_rank
    from public.scores
    where user_id = v_user_id
  ),
  user_pools as (
    select
      coalesce(sum(
        l.buy_in_lamports * (
          select count(*) from public.league_members lm2 where lm2.league_id = l.id
        )
      ), 0)::bigint as total_pool_lamports
    from user_leagues l
    where l.status in ('open', 'live')
  ),
  unpredicted_open as (
    select count(distinct (ul.id, f.external_id))::int as open_count
    from user_leagues ul
    join public.fixtures f
      on f.competition_id = ul.competition_id
     and f.season = ul.season
    where ul.status in ('open', 'live')
      and f.status = 'scheduled'
      and f.kickoff_at > now()
      and not exists (
        select 1
        from public.predictions p
        where p.user_id = v_user_id
          and p.league_id = ul.id
          and p.fixture_id = f.external_id
      )
  ),
  total_preds as (
    select count(*)::int as pred_count
    from public.predictions
    where user_id = v_user_id
  )
  select jsonb_build_object(
    'total_leagues', (select count(*)::int from user_leagues),
    'active_leagues', (select count(*)::int from user_leagues where status in ('open', 'live')),
    'total_predictions', (select pred_count from total_preds),
    'exact_hits', us.exact_hits,
    'goal_diff_hits', us.goal_diff_hits,
    'tendency_hits', us.tendency_hits,
    'total_points', us.total_points,
    'best_rank', us.best_rank,
    'total_pool_lamports', (select total_pool_lamports from user_pools),
    'open_predictions', (select open_count from unpredicted_open)
  )
  into v_stats
  from user_scores us;

  return v_stats;
end;
$$;

-- ==================================================== 2. get_dashboard_feed
create or replace function public.get_dashboard_feed(p_limit int default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_result jsonb;
begin
  if v_user_id is null then
    return '[]'::jsonb;
  end if;

  with user_leagues as (
    select l.id as league_id, l.name as league_name, l.competition_id, l.season
    from public.league_members lm
    join public.leagues l on l.id = lm.league_id
    where lm.user_id = v_user_id
      and l.status in ('open', 'live')
      and l.competition_id is not null
      and l.season is not null
  ),
  upcoming_fixtures as (
    select distinct on (f.external_id, ul.league_id)
      f.external_id as fixture_id,
      f.competition_id,
      c.name as competition_name,
      c.logo_url as competition_logo,
      f.round,
      f.matchday,
      f.kickoff_at,
      f.status,
      f.home,
      f.away,
      f.home_crest,
      f.away_crest,
      ul.league_id,
      ul.league_name,
      p.predicted_home,
      p.predicted_away
    from user_leagues ul
    join public.fixtures f
      on f.competition_id = ul.competition_id
     and f.season = ul.season
    left join public.competitions c
      on c.competition_id = f.competition_id
    left join public.predictions p
      on p.user_id = v_user_id
     and p.league_id = ul.league_id
     and p.fixture_id = f.external_id
    where f.kickoff_at > now() - interval '2 hours'
      and f.status in ('scheduled', 'live')
    order by ul.league_id, f.external_id, f.kickoff_at asc
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'fixture_id', uf.fixture_id,
        'competition_name', uf.competition_name,
        'competition_logo', uf.competition_logo,
        'matchday', uf.matchday,
        'round', uf.round,
        'kickoff_at', uf.kickoff_at,
        'status', uf.status,
        'home', uf.home,
        'away', uf.away,
        'home_crest', uf.home_crest,
        'away_crest', uf.away_crest,
        'league_id', uf.league_id,
        'league_name', uf.league_name,
        'predicted_home', uf.predicted_home,
        'predicted_away', uf.predicted_away
      ) order by uf.kickoff_at asc
    ),
    '[]'::jsonb
  )
  into v_result
  from (
    select * from upcoming_fixtures
    order by kickoff_at asc
    limit p_limit
  ) uf;

  return v_result;
end;
$$;

-- ==================================================== 3. get_user_recent_activity
create or replace function public.get_user_recent_activity(p_limit int default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_result jsonb;
begin
  if v_user_id is null then
    return '[]'::jsonb;
  end if;

  with recent_tips as (
    select
      p.league_id,
      l.name as league_name,
      l.scoring_ruleset,
      f.external_id as fixture_id,
      f.kickoff_at,
      f.home,
      f.away,
      f.home_crest,
      f.away_crest,
      f.status,
      f.result,
      p.predicted_home,
      p.predicted_away,
      p.locked_at
    from public.predictions p
    join public.leagues l on l.id = p.league_id
    join public.fixtures f on f.external_id = p.fixture_id
    where p.user_id = v_user_id
      and f.status = 'finished'
      and f.result is not null
    order by f.kickoff_at desc
    limit p_limit
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'league_id', rt.league_id,
        'league_name', rt.league_name,
        'fixture_id', rt.fixture_id,
        'kickoff_at', rt.kickoff_at,
        'home', rt.home,
        'away', rt.away,
        'home_crest', rt.home_crest,
        'away_crest', rt.away_crest,
        'status', rt.status,
        'result', rt.result,
        'predicted_home', rt.predicted_home,
        'predicted_away', rt.predicted_away,
        'scoring_ruleset', rt.scoring_ruleset
      ) order by rt.kickoff_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from recent_tips rt;

  return v_result;
end;
$$;

-- ==================================================== 4. update_username
create or replace function public.update_username(p_username text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid := auth.uid();
  v_trimmed text := trim(p_username);
  v_updated public.users%rowtype;
begin
  if v_user_id is null then
    raise exception 'not_authenticated';
  end if;

  if char_length(v_trimmed) < 2 or char_length(v_trimmed) > 32 then
    raise exception 'invalid_username_length';
  end if;

  if v_trimmed !~ '^[a-zA-Z0-9_\-\.]+$' then
    raise exception 'invalid_username_format';
  end if;

  if exists (select 1 from public.users where lower(username) = lower(v_trimmed) and id <> v_user_id) then
    raise exception 'username_taken';
  end if;

  update public.users
  set username = v_trimmed
  where id = v_user_id
  returning * into v_updated;

  return jsonb_build_object(
    'id', v_updated.id,
    'wallet_address', v_updated.wallet_address,
    'username', v_updated.username,
    'avatar_url', v_updated.avatar_url,
    'created_at', v_updated.created_at
  );
end;
$$;

-- ==================================================== Grants
grant execute on function public.get_user_stats(uuid) to authenticated, anon;
grant execute on function public.get_dashboard_feed(int) to authenticated;
grant execute on function public.get_user_recent_activity(int) to authenticated;
grant execute on function public.update_username(text) to authenticated;
