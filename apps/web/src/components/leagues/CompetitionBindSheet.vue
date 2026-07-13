<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  useCompetitions,
  useRequestLeagueSync,
  useSetLeagueCompetition,
} from '@/composables/useLeagues'
import Btn from '@/components/Btn.vue'
import CompetitionPicker from './CompetitionPicker.vue'

const props = defineProps<{
  open: boolean
  leagueId: string
  /** Currently bound competition, or null when unassigned. */
  competitionId: number | null
}>()
const emit = defineEmits<{ close: []; bound: [] }>()

const competitions = useCompetitions()
const setCompetition = useSetLeagueCompetition(() => props.leagueId)
const requestSync = useRequestLeagueSync()

const selected = ref<number | null>(props.competitionId)
const error = ref<string | null>(null)

const isChange = computed(() => props.competitionId !== null)
const canConfirm = computed(() => selected.value !== null && selected.value !== props.competitionId)

async function confirm() {
  if (selected.value === null) return
  error.value = null
  try {
    await setCompetition.mutateAsync(selected.value)
    // Fire-and-forget the schedule pull; the binding is what matters, the sync
    // is backed by the 12h throttle + cron and the matchday waiting state.
    void requestSync.mutateAsync(props.leagueId).catch(() => undefined)
    emit('bound')
    emit('close')
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      selected.value = props.competitionId
      error.value = null
      document.addEventListener('keydown', onKeydown)
    } else {
      document.removeEventListener('keydown', onKeydown)
    }
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="emit('close')"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Wettbewerb zuordnen"
          class="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) shadow-2xl sm:rounded-2xl"
        >
          <!-- Header -->
          <div class="flex items-start justify-between p-6 pb-4">
            <div>
              <h2 class="font-(family-name:--font-display) text-lg font-semibold">
                {{ isChange ? 'Wettbewerb ändern' : 'Wettbewerb zuordnen' }}
              </h2>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                Wähl den Wettbewerb, um den in dieser Liga getippt wird.
              </p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-(--color-ink-dim) hover:text-(--color-ink)"
              aria-label="Schließen"
              @click="emit('close')"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                class="size-5"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          <!-- Scrollable picker -->
          <div class="max-h-[70vh] overflow-y-auto px-6 pb-4">
            <CompetitionPicker
              v-model="selected"
              :competitions="competitions.data.value ?? []"
              :loading="competitions.isPending.value"
            />
          </div>

          <!-- Sticky confirm bar -->
          <div class="border-t border-(--color-glass-border) bg-(--color-surface) p-4">
            <p v-if="error" class="mb-2 text-xs text-(--color-loss)">{{ error }}</p>
            <Btn
              variant="primary"
              block
              :disabled="!canConfirm"
              :loading="setCompetition.isPending.value"
              @click="confirm"
            >
              {{ isChange ? 'Ändern' : 'Zuordnen' }}
            </Btn>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--duration-base) var(--ease-spring);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
</style>
