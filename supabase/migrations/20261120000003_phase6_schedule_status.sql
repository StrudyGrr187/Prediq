-- Phase 6: keep the creator-or-member guard and let the UI distinguish a
-- failed schedule pull (has_error) from a pending one, instead of spinning forever.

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
  -- Creator OR member (see 20261120000001): a paid-league creator has no
  -- league_members row while the league is still a draft.
  if not exists (
    select 1 from public.leagues l
    where l.id = p_league_id
      and (l.creator_id = auth.uid() or public.is_league_member(p_league_id))
  ) then
    raise exception 'not_member';
  end if;

  select competition_id, season into v_competition, v_season
  from public.leagues where id = p_league_id;

  if v_competition is null or v_season is null then
    return jsonb_build_object(
      'bound', false, 'has_predictions', false,
      'schedule_synced_at', null, 'results_synced_at', null,
      'has_error', false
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

grant execute on function public.league_binding_status(uuid) to authenticated;
