import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * custody.ts (Deno, npm: imports) can't be loaded here, so pin its on-chain
 * program ids as text. A typo there crashes every custody function at import
 * time and would point ATA derivation at a non-existent program.
 */
const source = readFileSync(
  fileURLToPath(new URL('../../../../supabase/functions/_shared/custody.ts', import.meta.url)),
  'utf8',
)

describe('custody program ids', () => {
  it('uses the canonical SPL Token program', () => {
    expect(source).toContain("new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')")
  })

  it('uses the canonical Associated Token Account program', () => {
    expect(source).toMatch(
      /ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey\(\s*'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',?\s*\)/,
    )
  })
})
