<script setup lang="ts">
import { avatarSeed, formatDateTime } from '@/lib/format'
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  DEFAULT_PAYOUT_SPLITS,
  formatUsdc,
  MAX_BUY_IN_BASE_UNITS,
  MIN_BUY_IN_BASE_UNITS,
  SCORING_PRESETS,
  usdcToBaseUnits,
  type CreateLeagueInput,
  type ScoringPresetKey,
  type ScoringRuleset,
} from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useAuthGate } from '@/composables/useAuthGate'
import { useCompetitionMatchdays, useCompetitions, useCreateLeague } from '@/composables/useLeagues'
import { useMyWallet, usePublicConfig } from '@/composables/useWallet'
import Btn from '@/components/Btn.vue'
import AuthModal from '@/components/AuthModal.vue'
import LeagueCard from './LeagueCard.vue'
import WizardProgress from './WizardProgress.vue'
import PresetCard from './PresetCard.vue'
import CompetitionPicker from './CompetitionPicker.vue'

export interface CreatedPayload {
  id: string
  invite_code: string
  card: {
    name: string
    description: string | null
    sport: string
    season: string | null
    competitionName: string | null
    scoringRuleset: ScoringRuleset
    maxMembers: number
    buyIn: number
  }
}

const emit = defineEmits<{ created: [payload: CreatedPayload] }>()

/** The simulated test competition — always has open matchdays on testnet. */
const TEST_COMPETITION_ID = 9001

const router = useRouter()
const auth = useAuthStore()
const gate = useAuthGate()
const create = useCreateLeague()
const competitions = useCompetitions()
const config = usePublicConfig()
const wallet = useMyWallet()

const STEPS = [
  { key: 'name', title: 'Wie heißt deine Liga?', label: 'Name' },
  { key: 'topic', title: 'Worum wird getippt?', label: 'Thema' },
  { key: 'scoring', title: 'Wie werden Punkte verteilt?', label: 'Punkte' },
  { key: 'members', title: 'Wer darf mitmachen?', label: 'Mitglieder' },
] as const

const step = ref(1)
const direction = ref<'forward' | 'back'>('forward')
const nameError = ref<string | null>(null)
const submitError = ref<string | null>(null)

const form = reactive({
  name: '',
  description: '',
  sport: 'football',
  competitionId: null as number | null,
  presetKey: 'classic' as ScoringPresetKey | 'custom',
  custom: { ...SCORING_PRESETS.classic } as ScoringRuleset,
  maxMembers: 50,
  buyInMode: 'free' as 'free' | 'paid',
  // Buy-in as a decimal value (the field the user edits); 0 while free.
  buyInUsdc: 5,
  matchdayFrom: null as number | null,
  matchdayTo: null as number | null,
  isPublic: false,
})

// ---- buy-in (paid leagues: paid from the balance, held in the league pool) ----
const paidAvailable = computed(() => config.data.value?.paid_leagues_enabled ?? false)
const isPaid = computed(() => form.buyInMode === 'paid')
const buyInBaseUnits = computed(() => (isPaid.value ? usdcToBaseUnits(form.buyInUsdc) : 0))
const payoutPreview = DEFAULT_PAYOUT_SPLITS.map((bps) => Math.round(bps / 100)).join(' / ')

/** The selection behind the competition id (drives season, card and range). */
const selectedCompetition = computed(
  () =>
    (competitions.data.value ?? []).find((c) => c.competition_id === form.competitionId) ?? null,
)

// A paid league covers a fixed matchday range: it locks at the first kickoff
// and settles once the last match is scored.
const matchdays = useCompetitionMatchdays(() => (isPaid.value ? form.competitionId : null))
const openMatchdays = computed(() => (matchdays.data.value ?? []).filter((m) => !m.started))
const toOptions = computed(() =>
  openMatchdays.value.filter((m) => m.matchday >= (form.matchdayFrom ?? 0)),
)
const rangeStart = computed(
  () => openMatchdays.value.find((m) => m.matchday === form.matchdayFrom) ?? null,
)
const rangeEnd = computed(
  () => openMatchdays.value.find((m) => m.matchday === form.matchdayTo) ?? null,
)

