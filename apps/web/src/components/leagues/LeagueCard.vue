<script setup lang="ts">
import { computed } from 'vue'
import { formatUsdc, presetLabelFor, type LeagueStatus, type ScoringRuleset } from '@prediq/shared'
import GradientAvatar from '@/components/GradientAvatar.vue'
import LeagueStatusBadge from './LeagueStatusBadge.vue'
import AvatarStack from './AvatarStack.vue'

/**
 * The one central league card — reused in the wizard live-preview, the success
 * screen, the "Meine Ligen" grid and the join preview. Presentational only.
 */
const props = withDefaults(
  defineProps<{
    id?: string
    name: string
    description?: string | null
    sport?: string
    season?: string | null
    /** When bound, the competition name replaces the raw season in the meta. */
    competitionName?: string | null
    memberCount: number
    maxMembers: number
    scoringRuleset: ScoringRuleset
    members?: { seed: string; initial?: string | null; label?: string | null }[]
    isAdmin?: boolean
    /** Buy-in in USDC base units; > 0 marks a paid league (badge + einsatz chip). */
    buyIn?: number
    /** DB status — drives the LeagueStatusBadge on paid leagues. */
    status?: LeagueStatus | string | null
    /** When set, the whole card becomes a router link. */
    to?: string
  }>(),
  {
    id: undefined,
    to: undefined,
    description: null,
    sport: 'football',
    season: null,
    competitionName: null,
    members: () => [],
    isAdmin: false,
    buyIn: 0,
    status: null,
  },
)

const sportLabel: Record<string, string> = { football: 'Fußball' }

const meta = computed(() => {
  const parts = [sportLabel[props.sport ?? 'football'] ?? props.sport]
  if (props.competitionName) parts.push(props.competitionName)
  else if (props.season) parts.push(props.season)
  parts.push(`${props.memberCount}/${props.maxMembers}`)
  return parts.join(' · ')
})

const preset = computed(() => presetLabelFor(props.scoringRuleset))
const avatarSeed = computed(() => props.id ?? props.name)
const displayName = computed(() => props.name.trim() || 'Deine Liga')
const tag = computed(() => (props.to ? 'RouterLink' : 'div'))

// Previews carry only a count (no member list) — don't claim "none" when there are some.
const memberLabel = computed(() => {
  if (props.memberCount <= 0) return 'Noch keine Mitglieder'
  return props.memberCount === 1 ? '1 Mitglied' : `${props.memberCount} Mitglieder`
})
const isPaid = computed(() => (props.buyIn ?? 0) > 0)
const buyInLabel = computed(() => formatUsdc(props.buyIn ?? 0))
const paidStatus = computed<LeagueStatus | null>(() =>
  isPaid.value && props.status ? (props.status as LeagueStatus) : null,
)
</script>

<template>
  <component
    :is="tag"
    :to="to"
    class="glass block rounded-(--radius-card) p-5 transition-[border-color] duration-(--duration-fast)"
    :class="to ? 'hover:border-(--color-accent)/40' : ''"
  >
    <div class="flex items-start gap-3.5">
      <GradientAvatar :seed="avatarSeed" :initial="displayName" :size="44" />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <h3 class="truncate font-(family-name:--font-display) text-lg font-semibold">
            {{ displayName }}
          </h3>
          <span
            v-if="isAdmin"
            class="shrink-0 rounded-full bg-(--color-accent-soft) px-2 py-0.5 text-[11px] font-medium text-(--color-accent)"
          >
            Admin
          </span>
          <LeagueStatusBadge v-if="paidStatus" :status="paidStatus" class="shrink-0" />
        </div>
        <p
          class="tabular mt-0.5 truncate font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
        >
          {{ meta }}
        </p>
      </div>
    </div>

    <p v-if="description" class="mt-3 line-clamp-2 text-sm text-(--color-ink-dim)">
      {{ description }}
    </p>

    <div class="mt-4 flex items-center justify-between gap-3">
      <AvatarStack v-if="members.length" :members="members" :size="26" />
      <span v-else class="text-xs text-(--color-ink-faint)">{{ memberLabel }}</span>

      <div class="flex shrink-0 items-center gap-1.5">
        <span
          v-if="isPaid"
          class="glass tabular rounded-full !border-(--color-win-border) !bg-(--color-win-strong) px-2.5 py-1 font-(family-name:--font-mono) text-[11px] font-medium text-(--color-win)"
        >
          {{ buyInLabel }}
        </span>
        <span
          class="glass rounded-full px-2.5 py-1 text-[11px] font-medium text-(--color-ink-dim)"
          :title="`Wertung ${scoringRuleset.exact}/${scoringRuleset.goal_diff}/${scoringRuleset.tendency}`"
        >
          {{ preset }}
        </span>
      </div>
    </div>
  </component>
</template>
