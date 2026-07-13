<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  rank: number | null
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
}>()

const parts = computed(() => [
  `${props.exactHits} ${props.exactHits === 1 ? 'exakter' : 'exakte'} Treffer`,
  `${props.goalDiffHits} Tordifferenz-Treffer`,
  `${props.tendencyHits} Tendenz-Treffer`,
])
</script>

<template>
  <div class="px-2 pb-2 pl-12">
    <p class="text-[11px] text-(--color-ink-faint)">
      <template v-if="rank !== null">Warum Platz {{ rank }}?</template>
      <template v-else>Wertung</template>
    </p>
    <p class="tabular mt-0.5 font-(family-name:--font-mono) text-xs text-(--color-ink-dim)">
      {{ parts.join(' · ') }}
    </p>
  </div>
</template>
