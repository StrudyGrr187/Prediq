<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import NavIcon from './NavIcon.vue'
import WalletButton from './WalletButton.vue'
import NotificationBell from './NotificationBell.vue'

const route = useRoute()
const auth = useAuthStore()

type NavItem = {
  to: string
  name: string
  label: string
  icon: 'home' | 'trophy' | 'compass' | 'user' | 'wallet' | 'shield'
}

const nav: NavItem[] = [
  { to: '/', name: 'dashboard', label: 'Übersicht', icon: 'home' },
  { to: '/ligen', name: 'leagues', label: 'Meine Ligen', icon: 'trophy' },
  { to: '/entdecken', name: 'discover', label: 'Entdecken', icon: 'compass' },
  { to: '/kasse', name: 'wallet', label: 'Kasse', icon: 'wallet' },
  { to: '/profil', name: 'profile', label: 'Profil', icon: 'user' },
]

/** Admins get the control room in the sidebar (mobile: via the profile page). */
const sidebarNav = computed<NavItem[]>(() =>
  auth.isAdmin ? [...nav, { to: '/admin', name: 'admin', label: 'Admin', icon: 'shield' }] : nav,
)
</script>

<template>
  <div class="min-h-dvh md:grid md:grid-cols-[240px_1fr]">
    <!-- Desktop sidebar -->
    <aside
      class="sticky top-0 hidden h-dvh flex-col border-r border-(--color-glass-border) bg-(--color-surface)/60 px-4 py-6 md:flex"
    >
      <div class="flex items-center justify-between px-3">
        <RouterLink to="/" class="font-(family-name:--font-display) text-xl font-semibold">
          Prediq<span class="text-(--color-accent)">.</span>
        </RouterLink>
        <NotificationBell />
      </div>

      <nav class="mt-8 flex flex-col gap-1" aria-label="Hauptnavigation">
        <RouterLink
          v-for="item in sidebarNav"
          :key="item.name"
          :to="item.to"
          class="flex items-center gap-3 rounded-(--radius-control) px-3 py-2.5 text-sm font-medium transition-colors duration-(--duration-fast)"
          :class="
            route.name === item.name
              ? 'bg-white/6 text-(--color-ink)'
              : 'text-(--color-ink-dim) hover:bg-white/4 hover:text-(--color-ink)'
          "
        >
          <NavIcon :name="item.icon" />
          {{ item.label }}
        </RouterLink>
      </nav>

      <div class="mt-auto">
        <WalletButton />
        <p class="mt-4 px-3 text-xs text-(--color-ink-faint)">Testphase · nur Test-Guthaben</p>
      </div>
    </aside>

    <!-- Mobile header -->
    <header class="glass sticky top-0 z-20 flex items-center justify-between px-4 py-3 md:hidden">
      <RouterLink to="/" class="font-(family-name:--font-display) text-lg font-semibold">
        Prediq<span class="text-(--color-accent)">.</span>
      </RouterLink>
      <div class="flex items-center gap-2">
        <NotificationBell />
        <WalletButton compact />
      </div>
    </header>

    <main class="mx-auto w-full max-w-5xl px-4 pt-6 pb-28 md:px-10 md:py-10">
      <slot />
    </main>

    <!-- Mobile bottom nav -->
    <nav
      class="glass fixed inset-x-3 bottom-3 z-20 flex justify-around rounded-2xl px-2 py-2 md:hidden"
      aria-label="Hauptnavigation"
    >
      <RouterLink
        v-for="item in nav"
        :key="item.name"
        :to="item.to"
        class="flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-medium transition-colors duration-(--duration-fast)"
        :class="
          route.name === item.name
            ? 'text-(--color-accent)'
            : 'text-(--color-ink-dim) hover:text-(--color-ink)'
        "
      >
        <NavIcon :name="item.icon" />
        {{ item.label }}
      </RouterLink>
    </nav>
  </div>
</template>
