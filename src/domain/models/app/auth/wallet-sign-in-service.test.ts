/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readableAddress } from './anonymous-sign-in-service'
import {
  firstFailedWalletCheck,
  walletStartWarning,
  isWalletPlaceholderAddress,
  judgeWalletSignIn,
  storedWalletAddress,
  WALLET_REFUSED,
  walletAccountName,
  walletMessageRefusal,
  walletPlaceholderAddress,
  walletStrategyOf,
  type WalletSignInFacts,
} from './wallet-sign-in-service'
import type { WalletSignInMessage } from '@/domain/kernel/identity/wallet-sign-in-message'

const NOW = Date.UTC(2026, 10, 15, 10, 42, 0)

const MESSAGE: WalletSignInMessage = {
  chain: 'ethereum',
  domain: 'atelier-lumen.example',
  address: '0x2c7536E3605D9C16a7a3D7b1898e529396a65c23',
  uri: 'https://atelier-lumen.example/',
  version: '1',
  chainId: 1,
  nonce: 'k3Tq9WmZ2xLp7RbA',
  issuedAt: NOW - 60_000,
  resources: [],
}

const EXPECTED = {
  authority: 'atelier-lumen.example',
  origin: 'https://atelier-lumen.example',
  ethereumChainIds: [1, 8453],
  now: NOW,
}

const FACTS: WalletSignInFacts = {
  signatureMatches: true,
  messageRefusal: undefined,
  nonceSpent: true,
  accountExists: true,
  allowSignUp: false,
}

describe('walletStrategyOf', () => {
  test('reads the chains, the chain ids (mainnet by default) and the sign-up rule', () => {
    expect(
      walletStrategyOf({
        auth: { allowSignUp: true, strategies: [{ type: 'wallet', chains: ['solana'] }] },
      })
    ).toEqual({ chains: ['solana'], ethereumChainIds: [1], allowSignUp: true })
    expect(
      walletStrategyOf({
        auth: {
          allowSignUp: true,
          strategies: [
            { type: 'wallet', chains: ['ethereum'], ethereumChainIds: [8453], allowSignUp: false },
          ],
        },
      })
    ).toEqual({ chains: ['ethereum'], ethereumChainIds: [8453], allowSignUp: false })
    expect(
      walletStrategyOf({ auth: { strategies: [{ type: 'emailAndPassword' }] } })
    ).toBeUndefined()
  })
})

describe('the wallet account', () => {
  test('carries a placeholder under .invalid, its local part the hex of the address bytes', () => {
    const bytes = Uint8Array.from(Buffer.from('2c7536e3605d9c16a7a3d7b1898e529396a65c23', 'hex'))
    const placeholder = walletPlaceholderAddress(bytes)
    expect(placeholder).toBe('2c7536e3605d9c16a7a3d7b1898e529396a65c23@wallet.sovrium.invalid')
    expect(isWalletPlaceholderAddress(placeholder)).toBe(true)
    // Every reader reads it as no address
    expect(readableAddress(placeholder)).toBeNull()
  })

  test('is named after its address, and an Ethereum address is stored in lower case', () => {
    expect(walletAccountName('ethereum', MESSAGE.address)).toBe('0x2c75…5c23')
    expect(walletAccountName('solana', '7UX2i7SucgLMQcfZ75s3VXmZZY4YRUyJN9X1RgfMoDUi')).toBe(
      '7UX2…oDUi'
    )
    expect(storedWalletAddress('ethereum', MESSAGE.address)).toBe(MESSAGE.address.toLowerCase())
    expect(storedWalletAddress('solana', 'AbC')).toBe('AbC')
  })
})

describe('walletMessageRefusal', () => {
  test('accepts a message this app prepared', () => {
    expect(walletMessageRefusal(MESSAGE, EXPECTED)).toBeUndefined()
  })

  test("reads a scheme written before the domain only when it is the origin's", () => {
    expect(walletMessageRefusal({ ...MESSAGE, scheme: 'https' }, EXPECTED)).toBeUndefined()
    expect(walletMessageRefusal({ ...MESSAGE, scheme: 'http' }, EXPECTED)).toBe('scheme')
  })

  test.each([
    ['domain', { domain: 'other.example' }],
    ['uri', { uri: 'https://other.example/' }],
    ['chain id', { chainId: 137 }],
    ['issued at', { issuedAt: undefined }],
    ['issued at', { issuedAt: NOW - 6 * 60_000 }],
    ['issued at', { issuedAt: NOW + 2 * 60_000 }],
    ['expiration time', { expirationTime: NOW - 1 }],
    ['not before', { notBefore: NOW + 60_000 }],
  ] as const)('names the %s', (check, change) => {
    expect(walletMessageRefusal({ ...MESSAGE, ...change }, EXPECTED)).toBe(check)
  })
})

describe('judgeWalletSignIn', () => {
  test('an unknown address under closed sign-up and a bad signature return the same value', () => {
    const unknown = judgeWalletSignIn({ ...FACTS, accountExists: false })
    const forged = judgeWalletSignIn({ ...FACTS, signatureMatches: false })
    expect(unknown).toBe(WALLET_REFUSED)
    expect(forged).toBe(unknown)
    expect(judgeWalletSignIn({ ...FACTS, nonceSpent: false })).toBe(WALLET_REFUSED)
    expect(judgeWalletSignIn({ ...FACTS, messageRefusal: 'domain' })).toBe(WALLET_REFUSED)
  })

  test('signs a known address in, and makes an account only while sign-up is open', () => {
    expect(judgeWalletSignIn(FACTS)).toEqual({ kind: 'sign-in' })
    expect(judgeWalletSignIn({ ...FACTS, accountExists: false, allowSignUp: true })).toEqual({
      kind: 'sign-up',
    })
  })

  test('the log names the first check that refused: the signature before the message', () => {
    expect(
      firstFailedWalletCheck({ ...FACTS, signatureMatches: false, messageRefusal: 'domain' })
    ).toBe('signature')
    expect(firstFailedWalletCheck({ ...FACTS, accountExists: false })).toBe('sign-up closed')
  })
})

describe('the start line without BASE_URL', () => {
  test('says whether wallet sign-in answers here or is off', () => {
    expect(walletStartWarning(true)).toBe(
      'Wallet sign-in answers only on this machine until BASE_URL is set to the address people reach the app at.'
    )
    expect(walletStartWarning(false)).toBe(
      'Wallet sign-in is off until BASE_URL is set to the address people reach the app at.'
    )
  })
})
