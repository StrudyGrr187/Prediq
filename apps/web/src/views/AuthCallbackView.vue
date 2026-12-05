<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import Btn from '@/components/Btn.vue'

/**
 * Landing page for Google and e-mail-link sign-in. supabase-js exchanges the
 * one-time code during init; we wait for the profile, then go back to where
 * the user started.
 */
const router = useRouter()
const auth = useAuthStore()
const failed = ref(false)

function providerError(): boolean {
  const params = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return params.has('error') || hash.has('error')
}

onMounted(async () => {
  if (providerError()) {
    failed.value = true
    return
  }
  await auth.init()
  const deadline = Date.now() + 8000
  while (!auth.isAuthenticated && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (auth.isAuthenticated) void router.replace(auth.takeNext())
  else failed.value = true
})
</script>

<template>
  <div class="flex min-h-dvh flex-col items-center justify-center px-4 py-10 text-center">
    <RouterLink to="/" class="mb-8 font-(family-name:--font-display) text-lg font-semibold">
      Prediq<span class="text-(--color-accent)">.</span>
    </RouterLink>
    <template v-if="!failed">
      <span
        class="size-6 animate-spin rounded-full border-2 border-(--color-ink-faint) border-t-(--color-accent)"
        aria-hidden="true"
      />
      <p class="mt-4 text-sm text-(--color-ink-dim)" role="status">Du wirst angemeldet …</p>
    </template>
    <div v-else class="max-w-sm">
      <h1 class="font-(family-name:--font-display) text-xl font-semibold">
        Anmeldung hat nicht geklappt
      </h1>
      <p class="mt-2 text-sm text-(--color-ink-dim)">
        Der Link ist abgelaufen oder wurde schon benutzt. Fordere einfach einen neuen an.
      </p>
      <div class="mt-6">
        <Btn to="/">Zur Übersicht</Btn>
      </div>
    </div>
  </div>
</template>
