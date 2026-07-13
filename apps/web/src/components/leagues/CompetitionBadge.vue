<script setup lang="ts">
import { ref, watch } from 'vue'
import GradientAvatar from '@/components/GradientAvatar.vue'

/**
 * Single source for showing a bound competition: logo plate + name + season,
 * with a monogram fallback so a missing or broken logo never renders as a
 * broken image. Reused in the picker rows, the detail info row, the matchday
 * waiting state and the header meta.
 */
const props = withDefaults(
  defineProps<{
    name: string
    logoUrl?: string | null
    seasonLabel?: string | null
    plateSize?: number
  }>(),
  { logoUrl: null, seasonLabel: null, plateSize: 28 },
)

const imgFailed = ref(false)
// Retry the logo when the source changes (e.g. switching competition).
watch(
  () => props.logoUrl,
  () => {
    imgFailed.value = false
  },
)
</script>

<template>
  <div class="flex min-w-0 items-center gap-2.5">
    <span
      class="flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/6"
      :style="{ width: `${plateSize}px`, height: `${plateSize}px` }"
    >
      <img
        v-if="logoUrl && !imgFailed"
        :src="logoUrl"
        :alt="`${name} Logo`"
        class="size-full object-contain p-1"
        loading="lazy"
        @error="imgFailed = true"
      />
      <GradientAvatar v-else :seed="name" :initial="name" :size="plateSize" />
    </span>
    <span class="min-w-0">
      <span class="block truncate text-sm font-medium text-(--color-ink)">{{ name }}</span>
      <span
        v-if="seasonLabel"
        class="tabular block font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
      >
        {{ seasonLabel }}
      </span>
    </span>
  </div>
</template>
