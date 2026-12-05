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

/** Live scores and final whistles land via the sync/sim cron, not realtime. */
const IN_PLAY_POLL_MS = 20_000
const MAX_IDLE_POLL_MS = 10 * 60_000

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
    refetchInterval: (query) => {
      const syncMs = refetchMs ? toValue(refetchMs) : false
      if (syncMs) return syncMs
      // While anything is kicked off but not final, keep scores and status fresh;
      // otherwise wake up shortly after the next kickoff (capped) to notice it.
      const now = Date.now()
      const data = query.state.data ?? []
      const inPlay = data.some(
        (f) => f.status === 'live' || (f.status === 'scheduled' && Date.parse(f.kickoff_at) <= now),
      )
      if (inPlay) return IN_PLAY_POLL_MS
      const next = Math.min(
        ...data.filter((f) => f.status === 'scheduled').map((f) => Date.parse(f.kickoff_at)),
      )
      if (!Number.isFinite(next)) return false
      return Math.min(Math.max(next - now + 5_000, IN_PLAY_POLL_MS), MAX_IDLE_POLL_MS)
    },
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
export function useScores(
  leagueId: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  const qc = useQueryClient()
  const enabled = computed(() => toValue(options.enabled ?? true))
  const query = useQuery({
    queryKey: computed(() => matchdayKeys.scores(toValue(leagueId))),
    queryFn: () => fetchScores(toValue(leagueId)),
    enabled,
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
      () => [toValue(leagueId), enabled.value] as const,
      ([id, on], _prev, onCleanup) => {
        teardown()
        if (id && on) subscribe(id)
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
