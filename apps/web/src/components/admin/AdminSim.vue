<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { SimFixture } from '@prediq/shared'
import { adminApi, AdminError } from '@/lib/admin'
import { useAdminAction, useAdminSim } from '@/composables/useAdmin'
import { formatKickoff } from '@/lib/format'
import Btn from '@/components/Btn.vue'

/**
 * Prediq-Testliga control room: simulated matches run on their own (cron), this
 * lets you fast-forward — kick off now, finish a matchday, force a result.
 */
const sim = useAdminSim()
const action = useAdminAction()
const message = ref<{ ok: boolean; text: string } | null>(null)
const minutes = ref(5)

const matchdays = computed(() => {
  const groups = new Map<number, SimFixture[]>()
  for (const f of sim.data.value ?? []) {
    const md = f.matchday ?? 0
    groups.set(md, [...(groups.get(md) ?? []), f])
  }
  return [...groups.entries()].sort((a, b) => b[0] - a[0])
})

const drafts = reactive<Record<number, { home: number; away: number }>>({})
function draft(f: SimFixture) {
  drafts[f.external_id] ??= {
    home: f.result?.home ?? f.plan_home ?? 0,
    away: f.result?.away ?? f.plan_away ?? 0,
  }
  return drafts[f.external_id]!
}

async function run(label: string, fn: () => Promise<unknown>) {
  message.value = null
  try {
    const result = await action.mutateAsync(fn)
    message.value = { ok: true, text: `${label}: ${JSON.stringify(result ?? 'ok')}` }
  } catch (e) {
    message.value = { ok: false, text: e instanceof AdminError ? e.message : 'Hat nicht geklappt.' }
  }
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: 'Geplant',
  live: 'Läuft',
  finished: 'Beendet',
  cancelled: 'Abgesagt',
  postponed: 'Verschoben',
}
</script>

<template>
  <div>
    <section class="glass rounded-(--radius-card) p-5">
      <h2 class="font-semibold">Prediq-Testliga</h2>
      <p class="mt-1 text-sm text-(--color-ink-dim)">
        Spiele laufen automatisch ab. Hier kannst du vorspulen, damit ein ganzer Durchlauf in
        wenigen Minuten testbar ist.
      </p>
      <form
        class="mt-4 flex flex-wrap items-end gap-3"
        @submit.prevent="run('Spieltag angelegt', () => adminApi.simGenerate(minutes))"
      >
        <label class="text-xs font-medium text-(--color-ink-dim)">
          Anpfiff in Minuten
          <input
            v-model.number="minutes"
            type="number"
            min="1"
            max="10080"
            class="glass tabular mt-1 block w-28 rounded-(--radius-control) px-3 py-2 font-(family-name:--font-mono) text-sm text-(--color-ink) outline-none"
          />
        </label>
        <Btn type="submit" size="sm" :loading="action.isPending.value">Neuen Spieltag anlegen</Btn>
      </form>
      <p
        v-if="message"
        class="mt-3 font-(family-name:--font-mono) text-xs break-all"
        :class="message.ok ? 'text-(--color-ink-dim)' : 'text-(--color-loss)'"
        role="status"
      >
        {{ message.text }}
      </p>
    </section>

    <div v-if="sim.isPending.value" class="mt-6 h-40 animate-pulse rounded-lg bg-white/4" />
    <p v-else-if="sim.error.value" class="mt-6 text-sm text-(--color-loss)">
      {{ sim.error.value.message }}
    </p>

    <section
      v-for="[md, fixtures] in matchdays"
      :key="md"
      class="glass mt-6 rounded-(--radius-card) p-5"
      :aria-label="`Spieltag ${md}`"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3 class="font-semibold">Spieltag {{ md }}</h3>
        <div class="flex gap-2">
          <Btn
            size="sm"
            variant="secondary"
            :disabled="fixtures.every((f) => f.status !== 'scheduled')"
            @click="run(`Spieltag ${md} angepfiffen`, () => adminApi.simKickoffNow(md))"
          >
            Jetzt anpfeifen
          </Btn>
          <Btn
            size="sm"
            :disabled="fixtures.every((f) => f.status === 'finished')"
            @click="run(`Spieltag ${md} beendet`, () => adminApi.simFinishMatchday(md))"
          >
            Spieltag beenden
          </Btn>
        </div>
      </div>
      <ul class="mt-3 divide-y divide-white/5">
        <li
          v-for="f in fixtures"
          :key="f.external_id"
          class="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="min-w-0">
            <p class="font-medium">{{ f.home }} – {{ f.away }}</p>
            <p class="text-xs text-(--color-ink-faint)">
              {{ formatKickoff(f.kickoff_at) }} · {{ STATUS_LABELS[f.status] ?? f.status }}
              <template v-if="f.result"> · {{ f.result.home }}:{{ f.result.away }}</template>
              <template v-if="f.plan_home !== null">
                · Plan {{ f.plan_home }}:{{ f.plan_away }}{{ f.forced ? ' (gesetzt)' : '' }}
              </template>
            </p>
          </div>
          <form
            v-if="f.status !== 'finished'"
            class="flex items-center gap-1.5"
            @submit.prevent="
              run('Ergebnis gesetzt', () =>
                adminApi.simSetResult(f.external_id, draft(f).home, draft(f).away, true),
              )
            "
          >
            <input
              v-model.number="draft(f).home"
              type="number"
              min="0"
              max="20"
              :aria-label="`Tore ${f.home}`"
              class="glass tabular w-12 rounded-(--radius-control) px-2 py-1.5 text-center font-(family-name:--font-mono) text-sm outline-none"
            />
            <span class="text-(--color-ink-faint)">:</span>
            <input
              v-model.number="draft(f).away"
              type="number"
              min="0"
              max="20"
              :aria-label="`Tore ${f.away}`"
              class="glass tabular w-12 rounded-(--radius-control) px-2 py-1.5 text-center font-(family-name:--font-mono) text-sm outline-none"
            />
            <Btn type="submit" size="sm" variant="secondary">Abpfiff</Btn>
          </form>
        </li>
      </ul>
    </section>
  </div>
</template>