watch(
  openMatchdays,
  (list) => {
    if (!isPaid.value) return
    const has = (n: number | null) => n !== null && list.some((m) => m.matchday === n)
    if (!has(form.matchdayFrom)) form.matchdayFrom = list[0]?.matchday ?? null
    if (!has(form.matchdayTo) || (form.matchdayTo ?? 0) < (form.matchdayFrom ?? 0)) {
      form.matchdayTo = form.matchdayFrom
    }
  },
  { immediate: true },
)

function onFromChange() {
  if ((form.matchdayTo ?? 0) < (form.matchdayFrom ?? 0)) form.matchdayTo = form.matchdayFrom
}

const balance = computed(() => wallet.data.value?.balance ?? null)
const shortBy = computed(() =>
  isPaid.value && balance.value !== null ? Math.max(buyInBaseUnits.value - balance.value, 0) : 0,
)

const buyInError = computed(() => {
  if (!isPaid.value) return null
  const u = buyInBaseUnits.value
  if (u < MIN_BUY_IN_BASE_UNITS) return `Mindestens ${formatUsdc(MIN_BUY_IN_BASE_UNITS)}.`
  if (u > MAX_BUY_IN_BASE_UNITS) return `Höchstens ${formatUsdc(MAX_BUY_IN_BASE_UNITS)}.`
  return null
})

/** Everything that blocks a paid create, in the order the user fixes it. */
const paidError = computed(() => {
  if (!isPaid.value) return null
  if (!paidAvailable.value) return 'Ligen mit Einsatz sind gerade pausiert.'
  if (form.competitionId === null) return 'Wähle einen Wettbewerb für deine Liga.'
  if (matchdays.isPending.value) return null
  if (openMatchdays.value.length === 0)
    return 'In diesem Wettbewerb ist gerade kein Spieltag offen.'
  if (form.matchdayFrom === null || form.matchdayTo === null) return 'Wähle die Spieltage.'
  if (shortBy.value > 0) return `Dir fehlen ${formatUsdc(shortBy.value)} für deinen Einsatz.`
  return buyInError.value
})

function stepBuyIn(delta: number) {
  const next = Math.round((form.buyInUsdc + delta) * 100) / 100
  form.buyInUsdc = Math.min(1000, Math.max(0.5, next))
}
// Same rule as league_lock_internal: one member per payout tier, at least 2.
const minMembers = computed(() => (isPaid.value ? Math.max(DEFAULT_PAYOUT_SPLITS.length, 2) : 2))

const ruleset = computed<ScoringRuleset>(() =>
  form.presetKey === 'custom' ? form.custom : SCORING_PRESETS[form.presetKey],
)

const current = computed(() => STEPS[step.value - 1]!)

const previewMembers = computed(() =>
  auth.user ? [{ seed: avatarSeed(auth.user), initial: auth.user.username, label: null }] : [],
)

const presetOptions = [
  { value: 'classic', label: 'Klassisch', description: 'Kicktipp-Standard.', points: '4 / 3 / 2' },
  { value: 'winner', label: 'Nur Sieger', description: 'Tendenz zählt.', points: '2 / 2 / 2' },
  {
    value: 'risk',
    label: 'Risiko',
    description: 'Hoch gewinnen, hoch verlieren.',
    points: '6 / 2 / 1',
  },
  { value: 'custom', label: 'Anpassen', description: 'Selbst festlegen.', points: null },
] as const

function selectPreset(value: string) {
  form.presetKey = value as ScoringPresetKey | 'custom'
  if (value !== 'custom') form.custom = { ...SCORING_PRESETS[value as ScoringPresetKey] }
}

function clampMax(n: number) {
  form.maxMembers = Math.min(500, Math.max(minMembers.value, Math.round(n) || minMembers.value))
}

