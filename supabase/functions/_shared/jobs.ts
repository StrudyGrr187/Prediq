// Job bookkeeping for scheduled edge functions: takes the lease (job_start),
// runs, and records the outcome (job_finish). A second concurrent run gets
// { skipped: 'lease_held' } and does nothing.
import type { ServiceClient } from './user-auth.ts'

export type JobResult = Record<string, unknown>

export async function runJob(
  db: ServiceClient,
  job: string,
  leaseSeconds: number,
  fn: () => Promise<JobResult>,
): Promise<JobResult> {
  const { data: runId, error } = await db.rpc('job_start', {
    p_job: job,
    p_lease_seconds: leaseSeconds,
  })
  if (error) throw new Error(`job_start failed: ${error.message}`)
  if (runId === null) return { skipped: 'lease_held' }

  try {
    const result = await fn()
    await db.rpc('job_finish', { p_run_id: runId, p_ok: true, p_details: result, p_error: null })
    return result
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown'
    await db.rpc('job_finish', { p_run_id: runId, p_ok: false, p_details: {}, p_error: message })
    throw e
  }
}
