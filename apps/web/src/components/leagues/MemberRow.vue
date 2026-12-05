<script setup lang="ts">
import { computed, ref } from 'vue'
import type { LeagueMember } from '@/lib/leagues'
import { memberSince, truncateAddress, avatarSeed, displayName as nameFor } from '@/lib/format'
import GradientAvatar from '@/components/GradientAvatar.vue'
import Btn from '@/components/Btn.vue'

const props = defineProps<{
  member: LeagueMember
  isCreator: boolean
  canRemove: boolean
  removing?: boolean
}>()
const emit = defineEmits<{ remove: [userId: string] }>()

const confirming = ref(false)

const displayName = computed(() => nameFor(props.member.user))
</script>

<template>
  <li
    class="group flex items-center gap-3 rounded-(--radius-control) px-2 py-2.5 transition-colors duration-(--duration-fast) hover:bg-white/4"
  >
    <GradientAvatar
      :seed="avatarSeed(member.user)"
      :initial="member.user.username"
      :size="38"
      :label="displayName"
    />
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <p class="truncate font-medium">{{ displayName }}</p>
        <span
          v-if="isCreator"
          class="shrink-0 rounded-full bg-(--color-accent-soft) px-2 py-0.5 text-[11px] font-medium text-(--color-accent)"
        >
          Admin
        </span>
      </div>
      <p class="tabular truncate font-(family-name:--font-mono) text-xs text-(--color-ink-faint)">
        <template v-if="member.user.wallet_address">
          {{ truncateAddress(member.user.wallet_address) }} ·
        </template>
        {{ memberSince(member.joined_at) }}
      </p>
    </div>

    <div v-if="canRemove" class="shrink-0">
      <div v-if="confirming" class="flex items-center gap-1.5">
        <Btn variant="danger" size="sm" :loading="removing" @click="emit('remove', member.user.id)">
          Entfernen
        </Btn>
        <Btn variant="ghost" size="sm" @click="confirming = false">Abbrechen</Btn>
      </div>
      <button
        v-else
        type="button"
        class="rounded-lg p-2 text-(--color-ink-faint) opacity-0 transition-[color,opacity] duration-(--duration-fast) group-focus-within:opacity-100 group-hover:opacity-100 hover:text-(--color-loss) focus-visible:opacity-100"
        :aria-label="`${displayName} entfernen`"
        @click="confirming = true"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-4"
          aria-hidden="true"
        >
          <path d="M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13" />
        </svg>
      </button>
    </div>
  </li>
</template>
