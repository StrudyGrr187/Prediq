<script setup lang="ts">
import { computed } from 'vue'
import type { LeaguePreview } from '@prediq/shared'
import Btn from '@/components/Btn.vue'
import LeagueCard from './LeagueCard.vue'

const props = defineProps<{
  preview: LeaguePreview
  isAuthenticated: boolean
  joining: boolean
  error?: string | null
}>()
const emit = defineEmits<{ join: [] }>()

const rules = computed(() => [
  { label: 'Exaktes Ergebnis', value: props.preview.scoring_ruleset.exact },
  { label: 'Richtige Tordifferenz', value: props.preview.scoring_ruleset.goal_diff },
  { label: 'Richtige Tendenz', value: props.preview.scoring_ruleset.tendency },
])

const isFull = computed(() => props.preview.member_count >= props.preview.max_members)
</script>

<template>
  <div class="w-full max-w-md">
    <p class="text-center text-sm font-medium text-(--color-accent)">Du bist eingeladen.</p>

    <div class="mt-4">
      <LeagueCard
        :id="preview.id"
        :name="preview.name"
        :description="preview.description"
        :sport="preview.sport"
        :season="preview.season"
        :member-count="preview.member_count"
        :max-members="preview.max_members"
        :scoring-ruleset="preview.scoring_ruleset"
      />
    </div>

    <!-- Rule summary -->
    <dl class="glass mt-4 rounded-(--radius-card) p-4">
      <p class="text-xs font-medium text-(--color-ink-dim)">So gibt's Punkte</p>
      <div
        v-for="rule in rules"
        :key="rule.label"
        class="mt-2 flex items-center justify-between text-sm"
      >
        <dt class="text-(--color-ink-dim)">{{ rule.label }}</dt>
        <dd class="tabular font-(family-name:--font-mono) font-medium">{{ rule.value }}</dd>
      </div>
    </dl>

    <div class="mt-5">
      <Btn variant="primary" block :loading="joining" :disabled="isFull" @click="emit('join')">
        {{ joining ? 'Trete bei …' : isFull ? 'Liga ist voll' : 'Liga beitreten' }}
      </Btn>
      <p
        v-if="!isAuthenticated && !isFull"
        class="mt-2.5 text-center text-xs text-(--color-ink-faint)"
      >
        Verbinde dein Wallet, um beizutreten — kostenlos, nur eine Signatur.
      </p>
      <p v-if="error" class="mt-2.5 text-center text-sm text-(--color-loss)">{{ error }}</p>
    </div>
  </div>
</template>
