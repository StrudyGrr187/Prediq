<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ConfigEntry } from '@prediq/shared'
import { adminApi, AdminError } from '@/lib/admin'
import { useAdminAction, useAdminAudit, useAdminJobs } from '@/composables/useAdmin'
import { formatAgo } from '@/lib/format'
import Btn from '@/components/Btn.vue'
import AdminActionDialog from './AdminActionDialog.vue'

const jobs = useAdminJobs()
const audit = useAdminAudit()
const action = useAdminAction()

const config = computed(() =>
  [...(jobs.data.value?.config ?? [])].sort((a, b) => a.key.localeCompare(b.key)),
)

// ---- config edit ----
const editing = ref<ConfigEntry | null>(null)
const draftText = ref('')
const draftBool = ref(false)
const dialogError = ref<string | null>(null)

function kind(entry: ConfigEntry): 'boolean' | 'number' | 'string' | 'other' {
  const t = typeof entry.value
  if (t === 'boolean' || t === 'number' || t === 'string') return t
  return entry.value === null ? 'string' : 'other'
}

function show(value: unknown): string {
  if (value === null) return '—'
  if (typeof value === 'boolean') return value ? 'an' : 'aus'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function edit(entry: ConfigEntry) {
  dialogError.value = null
  editing.value = entry
  if (typeof entry.value === 'boolean') draftBool.value = !entry.value
  else draftText.value = entry.value === null ? '' : show(entry.value)
}

const draftValue = computed<{ ok: boolean; value: unknown }>(() => {
  const e = editing.value
  if (!e) return { ok: false, value: null }
  switch (kind(e)) {
    case 'boolean':
      return { ok: true, value: draftBool.value }
    case 'number': {
      const n = Number(draftText.value.replace(',', '.'))
      return { ok: draftText.value.trim() !== '' && Number.isFinite(n) && n >= 0, value: n }
    }
    case 'string':
      return { ok: true, value: draftText.value.trim() === '' ? null : draftText.value.trim() }
    default:
      try {
        return { ok: true, value: JSON.parse(draftText.value) as unknown }
      } catch {
        return { ok: false, value: null }
      }
  }
})

async function save(reason: string) {
  const e = editing.value
  if (!e || !draftValue.value.ok) return
  dialogError.value = null
  try {
    await action.mutateAsync(() => adminApi.setConfig(e.key, draftValue.value.value, reason))
    editing.value = null
  } catch (err) {
    dialogError.value = err instanceof AdminError ? err.message : 'Hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="flex flex-col gap-6">
    <!-- Config -->
    <section class="glass rounded-(--radius-card) p-5" aria-labelledby="cfg-title">
      <h2 id="cfg-title" class="font-semibold">Schalter & Limits</h2>
      <p class="mt-1 text-xs text-(--color-ink-faint)">
        Jede Änderung wirkt sofort und landet mit Begründung im Audit-Log. Beträge in Basiseinheiten
        (1 USDC = 1.000.000).
      </p>
      <div v-if="jobs.isPending.value" class="mt-4 h-32 animate-pulse rounded-lg bg-white/4" />
      <ul v-else class="mt-3 divide-y divide-white/5">
        <li
          v-for="entry in config"
          :key="entry.key"
          class="flex items-center justify-between gap-3 py-2.5 text-sm"
        >
          <div class="min-w-0">
            <p class="font-(family-name:--font-mono) text-xs">
              {{ entry.key }}
              <span v-if="entry.is_public" class="ml-1 text-(--color-ink-faint)">· öffentlich</span>
            </p>
            <p v-if="entry.description" class="truncate text-xs text-(--color-ink-faint)">
              {{ entry.description }}
            </p>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <span
              class="max-w-48 truncate font-(family-name:--font-mono) text-xs"
              :class="
                entry.value === true
                  ? 'text-(--color-win)'
                  : entry.value === false
                    ? 'text-(--color-ink-faint)'
                    : ''
              "
            >
              {{ show(entry.value) }}
            </span>
            <Btn size="sm" variant="ghost" @click="edit(entry)">
              {{
                typeof entry.value === 'boolean'
                  ? entry.value
                    ? 'Ausschalten'
                    : 'Einschalten'
                  : 'Ändern'
              }}
            </Btn>
          </div>
        </li>
      </ul>
    </section>

    <!-- Job runs -->
    <section class="glass rounded-(--radius-card) p-5" aria-labelledby="runs-title">
      <h2 id="runs-title" class="font-semibold">Letzte Job-Läufe</h2>
      <div class="mt-3 max-h-96 overflow-auto">
        <table class="w-full min-w-[560px] text-left text-xs">
          <thead class="text-(--color-ink-faint)">
            <tr>
              <th class="py-1.5 pr-3 font-medium">Job</th>
              <th class="py-1.5 pr-3 font-medium">Status</th>
              <th class="py-1.5 pr-3 font-medium">Gestartet</th>
              <th class="py-1.5 pr-3 font-medium">Dauer</th>
              <th class="py-1.5 font-medium">Details</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/5">
            <tr v-for="run in jobs.data.value?.runs ?? []" :key="run.id">
              <td class="py-1.5 pr-3 font-(family-name:--font-mono)">{{ run.job }}</td>
              <td
                class="py-1.5 pr-3"
                :class="
                  run.status === 'error'
                    ? 'text-(--color-loss)'
                    : run.status === 'ok'
                      ? 'text-(--color-win)'
                      : 'text-(--color-ink-dim)'
                "
              >
                {{ run.status }}
              </td>
              <td class="py-1.5 pr-3 text-(--color-ink-dim)">{{ formatAgo(run.started_at) }}</td>
              <td class="tabular py-1.5 pr-3">
                {{ run.duration_ms !== null ? `${run.duration_ms} ms` : '—' }}
              </td>
              <td
                class="max-w-72 truncate py-1.5 font-(family-name:--font-mono) text-(--color-ink-faint)"
              >
                {{ run.error ?? (run.details ? JSON.stringify(run.details) : '') }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Audit -->
    <section class="glass rounded-(--radius-card) p-5" aria-labelledby="audit-title">
      <h2 id="audit-title" class="font-semibold">Audit-Log</h2>
      <p v-if="(audit.data.value ?? []).length === 0" class="mt-3 text-sm text-(--color-ink-dim)">
        Noch keine Admin-Aktionen.
      </p>
      <ul v-else class="mt-3 divide-y divide-white/5 text-sm">
        <li v-for="entry in audit.data.value" :key="entry.id" class="py-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p>
              <span class="font-(family-name:--font-mono) text-xs">{{ entry.action }}</span>
              <span class="text-(--color-ink-dim)">
                · {{ entry.admin_username ?? entry.admin_id.slice(0, 8) }}
              </span>
            </p>
            <span class="text-xs text-(--color-ink-faint)">{{ formatAgo(entry.created_at) }}</span>
          </div>
          <p v-if="entry.reason" class="mt-0.5 text-xs text-(--color-ink-dim)">
            „{{ entry.reason }}“
          </p>
          <p
            v-if="entry.target_id"
            class="mt-0.5 truncate font-(family-name:--font-mono) text-[10px] text-(--color-ink-faint)"
          >
            {{ entry.target_type }} {{ entry.target_id }}
          </p>
        </li>
      </ul>
    </section>

    <AdminActionDialog
      :open="editing !== null"
      :title="editing ? editing.key : ''"
      :body="editing?.description ?? null"
      confirm-label="Speichern"
      :busy="action.isPending.value"
      :error="dialogError"
      :can-confirm="draftValue.ok"
      @confirm="save"
      @cancel="editing = null"
    >
      <template v-if="editing">
        <p v-if="kind(editing) === 'boolean'" class="text-sm">
          Neuer Wert: <strong>{{ draftBool ? 'an' : 'aus' }}</strong>
        </p>
        <label v-else class="text-xs font-medium text-(--color-ink-dim)">
          Neuer Wert
          <input
            v-model="draftText"
            type="text"
            class="glass mt-1 w-full rounded-(--radius-control) px-3 py-2 font-(family-name:--font-mono) text-sm text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50"
          />
        </label>
      </template>
    </AdminActionDialog>
  </div>
</template>
