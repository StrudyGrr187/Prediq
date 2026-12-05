<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue'
import Btn from '@/components/Btn.vue'
</script>

<template>
  <div class="mt-6">
    <EmptyState title="Diese Seite gibt es nicht" description="Der Link ist alt oder falsch.">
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
          <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5l5 5M14.5 9.5l-5 5" />
        </svg>
      </template>
      <template #action>
        <Btn to="/">Zur Übersicht</Btn>
      </template>
    </EmptyState>
  </div>
</template>
