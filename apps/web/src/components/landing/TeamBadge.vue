<script setup lang="ts">
import { computed } from 'vue'

/** Club crest, or a two-letter monogram when the feed has none (test league). */
const props = withDefaults(
  defineProps<{ name: string; crest?: string | null; size?: 'sm' | 'md' }>(),
  {
    crest: null,
    size: 'md',
  },
)

const PREFIXES = new Set(['fc', 'sv', 'vfr', 'vfb', 'vfl', 'tsv', 'sc', 'fsv', 'bsc', 'sg', 'tsg'])

const initials = computed(() => {
  const words = props.name.split(/[\s-]+/).filter((w) => /\p{L}/u.test(w))
  const core = words.filter((w) => !PREFIXES.has(w.toLowerCase()))
  const pick = core.length > 0 ? core : words
  const letters = pick.length >= 2 ? `${pick[0]![0]}${pick[1]![0]}` : (pick[0]?.slice(0, 2) ?? '?')
  return letters.toUpperCase()
})

const box = computed(() => (props.size === 'sm' ? 'size-6 text-[9px]' : 'size-8 text-[11px]'))
</script>

<template>
  <img
    v-if="crest"
    :src="crest"
    :alt="name"
    class="shrink-0 object-contain"
    :class="box"
    loading="lazy"
  />
  <span
    v-else
    class="grid shrink-0 place-items-center rounded-lg bg-white/6 font-(family-name:--font-display) font-semibold tracking-wide text-(--color-ink-dim) ring-1 ring-white/10"
    :class="box"
    aria-hidden="true"
  >
    {{ initials }}
  </span>
</template>
