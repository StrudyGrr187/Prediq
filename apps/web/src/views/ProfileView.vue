<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatUsdc, scorePrediction, type HitType } from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useMyLeagues } from '@/composables/useLeagues'
import { useUpdateUsername, useUserRecentActivity, useUserStats } from '@/composables/useStats'
import { avatarSeed, displayName, formatKickoff, truncateAddress } from '@/lib/format'
import LinkWalletCard from '@/components/LinkWalletCard.vue'
import GradientAvatar from '@/components/GradientAvatar.vue'
import EmptyState from '@/components/EmptyState.vue'
import WalletButton from '@/components/WalletButton.vue'
import Btn from '@/components/Btn.vue'

const auth = useAuthStore()
const stats = useUserStats()
const leagues = useMyLeagues()
const activity = useUserRecentActivity(15)
const updateUsernameMutation = useUpdateUsername()

const copied = ref(false)
const isEditingUsername = ref(false)
const usernameInput = ref('')
const usernameError = ref<string | null>(null)

type Tab = 'history' | 'leagues'
const activeTab = ref<Tab>('history')

async function copyAddress() {
  if (!auth.user?.wallet_address) return
  await navigator.clipboard.writeText(auth.user.wallet_address)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}

function startEditingUsername() {
  usernameInput.value = auth.user?.username ?? ''
  usernameError.value = null
  isEditingUsername.value = true
}

function cancelEditingUsername() {
  isEditingUsername.value = false
  usernameError.value = null
}

async function saveUsername() {
  const trimmed = usernameInput.value.trim()
  if (trimmed.length < 2 || trimmed.length > 32) {
    usernameError.value = 'Benutzername muss zwischen 2 und 32 Zeichen lang sein.'
    return
  }
  if (!/^[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    usernameError.value = 'Nur Buchstaben, Zahlen, Bindestriche und Unterstriche erlaubt.'
    return
  }

  usernameError.value = null
  try {
    await updateUsernameMutation.mutateAsync(trimmed)
    isEditingUsername.value = false
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.includes('username_taken')) {
      usernameError.value = 'Dieser Benutzername ist bereits vergeben.'
    } else {
      usernameError.value = 'Fehler beim Speichern des Benutzernamens.'
    }
  }
}

const hitRate = computed(() => {
  const s = stats.data.value
  if (!s || s.total_predictions === 0) return 0
  const hits = s.exact_hits + s.goal_diff_hits + s.tendency_hits
  return Math.round((hits / s.total_predictions) * 100)
})

function hitBadge(hit: HitType): { label: string; class: string } {
  switch (hit) {
    case 'exact':
      return {
        label: 'Exakt',
        class: 'bg-(--color-win)/15 text-(--color-win) border-(--color-win)/30',
      }
    case 'goal_diff':
      return {
        label: 'Differenz',
        class: 'bg-(--color-win)/10 text-(--color-win) border-(--color-win)/20',
      }
    case 'tendency':
      return { label: 'Tendenz', class: 'bg-white/10 text-(--color-ink) border-white/15' }
    case 'none':
      return { label: 'Niete', class: 'bg-white/5 text-(--color-ink-faint) border-transparent' }
  }
}
</script>

