import { computed, onScopeDispose, ref, toValue, type MaybeRefOrGetter } from 'vue'

/**
 * ONE shared 1s ticker for every countdown on the page. Components subscribe
 * via `useNow()`; the interval only runs while at least one subscriber is
 * mounted. Prevents dozens of match cards each spinning their own timer.
 */
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | null = null
let subscribers = 0

/**
 * Subscribe to the shared 1s tick as a reactive `now` ref. Use this to drive
 * time-dependent computeds (e.g. "is this fixture still open?") so they
 * re-evaluate every second and flip exactly at kickoff — not only on refetch.
 */
export function useNow() {
  subscribers += 1
  if (timer === null) {
    now.value = Date.now()
    timer = setInterval(() => {
      now.value = Date.now()
    }, 1000)
  }
  onScopeDispose(() => {
    subscribers -= 1
    if (subscribers === 0 && timer !== null) {
      clearInterval(timer)
      timer = null
    }
  })
  return now
}

export interface CountdownParts {
  /** Milliseconds remaining, clamped at 0. */
  ms: number
  hours: number
  minutes: number
  seconds: number
  /** True once the target time has passed. */
  done: boolean
  /** Zero-padded "HH:MM:SS" (or "MM:SS" under an hour) for tabular display. */
  label: string
}

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

/** Reactive countdown to a target time, driven by the shared ticker. */
export function useCountdown(target: MaybeRefOrGetter<Date | string | number | null | undefined>) {
  const clock = useNow()

  return computed<CountdownParts>(() => {
    const raw = toValue(target)
    const targetMs =
      raw === null || raw === undefined
        ? Number.NaN
        : raw instanceof Date
          ? raw.getTime()
          : typeof raw === 'number'
            ? raw
            : Date.parse(raw)

    if (Number.isNaN(targetMs)) {
      return { ms: 0, hours: 0, minutes: 0, seconds: 0, done: true, label: '00:00' }
    }

    const ms = Math.max(0, targetMs - clock.value)
    const totalSeconds = Math.floor(ms / 1000)
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60
    const label =
      hours > 0
        ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
        : `${pad(minutes)}:${pad(seconds)}`

    return { ms, hours, minutes, seconds, done: ms === 0, label }
  })
}
