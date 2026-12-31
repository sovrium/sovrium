/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import { refuseSessionOutsideNetwork } from './network-session-guard'
import type { Auth } from '@/domain/models/app/auth'

const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  networkAccess: [{ roles: ['admin'], allow: ['203.0.113.0/24'] }],
} as unknown as Auth

/** An endpoint context for `path`, from `address`, whose account holds `role`. */
const contextFor = (
  path: string,
  address: string,
  extra: Readonly<Record<string, unknown>> = {}
) => ({
  path,
  request: new Request('http://localhost/api/auth' + path),
  headers: new Headers({ [CLIENT_ADDRESS_HEADER]: address }),
  context: {
    baseURL: 'http://localhost/api/auth',
    internalAdapter: { findUserById: async () => ({ id: 'u1', role: 'admin' }) },
  },
  ...extra,
})

/** The code of the answer `refuseSessionOutsideNetwork` throws, or `undefined` when it lets it be. */
const thrownCode = async (ctx: unknown): Promise<unknown> => {
  try {
    await refuseSessionOutsideNetwork('u1', ctx, auth)
    return undefined
  } catch (error) {
    return (error as { readonly body?: { readonly code?: unknown } }).body?.code
  }
}

describe('refuseSessionOutsideNetwork', () => {
  test('each road is refused as a wrong credential of its own kind', async () => {
    expect(await thrownCode(contextFor('/sign-in/email', '198.51.100.9'))).toBe(
      'INVALID_EMAIL_OR_PASSWORD'
    )
    expect(await thrownCode(contextFor('/sign-in/email-otp', '198.51.100.9'))).toBe('INVALID_OTP')
    expect(await thrownCode(contextFor('/two-factor/verify-totp', '198.51.100.9'))).toBe(
      'INVALID_CODE'
    )
    expect(await thrownCode(contextFor('/passkey/verify-authentication', '198.51.100.9'))).toBe(
      'AUTHENTICATION_FAILED'
    )
  })

  test('a sign-in link is sent to its error page as an invalid link', async () => {
    const redirected: string[] = []
    const ctx = contextFor('/magic-link/verify', '198.51.100.9', {
      query: { callbackURL: '/books' },
      redirect: (url: string) => {
        redirected.push(url)
        return new Error('redirect')
      },
    })
    await expect(refuseSessionOutsideNetwork('u1', ctx, auth)).rejects.toThrow('redirect')
    expect(redirected).toEqual(['http://localhost/books?error=INVALID_TOKEN'])
  })

  test('a federated callback is declined, so its own error road answers', async () => {
    expect(
      await refuseSessionOutsideNetwork('u1', contextFor('/callback/:id', '198.51.100.9'), auth)
    ).toBe(false)
  })

  test('an allowed address, impersonation and a server-side session are let through', async () => {
    expect(await thrownCode(contextFor('/sign-in/email-otp', '203.0.113.7'))).toBeUndefined()
    expect(await thrownCode(contextFor('/admin/impersonate-user', '198.51.100.9'))).toBeUndefined()
    expect(
      await thrownCode({ ...contextFor('/sign-in/email', '198.51.100.9'), request: undefined })
    ).toBeUndefined()
  })

  test('with no rules nothing is judged', async () => {
    expect(
      await refuseSessionOutsideNetwork('u1', contextFor('/sign-in/email', '198.51.100.9'), {
        strategies: [{ type: 'emailAndPassword' }],
      } as unknown as Auth)
    ).toBeUndefined()
  })
})
