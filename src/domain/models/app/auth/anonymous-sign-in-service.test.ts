/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailDomainAllowed, accountStandsInAllowedDomains } from './allowed-email-domains-service'
import {
  anonymousStrategyOf,
  DEFAULT_GUEST_RETENTION_DAYS,
  guestPlaceholderAddress,
  guestRetentionCutoff,
  guestRoleRefusal,
  isGuestAccountDue,
  isGuestPlaceholderAddress,
  readableAddress,
  validateAnonymousStrategy,
  type AnonymousApp,
} from './anonymous-sign-in-service'
import { phonePlaceholderAddress } from './phone-sign-in-service'
import { isUnreachableAddress } from './strategies/oauth/provider-address-service'

const recipeBox = (
  auth: Partial<NonNullable<AnonymousApp['auth']>> = {},
  strategy: Record<string, unknown> = {}
): AnonymousApp => ({
  auth: {
    strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest', ...strategy }],
    roles: [{ name: 'guest', level: 5 }],
    defaultRole: 'member',
    ...auth,
  },
})

const PLACEHOLDER = guestPlaceholderAddress('5B9454C4-d070-4158-aed4-028acd6c475d')

describe('the anonymous strategy', () => {
  test('reads its role and its retention, 30 days by default', () => {
    expect(anonymousStrategyOf(recipeBox())).toEqual({
      role: 'guest',
      deleteAfterDays: DEFAULT_GUEST_RETENTION_DAYS,
    })
    expect(anonymousStrategyOf(recipeBox({}, { deleteAfter: '7d' }))?.deleteAfterDays).toBe(7)
    expect(anonymousStrategyOf({ auth: { strategies: [{ type: 'emailAndPassword' }] } })).toBe(
      undefined
    )
  })
})

/** The recipe box with one single sign-on provider whose role mapping is `roleMapping`. */
const okta = (roleMapping: Record<string, unknown>) =>
  recipeBox({ sso: [{ id: 'okta', roleMapping: { claim: 'groups', map: {}, ...roleMapping } }] })

describe('the server refuses a guest role it cannot honour', () => {
  test('a role it holds of its own passes', () => {
    expect(validateAnonymousStrategy(recipeBox())).toBeUndefined()
    expect(validateAnonymousStrategy({ auth: { strategies: [] } })).toBeUndefined()
  })

  test('an undeclared role, an administrator role and the default role are refused, naming them', () => {
    expect(validateAnonymousStrategy(recipeBox({}, { role: 'visitor' }))).toContain('"visitor"')
    expect(validateAnonymousStrategy(recipeBox({}, { role: 'admin' }))).toContain('administrator')
    expect(validateAnonymousStrategy(recipeBox({ defaultRole: 'guest' }))).toContain('defaultRole')
  })

  test('a role an access request or an invite link may grant is refused', () => {
    expect(
      validateAnonymousStrategy(recipeBox({ accessRequests: { roles: ['guest'] } }))
    ).toContain('auth.accessRequests.roles')
    expect(validateAnonymousStrategy(recipeBox({ inviteLinks: { roles: ['guest'] } }))).toContain(
      'auth.inviteLinks.roles'
    )
  })

  test('a single sign-on provider whose role mapping names the guest role is refused, naming both', () => {
    const byMap = validateAnonymousStrategy(okta({ map: { visitors: 'guest' } }))
    expect(byMap).toContain('"okta"')
    expect(byMap).toContain('"guest"')
    expect(validateAnonymousStrategy(okta({ default: 'guest' }))).toContain('"okta"')
    expect(validateAnonymousStrategy(okta({ map: { staff: 'member' } }))).toBeUndefined()
  })

  test('an agent holding the guest role is refused, naming it', () => {
    const app = { ...recipeBox(), agents: [{ name: 'sous-chef', role: 'guest' }] }
    expect(validateAnonymousStrategy(app)).toContain('"sous-chef"')
    expect(
      validateAnonymousStrategy({ ...recipeBox(), agents: [{ name: 'sous-chef', role: 'member' }] })
    ).toBeUndefined()
  })

  test('a compulsory second factor covering the guest role is refused; one naming other roles is not', () => {
    expect(
      validateAnonymousStrategy(recipeBox({ twoFactor: { required: { enrolPage: '/security' } } }))
    ).toContain('twoFactor.required')
    expect(
      validateAnonymousStrategy(
        recipeBox({ twoFactor: { required: { enrolPage: '/security', roles: ['guest'] } } })
      )
    ).toContain('twoFactor.required')
    expect(
      validateAnonymousStrategy(
        recipeBox({ twoFactor: { required: { enrolPage: '/security', roles: ['admin'] } } })
      )
    ).toBeUndefined()
  })

  test('the anonymous strategy as the only way in is refused; a single sign-on provider is a way in', () => {
    const only = recipeBox({ strategies: [{ type: 'anonymous', role: 'guest' }] })
    expect(validateAnonymousStrategy(only)).toContain('strategies')
    expect(validateAnonymousStrategy({ auth: { ...only.auth, sso: [{ id: 'atelier' }] } })).toBe(
      undefined
    )
  })
})

