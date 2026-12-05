<script setup lang="ts">
import { computed } from 'vue'
import { formatUsdc } from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useMyWallet } from '@/composables/useWallet'
import { useMyLeagues } from '@/composables/useLeagues'
import { useDashboardFeed, useUserStats } from '@/composables/useStats'
import WalletButton from '@/components/WalletButton.vue'
import Btn from '@/components/Btn.vue'
import CountdownPill from '@/components/matchday/CountdownPill.vue'

const myWallet = useMyWallet()
const auth = useAuthStore()
const leagues = useMyLeagues()
const stats = useUserStats()
const feed = useDashboardFeed(6)

const leagueCount = computed(() => leagues.data.value?.length ?? 0)

const steps = computed(() => [
  { label: 'Anmelden mit Google, E-Mail oder Wallet', done: auth.isAuthenticated },
  {
    label: 'Test-Guthaben in der Kasse holen',
    done: (myWallet.data.value?.balance ?? 0) > 0 || leagueCount.value > 0,
  },
  { label: 'Liga erstellen & Freunde einladen', done: leagueCount.value > 0 },
])

const allStepsCompleted = computed(() => steps.value.every((s) => s.done))

const statCards = computed(() => {
  const s = stats.data.value
  const poolLamports = s?.total_pool_lamports ?? 0
  const openCount = s?.open_predictions ?? 0
  const points = s?.total_points ?? 0
  const bestRank = s?.best_rank

  return [
    {
      label: 'Aktive Ligen',
      value: String(s?.active_leagues ?? leagueCount.value),
      subtext: leagueCount.value === 1 ? '1 Liga gesamt' : `${leagueCount.value} Ligen gesamt`,
      highlight: false,
    },
    {
      label: 'Offene Tipps',
      value: String(openCount),
      subtext: !auth.isAuthenticated
        ? 'Nach dem Anmelden'
        : openCount > 0
          ? 'Tipps ausstehend'
          : 'Alle Spiele getippt',
      highlight: openCount > 0,
    },
    {
      label: 'Preispool gesamt',
      value: formatUsdc(poolLamports),
      subtext: 'Test-Guthaben',
      highlight: false,
    },
    {
      label: 'Punkte gesamt',
      value: String(points),
      subtext: bestRank ? `Bester Rang: #${bestRank}` : 'Noch keine Wertung',
      highlight: false,
    },
  ]
})
</script>

