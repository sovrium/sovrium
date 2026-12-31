/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  domainCaptureRequestContext,
  grantClaimRoleAtSignIn,
  keepsSignUpPassword,
  withoutRoleWhenCaptured,
} from './domain-capture-hooks'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  roles: [{ name: 'contributor', level: 30 }],
  domains: [{ domain: 'atelier-marceau.example', role: 'contributor' }],
} as unknown as Auth

/** A fake adapter holding one account, recording the updates it is asked for. */
const adapterHolding = (user: Readonly<Record<string, unknown>>) => {
  const updates: Array<{ readonly id: string; readonly data: Record<string, unknown> }> = []
  return {
    updates,
    internalAdapter: {
      findUserById: async () => user,
      updateUser: async (id: string, data: Record<string, unknown>) => {
        updates.push({ id, data })
        return user
      },
    },
  }
}

/** A sign-up request as the `before` hook reads it. */
const signUpCtx = (
  body: Readonly<Record<string, unknown>>,
  config: { readonly minPasswordLength: number; readonly maxPasswordLength: number } = {
    minPasswordLength: 8,
    maxPasswordLength: 128,
  }
) =>
  ({
    path: '/sign-up/email',
    body,
    context: {
      options: { emailAndPassword: {}, emailVerification: {} },
      password: { config },
    },
  }) as unknown as AuthMiddlewareCtx

/** The password a passwordless claimed sign-up runs with, under `config`. */
const givenPassword = async (config: {
  readonly minPasswordLength: number
  readonly maxPasswordLength: number
}): Promise<string> => {
  const override = await domainCaptureRequestContext(
    signUpCtx({ email: 'elise@atelier-marceau.example' }, config),
    auth
  )
  return (override as { readonly context: { readonly body: Record<string, unknown> } }).context
    .body['password'] as string
}

describe('domainCaptureRequestContext', () => {
  test('a claimed address signing up with no password is given one, and the rest kept', async () => {
    const override = await domainCaptureRequestContext(
      signUpCtx({ email: 'elise@atelier-marceau.example', name: 'Élise' }),
      auth
    )
    const body = (override as { readonly context: { readonly body: Record<string, unknown> } })
      .context.body
    expect(body['email']).toBe('elise@atelier-marceau.example')
    expect(body['name']).toBe('Élise')
    expect(typeof body['password']).toBe('string')
    expect((body['password'] as string).length).toBeGreaterThanOrEqual(64)
  })

  test('a password she sent is passed on as sent (and never kept)', async () => {
    const override = await domainCaptureRequestContext(
      signUpCtx({ email: 'elise@atelier-marceau.example', password: 'typed-by-her' }),
      auth
    )
    expect(
      (override as { readonly context: { readonly body: Record<string, unknown> } }).context.body[
        'password'
      ]
    ).toBe('typed-by-her')
  })

  test('the given password fits the default range at its default length', async () => {
    const password = await givenPassword({ minPasswordLength: 8, maxPasswordLength: 128 })
    expect(password).toHaveLength(72)
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('the given password is cut to a maximum below the default length', async () => {
    expect(await givenPassword({ minPasswordLength: 8, maxPasswordLength: 64 })).toHaveLength(64)
  })

  test('the given password is grown to a minimum above the default length', async () => {
    expect(await givenPassword({ minPasswordLength: 100, maxPasswordLength: 128 })).toHaveLength(
      100
    )
  })

  test('a range of one length gives exactly that length', async () => {
    expect(await givenPassword({ minPasswordLength: 20, maxPasswordLength: 20 })).toHaveLength(20)
  })

  test('two given passwords differ', async () => {
    const range = { minPasswordLength: 8, maxPasswordLength: 128 }
    expect(await givenPassword(range)).not.toBe(await givenPassword(range))
  })

  test('another domain is left to the sign-up as sent', async () => {
    expect(
      await domainCaptureRequestContext(signUpCtx({ email: 'noor@example.net' }), auth)
    ).toBeUndefined()
  })
})

describe('keepsSignUpPassword', () => {
  test('a claimed address signing up keeps no password', () => {
    expect(
      keepsSignUpPassword(
        { path: '/sign-up/email', body: { email: 'elise@Atelier-Marceau.example' } },
        auth
      )
    ).toBe(false)
  })

  test('another domain, another road, or a context-less write keeps it', () => {
    expect(
      keepsSignUpPassword({ path: '/sign-up/email', body: { email: 'elise@example.net' } }, auth)
    ).toBe(true)
    expect(
      keepsSignUpPassword(
        { path: '/reset-password', body: { email: 'elise@atelier-marceau.example' } },
        auth
      )
    ).toBe(true)
    expect(keepsSignUpPassword(null, auth)).toBe(true)
  })
})

describe('withoutRoleWhenCaptured', () => {
  test('a claimed sign-up is created with no role; anything else is unchanged', () => {
    const user = { email: 'elise@atelier-marceau.example', role: 'member' }
    expect(withoutRoleWhenCaptured(user, '/sign-up/email', auth)['role']).toBeNull()
    expect(withoutRoleWhenCaptured(user, '/sign-in/magic-link', auth)['role']).toBe('member')
  })
})

describe('grantClaimRoleAtSignIn', () => {
  const captured = {
    id: 'u1',
    email: 'elise@atelier-marceau.example',
    role: null,
    emailVerified: true,
  }

  test('a confirmed role-less account of a claimed domain receives the claim role', async () => {
    const fake = adapterHolding(captured)
    await grantClaimRoleAtSignIn('u1', { path: '/sign-in/email', context: fake }, auth)
    expect(fake.updates).toEqual([{ id: 'u1', data: { role: 'contributor' } }])
  })

  test('a verification link or code, or an impersonation, grants nothing', async () => {
    for (const path of ['/verify-email', '/email-otp/verify-email', '/admin/impersonate-user']) {
      const fake = adapterHolding(captured)
      await grantClaimRoleAtSignIn('u1', { path, context: fake }, auth)
      expect(fake.updates, path).toEqual([])
    }
  })

  test('an unconfirmed account, one holding a role, or another domain is never changed', async () => {
    for (const user of [
      { ...captured, emailVerified: false },
      { ...captured, role: 'viewer' },
      { ...captured, email: 'elise@example.net' },
    ]) {
      const fake = adapterHolding(user)
      await grantClaimRoleAtSignIn('u1', { path: '/sign-in/email', context: fake }, auth)
      expect(fake.updates).toEqual([])
    }
  })
})
