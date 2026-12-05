<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { motion, useReducedMotion } from 'motion-v'
import { isFixtureOpen, type CompetitionEmbed, type Fixture } from '@prediq/shared'
import { useFixtures, usePredictions } from '@/composables/useMatchday'
import { useLeagueBindingStatus } from '@/composables/useLeagues'
import { useNow } from '@/composables/useCountdown'
import type { PredictionRow } from '@/lib/matchday'
import Btn from '@/components/Btn.vue'
import EmptyState from '@/components/EmptyState.vue'
import CompetitionBadge from '@/components/leagues/CompetitionBadge.vue'
import MatchdayHeader from '@/components/matchday/MatchdayHeader.vue'
import MatchCard from '@/components/matchday/MatchCard.vue'

const props = defineProps<{
  leagueId: string
  competitionId: number | null
  season: string | null
  competition: CompetitionEmbed | null
  currentUserId: string | null
  myScore: { rank: number | null; points: number } | null
  isAdmin: boolean
  /** Ledger leagues cover a fixed range; tips outside it are rejected server-side. */
  matchdayFrom?: number | null
  matchdayTo?: number | null
}>()

const emit = defineEmits<{ bind: []; retrySync: [] }>()

const reduced = useReducedMotion()

const bound = computed(() => props.competitionId !== null && !!props.season)

// While a bound league's schedule pull is still pending, the fixtures query
// polls so the waiting state resolves the moment the sync lands.
const binding = useLeagueBindingStatus(() => props.leagueId, { enabled: () => bound.value })

// The schedule pull for a bound league hasn't completed yet. Depends only on
// the binding query — the fixtures query below derives its poll interval from
// this, so it must not reference fixturesQuery (circular otherwise).
const syncPending = computed(
  () =>
    binding.data.value?.bound === true &&
    binding.data.value.schedule_synced_at === null &&
    !binding.data.value.has_error,
)

const syncFailed = computed(
  () =>
    binding.data.value?.bound === true &&
    binding.data.value.schedule_synced_at === null &&
    binding.data.value.has_error,
)

const fixturesQuery = useFixtures(
  () => props.competitionId,
  () => props.season,
  () => (syncPending.value ? 30_000 : false),
)
const predictionsQuery = usePredictions(() => props.leagueId)

// Shared tick so open/tipped counts flip exactly at kickoff, in lockstep with
// the cards' own lock/reveal — not only after the next refetch.
const now = useNow()

function inLeagueRange(matchday: number | null): boolean {
  const from = props.matchdayFrom ?? null
  const to = props.matchdayTo ?? null
  if (from === null || to === null) return true
  return matchday !== null && matchday >= from && matchday <= to
}

const fixtures = computed<Fixture[]>(() =>
  (fixturesQuery.data.value ?? []).filter((f) => inLeagueRange(f.matchday)),
)

// Bound, sync pending, and nothing has arrived — show the "spielplan wird
// geladen" waiting state instead of the static empty state.
const waitingForSync = computed(
  () =>
    bound.value &&
    !fixturesQuery.isPending.value &&
    fixtures.value.length === 0 &&
    syncPending.value,
)

/** fixtureId → { mine, others } split by the current user. */
const predictionsByFixture = computed(() => {
  const map = new Map<number, { mine: PredictionRow | null; others: PredictionRow[] }>()
  for (const p of predictionsQuery.data.value ?? []) {
    const entry = map.get(p.fixture_id) ?? { mine: null, others: [] }
    if (p.user_id === props.currentUserId) entry.mine = p
    else entry.others.push(p)
    map.set(p.fixture_id, entry)
  }
  return map
})

/** Distinct matchdays present, ascending; null (cup rounds) sorts last. */
const matchdays = computed<(number | null)[]>(() => {
  const set = new Set<number | null>()
  for (const f of fixtures.value) set.add(f.matchday)
  return [...set].sort((a, b) => {
    if (a === null) return 1
    if (b === null) return -1
    return a - b
  })
})

const selected = ref<number | null | undefined>(undefined)

