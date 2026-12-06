<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useQuery } from '@tanstack/vue-query'
import { useReducedMotion } from 'motion-v'
import { fetchShowcaseFixtures, isInPlay, orderShowcase } from '@/lib/landing'
import { useCompetitions } from '@/composables/useLeagues'
import { useAuthStore } from '@/stores/auth'
import AuthModal from '@/components/AuthModal.vue'
import Btn from '@/components/Btn.vue'
import GradientAvatar from '@/components/GradientAvatar.vue'
import CountdownPill from '@/components/matchday/CountdownPill.vue'
import LiveRail from '@/components/landing/LiveRail.vue'
import TeamBadge from '@/components/landing/TeamBadge.vue'

/**
 * Start page for guests. Everything signed-in users see lives on the dashboard;
 * this page sells the idea and shows that matches are really being played.
 */
const auth = useAuthStore()
// Google only appears in the copy once the auth server says it is switched on.
onMounted(() => void auth.loadOAuthProviders())
const signInWays = computed(() =>
  auth.googleEnabled ? 'Google, E-Mail-Link oder Wallet' : 'E-Mail-Link oder Wallet',
)

const authOpen = ref(false)
const start = () => {
  authOpen.value = true
}
const reducedMotion = useReducedMotion()
const scrollToHow = () => {
  document
    .getElementById('so-gehts')
    ?.scrollIntoView({ behavior: reducedMotion.value ? 'auto' : 'smooth', block: 'start' })
}

const showcase = useQuery({
  queryKey: ['landing', 'showcase'],
  queryFn: () => fetchShowcaseFixtures(),
  refetchInterval: 20_000,
  staleTime: 10_000,
})
const competitions = useCompetitions()
const competitionNames = computed(
  () => new Map((competitions.data.value ?? []).map((c) => [c.competition_id, c.name])),
)
const rail = computed(() => orderShowcase(showcase.data.value ?? []))
const liveCount = computed(() => (showcase.data.value ?? []).filter((f) => isInPlay(f)).length)
const nextKickoff = computed(() => {
  const now = Date.now()
  return (
    (showcase.data.value ?? []).find(
      (f) => f.status === 'scheduled' && Date.parse(f.kickoff_at) > now,
    )?.kickoff_at ?? null
  )
})

const rounds = [
  {
    title: 'Freundesrunde',
    text: 'Ohne Einsatz, nur um die Ehre. Link teilen, losgetippt.',
    tone: 'accent',
    icon: 'users',
  },
  {
    title: 'Topf-Liga',
    text: 'Alle zahlen ein, die besten drei teilen sich den Topf: 50 / 30 / 20 %.',
    tone: 'win',
    icon: 'trophy',
  },
  {
    title: 'Spieltags-Sprint',
    text: 'Einzelne Spieltage statt ganzer Saison – schnell entschieden.',
    tone: 'loss',
    icon: 'bolt',
  },
  {
    title: 'Offene Ligen',
    text: 'Tritt öffentlichen Ligen bei und miss dich mit allen.',
    tone: 'accent',
    icon: 'globe',
  },
] as const

const steps = [
  {
    title: 'Liga erstellen',
    text: 'Wettbewerb und Spieltage wählen, mit oder ohne Topf. Freunde kommen per Link dazu.',
  },
  {
    title: 'Tippen bis zum Anpfiff',
    text: 'Jeder Tipp speichert sich sofort. Ab Anpfiff sieht jeder, was die anderen getippt haben.',
  },
  {
    title: 'Punkte sammeln',
    text: 'Die Tabelle läuft live mit. Nach dem letzten Spiel wird der Topf automatisch verteilt.',
  },
] as const

const scoring = [
  { points: 4, label: 'Exaktes Ergebnis', tip: '2:1', result: '2:1', tone: 'win' },
  { points: 3, label: 'Richtige Tordifferenz', tip: '3:2', result: '2:1', tone: 'win-soft' },
  { points: 2, label: 'Richtige Tendenz', tip: '1:0', result: '3:1', tone: 'accent' },
] as const

