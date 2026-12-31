/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyAuthEventAfterHooks,
  applyAuthEventBeforeHooks,
  buildAuthEventPlugin,
  emailVerifiedHooks,
  isSignInPath,
  passwordResetDispatcher,
  signedInUser,
} from './auth-event-hooks'
import type { AuthHookContext } from './auth-database-hooks'
import type { AuthMiddlewareCtx } from './hook-context'

describe('isSignInPath — the endpoints that sign a person in', () => {
  test.each([
    '/sign-in/email',
    '/sign-in/username',
    '/magic-link/verify',
    '/passkey/verify-authentication',
    '/two-factor/verify-totp',
    '/two-factor/verify-backup-code',
    '/callback/:id',
    '/oauth2/callback/:providerId',
    '/sso/callback/:providerId',
    '/sso/saml2/callback/:providerId',
    // A wallet sign-in is recorded and fired as a sign-in like any other.
    '/sign-in/wallet',
  ])('%s is a sign-in way', (path) => {
    expect(isSignInPath(path)).toBe(true)
  })

  test.each([
    '/sign-up/email',
    '/verify-email',
    '/admin/impersonate-user',
    '/change-password',
    '/two-factor/enable',
    '/sign-out',
    undefined,
  ])('%s is not', (path) => {
    expect(isSignInPath(path)).toBe(false)
  })
})

describe('the auth event hooks never fail the request they observe', () => {
  test('a sign-out whose session cannot be read is let through', async () => {
    const ctx = {
      path: '/sign-out',
      getSignedCookie: () => Promise.reject(new Error('cookie store unavailable')),
      context: {
        authCookies: { sessionToken: { name: 'session_token' } },
        secret: 'secret',
      },
    } as unknown as AuthMiddlewareCtx
    await expect(applyAuthEventBeforeHooks(ctx)).resolves.toBeUndefined()
    await expect(applyAuthEventAfterHooks(ctx, undefined)).resolves.toBeUndefined()
  })

  test('a sign-in with no app to notify does nothing', async () => {
    const ctx = {
      path: '/sign-in/email',
      context: { newSession: { user: { id: 'u1', email: 'a@b.example' } }, returned: {} },
    } as unknown as AuthMiddlewareCtx
    await expect(applyAuthEventAfterHooks(ctx, undefined)).resolves.toBeUndefined()
  })

  test('an update matching no row verifies nothing', async () => {
    const hooks = emailVerifiedHooks(undefined)
    const context = {}
    await hooks.before({ emailVerified: true }, context)
    await expect(hooks.after(null, context)).resolves.toBeUndefined()
  })
})

const ctxOf = (path: string, context: Record<string, unknown>) =>
  ({ path, context }) as unknown as AuthMiddlewareCtx

const adapterWith = (emailVerified: boolean) => ({
  findUserById: () => Promise.resolve({ emailVerified }),
})

describe('signedInUser — who a sign-in way actually signed in', () => {
  const user = { id: 'u1', email: 'a@b.example' }

  test('a sign-in way that kept its session names its account', () => {
    expect(signedInUser(ctxOf('/sign-in/email', { newSession: { user }, returned: {} }))).toBe(user)
  })

  test('a password sign-in the second factor took back names no one', () => {
    // The two-factor plugin deletes the session and resets `newSession`.
    const ctx = ctxOf('/sign-in/email', {
      newSession: null,
      returned: { twoFactorRedirect: true },
    })
    expect(signedInUser(ctx)).toBeUndefined()
  })

  test('a refused sign-in names no one', () => {
    const refused = new Response(null, { status: 401 })
    expect(
      signedInUser(ctxOf('/sign-in/email', { newSession: { user }, returned: refused }))
    ).toBeUndefined()
  })

  test('a session opened by a way that is not a sign-in names no one', () => {
    expect(
      signedInUser(ctxOf('/admin/impersonate-user', { newSession: { user }, returned: {} }))
    ).toBeUndefined()
  })

  test('the plugin matches the sign-in ways alone', () => {
    const [hook] = buildAuthEventPlugin(undefined).hooks.after
    expect(hook?.matcher({ path: '/sign-in/email' })).toBe(true)
    expect(hook?.matcher({ path: '/sign-out' })).toBe(false)
  })
})

describe('emailVerifiedHooks — a transition, not a value', () => {
  test('writing true over an already verified account verifies nothing', async () => {
    const hooks = emailVerifiedHooks(undefined)
    const context = { body: { userId: 'u1' }, context: { internalAdapter: adapterWith(true) } }
    await hooks.before({ emailVerified: true }, context)
    const after = hooks.after({ id: 'u1', emailVerified: true }, context)
    await expect(after).resolves.toBeUndefined()
  })

  test('an update outside any endpoint keeps no mark another update could spend', async () => {
    const hooks = emailVerifiedHooks(undefined)
    await hooks.before({ emailVerified: true }, undefined)
    await expect(hooks.after({ id: 'u2', emailVerified: true }, undefined)).resolves.toBeUndefined()
  })
})

describe('an instance serving no HTTP publishes through the runtime that built it', () => {
  test('a password reset reaches the publisher the instance was handed', async () => {
    const published: unknown[] = []
    const hookContext = {
      appMeta: undefined,
      domainContext: undefined,
      securityEvents: { streaming: true, publish: (event: unknown) => void published.push(event) },
      policies: {},
      database: {},
    } as unknown as AuthHookContext
    await passwordResetDispatcher(hookContext)({
      user: { id: 'u-1', email: 'lea@atelier.example' },
    })
    expect(published).toEqual([
      expect.objectContaining({ name: 'auth.password.reset', userId: 'u-1' }),
    ])
  })
})
