-- Prediq — Phase 1: league join/invite RPCs (no chain).
-- The base RLS on `leagues` only exposes rows to members/creator/public leagues,
-- so a user holding just an invite code cannot SELECT the league nor join safely.
-- These SECURITY DEFINER functions bridge that gap with explicit, minimal checks.
--
-- Error contract: functions raise exceptions whose MESSAGE is a stable machine code
-- ('invalid_code' | 'not_open' | 'already_member' | 'league_full' | 'not_authenticated'
--  | 'not_creator' | 'cannot_remove_creator'). The web client maps codes to German copy.

-- ============================ lock down membership writes
-- The Phase 0 policy `league_members_insert_self` let any authenticated client
-- insert its own membership directly, bypassing every guard in the join RPC
-- (status / member limit / valid code) and defeating remove_member (a removed
-- user could re-insert instantly). Drop it so that ALL membership writes go
-- through the SECURITY DEFINER paths below; no INSERT policy remains, so direct
-- inserts are blocked by RLS for authenticated (and anon) roles.
drop policy if exists league_members_insert_self on public.league_members;

-- The creator's own membership is now bootstrapped by a trigger (below), which
-- also makes league creation atomic (single round-trip instead of two).
create or replace function public.add_creator_as_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.league_members (league_id, user_id)
  values (new.id, new.creator_id)
  on conflict do nothing;
  return new;
end;
$$;

create trigger leagues_add_creator_member
  after insert on public.leagues
  for each row execute function public.add_creator_as_member();

-- ============================================ get_league_preview
-- Limited, non-sensitive preview for the join screen. Readable by anon so the
-- preview renders before the wallet connects. Only open/draft leagues resolve.
create or replace function public.get_league_preview(p_invite_code text)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'id', l.id,
    'name', l.name,
    'description', l.description,
    'sport', l.sport,
    'season', l.season,
    'member_count', (select count(*) from public.league_members m where m.league_id = l.id),
    'max_members', l.max_members,
    'scoring_ruleset', l.scoring_ruleset,
    'status', l.status,
    'creator_username', u.username
  )
  from public.leagues l
  join public.users u on u.id = l.creator_id
  where l.invite_code = p_invite_code
    and l.status in ('draft', 'open');
$$;

-- ========================================== join_league_by_code
-- Joins the authenticated user via invite code with limit + duplicate guards.
create or replace function public.join_league_by_code(p_invite_code text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_league public.leagues;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  -- FOR UPDATE serialises concurrent joins on the same league so the member
  -- limit check below cannot be raced (TOCTOU).
  select * into v_league from public.leagues where invite_code = p_invite_code for update;
  if not found then
    raise exception 'invalid_code';
  end if;

  if v_league.status not in ('draft', 'open') then
    raise exception 'not_open';
  end if;

  if exists (
    select 1 from public.league_members
    where league_id = v_league.id and user_id = v_uid
  ) then
    raise exception 'already_member';
  end if;

  select count(*) into v_count from public.league_members where league_id = v_league.id;
  if v_count >= v_league.max_members then
    raise exception 'league_full';
  end if;

  insert into public.league_members (league_id, user_id) values (v_league.id, v_uid);
  return v_league.id;
end;
$$;

-- ========================================== rotate_invite_code
-- Creator-only: replaces the invite code and returns the fresh one.
create or replace function public.rotate_invite_code(p_league_id uuid)
returns text
language plpgsql
security definer
-- pgcrypto (gen_random_bytes) lives in the extensions schema on Supabase
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_new text := encode(gen_random_bytes(6), 'hex');
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not exists (
    select 1 from public.leagues where id = p_league_id and creator_id = v_uid
  ) then
    raise exception 'not_creator';
  end if;

  update public.leagues set invite_code = v_new where id = p_league_id;
  return v_new;
end;
$$;

-- =============================================== remove_member
-- Creator-only: removes a member. The creator cannot remove themselves.
create or replace function public.remove_member(p_league_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_creator uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select creator_id into v_creator from public.leagues where id = p_league_id;
  if v_creator is null then
    raise exception 'invalid_code';
  end if;
  if v_creator <> v_uid then
    raise exception 'not_creator';
  end if;
  if p_user_id = v_creator then
    raise exception 'cannot_remove_creator';
  end if;

  delete from public.league_members where league_id = p_league_id and user_id = p_user_id;
end;
$$;

-- ========================================================== grants
grant execute on function public.get_league_preview(text) to anon, authenticated;
grant execute on function public.join_league_by_code(text) to authenticated;
grant execute on function public.rotate_invite_code(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
