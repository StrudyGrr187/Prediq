-- Phase 7 — Identity: one canonical Supabase user id, three ways to sign in
-- (Google OAuth, e-mail magic link, SIWS wallet). See docs/HYBRID-WALLET.md §1.
--
--   * users.wallet_address becomes NULLABLE (Google/e-mail users start without
--     one) and IMMUTABLE once set (trigger). Only service_role writes it, via the
--     SIWS provisioning path or link-wallet (signature-verified).
--   * Profiles are created by a trigger on auth.users. The wallet is taken ONLY
--     from raw_app_meta_data (server-controlled) — never from user_metadata,
--     which a client can set freely on e-mail sign-up.
--   * Admins live in admin_users (service_role-managed), checked by is_admin().

-- ============================================================ users
alter table public.users alter column wallet_address drop not null;

create or replace function public.guard_user_identity()
returns trigger
language plpgsql
as $$
begin
  if old.wallet_address is not null
     and new.wallet_address is distinct from old.wallet_address then
    raise exception 'wallet_immutable';
  end if;
  if new.id <> old.id then
    raise exception 'id_immutable';
  end if;
  return new;
end;
$$;

drop trigger if exists users_identity_guard on public.users;
create trigger users_identity_guard
  before update on public.users
  for each row execute function public.guard_user_identity();

-- ============================================================ auth trigger
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet text := new.raw_app_meta_data ->> 'wallet_address';
begin
  if v_wallet is not null
     and (v_wallet !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
          or exists (select 1 from public.users where wallet_address = v_wallet)) then
    v_wallet := null;
  end if;
  insert into public.users (id, wallet_address)
  values (new.id, v_wallet)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Backfill: every auth user has a profile (older SIWS users already do).
insert into public.users (id)
select u.id from auth.users u
where not exists (select 1 from public.users p where p.id = u.id)
on conflict do nothing;

-- ============================================================ admins
create table if not exists public.admin_users (
  user_id uuid primary key references public.users (id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
revoke all on public.admin_users from anon, authenticated;
grant all on public.admin_users to service_role;

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select auth.uid() is not null
     and exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

-- Raises unless the caller is an admin — first line of every admin RPC.
create or replace function public.assert_admin()
returns void
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
end;
$$;

-- Append-only record of every admin action (who, what, on what, why).
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.users (id),
  action text not null check (char_length(action) between 2 and 64),
  target_type text,
  target_id text,
  reason text check (reason is null or char_length(reason) <= 500),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_log_created_idx on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from anon, authenticated;
grant all on public.admin_audit_log to service_role;

create or replace function public.admin_audit_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_append_only';
end;
$$;

drop trigger if exists admin_audit_log_append_only on public.admin_audit_log;
create trigger admin_audit_log_append_only
  before update or delete on public.admin_audit_log
  for each row execute function public.admin_audit_append_only();

-- assert_admin() + write the audit row in one call. Returns the admin's id.
create or replace function public.admin_begin(
  p_action text,
  p_target_type text default null,
  p_target_id text default null,
  p_reason text default null,
  p_details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.assert_admin();
  insert into public.admin_audit_log (admin_id, action, target_type, target_id, reason, details)
  values (auth.uid(), p_action, p_target_type, p_target_id, nullif(btrim(p_reason), ''),
          coalesce(p_details, '{}'::jsonb));
  return auth.uid();
end;
$$;

-- ============================================================ nonces
-- A wallet-link nonce is bound to the signed-in user that requested it.
alter table public.auth_nonces add column if not exists user_id uuid
  references public.users (id) on delete cascade;
create index if not exists auth_nonces_expires_idx on public.auth_nonces (expires_at);

-- ============================================================ profile RPCs
create or replace function public.get_my_profile()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'id', p.id,
    'wallet_address', p.wallet_address,
    'username', p.username,
    'email', case when a.email like '%@wallet.prediq.internal' then null else a.email end,
    'providers', coalesce(a.raw_app_meta_data -> 'providers', '[]'::jsonb),
    'is_admin', exists (select 1 from public.admin_users x where x.user_id = p.id),
    'created_at', p.created_at
  )
  from public.users p
  join auth.users a on a.id = p.id
  where p.id = auth.uid();
$$;

-- Service-only: attach a SIGNATURE-VERIFIED wallet to an account (link-wallet).
create or replace function public.link_wallet(p_user_id uuid, p_address text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
begin
  if p_address is null or p_address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then
    raise exception 'invalid_address';
  end if;
  select wallet_address into v_current from public.users where id = p_user_id for update;
  if not found then
    raise exception 'user_not_found';
  end if;
  if v_current = p_address then
    return;
  end if;
  if v_current is not null then
    raise exception 'already_linked';
  end if;
  if exists (select 1 from public.users where wallet_address = p_address) then
    raise exception 'wallet_taken';
  end if;
  update public.users set wallet_address = p_address where id = p_user_id;
end;
$$;

-- ============================================================ grants
revoke execute on function public.guard_user_identity() from public, anon, authenticated;
revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;
revoke execute on function public.link_wallet(uuid, text) from public, anon, authenticated;
revoke execute on function public.assert_admin() from public, anon, authenticated;
revoke execute on function public.admin_audit_append_only() from public, anon, authenticated;
revoke execute on function public.admin_begin(text, text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.is_admin() from public, anon;
revoke execute on function public.get_my_profile() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.get_my_profile() to authenticated;
grant execute on function public.assert_admin() to authenticated;
grant execute on all functions in schema public to service_role;
