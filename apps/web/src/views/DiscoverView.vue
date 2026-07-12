<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue'
</script>

<template>
  <div>
    <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Entdecken</h1>
    <p class="mt-1 text-sm text-(--color-ink-dim)">
      Öffentliche Ligen von Communities und Streamern.
    </p>

    <div class="mt-8">
      <EmptyState
        title="Bald gibt's hier öffentliche Ligen"
        description="Discovery kommt in Phase 4 — bis dahin läuft alles über private Invite-Links."
      />
    </div>
  </div>
</template>