function setBuyInMode(mode: 'free' | 'paid') {
  form.buyInMode = mode
  if (mode !== 'paid') return
  // Paid leagues need at least one slot per payout tier — bump if below.
  if (form.maxMembers < DEFAULT_PAYOUT_SPLITS.length) {
    form.maxMembers = DEFAULT_PAYOUT_SPLITS.length
  }
  // A paid league needs a schedule: default to the test league if nothing is bound.
  if (form.competitionId === null) {
    const list = competitions.data.value ?? []
    const test = list.find((c) => c.competition_id === TEST_COMPETITION_ID)
    form.competitionId = (test ?? list[0])?.competition_id ?? null
  }
}

function goToTopic() {
  direction.value = 'back'
  step.value = 2
}

function validateStep1(): boolean {
  if (form.name.trim().length < 3) {
    nameError.value = 'Gib deiner Liga einen Namen.'
    return false
  }
  nameError.value = null
  return true
}

function next() {
  if (step.value === 1 && !validateStep1()) return
  if (step.value < STEPS.length) {
    direction.value = 'forward'
    step.value++
  } else {
    submit()
  }
}

function back() {
  if (step.value > 1) {
    direction.value = 'back'
    step.value--
  } else {
    void router.push('/ligen')
  }
}

function submit() {
  if (!validateStep1()) {
    direction.value = 'back'
    step.value = 1
    return
  }
  if (paidError.value) return
  gate.run(doCreate)
}

/** Build the shared payload used to emit + render the success card. */
function buildInput(): { input: CreateLeagueInput; competitionName: string | null } {
  const competition = selectedCompetition.value
  return {
    input: {
      name: form.name.trim(),
      description: form.description.trim() === '' ? null : form.description.trim(),
      sport: form.sport,
      competition_id: competition?.competition_id ?? null,
      season: competition?.season_api ?? null,
      max_members: form.maxMembers,
      scoring_ruleset: ruleset.value,
      buy_in_lamports: buyInBaseUnits.value,
      matchday_from: isPaid.value ? form.matchdayFrom : null,
      matchday_to: isPaid.value ? form.matchdayTo : null,
      is_public: form.isPublic,
    },
    competitionName: competition?.name ?? null,
  }
}

async function doCreate() {
  submitError.value = null
  const { input, competitionName } = buildInput()
  try {
    const created = await create.mutateAsync({ input })
    emit('created', {
      id: created.id,
      invite_code: created.invite_code,
      card: {
        name: input.name,
        description: input.description,
        sport: input.sport,
        season: input.season,
        competitionName,
        scoringRuleset: input.scoring_ruleset,
        maxMembers: input.max_members,
        buyIn: input.buy_in_lamports,
      },
    })
  } catch (e) {
    submitError.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
  }
}

