import { computed } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { WithdrawalRequest } from '@prediq/shared'
import {
  cancelWithdrawal,
  checkDeposit,
  claimFaucet,
  fetchDepositAddress,
  fetchMyLedger,
  fetchMyWallet,
  fetchPublicConfig,
  requestWithdrawal,
} from '@/lib/wallet'
import { useAuthStore } from '@/stores/auth'

export const walletKeys = {
  all: ['wallet'] as const,
  summary: () => [...walletKeys.all, 'summary'] as const,
  ledger: () => [...walletKeys.all, 'ledger'] as const,
  depositAddress: () => [...walletKeys.all, 'deposit-address'] as const,
  config: () => ['public-config'] as const,
}

export function usePublicConfig() {
  return useQuery({
    queryKey: walletKeys.config(),
    queryFn: fetchPublicConfig,
    staleTime: 5 * 60_000,
  })
}

/** Balance + limits + recent deposits/withdrawals. Polls while signed in. */
export function useMyWallet() {
  const auth = useAuthStore()
  return useQuery({
    queryKey: walletKeys.summary(),
    queryFn: fetchMyWallet,
    enabled: computed(() => auth.isAuthenticated),
    refetchInterval: 15_000,
  })
}

export function useMyLedger() {
  const auth = useAuthStore()
  return useQuery({
    queryKey: walletKeys.ledger(),
    queryFn: () => fetchMyLedger(50),
    enabled: computed(() => auth.isAuthenticated),
  })
}

export function useDepositAddress(enabled: () => boolean) {
  return useQuery({
    queryKey: walletKeys.depositAddress(),
    queryFn: fetchDepositAddress,
    enabled: computed(enabled),
    staleTime: Infinity,
    retry: false,
  })
}

export function useWalletActions() {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: walletKeys.all })
  return {
    faucet: useMutation({ mutationFn: claimFaucet, onSuccess: refresh }),
    checkDeposit: useMutation({ mutationFn: checkDeposit, onSettled: refresh }),
    withdraw: useMutation({
      mutationFn: (input: WithdrawalRequest) => requestWithdrawal(input),
      onSuccess: refresh,
    }),
    cancelWithdrawal: useMutation({
      mutationFn: (id: string) => cancelWithdrawal(id),
      onSuccess: refresh,
    }),
  }
}