const trust = computed(() => [
  { title: 'Kein Passwort', text: `Anmelden mit ${signInWays.value}.`, icon: 'key' },
  {
    title: 'Automatisch ausgezahlt',
    text: 'Kein Antrag, kein Warten: Gewinne landen direkt in deiner Kasse.',
    icon: 'wallet',
  },
  {
    title: 'Auf den Cent geprüft',
    text: 'Jede Buchung steht im Hauptbuch und wird laufend gegengerechnet.',
    icon: 'shield',
  },
  {
    title: 'Fair abgesagt',
    text: 'Kommt eine Liga nicht zustande, bekommen alle ihren Einsatz zurück.',
    icon: 'undo',
  },
])

const faq = computed(() => [
  {
    q: 'Ist das echtes Geld?',
    a: 'Nein. Prediq ist in der Testphase. Du spielst mit Test-Guthaben, das du dir in der Kasse kostenlos holst.',
  },
  {
    q: 'Wie komme ich an meinen Gewinn?',
    a: 'Automatisch. Nach dem letzten Spiel deiner Liga landet dein Anteil direkt in deiner Kasse.',
  },
  {
    q: 'Was passiert, wenn zu wenige mitmachen?',
    a: 'Eine Liga mit Einsatz braucht mindestens so viele Mitspieler wie Gewinnränge – bei 50 / 30 / 20 also drei. Sind es zum ersten Anpfiff weniger, wird sie abgesagt und alle bekommen ihren Einsatz zurück.',
  },
  {
    q: 'Brauche ich eine Wallet?',
    a: `Nein. ${auth.googleEnabled ? 'Google oder E-Mail reichen' : 'Deine E-Mail-Adresse reicht'}. Eine Wallet kannst du später im Profil verknüpfen.`,
  },
  {
    q: 'Bis wann kann ich tippen?',
    a: 'Bis zum Anpfiff des jeweiligen Spiels. Danach sind alle Tipps der Liga für alle sichtbar.',
  },
])

const toneGlow: Record<string, string> = {
  accent: 'bg-(--color-accent)/30',
  win: 'bg-(--color-win)/25',
  loss: 'bg-(--color-loss)/25',
}
const toneIcon: Record<string, string> = {
  accent: 'bg-(--color-accent-soft) text-(--color-accent)',
  win: 'bg-(--color-win-soft) text-(--color-win)',
  loss: 'bg-(--color-loss)/12 text-(--color-loss)',
}
const pointTone: Record<string, string> = {
  win: 'bg-(--color-win) text-(--color-bg)',
  'win-soft': 'bg-(--color-win-strong) text-(--color-win) ring-1 ring-(--color-win-border)',
  accent: 'bg-(--color-accent-soft) text-(--color-accent) ring-1 ring-(--color-accent)/30',
}
</script>