describe('the guest role is held by guests only', () => {
  test('a road giving it, alone or among other roles, is refused naming it', () => {
    expect(guestRoleRefusal(recipeBox(), 'guest')).toContain('"guest"')
    expect(guestRoleRefusal(recipeBox(), 'member,guest')).toContain('"guest"')
    expect(guestRoleRefusal(recipeBox(), ['viewer', 'guest'])).toContain('"guest"')
  })

  test('any other role passes, and an app without the strategy has no guest role', () => {
    expect(guestRoleRefusal(recipeBox(), 'member')).toBeUndefined()
    expect(guestRoleRefusal(recipeBox(), undefined)).toBeUndefined()
    expect(
      guestRoleRefusal({ auth: { strategies: [{ type: 'emailAndPassword' }] } }, 'guest')
    ).toBeUndefined()
  })
})

describe('the placeholder in a guest account address column', () => {
  test('is recognised in any case, and is an address nobody can reach', () => {
    expect(isGuestPlaceholderAddress(PLACEHOLDER)).toBe(true)
    expect(isGuestPlaceholderAddress(PLACEHOLDER.toUpperCase())).toBe(true)
    expect(isGuestPlaceholderAddress('odile@boite-a-recettes.example')).toBe(false)
    expect(isGuestPlaceholderAddress(undefined)).toBe(false)
    // So every road that makes an account at an address refuses it.
    expect(isUnreachableAddress(PLACEHOLDER)).toBe(true)
  })

  test('is read as no address, any other address as it is', () => {
    expect(readableAddress(PLACEHOLDER)).toBeNull()
    expect(readableAddress(PLACEHOLDER.toUpperCase())).toBeNull()
    expect(readableAddress(phonePlaceholderAddress('5B9454C4'))).toBeNull()
    expect(readableAddress(null)).toBeNull()
    expect(readableAddress(undefined)).toBeNull()
    // A normal address is handed back as it is: the same string, untouched.
    const odile = 'Odile@Boite-a-Recettes.example'
    expect(readableAddress(odile)).toBe(odile)
    // A person's typing that merely mentions the domain is not an account address.
    expect(readableAddress('see guest.sovrium.invalid')).toBe('see guest.sovrium.invalid')
  })

  test('any address on the reserved .invalid domain is read as no address', () => {
    expect(readableAddress('2c7536e3605d9c16@wallet.sovrium.invalid')).toBeNull()
    expect(readableAddress('someone@anything.INVALID')).toBeNull()
    expect(readableAddress('someone@invalid.example')).toBe('someone@invalid.example')
  })

  test('two guests never share an address a row rule could compare', () => {
    const one = readableAddress(guestPlaceholderAddress('a'))
    const other = readableAddress(guestPlaceholderAddress('b'))
    // `owner = $currentUser.email` compares a stored owner with the reader's address:
    // a guest has none, so no stored value equals it, hers or another guest's.
    expect(one).toBeNull()
    expect(other).toBeNull()
    expect([guestPlaceholderAddress('a'), 'odile@boite-a-recettes.example']).not.toContain(one)
  })

  test('is never matched by the allowed email domains, yet the guest holds her session', () => {
    const listed = { allowedEmailDomains: ['guest.sovrium.invalid', 'boite-a-recettes.example'] }
    // Even a list naming the placeholder's domain does not count it as an address.
    expect(emailDomainAllowed(listed, PLACEHOLDER)).toBe(false)
    expect(accountStandsInAllowedDomains(listed, { email: PLACEHOLDER, emailVerified: true })).toBe(
      false
    )
    expect(
      accountStandsInAllowedDomains(
        { allowedEmailDomains: ['boite-a-recettes.example'] },
        { email: PLACEHOLDER, emailVerified: false, isAnonymous: true }
      )
    ).toBe(true)
    expect(
      accountStandsInAllowedDomains(
        { allowedEmailDomains: ['boite-a-recettes.example'] },
        { email: PLACEHOLDER, emailVerified: false }
      )
    ).toBe(false)
  })
})

describe('retention', () => {
  const DAY = 24 * 60 * 60 * 1000
  const now = Date.UTC(2026, 10, 11)
  const cutoff = guestRetentionCutoff({ role: 'guest', deleteAfterDays: 7 }, now)

  test('a guest unused for longer than deleteAfter is due, by her last session use', () => {
    expect(
      isGuestAccountDue({ createdAt: now - 9 * DAY, lastSessionUse: now - 8 * DAY }, cutoff)
    ).toBe(true)
    expect(isGuestAccountDue({ createdAt: now - 9 * DAY, lastSessionUse: now - DAY }, cutoff)).toBe(
      false
    )
  })

  test('a guest with no session is judged by her creation', () => {
    expect(isGuestAccountDue({ createdAt: now - 8 * DAY, lastSessionUse: undefined }, cutoff)).toBe(
      true
    )
    expect(isGuestAccountDue({ createdAt: now - DAY, lastSessionUse: undefined }, cutoff)).toBe(
      false
    )
  })
})
