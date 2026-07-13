import { computed, onScopeDispose, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import {
  fetchFixtures,
  fetchPredictions,
  fetchScores,
  upsertPrediction,
  type PredictionRow,
} from '@/lib/matchday'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'

export const matchdayKeys = {
  fixtures: (competitionId: number | null, season: string | null) =>
    ['fixtures', competitionId, season] as const,
  predictions: (leagueId: string) => ['predictions', leagueId] as const,
  scores: (leagueId: string) => ['scores', leagueId] as const,
}

/** All fixtures for the league's bound competition + season. */
export function useFixtures(
  competitionId: MaybeRefOrGetter<number | null>,
  season: MaybeRefOrGetter<string | null>,
  /** Poll while the schedule is still syncing (waiting state); false = off. */
  refetchMs?: MaybeRefOrGetter<number | false>,
) {
  return useQuery({
    queryKey: computed(() => matchdayKeys.fixtures(toValue(competitionId), toValue(season))),
    queryFn: () => fetchFixtures(toValue(competitionId) as number, toValue(season) as string),
    enabled: computed(() => toValue(competitionId) != null && !!toValue(season)),
    refetchInterval: computed(() => (refetchMs ? toValue(refetchMs) : false)),
  })
}

/** Tips the current user may see (own always; others after kickoff). */
export function usePredictions(leagueId: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => matchdayKeys.predictions(toValue(leagueId))),
    queryFn: () => fetchPredictions(toValue(leagueId)),
  })
}

/** Leaderboard standings with live updates from the `scores` realtime channel. */
export function useScores(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: computed(() => matchdayKeys.scores(toValue(leagueId))),
    queryFn: () => fetchScores(toValue(leagueId)),
  })

  if (supabase) {
    const client = supabase
    let channel: ReturnType<typeof client.channel> | null = null

    const subscribe = (id: string) => {
      channel = client
        .channel(`scores:${id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'scores', filter: `league_id=eq.${id}` },
          () => {
            void qc.invalidateQueries({ queryKey: matchdayKeys.scores(id) })
          },
        )
        .subscribe()
    }
    const teardown = () => {
      if (channel) {
        void client.removeChannel(channel)
        channel = null
      }
    }

    watch(
      () => toValue(leagueId),
      (id, _prev, onCleanup) => {
        teardown()
        if (id) subscribe(id)
        onCleanup(teardown)
      },
      { immediate: true },
    )
    onScopeDispose(teardown)
  }

  return query
}

/**
 * Auto-save a tip optimistically: the predictions cache updates immediately so
 * the SaveIndicator can flip idle → saved without a round-trip; on error the
 * previous cache is restored and the caller surfaces the failure.
 */
export function useUpsertPrediction(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const auth = useAuthStore()

  return useMutation({
    mutationFn: (vars: { fixtureId: number; home: number; away: number }) =>
      upsertPrediction({
        league_id: toValue(leagueId),
        fixture_id: vars.fixtureId,
        predicted_home: vars.home,
        predicted_away: vars.away,
      }),
    onMutate: async (vars) => {
      const key = matchdayKeys.predictions(toValue(leagueId))
      await qc.cancelQueries({ queryKey: key })
      const previous = qc.getQueryData<PredictionRow[]>(key)
      const me = auth.user
      if (me) {
        const next: PredictionRow[] = [...(previous ?? [])]
        const idx = next.findIndex((p) => p.fixture_id === vars.fixtureId && p.user_id === me.id)
        const row: PredictionRow = {
          user_id: me.id,
          fixture_id: vars.fixtureId,
          predicted_home: vars.home,
          predicted_away: vars.away,
          locked_at: null,
          user: { id: me.id, username: me.username, wallet_address: me.wallet_address },
        }
        if (idx >= 0) next[idx] = row
        else next.push(row)
        qc.setQueryData(key, next)
      }
      return { previous }
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        qc.setQueryData(matchdayKeys.predictions(toValue(leagueId)), context.previous)
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: matchdayKeys.predictions(toValue(leagueId)) })
    },
  })
}
