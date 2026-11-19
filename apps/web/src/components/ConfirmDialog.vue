<script setup lang="ts">
import { watch } from 'vue'
import Btn from '@/components/Btn.vue'

/**
 * Generic confirm dialog, neutral or destructive. Destructive framing tints the
 * card with the loss colour (`!bg`/`!border` so the `.glass` base doesn't eat it)
 * and uses the danger button. Backdrop + Escape are guarded while `busy`.
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    body?: string | null
    confirmLabel: string
    cancelLabel?: string
    destructive?: boolean
    busy?: boolean
  }>(),
  { body: null, cancelLabel: 'Abbrechen', destructive: false, busy: false },
)
const emit = defineEmits<{ confirm: []; cancel: [] }>()

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !props.busy) emit('cancel')
}

watch(
  () => props.open,
  (open) => {
    if (open) document.addEventListener('keydown', onKeydown)
    else document.removeEventListener('keydown', onKeydown)
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="!busy && emit('cancel')"
      >
        <div
          role="alertdialog"
          aria-modal="true"
          :aria-label="title"
          class="glass w-full max-w-md rounded-t-2xl p-6 shadow-2xl sm:rounded-2xl"
          :class="destructive ? '!border-(--color-loss)/35 !bg-(--color-loss)/10' : ''"
        >
          <h2 class="font-(family-name:--font-display) text-lg font-semibold text-(--color-ink)">
            {{ title }}
          </h2>
          <p v-if="body" class="mt-2 text-sm text-(--color-ink-dim)">{{ body }}</p>

          <div class="mt-6 flex flex-col gap-2 sm:flex-row-reverse">
            <Btn
              :variant="destructive ? 'danger' : 'primary'"
              block
              class="sm:w-auto"
              :loading="busy"
              @click="emit('confirm')"
            >
              {{ confirmLabel }}
            </Btn>
            <Btn variant="ghost" block class="sm:w-auto" :disabled="busy" @click="emit('cancel')">
              {{ cancelLabel }}
            </Btn>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--duration-base) var(--ease-spring);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
</style>
