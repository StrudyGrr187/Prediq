<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { formatUsdc, presetLabelFor, type ClaimVariant, type LeagueStatus } from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import {
  useLeague,
  useLeagueBindingStatus,
  useLeagueMoney,
  useLedgerLeagueActions,
  useRemoveMember,
  useRequestLeagueSync,
} from '@/composables/useLeagues'
import { useScores } from '@/composables/useMatchday'
import {
  useClaim,
  useLeagueLifecycle,
  useMemberClaim,
  usePoolInfo,
  useReconcileLeague,
} from '@/composables/usePool'
import { requestSettle, type LeagueMember } from '@/lib/leagues'
import GradientAvatar from '@/components/GradientAvatar.vue'
import Btn from '@/components/Btn.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import MemberRow from '@/components/leagues/MemberRow.vue'
import InviteShareSheet from '@/components/leagues/InviteShareSheet.vue'
import CompetitionBadge from '@/components/leagues/CompetitionBadge.vue'
import CompetitionBindSheet from '@/components/leagues/CompetitionBindSheet.vue'
import LeagueStatusBadge from '@/components/leagues/LeagueStatusBadge.vue'
import PoolPanel from '@/components/leagues/PoolPanel.vue'
import LedgerPoolPanel from '@/components/leagues/LedgerPoolPanel.vue'
import ClaimBanner from '@/components/leagues/ClaimBanner.vue'
import ReconciliationBar from '@/components/leagues/ReconciliationBar.vue'
import DevLifecyclePanel from '@/components/leagues/DevLifecyclePanel.vue'
import EmptyState from '@/components/EmptyState.vue'
import WalletButton from '@/components/WalletButton.vue'
import MatchdayView from '@/views/MatchdayView.vue'
import LeaderboardTable from '@/components/matchday/LeaderboardTable.vue'

const route = useRoute()
const auth = useAuthStore()

const id = computed(() => String(route.params.id ?? ''))
// Leagues are members-only data: guests get a sign-in prompt, not failing requests.
const signedIn = computed(() => auth.isAuthenticated)
const league = useLeague(id, { enabled: signedIn })
const remove = useRemoveMember(id)
const scores = useScores(id, { enabled: signedIn })
const binding = useLeagueBindingStatus(id, { enabled: () => !!league.data.value })
const requestSync = useRequestLeagueSync()

async function onRetrySync() {
  await requestSync.mutateAsync(id.value)
  await binding.refetch()
}

const isAdmin = computed(() => !!auth.user && league.data.value?.creator_id === auth.user.id)

// -------- Phase 7: ledger leagues — buy-in from the balance, payout to the balance --------
const isLedger = computed(() => league.data.value?.custody === 'ledger')
const money = useLeagueMoney(id, { enabled: () => isLedger.value })
const ledgerActions = useLedgerLeagueActions(id)
const ledgerError = ref<string | null>(null)

// -------- Phase 3: paid-league escrow (pool panel, status badge, claim) --------
// "Paid" covers both custody kinds (badge, info rows); everything chain-specific
// below is gated on `isOnchainPaid` so ledger leagues never touch the escrow.
const isPaid = computed(() => (league.data.value?.buy_in_lamports ?? 0) > 0)
const isOnchainPaid = computed(() => isPaid.value && !isLedger.value)
const hasChain = computed(() => isOnchainPaid.value && !!league.data.value?.on_chain_address)
const dbStatus = computed<LeagueStatus | null>(
  () => (league.data.value?.status as LeagueStatus) ?? null,
)
const isDraftPaid = computed(() => isOnchainPaid.value && dbStatus.value === 'draft')
// Read the on-chain pool whenever there's an escrow to read: linked leagues, and
// the creator's own draft (so a PDA that exists but was never linked can be
// reconciled). readPoolInfo derives the PDA from the league id, not the DB flag.
const poolEnabled = computed(
  () => isOnchainPaid.value && (hasChain.value || (isAdmin.value && isDraftPaid.value)),
)
const pool = usePoolInfo(id, { enabled: () => poolEnabled.value })
const memberClaim = useMemberClaim(id, { enabled: () => hasChain.value })
const claim = useClaim(id)

// -------- Reconciliation: escrow exists on-chain but the DB never linked it -----
const reconcile = useReconcileLeague(id)
const needsReconcile = computed(() => isAdmin.value && isDraftPaid.value && !!pool.data.value)
async function onReconcile() {
  const address = pool.data.value?.onChainAddress
  if (address) await reconcile.reconcile(address)
}

