/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formCsrfMiddleware, signInEmail } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { buildWalletPlugin } from './wallet'
import type { Auth } from '@/domain/models/app/auth'

const AUTH = {
  strategies: [{ type: 'wallet', chains: ['ethereum', 'solana'] }],
} as unknown as Auth

/** The middlewares an endpoint runs before its handler. */
const usedBy = (endpoint: unknown): readonly unknown[] =>
  (endpoint as { readonly options?: { readonly use?: readonly unknown[] } }).options?.use ?? []

describe('the wallet routes', () => {
  const [plugin] = buildWalletPlugin(AUTH)
  const endpoints = (plugin?.endpoints ?? {}) as Readonly<Record<string, unknown>>

  test('run the origin check the library runs on its own sign-in routes', () => {
    expect(usedBy(signInEmail())).toContain(formCsrfMiddleware)
    expect(Object.keys(endpoints).toSorted()).toEqual(['signInWallet', 'walletNonce'])
    Object.values(endpoints).forEach((endpoint) => {
      expect(usedBy(endpoint)).toContain(formCsrfMiddleware)
    })
  })

  test('are not mounted without the wallet strategy', () => {
    expect(buildWalletPlugin({ strategies: [{ type: 'emailAndPassword' }] } as never)).toEqual([])
  })
})
