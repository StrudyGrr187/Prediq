<script setup lang="ts">
import { onMounted, onScopeDispose, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useNotifications } from '@/composables/useNotifications'
import type { Notification } from '@prediq/shared'

const router = useRouter()
const { data: notifications, unreadCount, markRead, markAllRead } = useNotifications()

const isOpen = ref(false)
const popoverRef = ref<HTMLElement | null>(null)

function toggle() {
  isOpen.value = !isOpen.value
}

function close() {
  isOpen.value = false
}

function handleClickOutside(event: MouseEvent) {
  if (popoverRef.value && !popoverRef.value.contains(event.target as Node)) {
    close()
  }
}

onMounted(() => {
  document.addEventListener('click', handleClickOutside)
})

onScopeDispose(() => {
  document.removeEventListener('click', handleClickOutside)
})

async function onNotificationClick(n: Notification) {
  if (!n.read_at) {
    void markRead.mutateAsync(n.id)
  }
  close()

  const leagueId = (n.payload as { league_id?: string })?.league_id
  if (leagueId) {
    await router.push(`/ligen/${leagueId}`)
  }
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'Gerade eben'
  if (mins < 60) return `vor ${mins} Min`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `vor ${hours} Std`
  const days = Math.floor(hours / 24)
  return `vor ${days} T`
}

function notificationCopy(n: Notification): { title: string; subtitle: string } {
  const p = n.payload as Record<string, string>
  switch (n.type) {
    case 'member_joined':
      return {
        title: 'Neues Mitglied beigetreten',
        subtitle: `${p.member_name ?? 'Jemand'} ist der Liga „${p.league_name ?? ''}“ beigetreten.`,
      }
    case 'league_status': {
      // Never show the raw DB status (English) — map the known transitions.
      const name = `„${p.league_name ?? ''}“`
      if (p.status === 'live') {
        return { title: 'Liga gestartet', subtitle: `${name} läuft. Die Tipps sind geschlossen.` }
      }
      if (p.status === 'settled') {
        return {
          title: 'Liga abgerechnet',
          subtitle: `${name} ist abgerechnet. Schau dir deinen Platz an.`,
        }
      }
      if (p.status === 'cancelled') {
        return {
          title: 'Liga abgesagt',
          subtitle: `${name} wurde abgesagt. Einsätze sind zurück in der Kasse.`,
        }
      }
      return { title: 'Liga aktualisiert', subtitle: `Neuigkeiten in ${name}.` }
    }
    case 'claim_available':
      return {
        title: 'Gewinn abholbar!',
        subtitle: `Dein Gewinn aus „${p.league_name ?? ''}“ steht zur Auszahlung bereit.`,
      }
    default:
      return {
        title: 'Benachrichtigung',
        subtitle: p.message ?? 'Neuigkeit zu deiner Liga.',
      }
  }
}
</script>

<template>
  <div ref="popoverRef" class="relative">
    <button
      type="button"
      class="relative flex size-9 items-center justify-center rounded-(--radius-control) border border-white/8 bg-white/4 text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:border-white/15 hover:bg-white/8 hover:text-(--color-ink)"
      :aria-expanded="isOpen"
      title="Benachrichtigungen"
      @click.stop="toggle"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="size-4"
        aria-hidden="true"
      >
        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>

      <!-- Unread indicator dot -->
      <span
        v-if="unreadCount > 0"
        class="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-(--color-accent) font-(family-name:--font-mono) text-[10px] font-bold text-white shadow-sm"
      >
        {{ unreadCount > 9 ? '9+' : unreadCount }}
      </span>
    </button>

    <!-- Popover dropdown -->
    <div
      v-if="isOpen"
      class="glass absolute right-0 z-50 mt-2 w-80 rounded-(--radius-card) border border-white/12 shadow-xl backdrop-blur-xl md:w-96"
      role="dialog"
      aria-label="Benachrichtigungen"
    >
      <!-- Popover Header -->
      <div
        class="flex items-center justify-between border-b border-(--color-glass-border) px-4 py-3"
      >
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold">Benachrichtigungen</span>
          <span
            v-if="unreadCount > 0"
            class="rounded-full bg-(--color-accent)/20 px-1.5 py-0.2 text-[10px] font-semibold text-(--color-accent)"
          >
            {{ unreadCount }} neu
          </span>
        </div>

        <button
          v-if="unreadCount > 0"
          type="button"
          class="text-xs text-(--color-accent) transition-colors hover:text-(--color-accent)/80"
          @click="markAllRead.mutate()"
        >
          Alle gelesen
        </button>
      </div>

      <!-- Notification items list -->
      <div class="max-h-80 overflow-y-auto divide-y divide-(--color-glass-border)">
        <div
          v-if="!notifications || notifications.length === 0"
          class="p-6 text-center text-xs text-(--color-ink-faint)"
        >
          Keine Benachrichtigungen vorhanden.
        </div>

        <button
          v-for="n in notifications"
          v-else
          :key="n.id"
          type="button"
          class="flex w-full items-start gap-3 p-3.5 text-left transition-colors duration-(--duration-fast) hover:bg-white/4"
          :class="!n.read_at ? 'bg-white/2' : ''"
          @click="onNotificationClick(n)"
        >
          <!-- Unread indicator bullet -->
          <div class="mt-1 shrink-0">
            <span
              v-if="!n.read_at"
              class="block size-2 rounded-full bg-(--color-accent)"
              aria-label="Ungelesen"
            />
            <span v-else class="block size-2 rounded-full bg-transparent" aria-hidden="true" />
          </div>

          <!-- Body -->
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <p class="truncate text-xs font-semibold text-(--color-ink)">
                {{ notificationCopy(n).title }}
              </p>
              <span class="shrink-0 text-[10px] text-(--color-ink-faint)">
                {{ timeAgo(n.created_at) }}
              </span>
            </div>
            <p class="mt-0.5 line-clamp-2 text-xs text-(--color-ink-dim)">
              {{ notificationCopy(n).subtitle }}
            </p>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
