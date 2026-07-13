<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import Btn from '@/components/Btn.vue'

withDefaults(defineProps<{ variant?: 'primary' | 'secondary' }>(), { variant: 'secondary' })

const router = useRouter()
const open = ref(false)
const code = ref('')
const input = ref<HTMLInputElement | null>(null)
const root = ref<HTMLElement | null>(null)

async function toggle() {
  open.value = !open.value
  if (open.value) {
    await nextTick()
    input.value?.focus()
  }
}

function submit() {
  const trimmed = code.value.trim()
  if (!trimmed) return
  open.value = false
  code.value = ''
  void router.push(`/join/${encodeURIComponent(trimmed)}`)
}

function onClickOutside(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false
}
document.addEventListener('click', onClickOutside)
onBeforeUnmount(() => document.removeEventListener('click', onClickOutside))
</script>

<template>
  <div ref="root" class="relative">
    <Btn :variant="variant" aria-haspopup="dialog" :aria-expanded="open" @click="toggle">
      Mit Code beitreten
    </Btn>

    <Transition name="pop">
      <div
        v-if="open"
        role="dialog"
        aria-label="Mit Code beitreten"
        class="absolute right-0 z-30 mt-2 w-72 rounded-(--radius-card) border border-(--color-glass-border) bg-(--color-surface) p-4 shadow-2xl"
      >
        <label class="text-xs font-medium text-(--color-ink-dim)" for="join-code-input">
          Einladungscode
        </label>
        <form class="mt-1.5 flex gap-2" @submit.prevent="submit">
          <input
            id="join-code-input"
            ref="input"
            v-model="code"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="z. B. a1b2c3…"
            class="tabular glass min-w-0 flex-1 rounded-(--radius-control) px-3 py-2 font-(family-name:--font-mono) text-sm outline-none placeholder:text-(--color-ink-faint) focus-visible:border-(--color-accent)/50"
          />
          <Btn type="submit" size="sm" :disabled="!code.trim()">Los</Btn>
        </form>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.pop-enter-active,
.pop-leave-active {
  transition:
    opacity var(--duration-fast) var(--ease-spring),
    transform var(--duration-fast) var(--ease-spring);
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
