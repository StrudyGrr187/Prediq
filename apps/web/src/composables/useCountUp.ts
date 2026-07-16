import { onScopeDispose, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { useReducedMotion } from 'motion-v'

/**
 * Tween a numeric target on change (requestAnimationFrame, ease-out). Honours
 * prefers-reduced-motion: a hard set with no animation. Used for the pool total
 * (PoolPanel) and the prize count-up (ClaimBanner).
 */
export function useCountUp(target: MaybeRefOrGetter<number>, durationMs = 500): Ref<number> {
  const reduced = useReducedMotion()
  const value = ref(toValue(target))
  let raf = 0

  function animateTo(to: number) {
    cancelAnimationFrame(raf)
    if (reduced.value || durationMs <= 0) {
      value.value = to
      return
    }
    const from = value.value
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3)
      value.value = from + (to - from) * eased
      if (t < 1) raf = requestAnimationFrame(step)
      else value.value = to
    }
    raf = requestAnimationFrame(step)
  }

  watch(
    () => toValue(target),
    (to) => animateTo(to),
  )

  onScopeDispose(() => cancelAnimationFrame(raf))

  return value
}