// -------- Admin lifecycle (paid leagues): start (lock) / cancel ----------------
const lifecycle = useLeagueLifecycle(id)
const startDialogOpen = ref(false)
const cancelDialogOpen = ref(false)
const canStart = computed(() => isAdmin.value && isPaid.value && dbStatus.value === 'open')
// Ledger leagues: the creator may cancel only before the start (afterwards only
// an admin can, with a reason). Legacy escrow leagues keep their old rule.
const canCancel = computed(
  () =>
    isAdmin.value &&
    isPaid.value &&
    (isLedger.value
      ? dbStatus.value === 'draft' || dbStatus.value === 'open'
      : dbStatus.value === 'open' || dbStatus.value === 'live'),
)
const startBusy = computed(() =>
  isLedger.value ? ledgerActions.start.isPending.value : lifecycle.pending.value === 'lock',
)
const cancelBusy = computed(() =>
  isLedger.value ? ledgerActions.cancel.isPending.value : lifecycle.pending.value === 'cancel',
)
async function onStart() {
  if (isLedger.value) {
    ledgerError.value = null
    try {
      await ledgerActions.start.mutateAsync()
      startDialogOpen.value = false
    } catch (e) {
      ledgerError.value = e instanceof Error ? e.message : 'Hat nicht geklappt.'
      startDialogOpen.value = false
    }
    return
  }
  const ok = await lifecycle.run('lock')
  if (ok) startDialogOpen.value = false
}
async function onCancel() {
  if (isLedger.value) {
    ledgerError.value = null
    try {
      await ledgerActions.cancel.mutateAsync()
      cancelDialogOpen.value = false
    } catch (e) {
      ledgerError.value = e instanceof Error ? e.message : 'Hat nicht geklappt.'
      cancelDialogOpen.value = false
    }
    return
  }
  const ok = await lifecycle.run('cancel')
  if (ok) cancelDialogOpen.value = false
}

// -------- Dev lifecycle panel (env-gated, Devnet test tooling) ------------------
const devPanelEnabled = import.meta.env.VITE_DEV_LIFECYCLE === 'true'
const settlePending = ref(false)
const devMessage = ref<string | null>(null)
async function onDevSettle() {
  settlePending.value = true
  devMessage.value = 'Abrechnung wird angestoßen …'
  try {
    const result = await requestSettle(id.value)
    devMessage.value = `settle: ${JSON.stringify(result)}`
    void pool.refetch()
  } catch (e) {
    devMessage.value = e instanceof Error ? e.message : 'settle failed'
  } finally {
    settlePending.value = false
  }
}
async function onDevLifecycle(action: 'lock' | 'cancel') {
  const ok = await lifecycle.run(action)
  devMessage.value = ok ? `${action}: ok` : (lifecycle.error.value ?? `${action}: failed`)
  void pool.refetch()
}

const paidStatus = computed<LeagueStatus | null>(() =>
  isPaid.value ? ((league.data.value?.status as LeagueStatus) ?? null) : null,
)
const chainState = computed(() => pool.data.value?.state ?? null)

/** Which claim (if any) the current user can act on. */
const claimBanner = computed<{ variant: ClaimVariant; amount: number; claimed: boolean } | null>(
  () => {
    if (!isOnchainPaid.value) return null
    const m = memberClaim.data.value
    const state = chainState.value
    if (!m || !state) return null
    if (state === 'settled' && m.claimableAmount > 0) {
      return { variant: 'win', amount: m.claimableAmount, claimed: m.claimed }
    }
    if (state === 'cancelled' && m.buyInPaid > 0) {
      return { variant: 'refund', amount: m.buyInPaid, claimed: m.claimed }
    }
    return null
  },
)

/** Settled, but the current member didn't win — a quiet line, never loss-coloured. */
const settledNoWin = computed(
  () =>
    isOnchainPaid.value &&
    chainState.value === 'settled' &&
    !!memberClaim.data.value &&
    memberClaim.data.value.claimableAmount === 0,
)

async function onClaim() {
  if (!claimBanner.value) return
  await claim.claim(claimBanner.value.variant)
}

const sheetOpen = ref(false)
// Inviting makes no sense once nobody can join any more.
const canInvite = computed(() => {
  const status = dbStatus.value
  if (status === 'settled' || status === 'cancelled') return false
  return !isLedger.value || status === 'open' || status === 'draft'
})
const bindSheetOpen = ref(false)
const removingId = ref<string | null>(null)

