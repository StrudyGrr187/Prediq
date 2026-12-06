<script setup lang="ts">
import { ref } from 'vue'
import { useReducedMotion } from 'motion-v'
import type { Fixture } from '@prediq/shared'
import { isInPlay } from '@/lib/landing'
import CountdownPill from '@/components/matchday/CountdownPill.vue'
import TeamBadge from '@/components/landing/TeamBadge.vue'

defineProps<{ fixtures: Fixture[]; competitionNames: Map<number, string> }>()
const emit = defineEmits<{ tip: [] }>()

const track = ref<HTMLElement | null>(null)
const reducedMotion = useReducedMotion()

function scroll(direction: 1 | -1) {
  const el = track.value
  if (!el) return
  el.scrollBy({
    left: direction * Math.max(el.clientWidth * 0.8, 260),
    behavior: reducedMotion.value ? 'auto' : 'smooth',
  })
}

function winner(f: Fixture): 'home' | 'away' | null {
  if (f.status !== 'finished' || !f.result) return null
  if (f.result.home === f.result.away) return null
  return f.result.home > f.result.away ? 'home' : 'away'
}
</script>

<template>
  <div class="relative">
    <div class="absolute -top-12 right-0 hidden gap-2 md:flex">
      <button
        type="button"
        class="grid size-9 place-items-center rounded-(--radius-control) border border-white/8 bg-white/4 text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/8 hover:text-(--color-ink)"
        aria-label="Zurück blättern"
        @click="scroll(-1)"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="size-4"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>
      <button
        type="button"
        class="grid size-9 place-items-center rounded-(--radius-control) border border-white/8 bg-white/4 text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/8 hover:text-(--color-ink)"
        aria-label="Weiter blättern"
        @click="scroll(1)"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="size-4"
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
    </div>

    <ul
      ref="track"
      class="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:scroll-px-0 [scrollbar-width:none] md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden"
    >
      <li
        v-for="f in fixtures"
        :key="f.external_id"
        class="glass flex w-64 shrink-0 snap-start flex-col rounded-(--radius-card) p-4 transition-colors duration-(--duration-fast) hover:border-white/15"
      >
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="truncate text-(--color-ink-dim)">
            {{ competitionNames.get(f.competition_id) ?? 'Fußball' }}
            <span v-if="f.matchday" class="text-(--color-ink-faint)"
              >· {{ f.matchday }}. Spieltag</span
            >
          </span>
          <span
            v-if="isInPlay(f)"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-(--color-loss)/15 px-2 py-0.5 font-semibold text-(--color-loss)"
          >
            <span class="live-dot size-1.5 rounded-full bg-(--color-loss)" aria-hidden="true" />
            Live
          </span>
          <CountdownPill
            v-else-if="f.status === 'scheduled'"
            :kickoff-at="f.kickoff_at"
            class="shrink-0"
          />
          <span v-else class="shrink-0 text-(--color-ink-faint)">Endstand</span>
        </div>

        <div class="mt-4 space-y-2.5">
          <div
            v-for="side in ['home', 'away'] as const"
            :key="side"
            class="flex items-center justify-between gap-2"
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <TeamBadge
                :name="side === 'home' ? f.home : f.away"
                :crest="side === 'home' ? f.home_crest : f.away_crest"
                size="sm"
              />
              <span
                class="truncate text-sm"
                :class="
                  winner(f) === side
                    ? 'font-semibold'
                    : winner(f)
                      ? 'text-(--color-ink-dim)'
                      : 'font-medium'
                "
              >
                {{ side === 'home' ? f.home : f.away }}
              </span>
            </div>
            <span
              class="tabular font-(family-name:--font-mono) text-base font-semibold"
              :class="f.result ? '' : 'text-(--color-ink-faint)'"
            >
              {{ f.result ? f.result[side] : '–' }}
            </span>
          </div>
        </div>

        <button
          type="button"
          class="mt-4 border-t border-(--color-glass-border) pt-3 text-left text-xs font-medium text-(--color-accent) transition-colors duration-(--duration-fast) hover:text-(--color-accent-hover)"
          @click="emit('tip')"
        >
          {{
            f.status === 'scheduled' && !isInPlay(f)
              ? 'Jetzt mittippen →'
              : 'Nächsten Spieltag tippen →'
          }}
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.live-dot {
  animation: live-pulse 1.4s ease-in-out infinite;
}
@keyframes live-pulse {
  0%,
  100% {
    opacity: 1;
    box-shadow: 0 0 0 0 color-mix(in srgb, var(--color-loss) 60%, transparent);
  }
  50% {
    opacity: 0.55;
    box-shadow: 0 0 0 4px transparent;
  }
}
@media (prefers-reduced-motion: reduce) {
  .live-dot {
    animation: none;
  }
}
</style>
