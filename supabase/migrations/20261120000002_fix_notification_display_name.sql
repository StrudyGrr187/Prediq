-- PostgreSQL has no truncate(text, integer) function. Use left() for the
-- notification fallback display name so paid joins can commit successfully.
create or replace function public.notify_on_member_joined()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_league record;
  v_joiner record;
begin
  select id, name, creator_id into v_league
  from public.leagues
  where id = new.league_id;

  if not found or v_league.creator_id = new.user_id then
    return new;
  end if;

  select coalesce(username, left(wallet_address, 8)) as display_name into v_joiner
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
      'member_name', coalesce(v_joiner.display_name, 'Neues Mitglied')
    )
  );

  return new;
end;
$$;