const mobilePreviewOpen = ref(false)
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <!-- Slim top bar -->
    <header class="glass sticky top-0 z-20 flex items-center gap-3 px-4 py-3 md:px-8">
      <button
        type="button"
        class="rounded-lg p-1.5 text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink)"
        :aria-label="step === 1 ? 'Abbrechen' : 'Zurück'"
        @click="back"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-5"
          aria-hidden="true"
        >
          <path d="m15 5-7 7 7 7" />
        </svg>
      </button>
      <div class="mx-auto w-full max-w-xs">
        <WizardProgress :step="step" :total="STEPS.length" :step-label="current.label" />
      </div>
      <RouterLink
        to="/ligen"
        class="text-sm font-medium text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink)"
      >
        Abbrechen
      </RouterLink>
    </header>

    <div
      class="mx-auto grid w-full max-w-4xl flex-1 grid-cols-1 gap-6 px-4 pt-6 pb-32 md:grid-cols-[1fr_360px] md:gap-8 md:px-8 md:pt-10"
    >
      <!-- Left: steps -->
      <div class="order-2 md:order-1">
        <Transition :name="direction === 'forward' ? 'step-fwd' : 'step-back'" mode="out-in">
          <div :key="step">
            <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">
              {{ current.title }}
            </h1>

            <!-- Step 1: name + description -->
            <div v-if="current.key === 'name'" class="mt-6 flex flex-col gap-4">
              <div>
                <label for="lg-name" class="text-sm font-medium text-(--color-ink-dim)">
                  Name
                </label>
                <input
                  id="lg-name"
                  v-model="form.name"
                  type="text"
                  maxlength="64"
                  placeholder="z. B. Büro-Bundesliga"
                  class="glass mt-1.5 w-full rounded-(--radius-control) px-3.5 py-2.5 outline-none focus-visible:border-(--color-accent)/50"
                  @keydown.enter.prevent="next"
                />
                <p v-if="nameError" class="mt-1.5 text-sm text-(--color-loss)">{{ nameError }}</p>
              </div>
              <div>
                <label for="lg-desc" class="text-sm font-medium text-(--color-ink-dim)">
                  Beschreibung <span class="text-(--color-ink-faint)">· optional</span>
                </label>
                <textarea
                  id="lg-desc"
                  v-model="form.description"
                  rows="3"
                  maxlength="500"
                  placeholder="Worum geht's in eurer Liga?"
                  class="glass mt-1.5 w-full resize-none rounded-(--radius-control) px-3.5 py-2.5 outline-none focus-visible:border-(--color-accent)/50"
                />
              </div>
            </div>

            <!-- Step 2: topic -->
            <div v-else-if="current.key === 'topic'" class="mt-6 flex flex-col gap-4">
              <div>
                <p class="text-sm font-medium text-(--color-ink-dim)">Sportart</p>
                <div class="mt-1.5">
                  <span
                    class="glass inline-flex items-center gap-2 rounded-(--radius-control) !border-(--color-accent) !bg-(--color-accent-soft) px-3.5 py-2.5 text-sm font-medium"
                  >
                    Fußball
                  </span>
                  <p class="mt-1.5 text-xs text-(--color-ink-faint)">
                    Weitere Sportarten kommen später.
                  </p>
                </div>
              </div>
              <div>
                <p class="text-sm font-medium text-(--color-ink-dim)">
                  Wettbewerb <span class="text-(--color-ink-faint)">· optional</span>
                </p>
                <p class="mt-1 mb-3 text-xs text-(--color-ink-faint)">
                  Bestimmt Spielplan und Saison. Du kannst das auch später zuordnen.
                </p>
                <CompetitionPicker
                  v-model="form.competitionId"
                  :competitions="competitions.data.value ?? []"
                  :loading="competitions.isPending.value"
                  skippable
                />
              </div>
            </div>

            <!-- Step 3: scoring -->
            <div v-else-if="current.key === 'scoring'" class="mt-6">
              <div role="radiogroup" aria-label="Punkteverteilung" class="flex flex-col gap-2.5">
                <PresetCard
                  v-for="opt in presetOptions"
                  :key="opt.value"
                  name="scoring-preset"
                  :value="opt.value"
                  :label="opt.label"
                  :description="opt.description"
                  :points="opt.points"
                  :checked="form.presetKey === opt.value"
                  @select="selectPreset"
                />
              </div>

              <div v-if="form.presetKey === 'custom'" class="mt-4 grid grid-cols-3 gap-3">
                <label
                  v-for="field in [
                    { key: 'exact', label: 'Exakt' },
                    { key: 'goal_diff', label: 'Tordiff.' },
                    { key: 'tendency', label: 'Tendenz' },
                  ]"
                  :key="field.key"
                  class="text-xs font-medium text-(--color-ink-dim)"
                >
                  {{ field.label }}
                  <input
                    v-model.number="form.custom[field.key as keyof ScoringRuleset]"
                    type="number"
                    min="0"
                    max="20"
                    class="tabular glass mt-1 w-full rounded-(--radius-control) px-3 py-2 text-center font-(family-name:--font-mono) outline-none focus-visible:border-(--color-accent)/50"
                  />
                </label>
              </div>
              <p class="mt-3 text-xs text-(--color-ink-faint)">
                Punkte für exaktes Ergebnis, richtige Tordifferenz und richtige Tendenz.
              </p>
            </div>

            <!-- Step 4: members + buy-in -->
            <div v-else class="mt-6 flex flex-col gap-6">
              <div>
                <p class="text-sm font-medium text-(--color-ink-dim)">Maximale Mitglieder</p>
                <div class="mt-1.5 flex items-center gap-3">
                  <button
                    type="button"
                    class="glass flex size-10 items-center justify-center rounded-(--radius-control) text-lg text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink) disabled:opacity-40"
                    aria-label="Weniger"
                    :disabled="form.maxMembers <= minMembers"
                    @click="clampMax(form.maxMembers - 1)"
                  >
                    −
                  </button>
                  <input
                    v-model.number="form.maxMembers"
                    type="number"
                    :min="minMembers"
                    max="500"
                    aria-label="Maximale Mitglieder"
                    class="tabular glass w-20 rounded-(--radius-control) px-3 py-2.5 text-center font-(family-name:--font-mono) text-lg outline-none focus-visible:border-(--color-accent)/50"
                    @change="clampMax(form.maxMembers)"
                  />
                  <button
                    type="button"
                    class="glass flex size-10 items-center justify-center rounded-(--radius-control) text-lg text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink) disabled:opacity-40"
                    aria-label="Mehr"
                    :disabled="form.maxMembers >= 500"
                    @click="clampMax(form.maxMembers + 1)"
                  >
                    +
                  </button>
                </div>
              </div>

              <!-- Buy-in mode toggle -->
              <div>
                <p class="text-sm font-medium text-(--color-ink-dim)">Einsatz</p>
                <div role="radiogroup" aria-label="Einsatz" class="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    v-for="opt in [
                      { key: 'free', label: 'Kostenlos' },
                      { key: 'paid', label: 'Mit Einsatz' },
                    ]"
                    :key="opt.key"
                    type="button"
                    role="radio"
                    :aria-checked="form.buyInMode === opt.key"
                    class="glass rounded-(--radius-control) px-3.5 py-2.5 text-sm font-medium transition-colors duration-(--duration-fast)"
                    :class="
                      form.buyInMode === opt.key
                        ? '!border-(--color-accent) !bg-(--color-accent-soft) text-(--color-ink)'
                        : 'text-(--color-ink-dim) hover:text-(--color-ink)'
                    "
                    @click="setBuyInMode(opt.key as 'free' | 'paid')"
                  >
                    {{ opt.label }}
                  </button>
                </div>

                <!-- Free copy -->
                <p v-if="form.buyInMode === 'free'" class="mt-2 text-sm text-(--color-ink-dim)">
                  Ihr spielt um Ehre, nicht um Geld.
                </p>

                <!-- Paid: amount, matchday range, balance -->
                <div v-else class="mt-3 flex flex-col gap-4">
                  <div class="flex flex-col gap-2">
                    <div class="flex items-center gap-3">
                      <button
                        type="button"
                        class="glass flex size-10 items-center justify-center rounded-(--radius-control) text-lg text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink) disabled:opacity-40"
                        aria-label="Weniger"
                        :disabled="form.buyInUsdc <= 0.5"
                        @click="stepBuyIn(-1)"
                      >
                        −
                      </button>
                      <div
                        class="glass tabular flex flex-1 items-center justify-between rounded-(--radius-control) px-3.5 py-2.5"
                      >
                        <input
                          v-model.number="form.buyInUsdc"
                          type="number"
                          min="0.5"
                          max="1000"
                          step="0.5"
                          aria-label="Einsatz pro Person"
                          class="w-full bg-transparent font-(family-name:--font-mono) text-lg outline-none"
                        />
                        <span
                          class="ml-2 font-(family-name:--font-mono) text-sm text-(--color-ink-dim)"
                        >
                          USDC
                        </span>
                      </div>
                      <button
                        type="button"
                        class="glass flex size-10 items-center justify-center rounded-(--radius-control) text-lg text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink) disabled:opacity-40"
                        aria-label="Mehr"
                        :disabled="form.buyInUsdc >= 1000"
                        @click="stepBuyIn(1)"
                      >
                        +
                      </button>
                    </div>
                    <p class="text-xs text-(--color-ink-faint)">
                      Verteilung {{ payoutPreview }} % — Platz 1 bekommt den größten Anteil.
                    </p>
                    <p
                      class="rounded-(--radius-control) border border-(--color-accent)/35 bg-(--color-accent-soft) px-3 py-2 text-xs text-(--color-ink-dim)"
                    >
                      <span class="font-semibold text-(--color-ink)"
                        >Mindestens {{ minMembers }} Mitspieler bis zum ersten Anpfiff.</span
                      >
                      Sind es weniger, wird die Liga abgesagt und alle bekommen ihren Einsatz
                      zurück.
                    </p>
                  </div>

                  <!-- Competition + matchday range -->
                  <div class="glass rounded-(--radius-card) p-4">
                    <div class="flex items-center justify-between gap-3">
                      <div class="min-w-0">
                        <p class="text-xs text-(--color-ink-faint)">Wettbewerb</p>
                        <p class="truncate text-sm font-medium">
                          {{ selectedCompetition?.name ?? 'Noch keiner gewählt' }}
                        </p>
                      </div>
                      <button
                        type="button"
                        class="shrink-0 text-sm font-medium text-(--color-accent) hover:underline"
                        @click="goToTopic"
                      >
                        Ändern
                      </button>
                    </div>

                    <div v-if="form.competitionId !== null" class="mt-4">
                      <p v-if="matchdays.isPending.value" class="text-sm text-(--color-ink-dim)">
                        Lade Spieltage …
                      </p>
                      <div v-else-if="openMatchdays.length > 0" class="grid grid-cols-2 gap-3">
                        <label class="text-xs font-medium text-(--color-ink-dim)">
                          Ab Spieltag
                          <select
                            v-model.number="form.matchdayFrom"
                            class="glass mt-1 w-full rounded-(--radius-control) px-3 py-2 text-sm text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50"
                            @change="onFromChange"
                          >
                            <option
                              v-for="m in openMatchdays"
                              :key="m.matchday"
                              :value="m.matchday"
                            >
                              {{ m.matchday }}
                            </option>
                          </select>
                        </label>
                        <label class="text-xs font-medium text-(--color-ink-dim)">
                          Bis Spieltag
                          <select
                            v-model.number="form.matchdayTo"
                            class="glass mt-1 w-full rounded-(--radius-control) px-3 py-2 text-sm text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50"
                          >
                            <option v-for="m in toOptions" :key="m.matchday" :value="m.matchday">
                              {{ m.matchday }}
                            </option>
                          </select>
                        </label>
                      </div>
                      <p
                        v-if="rangeStart"
                        class="mt-3 text-xs leading-relaxed text-(--color-ink-faint)"
                      >
                        Beitritt bis zum Anpfiff am {{ formatDateTime(rangeStart.first_kickoff) }}.
                        <template v-if="rangeEnd">
                          Letzter Anpfiff {{ formatDateTime(rangeEnd.last_kickoff) }}, nach dem
                          Abpfiff wird ausgezahlt.
                        </template>
                      </p>
                    </div>
                  </div>

                  <!-- Balance -->
                  <div
                    v-if="auth.isAuthenticated"
                    class="flex items-center justify-between gap-3 text-sm"
                  >
                    <span class="text-(--color-ink-dim)">
                      Dein Guthaben:
                      <span class="tabular font-(family-name:--font-mono) text-(--color-ink)">
                        {{ balance === null ? '…' : formatUsdc(balance) }}
                      </span>
                    </span>
                    <RouterLink
                      v-if="shortBy > 0"
                      to="/kasse"
                      class="font-medium text-(--color-accent) hover:underline"
                    >
                      Aufladen
                    </RouterLink>
                  </div>
                  <p class="text-xs text-(--color-ink-faint)">
                    Dein eigener Einsatz wird beim Erstellen abgebucht. Wird die Liga abgesagt,
                    bekommen alle ihren Einsatz zurück.
                  </p>
                  <p v-if="paidError" class="text-sm text-(--color-loss)">{{ paidError }}</p>
                </div>
              </div>

              <!-- Discoverability -->
              <label class="flex cursor-pointer items-start gap-3">
                <input
                  v-model="form.isPublic"
                  type="checkbox"
                  class="mt-0.5 size-4 accent-(--color-accent)"
                />
                <span>
                  <span class="text-sm font-medium">In „Entdecken“ zeigen</span>
                  <span class="block text-xs text-(--color-ink-faint)">
                    Jeder kann deine Liga finden und beitreten. Sonst nur mit Einladung.
                  </span>
                </span>
              </label>

              <p v-if="submitError" class="text-sm text-(--color-loss)">{{ submitError }}</p>
            </div>
          </div>
        </Transition>
      </div>

      <!-- Right / mobile-top: live preview -->
      <aside class="order-1 md:order-2">
        <!-- Mobile: collapsible -->
        <div class="md:hidden">
          <button
            type="button"
            class="flex w-full items-center justify-between text-xs font-medium text-(--color-ink-dim)"
            :aria-expanded="mobilePreviewOpen"
            @click="mobilePreviewOpen = !mobilePreviewOpen"
          >
            <span>Vorschau</span>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-4 transition-transform duration-(--duration-fast)"
              :class="mobilePreviewOpen ? 'rotate-180' : ''"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          <div v-show="mobilePreviewOpen" class="mt-2">
            <LeagueCard
              :name="form.name"
              :description="form.description"
              :sport="form.sport"
              :competition-name="selectedCompetition?.name ?? null"
              :member-count="previewMembers.length"
              :max-members="form.maxMembers"
              :scoring-ruleset="ruleset"
              :members="previewMembers"
              :buy-in="buyInBaseUnits"
              is-admin
            />
          </div>
        </div>
        <!-- Desktop: sticky -->
        <div class="sticky top-24 hidden md:block">
          <p class="mb-2 text-xs font-medium text-(--color-ink-dim)">Vorschau</p>
          <LeagueCard
            :name="form.name"
            :description="form.description"
            :sport="form.sport"
            :competition-name="selectedCompetition?.name ?? null"
            :member-count="previewMembers.length"
            :max-members="form.maxMembers"
            :scoring-ruleset="ruleset"
            :members="previewMembers"
            :buy-in="buyInBaseUnits"
            is-admin
          />
        </div>
      </aside>
    </div>

    <!-- Sticky footer -->
    <footer
      class="glass sticky bottom-0 z-20 flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:px-8"
    >
      <Btn variant="ghost" block class="sm:w-auto" @click="back">Zurück</Btn>
      <Btn
        variant="primary"
        block
        class="sm:w-auto"
        :loading="create.isPending.value"
        @click="next"
      >
        {{ step === STEPS.length ? 'Liga erstellen' : 'Weiter' }}
      </Btn>
    </footer>

    <AuthModal :open="gate.modalOpen.value" @close="gate.cancel" />
  </div>
</template>

<style scoped>
.step-fwd-enter-active,
.step-fwd-leave-active,
.step-back-enter-active,
.step-back-leave-active {
  transition:
    opacity var(--duration-base) var(--ease-spring),
    transform var(--duration-base) var(--ease-spring);
}
.step-fwd-enter-from {
  opacity: 0;
  transform: translateX(12px);
}
.step-fwd-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}
.step-back-enter-from {
  opacity: 0;
  transform: translateX(-12px);
}
.step-back-leave-to {
  opacity: 0;
  transform: translateX(12px);
}
</style>
