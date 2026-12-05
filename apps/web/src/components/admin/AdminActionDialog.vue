<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Btn from '@/components/Btn.vue'

/**
 * Confirm step for admin writes. Money and account actions need a written
 * reason (audit log, min. 5 characters); extra fields go in the default slot.
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    body?: string | null
    confirmLabel: string
    requireReason?: boolean
    destructive?: boolean
    busy?: boolean
    error?: string | null
    canConfirm?: boolean
    /** Say so when the reason is also shown to the user (e.g. balance corrections). */
    reasonLabel?: string
  }>(),
  {
    body: null,
    requireReason: true,
    destructive: false,
    busy: false,
    error: null,
    canConfirm: true,
    reasonLabel: 'Begründung (landet im Audit-Log)',
  },
)
const emit = defineEmits<{ confirm: [reason: string]; cancel: [] }>()

const reason = ref('')
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !props.busy) emit('cancel')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      reason.value = ''
      document.addEventListener('keydown', onKeydown)
    } else {
      document.removeEventListener('keydown', onKeydown)
    }
  },
)
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

const ready = computed(
  () => props.canConfirm && (!props.requireReason || reason.value.trim().length >= 5),
)
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
      @click.self="!busy && emit('cancel')"
    >
      <form
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        class="glass w-full max-w-md rounded-t-2xl p-6 shadow-2xl sm:rounded-2xl"
        :class="destructive ? '!border-(--color-loss)/35' : ''"
        @submit.prevent="ready && !busy && emit('confirm', reason.trim())"
      >
        <h2 class="font-(family-name:--font-display) text-lg font-semibold">{{ title }}</h2>
        <p v-if="body" class="mt-2 text-sm text-(--color-ink-dim)">{{ body }}</p>
        <div class="mt-4 flex flex-col gap-3">
          <slot />
          <label v-if="requireReason" class="text-xs font-medium text-(--color-ink-dim)">
            {{ reasonLabel }}
            <textarea
              v-model="reason"
              rows="2"
              maxlength="500"
              class="glass mt-1 w-full resize-none rounded-(--radius-control) px-3 py-2 text-sm text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50"
            />
          </label>
        </div>
        <p v-if="error" class="mt-3 text-sm text-(--color-loss)" role="alert">{{ error }}</p>
        <div class="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
          <Btn
            type="submit"
            :variant="destructive ? 'danger' : 'primary'"
            block
            class="sm:w-auto"
            :loading="busy"
            :disabled="!ready"
          >
            {{ confirmLabel }}
          </Btn>
          <Btn variant="ghost" block class="sm:w-auto" :disabled="busy" @click="emit('cancel')">
            Abbrechen
          </Btn>
        </div>
      </form>
    </div>
  </Teleport>
</template>
