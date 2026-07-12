// Keep in sync with packages/shared/src/siws.ts (Deno functions cannot import
// workspace packages at deploy time; duplication is documented in DECISIONS.md).

export interface SiwsFields {
  domain: string
  address: string
  statement: string
  uri: string
  nonce: string
  issuedAt: string
  chainId: 'solana:devnet' | 'solana:mainnet'
}

export const SIWS_MAX_AGE_MS = 5 * 60 * 1000

export function buildSiwsMessage(f: SiwsFields): string {
  return [
    `${f.domain} wants you to sign in with your Solana account:`,
    f.address,
    '',
    f.statement,
    '',
    `URI: ${f.uri}`,
    'Version: 1',
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
  ].join('\n')
}
