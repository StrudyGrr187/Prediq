-- Prediq — Phase 2 follow-up: competition catalog + league binding.
-- One catalog table (`competitions`) is the single source for (a) the RPC
-- whitelist, (b) the picker data and (c) the season mapping. Binding a league to
-- a competition goes through a SECURITY DEFINER RPC (mirroring the Phase 1/2
-- pattern) — no UPDATE policy on `leagues` is opened for this.

-- ========================================================= competitions
-- API-Football league ids as PK; season_api is what we send to the API
-- (`?season=`), season_label is the human "2026/27" shown in the UI.
create table if not exists public.competitions (
  competition_id integer primary key,
  name text not null,
  country text not null,
  logo_url text,
  season_api text not null,
  season_label text not null,
  is_active boolean not null default true
);

alter table public.competitions enable row level security;

-- Public read for signed-in users (the picker + badge). Writes: service role.
create policy competitions_select on public.competitions
  for select to authenticated using (true);

-- Seed the leagues we support on devnet. Logos come from API-Football media.
insert into public.competitions (competition_id, name, country, logo_url, season_api, season_label)
values
  (78,  'Bundesliga',      'Deutschland', 'https://media.api-sports.io/football/leagues/78.png',  '2026', '2026/27'),
  (79,  '2. Bundesliga',   'Deutschland', 'https://media.api-sports.io/football/leagues/79.png',  '2026', '2026/27'),
  (39,  'Premier League',  'England',     'https://media.api-sports.io/football/leagues/39.png',  '2026', '2026/27'),
  (140, 'La Liga',         'Spanien',     'https://media.api-sports.io/football/leagues/140.png', '2026', '2026/27'),
  (135, 'Serie A',         'Italien',     'https://media.api-sports.io/football/leagues/135.png', '2026', '2026/27'),
  (2,   'Champions League','Europa',      'https://media.api-sports.io/football/leagues/2.png',   '2026', '2026/27')
on conflict (competition_id) do nothing;

-- FK closes the whitelist at the creation insert path too: a league can only
-- reference a catalog competition (or NULL = unassigned). Direct inserts of a
-- bogus competition_id now fail here, not just in the rebind RPC.
alter table public.leagues
  add constraint leagues_competition_fk
  foreign key (competition_id) references public.competitions (competition_id);

-- ============================================= set_league_competition RPC
-- Creator-only binding. First binding (competition_id IS NULL) is always
-- allowed; changing an existing binding is refused once any tip exists
-- (has_predictions) so a live league's history can't be invalidated. The season
-- is always taken from the catalog — never trusted from the client.
-- Error contract (exception MESSAGE = stable machine code):
--   not_authenticated | league_not_found | not_creator | unknown_competition |
--   has_predictions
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
  v_creator uuid;
  v_current integer;
  v_season text;
  v_pred_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- FOR UPDATE locks the league row so a concurrent upsert_prediction (which
  -- reads the same row FOR SHARE) can't slip a valid tip for the old
  -- competition past our zero-predictions rebind check (TOCTOU).
  select creator_id, competition_id into v_creator, v_current
  from public.leagues where id = p_league_id for update;
  if v_creator is null then
    raise exception 'league_not_found';
  end if;
  if v_creator <> v_uid then
    raise exception 'not_creator';
  end if;

  -- Whitelist + season mapping from the catalog (active only).
  select season_api into v_season
  from public.competitions
  where competition_id = p_competition_id and is_active;
  if v_season is null then
    raise exception 'unknown_competition';
  end if;

  -- Rebind guard: only block an actual change of competition, and only once
  -- tips exist. Re-selecting the same competition is an idempotent no-op.
  if v_current is not null and v_current <> p_competition_id then
    select count(*) into v_pred_count
    from public.predictions where league_id = p_league_id;
    if v_pred_count > 0 then
      raise exception 'has_predictions';
    end if;
  end if;

  update public.leagues
  set competition_id = p_competition_id, season = v_season
  where id = p_league_id;

  return jsonb_build_object('competition_id', p_competition_id, 'season', v_season);
end;
$$;

-- ============================================== league_binding_status RPC
-- Member-gated read that powers the detail-view rebind control and the
-- matchday "spielplan wird geladen" waiting state. `competition_syncs` is
-- service-role only, so this SECURITY DEFINER function is the client's read
-- path for the sync bookkeeping. `has_predictions` decides whether the admin
-- may still change the competition. Error: not_authenticated | not_member.
create or replace function public.league_binding_status(p_league_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_competition integer;
  v_season text;
  v_row public.competition_syncs;
  v_has_predictions boolean;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;
  if not public.is_league_member(p_league_id) then
    raise exception 'not_member';
  end if;

  select competition_id, season into v_competition, v_season
  from public.leagues where id = p_league_id;

  if v_competition is null or v_season is null then
    return jsonb_build_object(
      'bound', false, 'has_predictions', false,
      'schedule_synced_at', null, 'results_synced_at', null, 'has_error', false
    );
  end if;

  select exists (select 1 from public.predictions where league_id = p_league_id)
    into v_has_predictions;

  select * into v_row from public.competition_syncs
  where competition_id = v_competition and season = v_season;

  return jsonb_build_object(
    'bound', true,
    'has_predictions', v_has_predictions,
    'schedule_synced_at', v_row.schedule_synced_at,
    'results_synced_at', v_row.results_synced_at,
    'has_error', v_row.last_error is not null
  );
end;
$$;

-- ======================================= lock down direct league updates
-- The Phase 0 policy `leagues_update_creator` let the creator PATCH ANY column
-- of their league directly via REST — including competition_id / season / status
-- / invite_code — sidestepping the rebind guard and the catalog season mapping
-- entirely (a league with tips could be rebound to a fantasy season). Drop it so
-- competition_id/season change ONLY through set_league_competition and
-- invite_code ONLY through rotate_invite_code. Legitimate cosmetic edits (name,
-- description) go through the SECURITY DEFINER RPC below, which touches nothing
-- else. (Phase 1 learning: check for an existing policy that bypasses the RPC.)
drop policy if exists leagues_update_creator on public.leagues;

-- ============================================= update_league_settings RPC
-- Creator-only edit of the harmless presentational columns. Explicitly never
-- touches competition_id / season / status / invite_code / creator_id / splits.
-- Input validation mirrors the Zod schema (name 3..64, description <= 500).
-- Error contract: not_authenticated | league_not_found | not_creator |
--   invalid_name | invalid_description
create or replace function public.update_league_settings(
  p_league_id uuid,
  p_name text,
  p_description text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
  v_name text := btrim(p_name);
  v_description text := nullif(btrim(coalesce(p_description, '')), '');
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select creator_id into v_creator from public.leagues where id = p_league_id;
  if v_creator is null then
    raise exception 'league_not_found';
  end if;
  if v_creator <> v_uid then
    raise exception 'not_creator';
  end if;

  if char_length(v_name) < 3 or char_length(v_name) > 64 then
    raise exception 'invalid_name';
  end if;
  if v_description is not null and char_length(v_description) > 500 then
    raise exception 'invalid_description';
  end if;

  update public.leagues
  set name = v_name, description = v_description
  where id = p_league_id;
end;
$$;

-- ========================================================== grants
-- New table + functions need explicit grants (Phase 0 learning: own-migration
-- tables get no default grants; RLS gates on top).
grant select on public.competitions to authenticated;
grant all on public.competitions to service_role;
grant execute on function public.set_league_competition(uuid, integer) to authenticated;
grant execute on function public.league_binding_status(uuid) to authenticated;
grant execute on function public.update_league_settings(uuid, text, text) to authenticated;
