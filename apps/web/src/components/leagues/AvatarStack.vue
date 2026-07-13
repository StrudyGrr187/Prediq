<script setup lang="ts">
import { computed } from 'vue'
import GradientAvatar from '@/components/GradientAvatar.vue'

const props = withDefaults(
  defineProps<{
    members: { seed: string; initial?: string | null; label?: string | null }[]
    max?: number
    size?: number
  }>(),
  { max: 5, size: 28 },
)

const shown = computed(() => props.members.slice(0, props.max))
const overflow = computed(() => Math.max(0, props.members.length - props.max))
</script>

<template>
  <div class="flex items-center" :aria-label="`${members.length} Mitglieder`">
    <span
      v-for="(m, i) in shown"
      :key="m.seed + i"
      class="rounded-full ring-2 ring-(--color-surface)"
      :style="{
        marginLeft: i === 0 ? '0' : `-${Math.round(size * 0.32)}px`,
        zIndex: shown.length - i,
      }"
    >
      <GradientAvatar :seed="m.seed" :initial="m.initial ?? null" :size="size" />
    </span>
    <span
      v-if="overflow > 0"
      class="tabular ml-[-6px] inline-flex items-center justify-center rounded-full bg-(--color-surface-raised) font-(family-name:--font-mono) text-(--color-ink-dim) ring-2 ring-(--color-surface)"
      :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.38)}px` }"
    >
      +{{ overflow }}
    </span>
  </div>
</template>
