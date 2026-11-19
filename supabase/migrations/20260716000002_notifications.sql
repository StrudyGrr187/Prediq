-- Prediq — Phase 4: in-app notifications
-- Enables realtime publication for notifications table, adds notification triggers
-- for member joins and league status changes, and provides mark-as-read RPCs.

-- 1. Realtime streaming for notifications
alter publication supabase_realtime add table public.notifications;

-- 2. Mark single notification as read
create or replace function public.mark_notification_read(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  update public.notifications
  set read_at = now()
  where id = p_notification_id
    and user_id = auth.uid()
    and read_at is null;

  return found;
end;
$$;

-- 3. Mark all notifications as read
create or replace function public.mark_all_notifications_read()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  update public.notifications
  set read_at = now()
  where user_id = auth.uid()
    and read_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 4. Trigger: Notify league creator when a new member joins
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

  select coalesce(username, truncate(wallet_address, 8)) as display_name into v_joiner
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

drop trigger if exists tr_notify_on_member_joined on public.league_members;
create trigger tr_notify_on_member_joined
  after insert on public.league_members
  for each row execute function public.notify_on_member_joined();

-- 5. Trigger: Notify members on league status changes (locked/live, settled, cancelled)
create or replace function public.notify_on_league_status_changed()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if old.status = new.status or new.status in ('draft', 'open') then
    return new;
  end if;

  insert into public.notifications (user_id, type, payload)
  select
    lm.user_id,
    'league_status',
    jsonb_build_object(
      'league_id', new.id,
      'league_name', new.name,
      'status', new.status,
      'old_status', old.status
    )
  from public.league_members lm
  where lm.league_id = new.id;

  return new;
end;
$$;

drop trigger if exists tr_notify_on_league_status_changed on public.leagues;
create trigger tr_notify_on_league_status_changed
  after update of status on public.leagues
  for each row execute function public.notify_on_league_status_changed();

-- Grants
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;
