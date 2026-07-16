<script setup lang="ts">
import { computed } from 'vue'
import { formatUsdc, type LeaguePreview } from '@prediq/shared'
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

/** Paid leagues have a buy-in and take the on-chain flow (BuyInSheet). */
const isPaid = computed(() => props.preview.buy_in_lamports > 0)
const buyInLabel = computed(() => formatUsdc(props.preview.buy_in_lamports))
const ctaLabel = computed(() => {
  if (isFull.value) return 'Liga ist voll'
  if (props.joining) return 'Trete bei …'
  return isPaid.value ? 'Einsatz zahlen & beitreten' : 'Liga beitreten'
})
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

    <!-- Buy-in (paid leagues only) -->
    <div
      v-if="isPaid"
      class="mt-4 flex items-center justify-between gap-3 rounded-(--radius-card) glass !border-(--color-win-border) !bg-(--color-win-strong) p-4"
    >
      <span class="text-sm text-(--color-ink-dim)">Einsatz</span>
      <span class="tabular font-(family-name:--font-mono) text-lg font-semibold text-(--color-win)">
        {{ buyInLabel }}
      </span>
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
        {{ ctaLabel }}
      </Btn>
      <p
        v-if="!isAuthenticated && !isFull"
        class="mt-2.5 text-center text-xs text-(--color-ink-faint)"
      >
        {{
          isPaid
            ? 'Verbinde dein Wallet, um deinen Einsatz zu zahlen und beizutreten.'
            : 'Verbinde dein Wallet, um beizutreten — kostenlos, nur eine Signatur.'
        }}
      </p>
      <p v-if="error" class="mt-2.5 text-center text-sm text-(--color-loss)">{{ error }}</p>
    </div>
  </div>
</template>
