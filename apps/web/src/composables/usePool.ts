import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { ClaimVariant } from '@prediq/shared'
import {
  claimRefund,
  claimWinnings,
  classifyTxError,
  joinPaidLeague,
  readMemberClaim,
  readPoolInfo,
  readUsdcBalance,
  type PoolTxCode,
} from '@/lib/pool'
import { confirmPaidJoin, recordClaim } from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'
import { leagueKeys } from './useLeagues'

export const poolKeys = {
  info: (id: string) => ['pool', 'info', id] as const,
  member: (id: string, owner: string) => ['pool', 'member', id, owner] as const,
  balance: (owner: string) => ['pool', 'balance', owner] as const,
}

/** On-chain pool snapshot (buy-in, total, splits, state). Polls while open. */
export function usePoolInfo(
  leagueId: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  return useQuery({
    queryKey: computed(() => poolKeys.info(toValue(leagueId))),
    queryFn: () => readPoolInfo(toValue(leagueId)),
    enabled: computed(() => (options.enabled ? toValue(options.enabled) : true)),
    // Keep the pool total fresh while joins can still happen.
    refetchInterval: (query) => (query.state.data?.state === 'open' ? 20_000 : false),
  })
}

/** The caller's Member PDA claim position (null if they never joined on-chain). */
export function useMemberClaim(
  leagueId: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: computed(() => poolKeys.member(toValue(leagueId), auth.user?.wallet_address ?? '')),
    queryFn: () => readMemberClaim(toValue(leagueId), auth.user!.wallet_address),
    enabled: computed(
      () => !!auth.user?.wallet_address && (options.enabled ? toValue(options.enabled) : true),
    ),
  })
}

/** Caller's USDC balance in base units — powers the "genug Guthaben?" hint. */
export function useUsdcBalance(options: { enabled?: MaybeRefOrGetter<boolean> } = {}) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: computed(() => poolKeys.balance(auth.user?.wallet_address ?? '')),
    queryFn: () => readUsdcBalance(auth.user!.wallet_address),
    enabled: computed(
      () => !!auth.user?.wallet_address && (options.enabled ? toValue(options.enabled) : true),
    ),
    staleTime: 10_000,
  })
}

export type JoinPhase = 'idle' | 'signing' | 'confirming' | 'success' | 'error'

/**
 * Paid-join flow with explicit phases for the BuyInSheet:
 * signing (wallet prompt) → confirming (tx sent, awaiting cluster) → success.
 * The DB membership is recorded ONLY after the tx confirms (no optimistic join).
 */
export function usePaidJoin(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const auth = useAuthStore()
  const phase = ref<JoinPhase>('idle')
  const errorCode = ref<PoolTxCode | null>(null)

  async function join(): Promise<boolean> {
    const id = toValue(leagueId)
    errorCode.value = null
    phase.value = 'signing'
    try {
      const sig = await joinPaidLeague(id, () => {
        phase.value = 'confirming'
      })
      // DB follows the chain: only now record the membership.
      await confirmPaidJoin(id, sig)
      phase.value = 'success'
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
      void qc.invalidateQueries({ queryKey: poolKeys.info(id) })
      if (auth.user?.wallet_address) {
        void qc.invalidateQueries({ queryKey: poolKeys.balance(auth.user.wallet_address) })
      }
      return true
    } catch (e) {
      errorCode.value = classifyTxError(e)
      phase.value = 'error'
      return false
    }
  }

  function reset() {
    phase.value = 'idle'
    errorCode.value = null
  }

  return { phase, errorCode, join, reset }
}

export type ClaimPhase = 'idle' | 'signing' | 'confirming' | 'success' | 'error'

/** Claim winnings or a refund, then record it in the DB. */
export function useClaim(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const auth = useAuthStore()
  const phase = ref<ClaimPhase>('idle')
  const errorCode = ref<PoolTxCode | null>(null)

  async function claim(variant: ClaimVariant): Promise<boolean> {
    const id = toValue(leagueId)
    errorCode.value = null
    phase.value = 'signing'
    try {
      const run = variant === 'win' ? claimWinnings : claimRefund
      const sig = await run(id, () => {
        phase.value = 'confirming'
      })
      await recordClaim(id, sig)
      phase.value = 'success'
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
      if (auth.user?.wallet_address) {
        void qc.invalidateQueries({
          queryKey: poolKeys.member(id, auth.user.wallet_address),
        })
        void qc.invalidateQueries({ queryKey: poolKeys.balance(auth.user.wallet_address) })
      }
      return true
    } catch (e) {
      errorCode.value = classifyTxError(e)
      phase.value = 'error'
      return false
    }
  }

  return { phase, errorCode, claim }
}
