import { ref, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'

/**
 * Gates an action behind wallet auth. If already signed in, the action runs
 * immediately; otherwise the caller opens the wallet modal (via `modalOpen`)
 * and the pending action fires once SIWS completes.
 */
export function useAuthGate() {
  const auth = useAuthStore()
  const modalOpen = ref(false)
  let pending: (() => void) | null = null

  /** Run `action` now if authenticated, else prompt the wallet flow first. */
  function run(action: () => void): void {
    if (auth.isAuthenticated) {
      action()
      return
    }
    pending = action
    modalOpen.value = true
  }

  watch(
    () => auth.isAuthenticated,
    (isAuth) => {
      if (isAuth && pending) {
        const action = pending
        pending = null
        modalOpen.value = false
        action()
      }
    },
  )

  function cancel(): void {
    pending = null
    modalOpen.value = false
  }

  return { modalOpen, run, cancel }
}
