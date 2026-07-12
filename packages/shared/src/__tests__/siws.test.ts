import { describe, expect, it } from 'vitest'
import { buildSiwsMessage, siwsFieldsSchema, siwsVerifyRequestSchema } from '../siws'
import { payoutSplitsSchema, scoringRulesetSchema } from '../schemas/league'

const fields = {
  domain: 'prediq.app',
  address: 'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK',
  statement: 'Melde dich bei Prediq an.',
  uri: 'https://prediq.app',
  nonce: 'a'.repeat(32),
  issuedAt: '2026-07-12T10:00:00.000Z',
  chainId: 'solana:devnet',
} as const

describe('buildSiwsMessage', () => {
  it('produces the canonical CAIP-122 style layout', () => {
    const msg = buildSiwsMessage(fields)
    expect(msg).toBe(
      [
        'prediq.app wants you to sign in with your Solana account:',
        'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK',
        '',
        'Melde dich bei Prediq an.',
        '',
        'URI: https://prediq.app',
        'Version: 1',
        'Chain ID: solana:devnet',
        'Nonce: ' + 'a'.repeat(32),
        'Issued At: 2026-07-12T10:00:00.000Z',
      ].join('\n'),
    )
  })

  it('is deterministic — same fields, same message', () => {
    expect(buildSiwsMessage(fields)).toBe(buildSiwsMessage({ ...fields }))
  })
})

describe('siwsFieldsSchema', () => {
  it('accepts valid fields', () => {
    expect(siwsFieldsSchema.safeParse(fields).success).toBe(true)
  })

  it.each([
    ['bad address', { ...fields, address: 'not-base58-0OIl' }],
    ['short nonce', { ...fields, nonce: 'short' }],
    ['bad timestamp', { ...fields, issuedAt: 'yesterday' }],
    ['bad chain', { ...fields, chainId: 'solana:testnet' }],
    ['bad uri', { ...fields, uri: 'prediq.app' }],
  ])('rejects %s', (_label, bad) => {
    expect(siwsFieldsSchema.safeParse(bad).success).toBe(false)
  })
})

describe('siwsVerifyRequestSchema', () => {
  it('requires fields and signature', () => {
    const ok = siwsVerifyRequestSchema.safeParse({ fields, signature: 'x'.repeat(88) })
    expect(ok.success).toBe(true)
    expect(siwsVerifyRequestSchema.safeParse({ fields }).success).toBe(false)
  })
})

describe('league schemas', () => {
  it('payout splits must sum to 10000 bps', () => {
    expect(payoutSplitsSchema.safeParse([5000, 3000, 2000]).success).toBe(true)
    expect(payoutSplitsSchema.safeParse([5000, 3000, 1999]).success).toBe(false)
    expect(payoutSplitsSchema.safeParse([10_000]).success).toBe(true)
    expect(payoutSplitsSchema.safeParse([]).success).toBe(false)
  })

  it('scoring ruleset defaults to Kicktipp standard 4/3/2', () => {
    const parsed = scoringRulesetSchema.parse({})
    expect(parsed).toEqual({ exact: 4, goal_diff: 3, tendency: 2 })
  })
})
