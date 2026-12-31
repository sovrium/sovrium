/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { twoFactor } from 'better-auth/plugins'
import { describe, expect, test } from 'bun:test'
import {
  buildPasswordlessTwoFactorPlugin,
  holdsForSecondStep,
  opensSession,
  owesSecondStep,
  PASSWORDLESS_SIGN_IN_PATHS,
} from './two-factor-passwordless'

const matches = (matcher: unknown, path: string, context?: unknown): boolean =>
  (matcher as (ctx: { readonly path: string; readonly context?: unknown }) => boolean)({
    path,
    context,
  })

/** A request that carried session `carried` and set session `set` (tokens, or none). */
const sessions = (carried: string | undefined, set: string | undefined) => ({
  session: carried === undefined ? null : { session: { token: carried } },
  newSession: set === undefined ? null : { session: { token: set } },
})

describe('buildPasswordlessTwoFactorPlugin', () => {
  const upstream = twoFactor({})
  const [plugin] = buildPasswordlessTwoFactorPlugin(upstream, undefined)
  const [secondStep, redirect] = plugin?.hooks.after ?? []

  test('reruns the two-factor plugin’s own sign-in hook, unchanged', () => {
    const own = upstream.hooks.after.find((hook) => matches(hook.matcher, '/sign-in/email'))
    expect(own).toBeDefined()
    expect(secondStep?.handler).toBe(own?.handler as never)
  })

  test('on the link, code and verified-address sign-ins, and only there', () => {
    PASSWORDLESS_SIGN_IN_PATHS.forEach((path) =>
      expect(matches(secondStep?.matcher, path)).toBe(true)
    )
    expect(matches(secondStep?.matcher, '/sign-in/email')).toBe(false)
    expect(matches(redirect?.matcher, '/magic-link/verify')).toBe(true)
    expect(matches(redirect?.matcher, '/verify-email')).toBe(true)
    expect(matches(redirect?.matcher, '/sign-in/email-otp')).toBe(false)
  })

  test('on the address-verification link only when it signed the account in', () => {
    expect(matches(secondStep?.matcher, '/verify-email', sessions(undefined, 'new'))).toBe(true)
    expect(matches(secondStep?.matcher, '/verify-email', sessions('other', 'new'))).toBe(true)
    // Refreshing the session she came with (already past any second step) holds nothing.
    expect(matches(secondStep?.matcher, '/verify-email', sessions('own', 'own'))).toBe(false)
    // A link that opened no session (already verified, or no automatic sign-in).
    expect(matches(secondStep?.matcher, '/verify-email', sessions(undefined, undefined))).toBe(
      false
    )
  })

  test('refuses to build, loudly, when the two-factor plugin has no password sign-in hook', () => {
    const withoutSignInHook = {
      hooks: {
        after: upstream.hooks.after.filter((hook) => !matches(hook.matcher, '/sign-in/email')),
      },
    }
    expect(() => buildPasswordlessTwoFactorPlugin(withoutSignInHook, undefined)).toThrow(
      /no `after` hook matching '\/sign-in\/email'/
    )
  })
})

describe('owesSecondStep', () => {
  test('reads the "a code is owed" answer', () => {
    expect(owesSecondStep({ twoFactorRedirect: true, twoFactorMethods: ['totp'] })).toBe(true)
    expect(owesSecondStep({ token: 't', user: {} })).toBe(false)
    expect(owesSecondStep(undefined)).toBe(false)
  })
})

describe('opensSession', () => {
  test('a session set that the request did not carry', () => {
    expect(opensSession({ context: sessions(undefined, 'new') })).toBe(true)
    expect(opensSession({ context: sessions('old', 'new') })).toBe(true)
    expect(opensSession({ context: sessions('same', 'same') })).toBe(false)
    expect(opensSession({ context: sessions('old', undefined) })).toBe(false)
    expect(opensSession({})).toBe(false)
  })
})

describe('holdsForSecondStep', () => {
  test('every passwordless road, whatever it carried', () => {
    PASSWORDLESS_SIGN_IN_PATHS.forEach((path) => expect(holdsForSecondStep({ path })).toBe(true))
  })

  test('never a password road, which the two-factor plugin holds itself', () => {
    expect(holdsForSecondStep({ path: '/sign-in/email', context: sessions(undefined, 'n') })).toBe(
      false
    )
  })
})