<template>
  <div class="space-y-14 md:space-y-20">
    <!-- ============================================================ hero -->
    <section
      class="relative overflow-hidden rounded-[1.75rem] border border-white/8 bg-(--color-surface) px-6 py-10 md:px-10 md:py-14"
      aria-labelledby="hero-title"
    >
      <div class="pointer-events-none absolute inset-0" aria-hidden="true">
        <div
          class="absolute -top-40 -right-32 size-[560px] rounded-full bg-(--color-accent)/25 blur-[120px]"
        />
        <div
          class="absolute -bottom-48 -left-24 size-[440px] rounded-full bg-(--color-win)/10 blur-[110px]"
        />
        <!-- Pitch markings -->
        <svg
          viewBox="0 0 1000 600"
          preserveAspectRatio="xMidYMid slice"
          class="absolute inset-0 size-full text-white/[0.045]"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <rect x="20" y="20" width="960" height="560" rx="6" />
          <path d="M500 20v560" />
          <circle cx="500" cy="300" r="86" />
          <circle cx="500" cy="300" r="4" fill="currentColor" />
          <rect x="20" y="160" width="150" height="280" />
          <rect x="20" y="230" width="56" height="140" />
          <rect x="830" y="160" width="150" height="280" />
          <rect x="924" y="230" width="56" height="140" />
          <path d="M170 245a70 70 0 0 1 0 110M830 245a70 70 0 0 0 0 110" />
        </svg>
        <div
          class="absolute inset-0 bg-[radial-gradient(120%_80%_at_0%_100%,var(--color-surface)_20%,transparent_70%)]"
        />
      </div>

      <div class="relative grid items-center gap-12 lg:grid-cols-[1.08fr_1fr]">
        <div>
          <span
            class="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-(--color-ink-dim)"
          >
            <span class="size-1.5 rounded-full bg-(--color-win)" aria-hidden="true" />
            Testphase · gespielt wird mit Test-Guthaben
          </span>
          <h1
            id="hero-title"
            class="mt-5 font-(family-name:--font-display) text-4xl leading-[1.05] font-semibold tracking-tight text-balance md:text-[3.5rem]"
          >
            Tipp die Spiele.
            <span class="hero-gradient block">Schlag deine Freunde.</span>
          </h1>
          <p class="mt-5 max-w-xl text-base leading-relaxed text-(--color-ink-dim) md:text-lg">
            Erstell eine Liga, tipp die Ergebnisse und sammle Punkte wie bei Kicktipp – um die Ehre
            oder um einen gemeinsamen Topf. Nach dem letzten Spiel zahlt Prediq die Gewinner
            automatisch aus.
          </p>
          <div class="mt-8 flex flex-wrap items-center gap-3">
            <Btn variant="primary" class="px-6" @click="start">Kostenlos starten</Btn>
            <Btn variant="secondary" @click="scrollToHow">So funktioniert’s</Btn>
          </div>
          <ul class="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-(--color-ink-dim)">
            <li class="flex items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-4 text-(--color-win)"
                aria-hidden="true"
              >
                <path d="m4.5 12.5 5 5 10-11" />
              </svg>
              Ohne Passwort
            </li>
            <li class="flex items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-4 text-(--color-win)"
                aria-hidden="true"
              >
                <path d="m4.5 12.5 5 5 10-11" />
              </svg>
              Top 3 teilen den Topf
            </li>
            <li class="flex items-center gap-2">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-4 text-(--color-win)"
                aria-hidden="true"
              >
                <path d="m4.5 12.5 5 5 10-11" />
              </svg>
              Auszahlung automatisch
            </li>
          </ul>
        </div>

        <!-- Product glimpse (illustrative, labelled as such) -->
        <div
          class="relative mx-auto h-[420px] w-full max-w-[440px] md:h-[400px]"
          aria-hidden="true"
        >
          <span
            class="absolute -top-3 left-0 rounded-full bg-white/6 px-2.5 py-1 text-[10px] font-medium tracking-wide text-(--color-ink-faint) uppercase"
          >
            Beispiel
          </span>

          <!-- Table card (back) -->
          <div
            class="float-slow absolute top-6 right-0 w-[78%] rounded-(--radius-card) border border-white/10 bg-(--color-surface-raised)/80 p-4 shadow-2xl shadow-black/40 backdrop-blur-xl"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold">Freitagsrunde</span>
              <span class="text-(--color-ink-faint)">Tabelle</span>
            </div>
            <ol class="mt-3 space-y-2 text-sm">
              <li
                v-for="(row, i) in [
                  { name: 'Mia', pts: 18, seed: 'mia-demo', me: false },
                  { name: 'Du', pts: 16, seed: 'you-demo', me: true },
                  { name: 'Tom', pts: 15, seed: 'tom-demo', me: false },
                ]"
                :key="row.name"
                class="flex items-center gap-2.5 rounded-lg px-2 py-1.5"
                :class="row.me ? 'bg-(--color-accent-soft) ring-1 ring-(--color-accent)/30' : ''"
              >
                <span
                  class="tabular w-4 font-(family-name:--font-mono) text-xs text-(--color-ink-faint)"
                  >{{ i + 1 }}</span
                >
                <GradientAvatar :seed="row.seed" :initial="row.name[0]" :size="24" />
                <span class="flex-1" :class="row.me ? 'font-semibold' : ''">{{ row.name }}</span>
                <span class="tabular font-(family-name:--font-mono) text-xs font-semibold"
                  >{{ row.pts }} Pkt</span
                >
              </li>
            </ol>
          </div>

          <!-- Match + tip card (front) -->
          <div
            class="float absolute top-[148px] left-0 w-[82%] rounded-(--radius-card) border border-white/12 bg-(--color-surface-raised) p-4 shadow-2xl shadow-black/50"
          >
            <div class="flex items-center justify-between text-xs">
              <span class="text-(--color-ink-dim)">Prediq Testliga · 12. Spieltag</span>
              <span
                class="inline-flex items-center gap-1.5 rounded-full bg-(--color-loss)/15 px-2 py-0.5 font-semibold text-(--color-loss)"
              >
                <span class="live-dot size-1.5 rounded-full bg-(--color-loss)" />
                Live
              </span>
            </div>
            <div class="mt-3 space-y-2">
              <div class="flex items-center justify-between">
                <span class="flex items-center gap-2.5 text-sm font-semibold">
                  <TeamBadge name="FC Nordhafen" size="sm" /> FC Nordhafen
                </span>
                <span class="tabular font-(family-name:--font-mono) text-lg font-semibold">2</span>
              </div>
              <div class="flex items-center justify-between">
                <span class="flex items-center gap-2.5 text-sm text-(--color-ink-dim)">
                  <TeamBadge name="SV Bergtal" size="sm" /> SV Bergtal
                </span>
                <span class="tabular font-(family-name:--font-mono) text-lg font-semibold">1</span>
              </div>
            </div>
            <div
              class="mt-4 flex items-center justify-between rounded-(--radius-control) border border-(--color-win-border) bg-(--color-win-soft) px-3 py-2"
            >
              <span class="text-xs text-(--color-ink-dim)">
                Dein Tipp
                <span
                  class="tabular ml-1 font-(family-name:--font-mono) text-sm font-semibold text-(--color-ink)"
                  >2 : 1</span
                >
              </span>
              <span class="text-xs font-semibold text-(--color-win)">Volltreffer</span>
            </div>
          </div>

          <!-- Points pop -->
          <div
            class="pop absolute top-[262px] left-[calc(82%-18px)] grid size-14 md:top-[270px] place-items-center rounded-2xl bg-(--color-win) font-(family-name:--font-display) text-xl font-semibold text-(--color-bg) shadow-lg shadow-(--color-win)/30"
          >
            +4
          </div>

          <!-- Pot chip -->
          <div
            class="float-slow absolute right-2 bottom-0 flex items-center gap-3 rounded-2xl border border-white/10 bg-(--color-surface-raised)/90 px-4 py-3 shadow-2xl shadow-black/40 backdrop-blur-xl"
          >
            <span
              class="grid size-9 place-items-center rounded-xl bg-(--color-accent-soft) text-(--color-accent)"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-5"
              >
                <path
                  d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM17 6h3a3 3 0 0 1-3 3M7 6H4a3 3 0 0 0 3 3"
                />
              </svg>
            </span>
            <span>
              <span class="block text-[11px] text-(--color-ink-faint)">Im Topf</span>
              <span class="tabular block font-(family-name:--font-mono) text-base font-semibold"
                >150,00 USDC</span
              >
            </span>
          </div>
        </div>
      </div>
    </section>

    <!-- ============================================================ live rail -->
    <section v-if="showcase.isPending.value || rail.length > 0" aria-labelledby="live-title">
      <div class="mb-5 pr-24">
        <h2
          id="live-title"
          class="flex items-center gap-2.5 font-(family-name:--font-display) text-xl font-semibold md:text-2xl"
        >
          <span
            v-if="liveCount > 0"
            class="live-dot size-2 rounded-full bg-(--color-loss)"
            aria-hidden="true"
          />
          Gerade auf dem Platz
        </h2>
        <p class="mt-1 text-sm text-(--color-ink-dim)">
          <template v-if="liveCount > 0"
            >{{ liveCount }}
            {{ liveCount === 1 ? 'Spiel läuft' : 'Spiele laufen' }} gerade.</template
          >
          Nächste Anstöße und frische Ergebnisse – direkt aus den Ligen auf Prediq.
        </p>
      </div>
      <div v-if="showcase.isPending.value" class="flex gap-3 overflow-hidden" aria-hidden="true">
        <div
          v-for="i in 4"
          :key="i"
          class="glass h-44 w-64 shrink-0 animate-pulse rounded-(--radius-card)"
        />
      </div>
      <LiveRail v-else :fixtures="rail" :competition-names="competitionNames" @tip="start" />
    </section>

    <!-- ============================================================ round types -->
    <section aria-labelledby="rounds-title">
      <h2
        id="rounds-title"
        class="font-(family-name:--font-display) text-xl font-semibold md:text-2xl"
      >
        Wähl deine Runde
      </h2>
      <p class="mt-1 text-sm text-(--color-ink-dim)">Vier Wege, gegen deine Leute anzutreten.</p>
      <div class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <button
          v-for="r in rounds"
          :key="r.title"
          type="button"
          class="group relative flex flex-col justify-between gap-4 overflow-hidden md:min-h-52 md:gap-6 rounded-(--radius-card) border border-white/8 bg-(--color-surface) p-5 text-left transition-all duration-(--duration-base) ease-(--ease-spring) hover:-translate-y-1 hover:border-white/16"
          @click="start"
        >
          <span
            class="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full blur-3xl transition-opacity duration-(--duration-slow) group-hover:opacity-100"
            :class="[toneGlow[r.tone], 'opacity-70']"
            aria-hidden="true"
          />
          <span
            class="relative grid size-11 place-items-center rounded-xl"
            :class="toneIcon[r.tone]"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-5"
            >
              <template v-if="r.icon === 'users'">
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
              </template>
              <template v-else-if="r.icon === 'trophy'">
                <path
                  d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4ZM17 6h3a3 3 0 0 1-3 3M7 6H4a3 3 0 0 0 3 3"
                />
              </template>
              <template v-else-if="r.icon === 'bolt'">
                <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z" />
              </template>
              <template v-else>
                <circle cx="12" cy="12" r="10" />
                <path
                  d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"
                />
              </template>
            </svg>
          </span>
          <span class="relative block">
            <span class="block font-(family-name:--font-display) text-lg font-semibold">{{
              r.title
            }}</span>
            <span class="mt-1 block text-sm leading-snug text-(--color-ink-dim)">{{ r.text }}</span>
            <span
              class="mt-3 block text-xs font-medium text-(--color-accent) transition-opacity duration-(--duration-fast) md:opacity-0 md:group-hover:opacity-100 md:group-focus-visible:opacity-100"
            >
              Jetzt starten →
            </span>
          </span>
        </button>
      </div>
    </section>

    <!-- ============================================================ how + scoring -->
    <section
      id="so-gehts"
      class="grid scroll-mt-24 gap-4 lg:grid-cols-2"
      aria-labelledby="how-title"
    >
      <div class="glass rounded-(--radius-card) p-6 md:p-8">
        <h2
          id="how-title"
          class="font-(family-name:--font-display) text-xl font-semibold md:text-2xl"
        >
          So läuft’s
        </h2>
        <ol class="mt-6 space-y-6">
          <li v-for="(s, i) in steps" :key="s.title" class="flex gap-4">
            <span
              class="grid size-9 shrink-0 place-items-center rounded-xl bg-white/6 font-(family-name:--font-mono) text-sm font-semibold text-(--color-ink) ring-1 ring-white/10"
            >
              {{ i + 1 }}
            </span>
            <div>
              <p class="font-semibold">{{ s.title }}</p>
              <p class="mt-1 text-sm leading-relaxed text-(--color-ink-dim)">{{ s.text }}</p>
            </div>
          </li>
        </ol>
      </div>

      <div class="glass rounded-(--radius-card) p-6 md:p-8">
        <h2 class="font-(family-name:--font-display) text-xl font-semibold md:text-2xl">
          So wird gezählt
        </h2>
        <ul class="mt-6 space-y-3">
          <li
            v-for="s in scoring"
            :key="s.points"
            class="flex items-center gap-4 rounded-(--radius-control) bg-white/3 px-4 py-3"
          >
            <span
              class="grid size-11 shrink-0 place-items-center rounded-xl font-(family-name:--font-display) text-lg font-semibold"
              :class="pointTone[s.tone]"
            >
              {{ s.points }}
            </span>
            <div class="min-w-0 flex-1">
              <p class="font-medium">{{ s.label }}</p>
              <p
                class="tabular mt-0.5 font-(family-name:--font-mono) text-xs text-(--color-ink-faint)"
              >
                Tipp {{ s.tip }} · Ergebnis {{ s.result }}
              </p>
            </div>
            <span class="text-xs text-(--color-ink-faint)">Punkte</span>
          </li>
        </ul>
        <p class="mt-4 text-xs leading-relaxed text-(--color-ink-faint)">
          Unentschieden falsch getippt (1:1 statt 2:2)? Das zählt als richtige Tendenz: 2 Punkte.
        </p>
      </div>
    </section>

    <!-- ============================================================ trust -->
    <section
      class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
      aria-label="Darauf kannst du dich verlassen"
    >
      <div
        v-for="t in trust"
        :key="t.title"
        class="rounded-(--radius-card) border border-white/6 p-5"
      >
        <span
          class="grid size-9 place-items-center rounded-lg bg-white/5 text-(--color-ink-dim)"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-[18px]"
          >
            <template v-if="t.icon === 'key'">
              <circle cx="7.5" cy="15.5" r="5.5" />
              <path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3" />
            </template>
            <template v-else-if="t.icon === 'wallet'">
              <path
                d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2"
              />
              <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />
            </template>
            <template v-else-if="t.icon === 'shield'">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
              <path d="m9 12 2 2 4-4" />
            </template>
            <template v-else>
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </template>
          </svg>
        </span>
        <p class="mt-4 font-semibold">{{ t.title }}</p>
        <p class="mt-1 text-sm leading-relaxed text-(--color-ink-dim)">{{ t.text }}</p>
      </div>
    </section>

    <!-- ============================================================ faq -->
    <section aria-labelledby="faq-title">
      <h2
        id="faq-title"
        class="font-(family-name:--font-display) text-xl font-semibold md:text-2xl"
      >
        Häufige Fragen
      </h2>
      <div
        class="mt-5 divide-y divide-(--color-glass-border) rounded-(--radius-card) border border-(--color-glass-border)"
      >
        <details v-for="item in faq" :key="item.q" class="group px-5 py-4 md:px-6">
          <summary
            class="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden"
          >
            {{ item.q }}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="size-4 shrink-0 text-(--color-ink-faint) transition-transform duration-(--duration-base) group-open:rotate-45"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
          </summary>
          <p class="mt-3 max-w-2xl text-sm leading-relaxed text-(--color-ink-dim)">{{ item.a }}</p>
        </details>
      </div>
    </section>

    <!-- ============================================================ final cta -->
    <section
      class="relative overflow-hidden rounded-[1.75rem] border border-(--color-accent)/25 bg-(--color-surface) px-6 py-10 text-center md:px-10 md:py-14"
      aria-labelledby="cta-title"
    >
      <div class="pointer-events-none absolute inset-0" aria-hidden="true">
        <div
          class="absolute -top-24 left-1/2 h-64 w-[560px] -translate-x-1/2 rounded-full bg-(--color-accent)/25 blur-[100px]"
        />
      </div>
      <div class="relative">
        <p v-if="nextKickoff" class="inline-flex items-center gap-2 text-sm text-(--color-ink-dim)">
          Nächster Anpfiff
          <CountdownPill :kickoff-at="nextKickoff" />
        </p>
        <h2
          id="cta-title"
          class="mt-3 font-(family-name:--font-display) text-3xl font-semibold tracking-tight md:text-4xl"
        >
          Bereit für den ersten Spieltag?
        </h2>
        <p class="mx-auto mt-3 max-w-md text-(--color-ink-dim)">
          Konto anlegen dauert ein paar Sekunden. Test-Guthaben gibt’s gratis in der Kasse.
        </p>
        <div class="mt-7 flex justify-center">
          <Btn variant="primary" class="px-7" @click="start">Kostenlos starten</Btn>
        </div>
      </div>
    </section>

    <AuthModal :open="authOpen" @close="authOpen = false" />
  </div>
</template>

<style scoped>
.hero-gradient {
  background: linear-gradient(
    100deg,
    var(--color-accent) 10%,
    var(--color-accent-hover) 45%,
    var(--color-win) 100%
  );
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.float {
  animation: float 6s ease-in-out infinite;
}
.float-slow {
  animation: float 8s ease-in-out -2s infinite;
}
@keyframes float {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-8px);
  }
}

.pop {
  animation: pop 4.5s var(--ease-spring) infinite;
}
@keyframes pop {
  0%,
  45% {
    opacity: 0;
    transform: scale(0.6) rotate(-8deg);
  }
  55% {
    opacity: 1;
    transform: scale(1.08) rotate(4deg);
  }
  62%,
  92% {
    opacity: 1;
    transform: scale(1) rotate(0);
  }
  100% {
    opacity: 0;
    transform: scale(0.9);
  }
}

.live-dot {
  animation: live-pulse 1.4s ease-in-out infinite;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}

/* The global rule only shortens durations — infinite loops would flicker. */
@media (prefers-reduced-motion: reduce) {
  .float,
  .float-slow,
  .pop,
  .live-dot {
    animation: none;
  }
}
</style>