type Tab = 'overview' | 'matchday' | 'leaderboard'
const tab = ref<Tab>('matchday')
const tabs: { key: Tab; label: string }[] = [
  { key: 'matchday', label: 'Spieltag' },
  { key: 'leaderboard', label: 'Tabelle' },
  { key: 'overview', label: 'Übersicht' },
]

const currentUserId = computed(() => auth.user?.id ?? null)

const myScore = computed(() => {
  // A cancelled league has no ranking worth showing (stakes went back).
  if (league.data.value?.status === 'cancelled') return null
  const row = scores.data.value?.find((s) => s.user_id === currentUserId.value)
  return row ? { rank: row.rank, points: row.points } : null
})

const sportLabel: Record<string, string> = { football: 'Fußball' }

const competition = computed(() => league.data.value?.competition ?? null)
const isBound = computed(() => competition.value !== null)
const hasPredictions = computed(() => binding.data.value?.has_predictions ?? false)

/** Admin may bind an unassigned league; may change only while no tips exist and binding status is settled. */
const bindingPending = computed(() => isBound.value && binding.isPending.value)
const canAssign = computed(() => isAdmin.value && !isBound.value)
const canChange = computed(
  () => isAdmin.value && isBound.value && !bindingPending.value && !hasPredictions.value,
)
const changeLocked = computed(
  () => isAdmin.value && isBound.value && !bindingPending.value && hasPredictions.value,
)

