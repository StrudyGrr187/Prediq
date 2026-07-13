import { onBeforeUnmount, ref } from 'vue'

/**
 * Copy-to-clipboard with a transient "copied" flag (1600ms) for label swaps
 * and the copy-pulse animation. The consuming component wires aria-live.
 */
export function useClipboard(resetMs = 1600) {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return
    }
    copied.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => (copied.value = false), resetMs)
  }

  onBeforeUnmount(() => {
    if (timer) clearTimeout(timer)
  })

  return { copied, copy }
}
