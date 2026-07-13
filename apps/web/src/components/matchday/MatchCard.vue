<script setup lang="ts">
import { computed, ref } from 'vue'
import { isFixtureOpen, type Fixture } from '@prediq/shared'
import type { PredictionRow } from '@/lib/matchday'
import { formatKickoff } from '@/lib/format'
import { useAutoSaveTip } from '@/composables/useAutoSaveTip'
import { useCountdown, useNow } from '@/composables/useCountdown'
import GradientAvatar from '@/components/GradientAvatar.vue'
import ScoreStepper from './ScoreStepper.vue'
import TendencyChips from './TendencyChips.vue'
import SaveIndicator from './SaveIndicator.vue'
import CountdownPill from './CountdownPill.vue'
import TipReveal from './TipReveal.vue'

const props = defineProps<{
  fixture: Fixture
  leagueId: string
  myPrediction: PredictionRow | null
  others: PredictionRow[]
}>()

// Bind to the shared tick so the card locks + reveals exactly at kickoff,
// collapsing the steppers without waiting for a refetch.
const now = useNow()
const open = computed(() => isFixtureOpen(props.fixture, now.value))
const countdown = useCountdown(() => props.fixture.kickoff_at)
const urgent = computed(
  () => open.value && !countdown.value.done && countdown.value.ms <= 15 * 60 * 1000,
)

const tip = useAutoSaveTip({
  leagueId: () => props.leagueId,
  fixtureId: props.fixture.external_id,
  initial: () =>
    props.myPrediction
      ? { home: props.myPrediction.predicted_home, away: props.myPrediction.predicted_away }
      : null,
  disabled: () => !open.value,
})

const homeCrestError = ref(false)
const awayCrestError = ref(false)

const statusPill = computed(() => {
  switch (props.fixture.status) {
    case 'finished':
      return { label: 'Beendet', class: 'text-(--color-ink-dim)', live: false, urgent: false }
    case 'live':
      return { label: 'Live', class: 'text-(--color-ink)', live: true, urgent: false }
    case 'postponed':
      return { label: 'Verlegt', class: 'text-(--color-ink-dim)', live: false, urgent: false }
    case 'cancelled':
      return { label: 'Abgesagt', class: 'text-(--color-ink-dim)', live: false, urgent: false }
    default:
      return urgent.value
        ? { label: 'Schließt gleich', class: 'text-(--color-accent)', live: false, urgent: true }
        : { label: 'Offen', class: 'text-(--color-ink-faint)', live: false, urgent: false }
  }
})

const result = computed(() => props.fixture.result)
</script>

<template>
  <article class="glass rounded-(--radius-card) p-4">
    <!-- Header -->
    <header class="flex items-center justify-between">
      <span class="tabular font-(family-name:--font-mono) text-xs text-(--color-ink-dim)">
        {{ formatKickoff(fixture.kickoff_at) }}
      </span>
      <span
        class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
        :class="[
          statusPill.urgent ? 'bg-(--color-accent-soft)' : '',
          statusPill.urgent ? 'pill-pulse' : '',
          statusPill.class,
        ]"
      >
        <span
          v-if="statusPill.live"
          class="size-1.5 rounded-full bg-(--color-accent) live-dot"
          aria-hidden="true"
        />
        {{ statusPill.label }}
      </span>
    </header>

    <!-- Result row -->
    <div class="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <!-- Home team -->
      <div class="flex flex-col items-center gap-1.5 text-center">
        <img
          v-if="fixture.home_crest && !homeCrestError"
          :src="fixture.home_crest"
          alt=""
          class="size-9 object-contain"
          @error="homeCrestError = true"
        />
        <GradientAvatar
          v-else
          :seed="String(fixture.home_id ?? fixture.home)"
          :initial="fixture.home"
          :size="36"
        />
        <span class="line-clamp-2 text-xs font-medium text-(--color-ink-dim)">{{
          fixture.home
        }}</span>
      </div>

      <!-- Center: steppers (open) or final/live score (locked) -->
      <div class="flex items-start justify-center gap-2">
        <template v-if="open">
          <ScoreStepper
            :model-value="tip.home.value"
            :placed="tip.placed.value"
            :label="`Tore ${fixture.home}`"
            @update:model-value="tip.setScore('home', $event)"
          />
          <span
            class="pt-9 font-(family-name:--font-mono) text-2xl text-(--color-ink-faint) md:text-3xl"
            >:</span
          >
          <ScoreStepper
            :model-value="tip.away.value"
            :placed="tip.placed.value"
            :label="`Tore ${fixture.away}`"
            @update:model-value="tip.setScore('away', $event)"
          />
        </template>
        <div v-else class="flex items-center gap-2 pt-1">
          <span class="tabular font-(family-name:--font-mono) text-3xl font-semibold md:text-4xl">
            {{ result ? result.home : '–' }}
          </span>
          <span class="font-(family-name:--font-mono) text-2xl text-(--color-ink-faint) md:text-3xl"
            >:</span
          >
          <span class="tabular font-(family-name:--font-mono) text-3xl font-semibold md:text-4xl">
            {{ result ? result.away : '–' }}
          </span>
        </div>
      </div>

      <!-- Away team -->
      <div class="flex flex-col items-center gap-1.5 text-center">
        <img
          v-if="fixture.away_crest && !awayCrestError"
          :src="fixture.away_crest"
          alt=""
          class="size-9 object-contain"
          @error="awayCrestError = true"
        />
        <GradientAvatar
          v-else
          :seed="String(fixture.away_id ?? fixture.away)"
          :initial="fixture.away"
          :size="36"
        />
        <span class="line-clamp-2 text-xs font-medium text-(--color-ink-dim)">{{
          fixture.away
        }}</span>
      </div>
    </div>

    <!-- Tendency chips (open only) -->
    <div v-if="open" class="mt-3 flex justify-center">
      <TendencyChips
        :outcome="tip.currentOutcome.value"
        :home-label="fixture.home"
        :away-label="fixture.away"
        @select="tip.setTendency"
      />
    </div>

    <!-- Reveal (locked) -->
    <div v-else class="mt-3 border-t border-(--color-glass-border) pt-3">
      <TipReveal :fixture="fixture" :my-prediction="myPrediction" :others="others" />
    </div>

    <!-- Footer -->
    <footer class="mt-3 flex items-center justify-between gap-3">
      <SaveIndicator v-if="open" :state="tip.state.value" @retry="tip.retry" />
      <span v-else class="text-xs text-(--color-ink-faint)">Tipp geschlossen</span>
      <CountdownPill v-if="open" :kickoff-at="fixture.kickoff_at" prefix="schließt in" />
    </footer>
  </article>
</template>

<style scoped>
@keyframes pill-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.62;
  }
}
.pill-pulse {
  animation: pill-pulse 1.6s var(--ease-spring) infinite;
}
.live-dot {
  animation: pill-pulse 1.4s var(--ease-spring) infinite;
}
</style>
