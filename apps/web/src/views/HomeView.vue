<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { useAuthStore } from '@/stores/auth'

/** `/`: the start page for guests, the dashboard once signed in. */
const LandingView = defineAsyncComponent(() => import('@/views/LandingView.vue'))
const DashboardView = defineAsyncComponent(() => import('@/views/DashboardView.vue'))
const auth = useAuthStore()
</script>

<template>
  <!-- Until the session is restored we don't know which one to show. -->
  <div v-if="!auth.ready" class="min-h-[60vh]" aria-busy="true" />
  <DashboardView v-else-if="auth.isAuthenticated" />
  <LandingView v-else />
</template>
