<script setup lang="ts">
import { avatarSeed } from '@/lib/format'
import { computed, ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useCompetitions, useDiscoverLeagues, useMyLeagues } from '@/composables/useLeagues'
import LeagueCard from '@/components/leagues/LeagueCard.vue'
import EmptyState from '@/components/EmptyState.vue'
import Btn from '@/components/Btn.vue'

const auth = useAuthStore()
const competitions = useCompetitions()
const myLeagues = useMyLeagues()

const searchQuery = ref('')
const selectedType = ref<'all' | 'free' | 'paid'>('all')
const selectedCompetitionId = ref<number | undefined>(undefined)

const filters = computed(() => ({
  search: searchQuery.value,
  type: selectedType.value,
  competitionId: selectedCompetitionId.value,
}))

const discover = useDiscoverLeagues(filters)

const myLeagueIds = computed(() => new Set((myLeagues.data.value ?? []).map((l) => l.id)))

const cards = computed(() =>
  (discover.data.value ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    description: l.description,
    sport: l.sport,
    season: l.season,
    competitionName: l.competition?.name ?? null,
    memberCount: l.members.length,
    maxMembers: l.max_members,
    scoringRuleset: l.scoring_ruleset,
    buyIn: l.buy_in_lamports,
    status: l.status,
    inviteCode: l.invite_code,
    isMember: myLeagueIds.value.has(l.id),
    isAdmin: !!auth.user && l.creator_id === auth.user.id,
    members: l.members.map((m) => ({
      seed: avatarSeed(m.user),
      initial: m.user.username,
      label: null,
    })),
  })),
)

function clearFilters() {
  searchQuery.value = ''
  selectedType.value = 'all'
  selectedCompetitionId.value = undefined
}
</script>

<template>
  <div class="space-y-8">
    <!-- Header -->
    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">
          Entdecken
        </h1>
        <p class="mt-1 text-sm text-(--color-ink-dim)">
          Öffentliche Ligen von Communities, Creators und Tippspiel-Fans.
        </p>
      </div>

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
        Liga erstellen
      </Btn>
    </div>

    <!-- Filters & Search Bar -->
    <div class="glass flex flex-col gap-4 rounded-(--radius-card) p-4 md:p-5">
      <!-- Search input -->
      <div class="relative">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-(--color-ink-dim)"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>

        <input
          v-model="searchQuery"
          type="search"
          placeholder="Liga nach Name durchsuchen …"
          class="w-full rounded-(--radius-control) border border-white/10 bg-white/4 py-2.5 pr-4 pl-10 text-sm text-(--color-ink) placeholder:text-(--color-ink-faint) focus:border-(--color-accent) focus:outline-none"
        />
      </div>

      <!-- Filter Controls: Type and Competition -->
      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <!-- Type Pills -->
        <div class="flex items-center gap-1.5 rounded-lg bg-white/4 p-1">
          <button
            type="button"
            class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
            :class="
              selectedType === 'all'
                ? 'bg-white/12 text-(--color-ink)'
                : 'text-(--color-ink-dim) hover:text-(--color-ink)'
            "
            @click="selectedType = 'all'"
          >
            Alle
          </button>
          <button
            type="button"
            class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
            :class="
              selectedType === 'free'
                ? 'bg-white/12 text-(--color-ink)'
                : 'text-(--color-ink-dim) hover:text-(--color-ink)'
            "
            @click="selectedType = 'free'"
          >
            Kostenlos
          </button>
          <button
            type="button"
            class="rounded-md px-3 py-1 text-xs font-medium transition-colors"
            :class="
              selectedType === 'paid'
                ? 'bg-white/12 text-(--color-win)'
                : 'text-(--color-ink-dim) hover:text-(--color-win)'
            "
            @click="selectedType = 'paid'"
          >
            Mit Einsatz
          </button>
        </div>

        <!-- Competition Select -->
        <div class="flex items-center gap-2">
          <label for="comp-filter" class="text-xs text-(--color-ink-dim)">Wettbewerb:</label>
          <select
            id="comp-filter"
            v-model="selectedCompetitionId"
            class="rounded-(--radius-control) border border-white/10 bg-white/6 px-3 py-1.5 text-xs text-(--color-ink) focus:border-(--color-accent) focus:outline-none"
          >
            <option :value="undefined">Alle Wettbewerbe</option>
            <option
              v-for="c in competitions.data.value ?? []"
              :key="c.competition_id"
              :value="c.competition_id"
            >
              {{ c.name }} ({{ c.season_label }})
            </option>
          </select>
        </div>
      </div>
    </div>

    <!-- Results State -->
    <div>
      <div class="mb-4 flex items-center justify-between text-xs text-(--color-ink-dim)">
        <span v-if="discover.data.value">
          {{ cards.length }} {{ cards.length === 1 ? 'Liga gefunden' : 'Ligen gefunden' }}
        </span>
        <span v-else>Suche läuft …</span>

        <button
          v-if="searchQuery || selectedType !== 'all' || selectedCompetitionId !== undefined"
          type="button"
          class="text-(--color-accent) hover:underline"
          @click="clearFilters"
        >
          Filter zurücksetzen
        </button>
      </div>

      <!-- Loading skeleton -->
      <div v-if="discover.isPending.value" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div
          v-for="i in 6"
          :key="i"
          class="glass h-44 animate-pulse rounded-(--radius-card)"
          aria-hidden="true"
        />
      </div>

      <!-- Empty state -->
      <div v-else-if="cards.length === 0" class="mt-4">
        <EmptyState
          title="Keine öffentlichen Ligen gefunden"
          description="Passe deine Suchbegriffe oder Filter an oder erstelle deine eigene öffentliche Liga."
        >
          <template #action>
            <div class="flex flex-col items-center gap-3 sm:flex-row">
              <Btn
                v-if="searchQuery || selectedType !== 'all' || selectedCompetitionId !== undefined"
                variant="secondary"
                @click="clearFilters"
              >
                Filter zurücksetzen
              </Btn>
              <Btn variant="primary" to="/ligen/neu"> Liga erstellen </Btn>
            </div>
          </template>
        </EmptyState>
      </div>

      <!-- League Cards Grid -->
      <div v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div v-for="card in cards" :key="card.id" class="relative flex flex-col justify-between">
          <LeagueCard
            :id="card.id"
            :name="card.name"
            :description="card.description"
            :sport="card.sport"
            :competition-name="card.competitionName"
            :member-count="card.memberCount"
            :max-members="card.maxMembers"
            :scoring-ruleset="card.scoringRuleset"
            :members="card.members"
            :is-admin="card.isAdmin"
            :buy-in="card.buyIn"
            :status="card.status"
            :to="card.isMember ? `/ligen/${card.id}` : `/join/${card.inviteCode}`"
          />

          <!-- Member indicator overlay badge -->
          <div
            v-if="card.isMember"
            class="pointer-events-none absolute top-4 right-4 flex items-center gap-1 rounded-full bg-(--color-win)/15 px-2 py-0.5 text-[11px] font-semibold text-(--color-win)"
          >
            <span class="size-1.5 rounded-full bg-(--color-win)" />
            Dabei
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
