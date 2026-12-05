<script setup lang="ts">
import { computed, useId } from 'vue'
import type { Competition } from '@prediq/shared'
import CompetitionBadge from './CompetitionBadge.vue'

/**
 * Reusable single-column competition list. Hosted in the wizard (skippable, no
 * confirm — selection flows straight into the form) and in the bind sheet
 * (confirm button lives in the host). No tile grid, no auto-advance.
 */
const props = withDefaults(
  defineProps<{
    competitions: Competition[]
    modelValue: number | null
    loading?: boolean
    /** Show the "Später zuordnen" ghost affordance that clears the selection. */
    skippable?: boolean
  }>(),
  { loading: false, skippable: false },
)

const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>()

const groupName = useId()

/**
 * Country → competitions. The simulated Testumgebung leads (instant matchdays
 * for test rounds), then Deutschland (primary audience); europäische
 * Wettbewerbe close the list, everything else is alphabetical in between.
 */
const groups = computed(() => {
  const map = new Map<string, Competition[]>()
  for (const c of props.competitions) {
    const list = map.get(c.country) ?? []
    list.push(c)
    map.set(c.country, list)
  }
  const WEIGHTS: Record<string, number> = { Testumgebung: -1, Deutschland: 0, Europa: 2 }
  const weight = (country: string) => WEIGHTS[country] ?? 1
  return [...map.entries()].sort(([a], [b]) => weight(a) - weight(b) || a.localeCompare(b, 'de'))
})

function select(id: number) {
  emit('update:modelValue', id)
}
function clear() {
  emit('update:modelValue', null)
}
</script>

<template>
  <div>
    <!-- Loading skeletons -->
    <div v-if="loading" class="flex flex-col gap-2">
      <div
        v-for="i in 5"
        :key="i"
        class="glass h-14 animate-pulse rounded-(--radius-control)"
        aria-hidden="true"
      />
    </div>

    <div v-else role="radiogroup" aria-label="Wettbewerb auswählen" class="flex flex-col gap-4">
      <div v-for="[country, items] in groups" :key="country" class="flex flex-col gap-2">
        <h3 class="text-xs font-semibold tracking-wide text-(--color-ink-faint) uppercase">
          {{ country }}
        </h3>
        <label
          v-for="c in items"
          :key="c.competition_id"
          class="glass flex min-h-14 cursor-pointer items-center gap-3 rounded-(--radius-control) px-3.5 py-3 transition-[border-color,background-color,opacity] duration-(--duration-fast) has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--color-accent)"
          :class="
            modelValue === c.competition_id
              ? '!border-(--color-accent) !bg-(--color-accent-soft)'
              : 'opacity-80 hover:opacity-100'
          "
        >
          <input
            type="radio"
            class="sr-only"
            :name="groupName"
            :value="c.competition_id"
            :checked="modelValue === c.competition_id"
            @change="select(c.competition_id)"
          />
          <CompetitionBadge
            class="flex-1"
            :name="c.name"
            :logo-url="c.logo_url"
            :season-label="c.season_label"
            :plate-size="36"
          />
          <span
            v-if="modelValue === c.competition_id"
            class="shrink-0 text-(--color-accent)"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-5"
            >
              <path d="m5 12.5 4.5 4.5L19 6.5" />
            </svg>
          </span>
        </label>
      </div>

      <!-- Skip affordance (wizard only): clears the current selection. -->
      <div v-if="skippable && modelValue !== null" class="pt-1">
        <button
          type="button"
          class="text-sm font-medium text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink)"
          @click="clear"
        >
          Später zuordnen
        </button>
      </div>
    </div>
  </div>
</template>
