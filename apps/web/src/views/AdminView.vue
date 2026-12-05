<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAdminOverview } from '@/composables/useAdmin'
import AdminOverview from '@/components/admin/AdminOverview.vue'
import AdminUsers from '@/components/admin/AdminUsers.vue'
import AdminMoney from '@/components/admin/AdminMoney.vue'
import AdminLeagues from '@/components/admin/AdminLeagues.vue'
import AdminSim from '@/components/admin/AdminSim.vue'
import AdminSystem from '@/components/admin/AdminSystem.vue'

const TABS = [
  { key: 'overview', label: 'Übersicht' },
  { key: 'users', label: 'Nutzer' },
  { key: 'money', label: 'Zahlungen' },
  { key: 'leagues', label: 'Ligen' },
  { key: 'sim', label: 'Testspiele' },
  { key: 'system', label: 'System' },
] as const
type TabKey = (typeof TABS)[number]['key']

const route = useRoute()
const router = useRouter()
const overview = useAdminOverview()

const tab = computed<TabKey>(() => {
  const q = route.query.tab
  return TABS.some((t) => t.key === q) ? (q as TabKey) : 'overview'
})
const waiting = computed(() => overview.data.value?.health.withdrawals_waiting_approval ?? 0)
const healthy = computed(() => overview.data.value?.health.ok ?? true)

function select(key: TabKey) {
  void router.replace({ query: key === 'overview' ? {} : { tab: key } })
}
</script>

<template>
  <div>
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Admin</h1>
        <p class="mt-1 text-sm text-(--color-ink-dim)">Betrieb, Geld und Testspiele.</p>
      </div>
      <span
        class="flex items-center gap-2 rounded-full px-3 py-1 text-xs"
        :class="
          healthy
            ? 'bg-(--color-win)/12 text-(--color-win)'
            : 'bg-(--color-loss)/15 text-(--color-loss)'
        "
      >
        <span class="size-1.5 rounded-full bg-current" aria-hidden="true" />
        {{ healthy ? 'System ok' : 'System prüfen' }}
      </span>
    </header>

    <nav
      class="mt-6 -mx-4 flex gap-1 overflow-x-auto border-b border-(--color-glass-border) px-4 md:mx-0 md:px-0"
      role="tablist"
      aria-label="Admin-Bereiche"
    >
      <button
        v-for="t in TABS"
        :key="t.key"
        type="button"
        role="tab"
        :aria-selected="tab === t.key"
        class="relative shrink-0 px-3 py-2.5 text-sm font-medium transition-colors duration-(--duration-fast)"
        :class="
          tab === t.key ? 'text-(--color-ink)' : 'text-(--color-ink-dim) hover:text-(--color-ink)'
        "
        @click="select(t.key)"
      >
        {{ t.label }}
        <span
          v-if="t.key === 'money' && waiting > 0"
          class="ml-1 rounded-full bg-(--color-accent) px-1.5 py-0.5 text-[10px] text-white"
        >
          {{ waiting }}
        </span>
        <span
          v-if="tab === t.key"
          class="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-(--color-accent)"
          aria-hidden="true"
        />
      </button>
    </nav>

    <div class="mt-6">
      <AdminOverview v-if="tab === 'overview'" />
      <AdminUsers v-else-if="tab === 'users'" />
      <AdminMoney v-else-if="tab === 'money'" />
      <AdminLeagues v-else-if="tab === 'leagues'" />
      <AdminSim v-else-if="tab === 'sim'" />
      <AdminSystem v-else />
    </div>
  </div>
</template>
