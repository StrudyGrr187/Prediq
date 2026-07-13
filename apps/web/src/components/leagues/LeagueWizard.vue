<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  SCORING_PRESETS,
  type CreateLeagueInput,
  type ScoringPresetKey,
  type ScoringRuleset,
} from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useAuthGate } from '@/composables/useAuthGate'
import { useCompetitions, useCreateLeague } from '@/composables/useLeagues'
import Btn from '@/components/Btn.vue'
import WalletModal from '@/components/WalletModal.vue'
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
  }
}

const emit = defineEmits<{ created: [payload: CreatedPayload] }>()

const router = useRouter()
const auth = useAuthStore()
const gate = useAuthGate()
const create = useCreateLeague()
const competitions = useCompetitions()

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
})

const ruleset = computed<ScoringRuleset>(() =>
  form.presetKey === 'custom' ? form.custom : SCORING_PRESETS[form.presetKey],
)

/** The competition object behind the current selection (drives season + card). */
const selectedCompetition = computed(
  () =>
    (competitions.data.value ?? []).find((c) => c.competition_id === form.competitionId) ?? null,
)

const current = computed(() => STEPS[step.value - 1]!)

const previewMembers = computed(() =>
  auth.user ? [{ seed: auth.user.wallet_address, initial: auth.user.username, label: null }] : [],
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
  form.maxMembers = Math.min(500, Math.max(2, Math.round(n) || 2))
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
    void submit()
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
  gate.run(doCreate)
}

async function doCreate() {
  submitError.value = null
  const competition = selectedCompetition.value
  const input: CreateLeagueInput = {
    name: form.name.trim(),
    description: form.description.trim() === '' ? null : form.description.trim(),
    sport: form.sport,
    competition_id: competition?.competition_id ?? null,
    season: competition?.season_api ?? null,
    max_members: form.maxMembers,
    scoring_ruleset: ruleset.value,
  }
  try {
    const created = await create.mutateAsync(input)
    emit('created', {
      id: created.id,
      invite_code: created.invite_code,
      card: {
        name: input.name,
        description: input.description,
        sport: input.sport,
        season: input.season,
        competitionName: competition?.name ?? null,
        scoringRuleset: input.scoring_ruleset,
        maxMembers: input.max_members,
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

            <!-- Step 4: members -->
            <div v-else class="mt-6 flex flex-col gap-6">
              <div>
                <p class="text-sm font-medium text-(--color-ink-dim)">Maximale Mitglieder</p>
                <div class="mt-1.5 flex items-center gap-3">
                  <button
                    type="button"
                    class="glass flex size-10 items-center justify-center rounded-(--radius-control) text-lg text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink) disabled:opacity-40"
                    aria-label="Weniger"
                    :disabled="form.maxMembers <= 2"
                    @click="clampMax(form.maxMembers - 1)"
                  >
                    −
                  </button>
                  <input
                    v-model.number="form.maxMembers"
                    type="number"
                    min="2"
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

              <div class="glass rounded-(--radius-card) p-4">
                <div class="flex items-center justify-between">
                  <span class="text-sm font-medium">Buy-in</span>
                  <span
                    class="rounded-full bg-white/8 px-2.5 py-1 text-xs font-medium text-(--color-ink-dim)"
                  >
                    Kostenlos
                  </span>
                </div>
                <p class="mt-2 text-sm text-(--color-ink-dim)">
                  In der Testphase spielt ihr um Ehre, nicht um Geld.
                </p>
              </div>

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

    <WalletModal :open="gate.modalOpen.value" @close="gate.cancel" />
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
