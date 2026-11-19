<script setup lang="ts">
import { ref } from 'vue'
import { inviteLink } from '@/lib/leagues'
import { useClipboard } from '@/composables/useClipboard'
import LeagueWizard, { type CreatedPayload } from '@/components/leagues/LeagueWizard.vue'
import LeagueCard from '@/components/leagues/LeagueCard.vue'
import Btn from '@/components/Btn.vue'

const created = ref<CreatedPayload | null>(null)
const linkClip = useClipboard()

function onCreated(payload: CreatedPayload) {
  created.value = payload
}
</script>

<template>
  <LeagueWizard v-if="!created" @created="onCreated" />

  <!-- Success -->
  <div v-else class="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
    <div class="success-in w-full max-w-md">
      <div class="flex flex-col items-center text-center">
        <span
          class="success-check flex size-14 items-center justify-center rounded-full bg-(--color-win)/15 text-(--color-win)"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-7"
            aria-hidden="true"
          >
            <path d="m4.5 12.5 5 5 10-11" />
          </svg>
        </span>
        <h1 class="mt-5 font-(family-name:--font-display) text-3xl font-semibold">Liga steht.</h1>
        <p class="mt-2 text-sm text-(--color-ink-dim)">
          Teile den Link — sobald jemand beitritt, geht's los.
        </p>
      </div>

      <div class="mt-7">
        <LeagueCard
          :id="created.id"
          :name="created.card.name"
          :description="created.card.description"
          :sport="created.card.sport"
          :competition-name="created.card.competitionName"
          :member-count="created.card.buyIn > 0 ? 0 : 1"
          :max-members="created.card.maxMembers"
          :scoring-ruleset="created.card.scoringRuleset"
          :buy-in="created.card.buyIn"
          is-admin
        />
      </div>

      <div class="mt-5">
        <p class="text-xs font-medium text-(--color-ink-dim)">Einladungscode</p>
        <div class="mt-1.5 flex items-center gap-2">
          <span
            class="tabular glass flex-1 rounded-(--radius-control) px-4 py-3 text-center font-(family-name:--font-mono) text-xl tracking-widest"
          >
            {{ created.invite_code }}
          </span>
        </div>
      </div>

      <div class="mt-4 flex flex-col gap-2 sm:flex-row">
        <Btn
          variant="primary"
          block
          :class="{ 'copy-pulse': linkClip.copied.value }"
          @click="linkClip.copy(inviteLink(created.invite_code))"
        >
          {{ linkClip.copied.value ? 'Kopiert' : 'Link kopieren' }}
        </Btn>
        <Btn variant="secondary" block :to="`/ligen/${created.id}`">Zur Liga</Btn>
      </div>
      <p aria-live="polite" class="sr-only">
        {{ linkClip.copied.value ? 'Link in die Zwischenablage kopiert' : '' }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.success-in {
  animation: success-in var(--duration-slow) var(--ease-spring);
}
@keyframes success-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
.success-check {
  animation: success-check var(--duration-slow) var(--ease-spring);
}
@keyframes success-check {
  from {
    opacity: 0;
    transform: scale(0.7);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
.copy-pulse {
  animation: copy-pulse var(--duration-slow) var(--ease-spring);
}
@keyframes copy-pulse {
  0% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.02);
  }
  100% {
    transform: scale(1);
  }
}
</style>
