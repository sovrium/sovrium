/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import { applyNetworkSignInGuard } from './network-sign-in-guard'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

const officeOnly = {
  networkAccess: [{ allow: ['203.0.113.0/24'] }],
} as unknown as Auth

/** A sign-in hook context from `address`, recording what the guard asked of the instance. */
const signIn = (body: unknown, address: string) => {
  const asked: string[] = []
  const ctx = {
    path: '/sign-in/email',
    request: new Request('http://app.test/api/auth/sign-in/email'),
    headers: new Headers({ [CLIENT_ADDRESS_HEADER]: address }),
    body,
    context: {
      password: {
        config: { maxPasswordLength: 128 },
        verify: async () => {
          asked.push('verify')
          return false
        },
        hash: async () => {
          asked.push('hash')
          return 'hashed'
        },
      },
      internalAdapter: {
        findUserByEmail: async () => {
          asked.push('lookup')
          return {
            user: { id: 'u1', role: 'member' },
            accounts: [{ providerId: 'credential', accountId: 'u1', password: 'stored-hash' }],
          }
        },
      },
    },
  } as unknown as AuthMiddlewareCtx
  return { ctx, asked }
}

describe('applyNetworkSignInGuard', () => {
  test('refuses as a wrong password from an address that leaves the account nothing', async () => {
    const { ctx, asked } = signIn({ email: 'a@corp.example', password: 'pw' }, '198.51.100.9')
    const refusal = await applyNetworkSignInGuard(ctx, officeOnly).catch((error: unknown) => error)
    expect(refusal).toMatchObject({
      statusCode: 401,
      body: { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' },
    })
    expect(asked).toEqual(['lookup', 'verify'])
  })

  test('lets the sign-in through from an allowed network', async () => {
    const { ctx } = signIn({ email: 'a@corp.example', password: 'pw' }, '203.0.113.7')
    expect(await applyNetworkSignInGuard(ctx, officeOnly)).toBeUndefined()
  })

  test('leaves a password longer than the instance accepts to the endpoint, unhashed', async () => {
    const { ctx, asked } = signIn(
      { email: 'a@corp.example', password: 'x'.repeat(129) },
      '198.51.100.9'
    )
    expect(await applyNetworkSignInGuard(ctx, officeOnly)).toBeUndefined()
    expect(asked).toEqual([])
  })

  test('leaves a body the endpoint would refuse as malformed to the endpoint', async () => {
    const { ctx, asked } = signIn({ email: 'a@corp.example', password: 12_345 }, '198.51.100.9')
    expect(await applyNetworkSignInGuard(ctx, officeOnly)).toBeUndefined()
    expect(asked).toEqual([])
  })
})

/** A sign-up hook context from `address`, with the instance's sign-up options. */
const signUp = (email: string, address: string, options: Record<string, unknown> = {}) =>
  ({
    path: '/sign-up/email',
    request: new Request('http://app.test/api/auth/sign-up/email'),
    headers: new Headers({ [CLIENT_ADDRESS_HEADER]: address }),
    body: { email, password: 'pw', name: 'N' },
    context: { options: { emailAndPassword: { enabled: true, ...options } } },
  }) as unknown as AuthMiddlewareCtx

const refusalOf = (ctx: AuthMiddlewareCtx, auth: Auth = officeOnly) =>
  applyNetworkSignInGuard(ctx, auth).then(
    () => undefined,
    (error: unknown) => error
  )

describe('applyNetworkSignInGuard on a password sign-up', () => {
  test('is refused before anything is created from an address that leaves a new account nothing', async () => {
    expect(await refusalOf(signUp('n@corp.example', '198.51.100.9'))).toMatchObject({
      statusCode: 400,
      body: { code: 'FAILED_TO_CREATE_SESSION' },
    })
  })

  test('goes ahead from an allowed address, or when it would open no session', async () => {
    expect(await refusalOf(signUp('n@corp.example', '203.0.113.7'))).toBeUndefined()
    for (const options of [
      { requireEmailVerification: true },
      { autoSignIn: false },
      { disableSignUp: true },
    ]) {
      expect(await refusalOf(signUp('n@corp.example', '198.51.100.9', options))).toBeUndefined()
    }
    const claiming = {
      ...officeOnly,
      domains: [{ domain: 'corp.example', role: 'member' }],
    } as unknown as Auth
    expect(await refusalOf(signUp('n@corp.example', '198.51.100.9'), claiming)).toBeUndefined()
  })

  test('judges the role a new account receives', async () => {
    const adminsOnly = {
      networkAccess: [{ roles: ['admin'], allow: ['203.0.113.0/24'] }],
    } as unknown as Auth
    expect(await refusalOf(signUp('n@corp.example', '198.51.100.9'), adminsOnly)).toBeUndefined()
  })
})
