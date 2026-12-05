-- Phase 7 — fixes found in the browser end-to-end run (docs: DECISIONS.md).
--
-- 1. E-mail / Google accounts have neither a username nor a wallet, so join
-- notifications said "Neues Mitglied ist … beigetreten". Use the same
-- public name as the app (apps/web/src/lib/format.ts displayName): username,
-- else the short wallet "abcd…wxyz", else a stable "Spieler ab12".
create or replace function public.notify_on_member_joined()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_league record;
  v_name text;
begin
  select id, name, creator_id into v_league
  from public.leagues
  where id = new.league_id;

  if not found or v_league.creator_id = new.user_id then
    return new;
  end if;

  select coalesce(
           username,
           case when wallet_address is not null
                then left(wallet_address, 4) || '…' || right(wallet_address, 4) end,
           'Spieler ' || left(replace(id::text, '-', ''), 4)
         )
    into v_name
  from public.users
  where id = new.user_id;

  insert into public.notifications (user_id, type, payload)
  values (
    v_league.creator_id,
    'member_joined',
    jsonb_build_object(
      'league_id', v_league.id,
      'league_name', v_league.name,
      'member_id', new.user_id,
      'member_name', coalesce(v_name, 'Neues Mitglied')
    )
  );

  return new;
end;
$$;

-- 2. User stats: a cancelled league ("nicht zustande gekommen", everyone rank 1
-- with 0 points) must not count as "Bester Rang #1", and open tips only count
-- fixtures inside a ledger league's matchday range — not every future fixture
-- of the competition. Same signature + grants (create or replace keeps ACL).
create or replace function public.user_stats_internal(p_user_id uuid default null)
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
    select l.id, l.status, l.buy_in_lamports, l.competition_id, l.season,
           l.matchday_from, l.matchday_to
    from public.league_members lm
    join public.leagues l on l.id = lm.league_id
    where lm.user_id = v_user_id
  ),
  user_scores as (
    select
      coalesce(sum(s.points), 0)::int as total_points,
      coalesce(sum(s.exact_hits), 0)::int as exact_hits,
      coalesce(sum(s.goal_diff_hits), 0)::int as goal_diff_hits,
      coalesce(sum(s.tendency_hits), 0)::int as tendency_hits,
      coalesce(sum(s.predicted_count), 0)::int as total_scored_predictions,
      min(s.rank) filter (where l.status <> 'cancelled') as best_rank
    from public.scores s
    join public.leagues l on l.id = s.league_id
    where s.user_id = v_user_id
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
      and (ul.matchday_from is null
           or f.matchday between ul.matchday_from and ul.matchday_to)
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
