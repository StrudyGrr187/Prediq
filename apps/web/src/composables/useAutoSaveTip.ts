import { computed, onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { outcomeOf, type Outcome } from '@prediq/shared'
import { useUpsertPrediction } from './useMatchday'

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

interface Options {
  leagueId: MaybeRefOrGetter<string>
  fixtureId: number
  /** The server-persisted tip for this fixture, or null when untipped. */
  initial: MaybeRefOrGetter<{ home: number; away: number } | null>
  /** True once the fixture is locked (kickoff passed / not scheduled). */
  disabled: MaybeRefOrGetter<boolean>
}

const DEBOUNCE_MS = 600
const SAVED_LINGER_MS = 1500
const MAX = 99

const TENDENCY_DEFAULTS: Record<Outcome, [number, number]> = {
  home: [1, 0],
  draw: [1, 1],
  away: [0, 1],
}

function clamp(n: number): number {
  return Math.min(MAX, Math.max(0, Math.trunc(Number.isNaN(n) ? 0 : n)))
}

/**
 * Debounced, optimistic auto-save for a single match tip. The SaveIndicator is
 * the only feedback channel (no submit button), so `state` mirrors reality
 * honestly: idle → dirty → saving → saved (→ idle) or → error.
 */
export function useAutoSaveTip(opts: Options) {
  const mutation = useUpsertPrediction(opts.leagueId)

  const start = toValue(opts.initial)
  const home = ref(start?.home ?? 0)
  const away = ref(start?.away ?? 0)
  const placed = ref(start != null)
  const state = ref<SaveState>('idle')

  let saved: { home: number; away: number } | null = start ? { ...start } : null
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let savedTimer: ReturnType<typeof setTimeout> | undefined

  const currentOutcome = computed<Outcome | null>(() =>
    placed.value ? outcomeOf({ home: home.value, away: away.value }) : null,
  )

  // Adopt server updates only when the user isn't mid-edit, so a background
  // refetch never clobbers an in-flight change.
  watch(
    () => toValue(opts.initial),
    (next) => {
      if (state.value === 'dirty' || state.value === 'saving' || state.value === 'error') return
      if (next) {
        home.value = next.home
        away.value = next.away
        placed.value = true
        saved = { ...next }
      }
    },
  )

  function scheduleSave() {
    if (toValue(opts.disabled)) return
    placed.value = true
    state.value = 'dirty'
    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(commit, DEBOUNCE_MS)
  }

  async function commit() {
    if (toValue(opts.disabled)) return
    if (saved && saved.home === home.value && saved.away === away.value) {
      state.value = 'idle'
      return
    }
    state.value = 'saving'
    const snapshot = { home: home.value, away: away.value }
    try {
      await mutation.mutateAsync({
        fixtureId: opts.fixtureId,
        home: snapshot.home,
        away: snapshot.away,
      })
      saved = snapshot
      state.value = 'saved'
      clearTimeout(savedTimer)
      savedTimer = setTimeout(() => {
        if (state.value === 'saved') state.value = 'idle'
      }, SAVED_LINGER_MS)
    } catch {
      state.value = 'error'
    }
  }

  function setScore(field: 'home' | 'away', value: number) {
    if (toValue(opts.disabled)) return
    if (field === 'home') home.value = clamp(value)
    else away.value = clamp(value)
    scheduleSave()
  }

  function setTendency(outcome: Outcome) {
    if (toValue(opts.disabled)) return
    // Already this tendency → keep the user's exact scoreline, just persist.
    if (!placed.value || currentOutcome.value !== outcome) {
      const [h, a] = TENDENCY_DEFAULTS[outcome]
      home.value = h
      away.value = a
    }
    scheduleSave()
  }

  function retry() {
    void commit()
  }

  onScopeDispose(() => {
    clearTimeout(debounceTimer)
    clearTimeout(savedTimer)
  })

  return { home, away, placed, state, currentOutcome, setScore, setTendency, retry }
}
