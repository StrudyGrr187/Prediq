-- Prediq core schema — Phase 0
-- Tables: users, auth_nonces, leagues, league_members, fixtures, predictions, scores, notifications

-- ============================================================ users
create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  wallet_address text not null unique,
  username text unique check (username is null or char_length(username) between 2 and 32),
  avatar_url text,
  created_at timestamptz not null default now()
);

-- ==================================================== auth_nonces
-- Single-use SIWS nonces. Service-role only: RLS enabled, no policies.
create table public.auth_nonces (
  nonce text primary key,
  wallet_address text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ========================================================= leagues
create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  on_chain_address text unique,
  creator_id uuid not null references public.users (id),
  name text not null check (char_length(name) between 3 and 64),
  description text check (description is null or char_length(description) <= 500),
  sport text not null default 'football',
  competition_id integer,
  season text,
  buy_in_lamports bigint not null default 0 check (buy_in_lamports >= 0),
  max_members integer not null default 50 check (max_members between 2 and 500),
  scoring_ruleset jsonb not null default '{"exact": 4, "goal_diff": 3, "tendency": 2}'::jsonb,
  payout_splits jsonb not null default '[5000, 3000, 2000]'::jsonb,
  status text not null default 'draft'
    check (status in ('draft', 'open', 'live', 'settling', 'settled', 'cancelled')),
  -- Schema-qualified: migration runners need not have `extensions` on their search_path.
  invite_code text not null unique default encode(extensions.gen_random_bytes(6), 'hex'),
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);

-- ================================================== league_members
create table public.league_members (
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  tx_signature text,
  primary key (league_id, user_id)
);

-- ======================================================== fixtures
-- external_id = API-Football fixture id
create table public.fixtures (
  external_id bigint primary key,
  competition_id integer not null,
  season text,
  kickoff_at timestamptz not null,
  home text not null,
  away text not null,
  status text not null default 'scheduled',
  result jsonb,
  updated_at timestamptz not null default now()
);

create index fixtures_competition_kickoff_idx on public.fixtures (competition_id, kickoff_at);

-- ===================================================== predictions
create table public.predictions (
  user_id uuid not null references public.users (id) on delete cascade,
  league_id uuid not null references public.leagues (id) on delete cascade,
  fixture_id bigint not null references public.fixtures (external_id) on delete cascade,
  predicted_home integer not null check (predicted_home between 0 and 99),
  predicted_away integer not null check (predicted_away between 0 and 99),
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, league_id, fixture_id)
);

-- ========================================================== scores
-- Materialized per league member, written by the scoring edge function.
create table public.scores (
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  points integer not null default 0,
  exact_hits integer not null default 0,
  goal_diff_hits integer not null default 0,
  tendency_hits integer not null default 0,
  rank integer,
  updated_at timestamptz not null default now(),
  primary key (league_id, user_id)
);

-- =================================================== notifications
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- ========================================================= helpers
-- SECURITY DEFINER to avoid RLS recursion when policies check membership.
create or replace function public.is_league_member(p_league_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.league_members
    where league_id = p_league_id and user_id = auth.uid()
  );
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger predictions_updated_at
  before update on public.predictions
  for each row execute function public.set_updated_at();

-- ============================================================= RLS
alter table public.users enable row level security;
alter table public.auth_nonces enable row level security;
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
alter table public.fixtures enable row level security;
alter table public.predictions enable row level security;
alter table public.scores enable row level security;
alter table public.notifications enable row level security;

-- users: profiles readable by any authenticated user; only self-update.
create policy users_select on public.users
  for select to authenticated using (true);
create policy users_update_self on public.users
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- auth_nonces: no policies — service role only.

-- leagues: members + creator see their leagues; public leagues readable by anyone.
create policy leagues_select on public.leagues
  for select using (
    is_public
    or creator_id = auth.uid()
    or public.is_league_member(id)
  );
create policy leagues_insert on public.leagues
  for insert to authenticated with check (creator_id = auth.uid());
create policy leagues_update_creator on public.leagues
  for update to authenticated using (creator_id = auth.uid()) with check (creator_id = auth.uid());

-- league_members: visible to fellow members and on public leagues; join as self.
create policy league_members_select on public.league_members
  for select using (
    public.is_league_member(league_id)
    or exists (select 1 from public.leagues l where l.id = league_id and l.is_public)
  );
create policy league_members_insert_self on public.league_members
  for insert to authenticated with check (user_id = auth.uid());

-- fixtures: public read; writes via service role (sync cron) only.
create policy fixtures_select on public.fixtures
  for select using (true);

-- predictions: own always readable/writable before kickoff;
-- others' predictions only AFTER kickoff and only for fellow league members.
create policy predictions_select on public.predictions
  for select using (
    user_id = auth.uid()
    or (
      public.is_league_member(league_id)
      and exists (
        select 1 from public.fixtures f
        where f.external_id = fixture_id and f.kickoff_at < now()
      )
    )
  );
create policy predictions_insert_own on public.predictions
  for insert to authenticated with check (
    user_id = auth.uid()
    and public.is_league_member(league_id)
    and exists (
      select 1 from public.fixtures f
      where f.external_id = fixture_id and f.kickoff_at > now()
    )
  );
create policy predictions_update_own on public.predictions
  for update to authenticated using (user_id = auth.uid()) with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.fixtures f
      where f.external_id = fixture_id and f.kickoff_at > now()
    )
  );

-- scores: visible wherever the league is visible.
create policy scores_select on public.scores
  for select using (
    public.is_league_member(league_id)
    or exists (select 1 from public.leagues l where l.id = league_id and l.is_public)
  );

-- notifications: own only.
create policy notifications_select_own on public.notifications
  for select to authenticated using (user_id = auth.uid());
create policy notifications_update_own on public.notifications
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ========================================================== grants
-- Explicit grants — RLS gates row access on top of these.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on all tables in schema public to anon;

-- Realtime for live leaderboards (Phase 2 consumes this).
alter publication supabase_realtime add table public.scores;
