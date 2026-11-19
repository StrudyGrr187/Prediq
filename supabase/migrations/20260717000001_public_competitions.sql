-- The competition catalog is public reference data used by Discover and the
-- unauthenticated create/join surfaces. Keep writes service-role only.
drop policy if exists competitions_select on public.competitions;

create policy competitions_select on public.competitions
  for select to anon, authenticated using (true);

grant select on public.competitions to anon;
grant select on public.competitions to authenticated;
