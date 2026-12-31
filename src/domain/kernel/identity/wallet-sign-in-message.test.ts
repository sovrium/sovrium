/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseEthereumSignInMessage, parseSolanaSignInMessage } from './wallet-sign-in-message'

/** The EIP-55 forms these tests know, standing in for the Keccak-256 checksum. */
const CHECKSUMS: Readonly<Record<string, string>> = {
  c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
}
const checksum = (lower: string): string => CHECKSUMS[lower] ?? `0x${lower}`

/** EIP-4361's own example message. */
const EIP_EXAMPLE = [
  'service.invalid wants you to sign in with your Ethereum account:',
  '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  '',
  'I accept the ServiceOrg Terms of Service: https://service.invalid/tos',
  '',
  'URI: https://service.invalid/login',
  'Version: 1',
  'Chain ID: 1',
  'Nonce: 32891756',
  'Issued At: 2021-09-30T16:25:24Z',
  'Resources:',
  '- ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/',
  '- https://example.com/my-web2-claim.json',
]

const SOLANA_ADDRESS = '7UX2i7SucgLMQcfZ75s3VXmZZY4YRUyJN9X1RgfMoDUi'

const SOLANA_MESSAGE = [
  'atelier-lumen.example wants you to sign in with your Solana account:',
  SOLANA_ADDRESS,
  '',
  'Sign in to the collectors area.',
  '',
  'URI: https://atelier-lumen.example/',
  'Version: 1',
  'Nonce: k3Tq9WmZ2xLp7RbA',
  'Issued At: 2026-11-15T10:42:07.000Z',
]

const without = (lines: readonly string[], index: number): string =>
  lines.filter((_, at) => at !== index).join('\n')

describe('parseEthereumSignInMessage', () => {
  test("reads the EIP's own example", () => {
    const read = parseEthereumSignInMessage(EIP_EXAMPLE.join('\n'), checksum)
    expect(read).toEqual({
      chain: 'ethereum',
      domain: 'service.invalid',
      address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
      statement: 'I accept the ServiceOrg Terms of Service: https://service.invalid/tos',
      uri: 'https://service.invalid/login',
      version: '1',
      chainId: 1,
      nonce: '32891756',
      issuedAt: Date.UTC(2021, 8, 30, 16, 25, 24),
      resources: [
        'ipfs://bafybeiemxf5abjwjbikoz4mc3a3dla6ual3jsgpdr4cjr3oz3evfyavhwq/',
        'https://example.com/my-web2-claim.json',
      ],
    })
  })

  test('reads a message without a statement, with a scheme and the optional times', () => {
    const read = parseEthereumSignInMessage(
      [
        'https://service.invalid:8443 wants you to sign in with your Ethereum account:',
        '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
        '',
        'URI: https://service.invalid:8443/',
        'Version: 1',
        'Chain ID: 8453',
        'Nonce: 32891756',
        'Issued At: 2021-09-30T16:25:24Z',
        'Expiration Time: 2021-09-30T16:30:24Z',
        'Not Before: 2021-09-30T16:25:00+00:00',
        'Request ID: 7',
      ].join('\n'),
      checksum
    )
    expect(read?.scheme).toBe('https')
    expect(read?.domain).toBe('service.invalid:8443')
    expect(read?.statement).toBeUndefined()
    expect(read?.chainId).toBe(8453)
    expect(read?.expirationTime).toBe(Date.UTC(2021, 8, 30, 16, 30, 24))
    expect(read?.notBefore).toBe(Date.UTC(2021, 8, 30, 16, 25, 0))
    expect(read?.requestId).toBe('7')
  })

  test('refuses a missing line', () => {
    // The header, the address, the URI, the version, the chain id and the nonce
    for (const index of [0, 1, 5, 6, 7, 8]) {
      expect(parseEthereumSignInMessage(without(EIP_EXAMPLE, index), checksum)).toBeUndefined()
    }
  })

  test('refuses a repeated or misplaced line', () => {
    const twice = [...EIP_EXAMPLE.slice(0, 9), 'Nonce: 99999999', ...EIP_EXAMPLE.slice(9)]
    expect(parseEthereumSignInMessage(twice.join('\n'), checksum)).toBeUndefined()
    const swapped = [...EIP_EXAMPLE]
    swapped.splice(6, 2, 'Chain ID: 1', 'Version: 1')
    expect(parseEthereumSignInMessage(swapped.join('\n'), checksum)).toBeUndefined()
  })

  test('refuses an address not in its checksum form', () => {
    const lower = [...EIP_EXAMPLE]
    lower[1] = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
    expect(parseEthereumSignInMessage(lower.join('\n'), checksum)).toBeUndefined()
  })

  test('refuses a Solana header, a time that is not an instant and another version', () => {
    const solana = [...EIP_EXAMPLE]
    solana[0] = 'service.invalid wants you to sign in with your Solana account:'
    expect(parseEthereumSignInMessage(solana.join('\n'), checksum)).toBeUndefined()
    const time = [...EIP_EXAMPLE]
    time[9] = 'Issued At: yesterday'
    expect(parseEthereumSignInMessage(time.join('\n'), checksum)).toBeUndefined()
    const version = [...EIP_EXAMPLE]
    version[6] = 'Version: 2'
    expect(parseEthereumSignInMessage(version.join('\n'), checksum)).toBeUndefined()
  })
})

describe('parseSolanaSignInMessage', () => {
  test('reads a Sign-In With Solana message, which has no chain id', () => {
    const read = parseSolanaSignInMessage(SOLANA_MESSAGE.join('\n'))
    expect(read?.chain).toBe('solana')
    expect(read?.address).toBe(SOLANA_ADDRESS)
    expect(read?.chainId).toBeUndefined()
    expect(read?.nonce).toBe('k3Tq9WmZ2xLp7RbA')
    expect(read?.issuedAt).toBe(Date.UTC(2026, 10, 15, 10, 42, 7))
  })

  test('refuses a missing or repeated line, and an address that is not 32 bytes', () => {
    expect(parseSolanaSignInMessage(without(SOLANA_MESSAGE, 7))).toBeUndefined()
    const twice = [...SOLANA_MESSAGE, 'URI: https://atelier-lumen.example/']
    expect(parseSolanaSignInMessage(twice.join('\n'))).toBeUndefined()
    const short = [...SOLANA_MESSAGE]
    short[1] = '2g'
    expect(parseSolanaSignInMessage(short.join('\n'))).toBeUndefined()
  })

  test.each(['mainnet', 'devnet', 'testnet', 'localnet', 'solana:mainnet', 'solana:devnet'])(
    'reads a Chain ID line naming the cluster %s',
    (line) => {
      const lines = [...SOLANA_MESSAGE.slice(0, 7), `Chain ID: ${line}`, ...SOLANA_MESSAGE.slice(7)]
      const cluster: string | undefined = parseSolanaSignInMessage(lines.join('\n'))?.cluster
      expect(cluster).toBe(line.replace('solana:', ''))
    }
  )

  test('refuses a Chain ID line naming anything else', () => {
    for (const line of ['polygon', '1', 'solana:', 'Mainnet', 'ethereum:mainnet']) {
      const lines = [...SOLANA_MESSAGE.slice(0, 7), `Chain ID: ${line}`, ...SOLANA_MESSAGE.slice(7)]
      expect(parseSolanaSignInMessage(lines.join('\n')), line).toBeUndefined()
    }
  })
})
