import { timingSafeEqual } from 'node:crypto'

/**
 * Constant-time secret comparison. Both inputs are SHA-256 hashed to a fixed
 * length first, so the comparison never leaks the secret length and runs in
 * time independent of where the first mismatching byte is. Use this for every
 * shared-secret header check (CRON_SECRET, settle secret, …) instead of `===`.
 */
export async function secretMatches(
  provided: string | null | undefined,
  expected: string | null | undefined,
): Promise<boolean> {
  if (!provided || !expected) return false
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ])
  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b))
}