<template>
  <div>
    <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Profil</h1>
    <p class="mt-1 text-sm text-(--color-ink-dim)">
      Deine Tipp-Historie, Statistiken und Konto-Einstellungen.
    </p>

    <!-- Wenn authentifiziert -->
    <div v-if="auth.user" class="mt-8 space-y-6">
      <!-- Profil-Header Card -->
      <div
        class="glass flex flex-col justify-between gap-6 rounded-(--radius-card) p-6 sm:flex-row sm:items-center md:p-8"
      >
        <div class="flex items-center gap-4">
          <GradientAvatar
            :seed="avatarSeed(auth.user)"
            :initial="auth.user.username ?? auth.user.email ?? auth.user.wallet_address"
            :size="64"
          />

          <div>
            <!-- Inline Username-Editor -->
            <div v-if="isEditingUsername" class="space-y-2">
              <div class="flex items-center gap-2">
                <input
                  v-model="usernameInput"
                  type="text"
                  maxlength="32"
                  placeholder="Dein Name"
                  class="rounded-(--radius-control) border border-white/15 bg-white/5 px-3 py-1.5 text-sm font-medium text-(--color-ink) focus:border-(--color-accent) focus:outline-none"
                  @keydown.enter="saveUsername"
                  @keydown.esc="cancelEditingUsername"
                />
                <Btn
                  variant="primary"
                  size="sm"
                  :loading="updateUsernameMutation.isPending.value"
                  @click="saveUsername"
                >
                  Speichern
                </Btn>
                <Btn variant="ghost" size="sm" @click="cancelEditingUsername"> Abbrechen </Btn>
              </div>
              <p v-if="usernameError" class="text-xs text-(--color-loss)">
                {{ usernameError }}
              </p>
            </div>

            <!-- Normalanzeige Username -->
            <div v-else class="flex items-center gap-2">
              <p class="font-(family-name:--font-display) text-xl font-semibold">
                {{ displayName(auth.user) }}
              </p>
              <button
                type="button"
                title="Benutzername ändern"
                class="rounded p-1 text-(--color-ink-faint) transition-colors hover:text-(--color-ink)"
                @click="startEditingUsername"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3.5"
                  aria-hidden="true"
                >
                  <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                </svg>
              </button>
            </div>

            <!-- Wallet & Copy -->
            <p v-if="auth.user.email" class="mt-1 text-xs text-(--color-ink-dim)">
              {{ auth.user.email }}
            </p>
            <div v-if="auth.user.wallet_address" class="mt-1 flex items-center gap-2">
              <button
                type="button"
                class="inline-flex items-center gap-1.5 font-(family-name:--font-mono) text-xs text-(--color-ink-dim) transition-colors hover:text-(--color-ink)"
                :title="copied ? 'Kopiert' : 'Adresse kopieren'"
                @click="copyAddress"
              >
                <span>{{ truncateAddress(auth.user.wallet_address) }}</span>
                <span v-if="copied" class="text-(--color-win)">✓ Kopiert</span>
                <svg
                  v-else
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  class="size-3"
                  aria-hidden="true"
                >
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                </svg>
              </button>
              <span class="rounded bg-white/6 px-1.5 py-0.5 text-[10px] text-(--color-ink-faint)">
                Testnetz
              </span>
            </div>
          </div>
        </div>

        <div>
          <Btn variant="ghost" size="sm" @click="auth.signOut()"> Abmelden </Btn>
        </div>
      </div>

      <LinkWalletCard v-if="!auth.user.wallet_address" />

      <RouterLink
        v-if="auth.isAdmin"
        to="/admin"
        class="glass flex items-center justify-between rounded-(--radius-card) p-5 transition-colors duration-(--duration-fast) hover:border-(--color-accent)/40 md:hidden"
      >
        <span class="font-semibold">Admin-Bereich</span>
        <span class="text-sm text-(--color-ink-dim)">Öffnen</span>
      </RouterLink>

      <!-- Stats Grid -->
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 md:gap-4">
        <div class="glass rounded-(--radius-card) p-4">
          <p class="text-xs text-(--color-ink-dim)">Gesamtpunkte</p>
          <p class="tabular mt-1 font-(family-name:--font-mono) text-2xl font-semibold">
            {{ stats.data.value?.total_points ?? 0 }}
          </p>
          <p class="mt-1 text-xs text-(--color-ink-faint)">
            {{ stats.data.value?.total_predictions ?? 0 }} abgegebene Tipps
          </p>
        </div>

        <div class="glass rounded-(--radius-card) p-4">
          <p class="text-xs text-(--color-ink-dim)">Trefferquote</p>
          <p
            class="tabular mt-1 font-(family-name:--font-mono) text-2xl font-semibold text-(--color-win)"
          >
            {{ hitRate }} %
          </p>
          <p class="mt-1 text-xs text-(--color-ink-faint)">
            {{
              (stats.data.value?.exact_hits ?? 0) +
              (stats.data.value?.goal_diff_hits ?? 0) +
              (stats.data.value?.tendency_hits ?? 0)
            }}
            Treffer gesamt
          </p>
        </div>

        <div class="glass rounded-(--radius-card) p-4">
          <p class="text-xs text-(--color-ink-dim)">Treffer-Verteilung</p>
          <div class="mt-2 flex items-center gap-1.5 text-xs font-medium">
            <span
              class="rounded bg-(--color-win)/15 px-1.5 py-0.5 text-(--color-win)"
              title="Exakt"
            >
              {{ stats.data.value?.exact_hits ?? 0 }} E
            </span>
            <span class="rounded bg-white/10 px-1.5 py-0.5 text-(--color-ink)" title="Differenz">
              {{ stats.data.value?.goal_diff_hits ?? 0 }} D
            </span>
            <span class="rounded bg-white/5 px-1.5 py-0.5 text-(--color-ink-dim)" title="Tendenz">
              {{ stats.data.value?.tendency_hits ?? 0 }} T
            </span>
          </div>
          <p class="mt-2 text-xs text-(--color-ink-faint)">Exakt · Differenz · Tendenz</p>
        </div>

        <div class="glass rounded-(--radius-card) p-4">
          <p class="text-xs text-(--color-ink-dim)">Bester Rang</p>
          <p class="tabular mt-1 font-(family-name:--font-mono) text-2xl font-semibold">
            {{ stats.data.value?.best_rank ? `#${stats.data.value.best_rank}` : '—' }}
          </p>
          <p class="mt-1 text-xs text-(--color-ink-faint)">
            In {{ stats.data.value?.active_leagues ?? 0 }} aktiven Ligen
          </p>
        </div>
      </div>

      <!-- Tabs Navigation -->
      <nav class="flex gap-2 border-b border-(--color-glass-border)">
        <button
          type="button"
          class="relative -mb-px px-4 py-2.5 text-sm font-medium transition-colors"
          :class="
            activeTab === 'history'
              ? 'border-b-2 border-(--color-accent) text-(--color-ink)'
              : 'border-b-2 border-transparent text-(--color-ink-dim) hover:text-(--color-ink)'
          "
          @click="activeTab = 'history'"
        >
          Tipp-Historie
        </button>
        <button
          type="button"
          class="relative -mb-px px-4 py-2.5 text-sm font-medium transition-colors"
          :class="
            activeTab === 'leagues'
              ? 'border-b-2 border-(--color-accent) text-(--color-ink)'
              : 'border-b-2 border-transparent text-(--color-ink-dim) hover:text-(--color-ink)'
          "
          @click="activeTab = 'leagues'"
        >
          Meine Ligen ({{ leagues.data.value?.length ?? 0 }})
        </button>
      </nav>

      <!-- Tab Content 1: Tipp-Historie -->
      <div v-show="activeTab === 'history'" class="space-y-3">
        <!-- Loading -->
        <div v-if="activity.isPending.value" class="space-y-2">
          <div
            v-for="i in 4"
            :key="i"
            class="glass h-16 animate-pulse rounded-(--radius-card)"
            aria-hidden="true"
          />
        </div>

        <!-- Activity list -->
        <div v-else-if="activity.data.value && activity.data.value.length > 0" class="space-y-2.5">
          <div
            v-for="item in activity.data.value"
            :key="`${item.league_id}-${item.fixture_id}`"
            class="glass flex flex-col justify-between gap-3 rounded-(--radius-card) p-4 sm:flex-row sm:items-center"
          >
            <!-- Match info -->
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2 text-xs text-(--color-ink-dim)">
                <span class="font-medium text-(--color-ink)">{{ item.league_name }}</span>
                <span>·</span>
                <span>{{ formatKickoff(item.kickoff_at) }}</span>
              </div>

              <div class="mt-1.5 flex items-center gap-3">
                <span class="font-medium text-sm">{{ item.home }}</span>
                <span
                  class="tabular font-(family-name:--font-mono) text-xs font-semibold text-(--color-ink-dim)"
                >
                  {{ item.result.home }} : {{ item.result.away }}
                </span>
                <span class="font-medium text-sm">{{ item.away }}</span>
              </div>
            </div>

            <!-- Tip & Score -->
            <div
              class="flex items-center justify-between gap-4 border-t border-(--color-glass-border) pt-2 sm:border-t-0 sm:pt-0"
            >
              <div class="text-right">
                <span class="text-xs text-(--color-ink-dim)">Dein Tipp: </span>
                <span class="tabular font-(family-name:--font-mono) text-sm font-semibold">
                  {{ item.predicted_home }} : {{ item.predicted_away }}
                </span>
              </div>

              <!-- Computed points & hit badge -->
              <div class="flex items-center gap-2">
                <span
                  class="rounded-full border px-2.5 py-0.5 text-xs font-medium"
                  :class="
                    hitBadge(
                      scorePrediction(
                        { home: item.predicted_home, away: item.predicted_away },
                        item.result,
                        item.scoring_ruleset,
                      ).hit,
                    ).class
                  "
                >
                  {{
                    hitBadge(
                      scorePrediction(
                        { home: item.predicted_home, away: item.predicted_away },
                        item.result,
                        item.scoring_ruleset,
                      ).hit,
                    ).label
                  }}
                </span>

                <span
                  class="tabular font-(family-name:--font-mono) text-sm font-bold text-(--color-ink)"
                >
                  +{{
                    scorePrediction(
                      { home: item.predicted_home, away: item.predicted_away },
                      item.result,
                      item.scoring_ruleset,
                    ).points
                  }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div
          v-else
          class="glass rounded-(--radius-card) p-8 text-center text-sm text-(--color-ink-dim)"
        >
          Noch keine abgeschlossenen Spiele mit Tipps vorhanden.
        </div>
      </div>

      <!-- Tab Content 2: Meine Ligen -->
      <div v-show="activeTab === 'leagues'" class="space-y-3">
        <div
          v-if="leagues.data.value && leagues.data.value.length > 0"
          class="grid gap-3 sm:grid-cols-2"
        >
          <router-link
            v-for="l in leagues.data.value"
            :key="l.id"
            :to="`/ligen/${l.id}`"
            class="glass rounded-(--radius-card) p-4 transition-all duration-(--duration-fast) hover:border-white/15"
          >
            <div class="flex items-center justify-between">
              <h3 class="font-semibold text-base">{{ l.name }}</h3>
              <span class="text-xs text-(--color-ink-dim)"
                >{{ l.members.length }}/{{ l.max_members }}</span
              >
            </div>
            <p v-if="l.competition" class="mt-1 text-xs text-(--color-ink-dim)">
              {{ l.competition.name }}
            </p>
            <div class="mt-3 flex items-center justify-between text-xs text-(--color-ink-faint)">
              <span
                >Einsatz:
                {{ l.buy_in_lamports > 0 ? formatUsdc(l.buy_in_lamports) : 'Kostenlos' }}</span
              >
              <span class="text-(--color-accent)">Zur Liga →</span>
            </div>
          </router-link>
        </div>

        <div
          v-else
          class="glass rounded-(--radius-card) p-8 text-center text-sm text-(--color-ink-dim)"
        >
          Du bist noch keinen Ligen beigetreten.
        </div>
      </div>
    </div>

    <!-- Wenn unauthentifiziert -->
    <div v-else class="mt-8">
      <EmptyState
        title="Nicht angemeldet"
        description="Melde dich mit Google, E-Mail oder Wallet an."
      >
        <template #action>
          <div class="min-w-52">
            <WalletButton />
          </div>
        </template>
      </EmptyState>
    </div>
  </div>
</template>
