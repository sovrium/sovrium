/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasFederatedProvider,
  isMagicLinkSignUpOpen,
  isSignUpOpen,
  resolveRequireEmailVerification,
  resolveSignUpAllowed,
} from './sign-up-service'
import type { Auth } from './auth'

const auth = (value: unknown): Auth => value as Auth

describe('isSignUpOpen', () => {
  test('Given no auth config Then sign-up is closed', () => {
    expect(isSignUpOpen(undefined)).toBe(false)
  })

  test('Given auth without allowSignUp Then sign-up is closed', () => {
    expect(isSignUpOpen(auth({ strategies: [{ type: 'emailAndPassword' }] }))).toBe(false)
  })

  test('Given allowSignUp false Then sign-up is closed', () => {
    expect(isSignUpOpen(auth({ allowSignUp: false }))).toBe(false)
  })

  test('Given allowSignUp true Then sign-up is open', () => {
    expect(isSignUpOpen(auth({ allowSignUp: true }))).toBe(true)
  })
})

describe('resolveSignUpAllowed', () => {
  test('Given the door sets its own value Then it wins over the app', () => {
    expect(resolveSignUpAllowed(false, true)).toBe(false)
    expect(resolveSignUpAllowed(true, false)).toBe(true)
    expect(resolveSignUpAllowed(true, undefined)).toBe(true)
  })

  test('Given the door is silent Then the app decides', () => {
    expect(resolveSignUpAllowed(undefined, true)).toBe(true)
    expect(resolveSignUpAllowed(undefined, false)).toBe(false)
  })

  test('Given neither is set Then sign-up is closed', () => {
    expect(resolveSignUpAllowed(undefined, undefined)).toBe(false)
  })
})

describe('isMagicLinkSignUpOpen', () => {
  test('Given nothing set Then a link never creates an account', () => {
    expect(isMagicLinkSignUpOpen(auth({ strategies: [{ type: 'magicLink' }] }))).toBe(false)
  })

  test('Given auth.allowSignUp true and a silent strategy Then the app opens it', () => {
    const config = auth({ allowSignUp: true, strategies: [{ type: 'magicLink' }] })
    expect(isMagicLinkSignUpOpen(config)).toBe(true)
  })

  test('Given the strategy closes it Then the app value does not reopen it', () => {
    const config = auth({
      allowSignUp: true,
      strategies: [{ type: 'magicLink', allowSignUp: false }],
    })
    expect(isMagicLinkSignUpOpen(config)).toBe(false)
  })

  test('Given the strategy opens it Then a closed app does not close it', () => {
    const config = auth({ strategies: [{ type: 'magicLink', allowSignUp: true }] })
    expect(isMagicLinkSignUpOpen(config)).toBe(true)
  })
})

const PASSWORD = { type: 'emailAndPassword' }
const OAUTH = { type: 'oauth', providers: ['google'] }
const SSO = [{ id: 'okta', type: 'oidc', label: 'Okta', domains: ['acme.example'] }]

describe('hasFederatedProvider', () => {
  test('Given no auth config Then there is no federated provider', () => {
    expect(hasFederatedProvider(undefined)).toBe(false)
  })

  test('Given only a password strategy Then there is no federated provider', () => {
    expect(hasFederatedProvider(auth({ strategies: [PASSWORD] }))).toBe(false)
  })

  test('Given an oauth strategy Then there is a federated provider', () => {
    expect(hasFederatedProvider(auth({ strategies: [PASSWORD, OAUTH] }))).toBe(true)
  })

  test('Given an sso provider Then there is a federated provider', () => {
    expect(hasFederatedProvider(auth({ strategies: [PASSWORD], sso: SSO }))).toBe(true)
  })

  test('Given an empty sso list Then there is no federated provider', () => {
    expect(hasFederatedProvider(auth({ strategies: [PASSWORD], sso: [] }))).toBe(false)
  })
})

describe('resolveRequireEmailVerification', () => {
  test('Given no federated provider and no value Then verification is off', () => {
    expect(resolveRequireEmailVerification(auth({ strategies: [PASSWORD] }))).toBe(false)
  })

  test('Given an oauth strategy and no value Then verification is on', () => {
    expect(resolveRequireEmailVerification(auth({ strategies: [PASSWORD, OAUTH] }))).toBe(true)
  })

  test('Given an allowed-domain list and no value Then verification is on', () => {
    expect(
      resolveRequireEmailVerification(
        auth({ strategies: [PASSWORD], allowedEmailDomains: ['atelier-marceau.example'] })
      )
    ).toBe(true)
  })

  test('Given an sso provider and no value Then verification is on', () => {
    expect(resolveRequireEmailVerification(auth({ strategies: [PASSWORD], sso: SSO }))).toBe(true)
  })

  test('Given an explicit false beside a federated provider Then the written value wins', () => {
    const config = auth({
      strategies: [{ ...PASSWORD, requireEmailVerification: false }, OAUTH],
    })
    expect(resolveRequireEmailVerification(config)).toBe(false)
  })

  test('Given no password strategy Then verification is off', () => {
    expect(resolveRequireEmailVerification(auth({ strategies: [OAUTH] }))).toBe(false)
  })

  test('Given an explicit true without a federated provider Then the written value wins', () => {
    const config = auth({ strategies: [{ ...PASSWORD, requireEmailVerification: true }] })
    expect(resolveRequireEmailVerification(config)).toBe(true)
  })
})
