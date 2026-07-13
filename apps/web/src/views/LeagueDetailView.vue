<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { presetLabelFor } from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useLeague, useRemoveMember } from '@/composables/useLeagues'
import type { LeagueMember } from '@/lib/leagues'
import GradientAvatar from '@/components/GradientAvatar.vue'
import Btn from '@/components/Btn.vue'
import MemberRow from '@/components/leagues/MemberRow.vue'
import InviteShareSheet from '@/components/leagues/InviteShareSheet.vue'
import EmptyState from '@/components/EmptyState.vue'

const route = useRoute()
const auth = useAuthStore()

const id = computed(() => String(route.params.id ?? ''))
const league = useLeague(id)
const remove = useRemoveMember(id)

const sheetOpen = ref(false)
const removingId = ref<string | null>(null)

const isAdmin = computed(() => !!auth.user && league.data.value?.creator_id === auth.user.id)

const sportLabel: Record<string, string> = { football: 'Fußball' }

const meta = computed(() => {
  const l = league.data.value
  if (!l) return ''
  const parts = [sportLabel[l.sport] ?? l.sport]
  if (l.season) parts.push(l.season)
  parts.push(`${l.members.length}/${l.max_members} Mitglieder`)
  return parts.join(' · ')
})

/** Creator first, then by join date. */
const sortedMembers = computed<LeagueMember[]>(() => {
  const l = league.data.value
  if (!l) return []
  const creatorId = l.creator_id
  return [...l.members].sort((a, b) => {
    if (a.user.id === creatorId) return -1
    if (b.user.id === creatorId) return 1
    return a.joined_at.localeCompare(b.joined_at)
  })
})

const infoRows = computed(() => {
  const l = league.data.value
  if (!l) return []
  return [
    { label: 'Punktesystem', value: presetLabelFor(l.scoring_ruleset) },
    {
      label: 'Wertung',
      value: `${l.scoring_ruleset.exact} / ${l.scoring_ruleset.goal_diff} / ${l.scoring_ruleset.tendency}`,
      mono: true,
    },
    { label: 'Buy-in', value: 'Kostenlos' },
    { label: 'Auszahlung', value: '50 / 30 / 20', mono: true },
  ]
})

async function onRemove(userId: string) {
  removingId.value = userId
  try {
    await remove.mutateAsync(userId)
  } finally {
    removingId.value = null
  }
}
</script>

<template>
  <div>
    <div v-if="league.isPending.value" class="text-sm text-(--color-ink-dim)">Lade Liga …</div>

    <EmptyState
      v-else-if="!league.data.value"
      title="Liga nicht gefunden"
      description="Vielleicht wurdest du entfernt oder der Link stimmt nicht. Melde dich an, um deine Ligen zu sehen."
    >
      <template #action>
        <Btn variant="secondary" to="/ligen">Zu meinen Ligen</Btn>
      </template>
    </EmptyState>

    <template v-else>
      <!-- Header -->
      <div class="flex items-start justify-between gap-4">
        <div class="flex min-w-0 items-center gap-4">
          <GradientAvatar
            :seed="league.data.value.id"
            :initial="league.data.value.name"
            :size="56"
          />
          <div class="min-w-0">
            <h1
              class="truncate font-(family-name:--font-display) text-2xl font-semibold md:text-3xl"
            >
              {{ league.data.value.name }}
            </h1>
            <p
              class="tabular mt-1 truncate font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
            >
              {{ meta }}
            </p>
          </div>
        </div>
        <Btn variant="ghost" size="sm" class="shrink-0" @click="sheetOpen = true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-4"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          Einladen
        </Btn>
      </div>

      <p v-if="league.data.value.description" class="mt-4 max-w-2xl text-sm text-(--color-ink-dim)">
        {{ league.data.value.description }}
      </p>

      <div class="mt-8 grid gap-6 md:grid-cols-[1fr_260px]">
        <!-- Members -->
        <section>
          <h2 class="text-sm font-semibold text-(--color-ink-dim)">
            Mitglieder · {{ league.data.value.members.length }}
          </h2>
          <ul class="mt-2 flex flex-col">
            <MemberRow
              v-for="m in sortedMembers"
              :key="m.user.id"
              :member="m"
              :is-creator="m.user.id === league.data.value.creator_id"
              :can-remove="isAdmin && m.user.id !== league.data.value.creator_id"
              :removing="removingId === m.user.id"
              @remove="onRemove"
            />
          </ul>
        </section>

        <!-- Info -->
        <aside class="md:order-last">
          <div class="glass rounded-(--radius-card) p-4">
            <h2 class="text-sm font-semibold text-(--color-ink-dim)">Liga-Infos</h2>
            <dl class="mt-3 flex flex-col gap-2.5">
              <div
                v-for="row in infoRows"
                :key="row.label"
                class="flex items-center justify-between text-sm"
              >
                <dt class="text-(--color-ink-dim)">{{ row.label }}</dt>
                <dd :class="row.mono ? 'tabular font-(family-name:--font-mono)' : ''">
                  {{ row.value }}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      <InviteShareSheet
        :open="sheetOpen"
        :league-id="league.data.value.id"
        :code="league.data.value.invite_code"
        :is-admin="isAdmin"
        @close="sheetOpen = false"
      />
    </template>
  </div>
</template>
