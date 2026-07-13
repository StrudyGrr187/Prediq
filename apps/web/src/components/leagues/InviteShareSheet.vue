<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { inviteLink } from '@/lib/leagues'
import { useClipboard } from '@/composables/useClipboard'
import { useRotateInviteCode } from '@/composables/useLeagues'
import Btn from '@/components/Btn.vue'

const props = defineProps<{
  open: boolean
  leagueId: string
  code: string
  isAdmin: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const link = computed(() => inviteLink(props.code))

const linkClip = useClipboard()
const codeClip = useClipboard()

const rotate = useRotateInviteCode()
const confirmRotate = ref(false)
const rotateError = ref<string | null>(null)

async function doRotate() {
  rotateError.value = null
  try {
    await rotate.mutateAsync(props.leagueId)
    confirmRotate.value = false
  } catch (e) {
    rotateError.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      confirmRotate.value = false
      rotateError.value = null
      document.addEventListener('keydown', onKeydown)
    } else {
      document.removeEventListener('keydown', onKeydown)
    }
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="emit('close')"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Liga teilen"
          class="w-full max-w-md rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) p-6 shadow-2xl sm:rounded-2xl"
        >
          <div class="flex items-start justify-between">
            <div>
              <h2 class="font-(family-name:--font-display) text-lg font-semibold">Liga teilen</h2>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                Schick den Link — sobald jemand beitritt, geht's los.
              </p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-(--color-ink-dim) hover:text-(--color-ink)"
              aria-label="Schließen"
              @click="emit('close')"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                class="size-5"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          <!-- Invite link -->
          <div class="mt-5">
            <p class="text-xs font-medium text-(--color-ink-dim)">Einladungslink</p>
            <div class="mt-1.5 flex items-center gap-2">
              <span
                class="glass flex-1 truncate rounded-(--radius-control) px-3 py-2.5 font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
                :title="link"
              >
                {{ link }}
              </span>
              <Btn
                variant="primary"
                size="sm"
                class="copy-btn"
                :class="{ 'copy-pulse': linkClip.copied.value }"
                @click="linkClip.copy(link)"
              >
                {{ linkClip.copied.value ? 'Kopiert' : 'Link kopieren' }}
              </Btn>
            </div>
          </div>

          <!-- Code -->
          <div class="mt-4">
            <p class="text-xs font-medium text-(--color-ink-dim)">Code</p>
            <div class="mt-1.5 flex items-center gap-2">
              <span
                class="tabular glass flex-1 rounded-(--radius-control) px-3 py-2.5 text-center font-(family-name:--font-mono) text-lg tracking-widest"
              >
                {{ code }}
              </span>
              <Btn
                variant="secondary"
                size="sm"
                :class="{ 'copy-pulse': codeClip.copied.value }"
                @click="codeClip.copy(code)"
              >
                {{ codeClip.copied.value ? 'Kopiert' : 'Kopieren' }}
              </Btn>
            </div>
          </div>

          <p aria-live="polite" class="sr-only">
            {{
              linkClip.copied.value || codeClip.copied.value ? 'In die Zwischenablage kopiert' : ''
            }}
          </p>

          <!-- Admin: rotate code -->
          <div v-if="isAdmin" class="mt-5 border-t border-(--color-glass-border) pt-4">
            <template v-if="!confirmRotate">
              <button
                type="button"
                class="text-sm font-medium text-(--color-loss)/85 transition-colors duration-(--duration-fast) hover:text-(--color-loss)"
                @click="confirmRotate = true"
              >
                Code neu generieren
              </button>
              <p class="mt-1 text-xs text-(--color-ink-faint)">
                Der alte Link funktioniert danach nicht mehr.
              </p>
            </template>
            <div v-else class="rounded-(--radius-control) bg-(--color-loss)/10 p-3">
              <p class="text-sm text-(--color-ink)">Alten Link ungültig machen?</p>
              <div class="mt-2.5 flex gap-2">
                <Btn variant="danger" size="sm" :loading="rotate.isPending.value" @click="doRotate">
                  Ja, neu generieren
                </Btn>
                <Btn variant="ghost" size="sm" @click="confirmRotate = false">Abbrechen</Btn>
              </div>
              <p v-if="rotateError" class="mt-2 text-xs text-(--color-loss)">{{ rotateError }}</p>
            </div>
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
.copy-pulse {
  animation: copy-pulse var(--duration-slow) var(--ease-spring);
}
@keyframes copy-pulse {
  0% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.02);
  }
  100% {
    transform: scale(1);
  }
}
</style>