<template>
  <div class="space-y-8">
    <!-- Header -->
    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">
          Übersicht
        </h1>
        <p class="mt-1 text-sm text-(--color-ink-dim)">
          Tippen mit Freunden — um Ehre oder um einen gemeinsamen Topf.
        </p>
      </div>

      <div class="flex items-center gap-3">
        <Btn variant="secondary" size="sm" to="/ligen"> Meine Ligen </Btn>
        <Btn variant="primary" size="sm" to="/ligen/neu">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="size-4"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          Neue Liga
        </Btn>
      </div>
    </div>

    <!-- Stat Cards -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 md:gap-4">
      <div
        v-for="stat in statCards"
        :key="stat.label"
        class="glass rounded-(--radius-card) px-4 py-4 md:px-5"
      >
        <p class="text-xs text-(--color-ink-dim)">{{ stat.label }}</p>
        <p
          class="tabular mt-1.5 font-(family-name:--font-mono) text-xl font-medium md:text-2xl"
          :class="stat.highlight ? 'text-(--color-accent)' : ''"
        >
          {{ stat.value }}
        </p>
        <p class="mt-1 text-xs text-(--color-ink-faint)">
          {{ stat.subtext }}
        </p>
      </div>
    </div>

    <!-- Nächste Spiele (Feed) -->
    <div>
      <div class="flex items-center justify-between">
        <h2 class="font-(family-name:--font-display) text-lg font-semibold">Nächste Spiele</h2>
        <span
          v-if="feed.data.value && feed.data.value.length > 0"
          class="text-xs text-(--color-ink-dim)"
        >
          Über alle deine Ligen
        </span>
      </div>

      <!-- Loading skeleton -->
      <div v-if="feed.isPending.value" class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          v-for="i in 3"
          :key="i"
          class="glass h-32 animate-pulse rounded-(--radius-card)"
          aria-hidden="true"
        />
      </div>

      <!-- Feed items list -->
      <div
        v-else-if="feed.data.value && feed.data.value.length > 0"
        class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        <div
          v-for="item in feed.data.value"
          :key="`${item.league_id}-${item.fixture_id}`"
          class="glass flex flex-col justify-between rounded-(--radius-card) p-4 transition-all duration-(--duration-fast) hover:border-white/15"
        >
          <div>
            <!-- Header: Competition & Kickoff -->
            <div class="flex items-center justify-between gap-2 text-xs text-(--color-ink-dim)">
              <div class="flex items-center gap-1.5 truncate">
                <img
                  v-if="item.competition_logo"
                  :src="item.competition_logo"
                  :alt="item.competition_name ?? ''"
                  class="size-4 shrink-0 rounded-full object-contain"
                  loading="lazy"
                />
                <span class="truncate font-medium">{{
                  item.competition_name ?? 'Wettbewerb'
                }}</span>
                <span v-if="item.matchday" class="text-(--color-ink-faint)"
                  >· Spieltag {{ item.matchday }}</span
                >
              </div>
              <CountdownPill :kickoff-at="item.kickoff_at" class="shrink-0" />
            </div>

            <!-- Teams -->
            <div class="mt-3.5 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 truncate">
                  <img
                    v-if="item.home_crest"
                    :src="item.home_crest"
                    :alt="item.home"
                    class="size-5 shrink-0 object-contain"
                    loading="lazy"
                  />
                  <span class="truncate text-sm font-medium">{{ item.home }}</span>
                </div>
                <span
                  v-if="item.predicted_home !== null && item.predicted_home !== undefined"
                  class="tabular font-(family-name:--font-mono) text-sm font-semibold"
                >
                  {{ item.predicted_home }}
                </span>
              </div>

              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 truncate">
                  <img
                    v-if="item.away_crest"
                    :src="item.away_crest"
                    :alt="item.away"
                    class="size-5 shrink-0 object-contain"
                    loading="lazy"
                  />
                  <span class="truncate text-sm font-medium">{{ item.away }}</span>
                </div>
                <span
                  v-if="item.predicted_away !== null && item.predicted_away !== undefined"
                  class="tabular font-(family-name:--font-mono) text-sm font-semibold"
                >
                  {{ item.predicted_away }}
                </span>
              </div>
            </div>
          </div>

          <!-- Footer: League Context & Status -->
          <div
            class="mt-4 flex items-center justify-between border-t border-(--color-glass-border) pt-3 text-xs"
          >
            <span class="truncate text-(--color-ink-faint)">
              {{ item.league_name }}
            </span>

            <router-link
              :to="`/ligen/${item.league_id}`"
              class="inline-flex items-center gap-1 font-medium transition-colors duration-(--duration-fast)"
              :class="
                item.predicted_home !== null && item.predicted_home !== undefined
                  ? 'text-(--color-win) hover:text-(--color-win)/80'
                  : 'text-(--color-accent) hover:text-(--color-accent)/80'
              "
            >
              <template v-if="item.predicted_home !== null && item.predicted_home !== undefined">
                <span class="inline-block size-1.5 rounded-full bg-(--color-win)" />
                Getippt
              </template>
              <template v-else> Jetzt tippen → </template>
            </router-link>
          </div>
        </div>
      </div>

      <!-- Empty Feed -->
      <div
        v-else
        class="glass mt-4 rounded-(--radius-card) p-6 text-center text-sm text-(--color-ink-dim)"
      >
        <template v-if="leagueCount === 0">
          Du bist noch in keiner Liga eingetragen. Tritt einer Liga bei oder erstelle deine eigene!
        </template>
        <template v-else> Keine anstehenden Spiele in deinen aktiven Ligen gefunden. </template>
      </div>
    </div>

    <!-- Onboarding Steps (falls noch nicht komplett) -->
    <div v-if="!allStepsCompleted" class="glass rounded-(--radius-card) p-6 md:p-8">
      <h2 class="font-(family-name:--font-display) text-lg font-semibold">Leg los</h2>
      <p class="mt-1 text-sm text-(--color-ink-dim)">Drei Schritte bis zur ersten Tipprunde.</p>

      <ol class="mt-6 flex flex-col gap-4">
        <li v-for="(step, i) in steps" :key="step.label" class="flex items-center gap-3">
          <span
            class="flex size-7 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-(--duration-base)"
            :class="
              step.done
                ? 'bg-(--color-win)/15 text-(--color-win)'
                : 'bg-white/6 text-(--color-ink-dim)'
            "
          >
            <svg
              v-if="step.done"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-3.5"
              aria-hidden="true"
            >
              <path d="m4.5 12.5 5 5 10-11" />
            </svg>
            <template v-else>{{ i + 1 }}</template>
          </span>
          <span :class="step.done ? 'text-(--color-ink-dim) line-through' : ''">
            {{ step.label }}
          </span>
        </li>
      </ol>

      <div v-if="!auth.isAuthenticated" class="mt-7 max-w-56">
        <WalletButton />
      </div>
    </div>
  </div>
</template>