const meta = computed(() => {
  const l = league.data.value
  if (!l) return ''
  const parts = [sportLabel[l.sport] ?? l.sport]
  // Bound leagues show the competition name; the raw season ("2025") is noise.
  if (l.competition) parts.push(l.competition.name)
  else if (l.season) parts.push(l.season)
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

const payoutLabel = computed(() => {
  const splits = isLedger.value ? money.data.value?.payout_splits : pool.data.value?.payoutSplits
  if (splits && splits.length) return splits.map((bps) => Math.round(bps / 100)).join(' / ')
  return '50 / 30 / 20'
})

const infoRows = computed(() => {
  const l = league.data.value
  if (!l) return []
  const rows = [
    { label: 'Punktesystem', value: presetLabelFor(l.scoring_ruleset) },
    {
      label: 'Wertung',
      value: `${l.scoring_ruleset.exact} / ${l.scoring_ruleset.goal_diff} / ${l.scoring_ruleset.tendency}`,
      mono: true,
    },
    {
      label: 'Einsatz',
      value: isPaid.value ? formatUsdc(l.buy_in_lamports) : 'Kostenlos',
      mono: isPaid.value,
    },
  ]
  if (isPaid.value) rows.push({ label: 'Auszahlung', value: `${payoutLabel.value} %`, mono: true })
  if (l.matchday_from !== null && l.matchday_to !== null) {
    rows.push({
      label: 'Spieltage',
      value:
        l.matchday_from === l.matchday_to
          ? `${l.matchday_from}`
          : `${l.matchday_from}–${l.matchday_to}`,
      mono: true,
    })
  }
  return rows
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
    <div
      v-if="!auth.ready || (signedIn && league.isPending.value)"
      class="text-sm text-(--color-ink-dim)"
    >
      Lade Liga …
    </div>

    <EmptyState
      v-else-if="!signedIn"
      title="Melde dich an, um diese Liga zu sehen"
      description="Mit Google, E-Mail oder Wallet — in wenigen Sekunden."
    >
      <template #icon>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      </template>
      <template #action>
        <div class="min-w-52">
          <WalletButton />
        </div>
      </template>
    </EmptyState>

    <EmptyState
      v-else-if="!league.data.value"
      title="Liga nicht gefunden"
      description="Vielleicht wurdest du entfernt oder der Link stimmt nicht."
    >
      <template #action>
        <Btn variant="secondary" to="/ligen">Zu meinen Ligen</Btn>
      </template>
    </EmptyState>

    <template v-else>
      <!-- Reconciliation: escrow exists on-chain but the DB never linked it -->
      <ReconciliationBar
        v-if="needsReconcile"
        :variant="reconcile.error.value ? 'retry' : 'link'"
        :pending="reconcile.pending.value"
        :error="reconcile.error.value"
        class="mb-5"
        @action="onReconcile"
      />

      <!-- Claim banner (paid leagues): win / refund / already-claimed -->
      <ClaimBanner
        v-if="claimBanner"
        :variant="claimBanner.variant"
        :amount="claimBanner.amount"
        :claimed="claimBanner.claimed"
        :phase="claim.phase.value"
        :error-code="claim.errorCode.value"
        class="mb-5"
        @claim="onClaim"
      />
      <!-- Settled but didn't win: quiet, never loss-coloured -->
      <p
        v-else-if="settledNoWin"
        class="glass mb-5 rounded-(--radius-card) px-4 py-3 text-sm text-(--color-ink-dim)"
      >
        Diesmal kein Gewinn — Tabelle ansehen.
      </p>

      <!-- Header -->
      <div class="flex items-start justify-between gap-4">
        <div class="flex min-w-0 items-center gap-4">
          <GradientAvatar
            :seed="league.data.value.id"
            :initial="league.data.value.name"
            :size="56"
          />
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h1
                class="truncate font-(family-name:--font-display) text-2xl font-semibold md:text-3xl"
              >
                {{ league.data.value.name }}
              </h1>
              <LeagueStatusBadge v-if="paidStatus" :status="paidStatus" class="shrink-0" />
            </div>
            <p
              class="tabular mt-1 truncate font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
            >
              {{ meta }}
            </p>
          </div>
        </div>
        <Btn v-if="canInvite" variant="ghost" size="sm" class="shrink-0" @click="sheetOpen = true">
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

      <!-- Prize pool (paid leagues) -->
      <LedgerPoolPanel
        v-if="isLedger && money.data.value"
        :money="money.data.value"
        :current-user-id="currentUserId"
        class="mt-6"
        @invite="sheetOpen = true"
      />
      <PoolPanel
        v-else-if="isOnchainPaid && pool.data.value"
        :pool="pool.data.value"
        class="mt-6"
      />

      <!-- Tabs -->
      <nav
        class="mt-6 flex gap-1 border-b border-(--color-glass-border)"
        aria-label="Liga-Bereiche"
      >
        <button
          v-for="t in tabs"
          :key="t.key"
          type="button"
          class="relative -mb-px px-3 py-2.5 text-sm font-medium transition-colors duration-(--duration-fast)"
          :class="
            tab === t.key
              ? 'border-b-2 border-(--color-accent) text-(--color-ink)'
              : 'border-b-2 border-transparent text-(--color-ink-dim) hover:text-(--color-ink)'
          "
          :aria-current="tab === t.key ? 'page' : undefined"
          @click="tab = t.key"
        >
          {{ t.label }}
        </button>
      </nav>

      <!-- Spieltag -->
      <section v-show="tab === 'matchday'" class="mt-6">
        <MatchdayView
          :league-id="league.data.value.id"
          :competition-id="league.data.value.competition_id"
          :season="league.data.value.season"
          :competition="competition"
          :current-user-id="currentUserId"
          :my-score="myScore"
          :is-admin="isAdmin"
          :matchday-from="league.data.value.matchday_from"
          :matchday-to="league.data.value.matchday_to"
          @bind="bindSheetOpen = true"
          @retry-sync="onRetrySync"
        />
      </section>

      <!-- Tabelle -->
      <section v-show="tab === 'leaderboard'" class="mt-6">
        <div v-if="scores.isPending.value" class="flex flex-col gap-1.5">
          <div
            v-for="i in 5"
            :key="i"
            class="glass h-12 animate-pulse rounded-(--radius-control)"
            aria-hidden="true"
          />
        </div>
        <LeaderboardTable v-else :rows="scores.data.value ?? []" :current-user-id="currentUserId" />
      </section>

      <!-- Übersicht -->
      <section v-show="tab === 'overview'" class="mt-6 grid gap-6 md:grid-cols-[1fr_260px]">
        <!-- Members -->
        <div>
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
        </div>

        <!-- Info -->
        <aside class="md:order-last">
          <div class="glass rounded-(--radius-card) p-4">
            <h2 class="text-sm font-semibold text-(--color-ink-dim)">Liga-Infos</h2>

            <!-- Wettbewerb (first row, own divider) -->
            <div class="mt-3 border-b border-(--color-glass-border) pb-3">
              <div class="flex items-center justify-between gap-3">
                <span class="text-sm text-(--color-ink-dim)">Wettbewerb</span>
                <span
                  v-if="bindingPending"
                  class="h-6 w-12 animate-pulse rounded bg-white/5"
                  aria-hidden="true"
                />
                <Btn v-else-if="canAssign" variant="ghost" size="sm" @click="bindSheetOpen = true">
                  Zuordnen
                </Btn>
                <Btn v-else-if="canChange" variant="ghost" size="sm" @click="bindSheetOpen = true">
                  Ändern
                </Btn>
              </div>
              <div class="mt-2.5">
                <CompetitionBadge
                  v-if="competition"
                  :name="competition.name"
                  :logo-url="competition.logo_url"
                  :season-label="competition.season_label"
                  :plate-size="28"
                />
                <div v-else class="flex items-center gap-2.5">
                  <span
                    class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/6 text-(--color-ink-faint)"
                    aria-hidden="true"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      class="size-4"
                    >
                      <path d="M8 21h8m-4-4v4M6 4h12v5a6 6 0 0 1-12 0V4Z" />
                    </svg>
                  </span>
                  <span class="text-sm text-(--color-ink-faint)">Nicht zugeordnet</span>
                </div>
              </div>
              <p v-if="changeLocked" class="mt-2 text-xs text-(--color-ink-faint)">
                Der Wettbewerb lässt sich nicht mehr ändern — es wurden schon Tipps abgegeben.
              </p>
            </div>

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

            <!-- Verwaltung (paid leagues, admin only) -->
            <div
              v-if="isAdmin && isPaid && (canStart || canCancel)"
              class="mt-4 border-t border-(--color-glass-border) pt-4"
            >
              <h3 class="text-sm font-semibold text-(--color-ink-dim)">Verwaltung</h3>
              <div class="mt-3 flex flex-col gap-3">
                <div v-if="canStart">
                  <Btn
                    variant="secondary"
                    size="sm"
                    block
                    :loading="startBusy"
                    @click="startDialogOpen = true"
                  >
                    Liga starten
                  </Btn>
                  <p class="mt-1.5 text-xs text-(--color-ink-faint)">
                    {{
                      isLedger
                        ? 'Schließt den Beitritt jetzt statt beim ersten Anpfiff.'
                        : 'Sperrt den Beitritt und startet die Wertung.'
                    }}
                  </p>
                </div>
                <Btn
                  v-if="canCancel"
                  variant="danger"
                  size="sm"
                  block
                  :loading="cancelBusy"
                  @click="cancelDialogOpen = true"
                >
                  Liga absagen
                </Btn>
                <p v-if="ledgerError" class="text-xs text-(--color-loss)" role="alert">
                  {{ ledgerError }}
                </p>
              </div>
            </div>
          </div>
        </aside>
      </section>

      <!-- Dev lifecycle panel (env-gated, Devnet test tooling) -->
      <DevLifecyclePanel
        v-if="devPanelEnabled && isAdmin && isOnchainPaid"
        :chain-state="chainState"
        :on-chain-address="league.data.value.on_chain_address"
        :lifecycle-pending="lifecycle.pending.value"
        :settle-pending="settlePending"
        :message="devMessage"
        @lock="onDevLifecycle('lock')"
        @cancel="onDevLifecycle('cancel')"
        @settle="onDevSettle"
      />

      <ConfirmDialog
        :open="startDialogOpen"
        title="Liga starten?"
        body="Danach kann niemand mehr beitreten und die Wertung beginnt."
        confirm-label="Liga starten"
        :busy="startBusy"
        @confirm="onStart"
        @cancel="startDialogOpen = false"
      />

      <ConfirmDialog
        :open="cancelDialogOpen"
        title="Liga wirklich absagen?"
        body="Alle Teilnehmer bekommen ihren Einsatz zurück. Das lässt sich nicht rückgängig machen."
        confirm-label="Liga absagen"
        destructive
        :busy="cancelBusy"
        @confirm="onCancel"
        @cancel="cancelDialogOpen = false"
      />

      <InviteShareSheet
        :open="sheetOpen"
        :league-id="league.data.value.id"
        :code="league.data.value.invite_code"
        :is-admin="isAdmin"
        @close="sheetOpen = false"
      />

      <CompetitionBindSheet
        :open="bindSheetOpen"
        :league-id="league.data.value.id"
        :competition-id="league.data.value.competition_id"
        @close="bindSheetOpen = false"
      />
    </template>
  </div>
</template>