// Default to the matchday of the next open fixture, else the last available.
watch(
  [fixtures, matchdays],
  () => {
    if (selected.value !== undefined || matchdays.value.length === 0) return
    const nextOpen = fixtures.value.find((f) => isFixtureOpen(f))
    selected.value = nextOpen ? nextOpen.matchday : matchdays.value[matchdays.value.length - 1]
  },
  { immediate: true },
)

const selectedIndex = computed(() => matchdays.value.findIndex((m) => m === selected.value))
const canPrev = computed(() => selectedIndex.value > 0)
const canNext = computed(
  () => selectedIndex.value >= 0 && selectedIndex.value < matchdays.value.length - 1,
)

function step(delta: number) {
  const next = matchdays.value[selectedIndex.value + delta]
  if (next !== undefined) selected.value = next
}

const matchdayLabel = computed(() =>
  selected.value !== null && selected.value !== undefined ? `Spieltag ${selected.value}` : 'Spiele',
)

const currentFixtures = computed(() =>
  fixtures.value
    .filter((f) => f.matchday === selected.value)
    .sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at)),
)

const openFixtures = computed(() =>
  currentFixtures.value.filter((f) => isFixtureOpen(f, now.value)),
)
const openCount = computed(() => openFixtures.value.length)
const tippedCount = computed(
  () =>
    currentFixtures.value.filter((f) => predictionsByFixture.value.get(f.external_id)?.mine).length,
)
const nextDeadline = computed(() => openFixtures.value[0]?.kickoff_at ?? null)
/** Nothing left to tip: is the matchday still being played or over? */
const isMatchdayOver = computed(
  () =>
    currentFixtures.value.length > 0 &&
    currentFixtures.value.every((f) => f.status !== 'scheduled' && f.status !== 'live'),
)

function forFixture(id: number) {
  return predictionsByFixture.value.get(id) ?? { mine: null, others: [] }
}
</script>

