import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import type { ClaimVariant } from '@prediq/shared'
import {
  claimRefund,
  claimWinnings,
  classifyTxError,
  createPaidLeagueOnChain,
  joinPaidLeague,
  readMemberClaim,
  readPoolInfo,
  readUsdcBalance,
  type CreatePaidLeagueParams,
  type PoolTxCode,
} from '@/lib/pool'
import { confirmLeagueCreated, leagueLifecycle, recordClaim, verifyPaidJoin } from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'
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
    enabled: computed(() => toValue(options.enabled ?? true)),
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
    queryFn: () => readMemberClaim(toValue(leagueId), auth.user?.wallet_address ?? ''),
    enabled: computed(() => !!auth.user?.wallet_address && toValue(options.enabled ?? true)),
  })
}

/** Caller's USDC balance in base units — powers the "genug Guthaben?" hint. */
export function useUsdcBalance(options: { enabled?: MaybeRefOrGetter<boolean> } = {}) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: computed(() => poolKeys.balance(auth.user?.wallet_address ?? '')),
    queryFn: () => readUsdcBalance(auth.user?.wallet_address ?? ''),
    enabled: computed(() => !!auth.user?.wallet_address && toValue(options.enabled ?? true)),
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
  const wallet = useWalletStore()
  const phase = ref<JoinPhase>('idle')
  const errorCode = ref<PoolTxCode | null>(null)

  async function join(): Promise<boolean> {
    const id = toValue(leagueId)
    errorCode.value = null
    phase.value = 'signing'
    try {
      if (!wallet.publicKey) {
        throw new Error('no_wallet')
      }
      if (wallet.publicKey !== auth.user?.wallet_address) {
        // Phantom can switch accounts while the Supabase SIWS session still
        // belongs to the previous account. Re-authenticate the active wallet
        // before building a paid transaction, instead of signing for the wrong
        // user or surfacing an opaque simulation failure.
        await auth.signInWithWallet()
      }
      if (wallet.publicKey !== auth.user?.wallet_address) {
        throw new Error('wallet_mismatch')
      }
      const sig = await joinPaidLeague(id, () => {
        phase.value = 'confirming'
      })
      // DB follows the chain: the edge function verifies the Member PDA on-chain
      // (existence + amount + owner) before recording the membership.
      await verifyPaidJoin(id, sig)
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

// Reconciliation uses this inert placeholder when the original create tx sig is
// unknown — confirm_league_created only format-checks it (never persists it); the
// on-chain PDA existence is the real proof the league was created.
const RECONCILE_TX = '1'.repeat(64)

export type CreatePhaseUi =
  'idle' | 'preparing' | 'awaiting_wallet' | 'confirming' | 'done' | 'error'

/**
 * On-chain create flow for a paid league (after the DB draft row exists):
 * build + co-sign + wallet-sign + confirm the escrow, then flip draft→open. The
 * phases drive the wallet-confirmation sheet.
 */
export function useCreatePaidLeague() {
  const qc = useQueryClient()
  const phase = ref<CreatePhaseUi>('idle')
  const errorCode = ref<PoolTxCode | null>(null)

  async function run(params: CreatePaidLeagueParams): Promise<boolean> {
    errorCode.value = null
    phase.value = 'preparing'
    try {
      const { signature, onChainAddress } = await createPaidLeagueOnChain(params, (p) => {
        phase.value = p
      })
      // DB follows the chain: flip draft→open + record the escrow address.
      await confirmLeagueCreated(params.leagueId, onChainAddress, signature)
      phase.value = 'done'
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(params.leagueId) })
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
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

  return { phase, errorCode, run, reset }
}

/** Reconcile a paid draft whose escrow exists on-chain but was never linked. */
export function useReconcileLeague(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const pending = ref(false)
  const error = ref<string | null>(null)

  async function reconcile(onChainAddress: string): Promise<boolean> {
    const id = toValue(leagueId)
    error.value = null
    pending.value = true
    try {
      await confirmLeagueCreated(id, onChainAddress, RECONCILE_TX)
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
      return false
    } finally {
      pending.value = false
    }
  }

  return { pending, error, reconcile }
}

export type LifecycleAction = 'lock' | 'cancel'

/** Authority-only lifecycle (lock/cancel) via the edge function, with query refresh. */
export function useLeagueLifecycle(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const pending = ref<LifecycleAction | null>(null)
  const error = ref<string | null>(null)

  async function run(action: LifecycleAction): Promise<boolean> {
    const id = toValue(leagueId)
    error.value = null
    pending.value = action
    try {
      await leagueLifecycle(id, action)
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: poolKeys.info(id) })
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
      return false
    } finally {
      pending.value = null
    }
  }

  return { pending, error, run }
}
