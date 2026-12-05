<script setup lang="ts">
import { avatarSeed } from '@/lib/format'
import { computed } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useMyLeagues } from '@/composables/useLeagues'
import LeagueCard from '@/components/leagues/LeagueCard.vue'
import CodeJoinPopover from '@/components/leagues/CodeJoinPopover.vue'
import Btn from '@/components/Btn.vue'
import EmptyState from '@/components/EmptyState.vue'
import WalletButton from '@/components/WalletButton.vue'

const auth = useAuthStore()
const leagues = useMyLeagues()

const cards = computed(() =>
  (leagues.data.value ?? []).map((l) => ({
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
    isAdmin: !!auth.user && l.creator_id === auth.user.id,
    members: l.members.map((m) => ({
      seed: avatarSeed(m.user),
      initial: m.user.username,
      label: null,
    })),
  })),
)
</script>

<template>
  <div>
    <div class="flex items-start justify-between gap-4">
      <div>
        <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">
          Meine Ligen
        </h1>
        <p class="mt-1 text-sm text-(--color-ink-dim)">
          Private Tippspiel-Ligen mit deinen Leuten.
        </p>
      </div>
      <div v-if="auth.isAuthenticated && cards.length" class="flex shrink-0 items-center gap-2">
        <CodeJoinPopover />
        <Btn variant="primary" to="/ligen/neu">Liga erstellen</Btn>
      </div>
    </div>

    <!-- Not signed in -->
    <div v-if="!auth.isAuthenticated" class="mt-8">
      <EmptyState
        title="Melde dich an, um deine Ligen zu sehen"
        description="Mit Google, E-Mail oder Wallet — in wenigen Sekunden."
      >
        <template #action>
          <div class="min-w-52">
            <WalletButton />
          </div>
        </template>
      </EmptyState>
    </div>

    <!-- Loading -->
    <div v-else-if="leagues.isPending.value" class="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="i in 3"
        :key="i"
        class="glass h-40 animate-pulse rounded-(--radius-card)"
        aria-hidden="true"
      />
    </div>

    <!-- Empty -->
    <div v-else-if="!cards.length" class="mt-8">
      <EmptyState
        title="Noch keine Ligen"
        description="Starte eine eigene Liga oder tritt mit einem Code bei."
      >
        <template #action>
          <div class="flex flex-col items-center gap-3 sm:flex-row">
            <Btn variant="primary" to="/ligen/neu">Liga erstellen</Btn>
            <CodeJoinPopover />
          </div>
        </template>
      </EmptyState>
    </div>

    <!-- Grid -->
    <div v-else class="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <LeagueCard
        v-for="card in cards"
        :id="card.id"
        :key="card.id"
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
        :to="`/ligen/${card.id}`"
      />
    </div>
  </div>
</template>