<template>
  <EmptyState
    v-if="!bound"
    title="Noch keinem Wettbewerb zugeordnet"
    :description="
      isAdmin
        ? 'Ordne einen Wettbewerb zu, dann erscheinen hier die Spiele zum Tippen.'
        : 'Sobald diese Liga einem Wettbewerb zugeordnet ist, erscheinen hier die Spiele. Frag den Liga-Admin, den Wettbewerb zuzuordnen.'
    "
  >
    <template v-if="isAdmin" #action>
      <Btn variant="primary" @click="emit('bind')">Wettbewerb zuordnen</Btn>
    </template>
  </EmptyState>

  <div v-else-if="fixturesQuery.isPending.value" class="flex flex-col gap-3">
    <div
      v-for="i in 4"
      :key="i"
      class="glass h-40 animate-pulse rounded-(--radius-card)"
      aria-hidden="true"
    />
  </div>

  <div v-else-if="fixturesQuery.isError.value" class="glass rounded-(--radius-card) p-5">
    <h2 class="font-(family-name:--font-display) text-base font-semibold">
      Spielplan konnte nicht geladen werden
    </h2>
    <p class="mt-1 text-sm text-(--color-ink-dim)">
      Die Spieldaten konnten nicht gelesen werden. Bitte versuche es erneut.
    </p>
    <Btn variant="secondary" class="mt-4" @click="fixturesQuery.refetch()"> Erneut laden </Btn>
  </div>

  <!-- Waiting: bound, schedule still syncing, no fixtures yet. -->
  <div v-else-if="waitingForSync" class="flex flex-col gap-5">
    <CompetitionBadge
      v-if="competition"
      :name="competition.name"
      :logo-url="competition.logo_url"
      :season-label="competition.season_label"
      :plate-size="36"
    />
    <div class="flex items-center gap-2 text-sm text-(--color-ink-dim)">
      <span>Spielplan wird geladen …</span>
      <span class="flex items-center gap-1" aria-hidden="true">
        <motion.span
          v-for="i in 3"
          :key="i"
          class="size-1.5 rounded-full bg-(--color-accent)"
          :initial="{ opacity: 0.3 }"
          :animate="reduced ? { opacity: 0.6 } : { opacity: [0.3, 1, 0.3] }"
          :transition="
            reduced
              ? undefined
              : { duration: 1.2, repeat: Infinity, ease: 'easeInOut', delay: (i - 1) * 0.15 }
          "
        />
      </span>
    </div>
    <div class="flex flex-col gap-3">
      <div
        v-for="i in 4"
        :key="i"
        class="glass h-40 animate-pulse rounded-(--radius-card)"
        aria-hidden="true"
      />
    </div>
  </div>

  <div v-else-if="syncFailed" class="glass flex flex-col gap-4 rounded-(--radius-card) p-5">
    <CompetitionBadge
      v-if="competition"
      :name="competition.name"
      :logo-url="competition.logo_url"
      :season-label="competition.season_label"
      :plate-size="36"
    />
    <div>
      <h2 class="font-(family-name:--font-display) text-base font-semibold">
        Spielplan konnte nicht geladen werden
      </h2>
      <p class="mt-1 text-sm text-(--color-ink-dim)">
        Die Spieldaten kamen gerade nicht an. Versuch es in ein paar Minuten noch einmal.
      </p>
    </div>
    <Btn v-if="isAdmin" variant="secondary" class="self-start" @click="emit('retrySync')">
      Erneut versuchen
    </Btn>
    <p v-else class="text-xs text-(--color-ink-faint)">
      Bitte den Liga-Admin, den Spielplan-Sync erneut zu starten.
    </p>
  </div>

  <EmptyState
    v-else-if="fixtures.length === 0"
    title="Noch keine Spiele"
    description="Der Spielplan für diesen Wettbewerb wurde noch nicht synchronisiert. Schau gleich nochmal vorbei."
  />

  <div v-else class="grid gap-6 md:grid-cols-[1fr_260px]">
    <!-- Main column: match card stack -->
    <div class="mx-auto flex w-full max-w-[640px] min-w-0 flex-col gap-3 md:order-first">
      <MatchdayHeader
        :matchday="selected ?? null"
        :can-prev="canPrev"
        :can-next="canNext"
        :open-count="openCount"
        :total-count="currentFixtures.length"
        :next-deadline="nextDeadline"
        :is-over="isMatchdayOver"
        @prev="step(-1)"
        @next="step(1)"
      />
      <MatchCard
        v-for="fixture in currentFixtures"
        :key="fixture.external_id"
        :fixture="fixture"
        :league-id="leagueId"
        :my-prediction="forFixture(fixture.external_id).mine"
        :others="forFixture(fixture.external_id).others"
      />
    </div>

    <!-- Sidebar -->
    <aside class="md:order-last">
      <div class="sticky top-4 flex flex-col gap-4">
        <!-- Matchday switcher -->
        <div class="glass hidden rounded-(--radius-card) p-4 md:block">
          <h3 class="text-xs font-semibold text-(--color-ink-dim)">Spieltag</h3>
          <div class="mt-2 flex items-center justify-between">
            <button
              type="button"
              class="flex size-9 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:opacity-30"
              :disabled="!canPrev"
              aria-label="Vorheriger Spieltag"
              @click="step(-1)"
            >
              <svg
                viewBox="0 0 24 24"
                class="size-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <span class="font-(family-name:--font-display) text-sm font-semibold">{{
              matchdayLabel
            }}</span>
            <button
              type="button"
              class="flex size-9 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:opacity-30"
              :disabled="!canNext"
              aria-label="Nächster Spieltag"
              @click="step(1)"
            >
              <svg
                viewBox="0 0 24 24"
                class="size-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </div>

        <!-- Own position -->
        <div v-if="myScore && myScore.rank !== null" class="glass rounded-(--radius-card) p-4">
          <h3 class="text-xs font-semibold text-(--color-ink-dim)">Deine Position</h3>
          <p class="tabular mt-1 font-(family-name:--font-mono) text-lg font-semibold">
            Platz {{ myScore.rank }} · {{ myScore.points }} Pkt
          </p>
        </div>

        <!-- Mini summary -->
        <div class="glass rounded-(--radius-card) p-4">
          <h3 class="text-xs font-semibold text-(--color-ink-dim)">Dieser Spieltag</h3>
          <p class="tabular mt-1 font-(family-name:--font-mono) text-sm text-(--color-ink-dim)">
            {{ openCount }} offen · {{ tippedCount }} getippt
          </p>
        </div>
      </div>
    </aside>
  </div>
</template>
