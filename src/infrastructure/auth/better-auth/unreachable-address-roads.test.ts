/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { phonePlaceholderAddress } from '@/domain/models/app/auth/phone-sign-in-service'
import {
  UNREACHABLE_ADDRESS_MESSAGE,
  unreachableAddressRefusal,
} from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import {
  applyUnreachableAddressRequestGuard,
  refuseUnreachableAccount,
} from './account-creation-guard'
import { isGuestCreation } from './guest-accounts'
import { isPhoneCreation } from './phone-accounts'
import type { Auth } from '@/domain/models/app/auth'

/** A request the endpoint admits: an administrator's. */
const admitted = async () => true

/**
 * No road makes an account at an address its owner cannot reach (blank, or on
 * the reserved `.invalid` domain). Every road that creates one is listed here
 * with the file that holds it to the rule and the call it makes there; a road
 * added without its check, or a check removed, fails this contract.
 *
 * Every road but the CLI's own goes through the auth library's account write,
 * whose `user.create.before` hook refuses the account
 * ({@link refuseUnreachableAccount}); the roads a person or an operator drives
 * say why before that, each in its own way.
 */
const ROADS: readonly {
  readonly road: string
  readonly file: string
  readonly call: string
}[] = [
  {
    road: 'every account the auth library writes (sign-up, social, single sign-on)',
    file: 'src/infrastructure/auth/better-auth/auth-database-hooks.ts',
    call: 'refuseUnreachableAccount(',
  },
  {
    road: 'a social or single sign-on identity, before any account is looked up',
    file: 'src/infrastructure/auth/better-auth/provider-proof-gate.ts',
    call: 'isUnreachableAddress(',
  },
  {
    road: "an administrator's account creation (400)",
    file: 'src/infrastructure/auth/better-auth/auth-request-hooks.ts',
    call: 'applyUnreachableAddressRequestGuard(',
  },
  {
    road: 'SCIM provisioning (400)',
    file: 'src/presentation/api/auth/scim-users.ts',
    call: 'unreachableAddressRefusal(',
  },
  {
    road: 'an invitation, whoever sends it (an administrator, an approval, a seed)',
    file: 'src/application/use-cases/auth/invitation-issuance.ts',
    call: 'unreachableAddressRefusal(',
  },
  {
    road: 'an invitation request',
    file: 'src/domain/models/app/auth/access-requests-service.ts',
    call: 'unreachableAddressRefusal(',
  },
  {
    road: "the first administrator's claim with the printed token (400, the token unspent)",
    file: 'src/application/use-cases/auth/bootstrap-token.ts',
    call: 'unreachableAddressRefusal(',
  },
  {
    road: 'a configured account (the first administrator, `sovrium admin create`)',
    file: 'src/application/use-cases/auth/bootstrap-admin.ts',
    call: 'isUnreachableAddress(',
  },
  {
    road: 'the `auth/createUser` automation action',
    file: 'src/infrastructure/auth/better-auth/config-account-provisioner-live.ts',
    call: 'unreachableAddressRefusal(',
  },
  {
    road: '`sovrium seed`',
    file: 'src/cli/commands/seed/account-plan.ts',
    call: 'isUnreachableAddress(',
  },
  {
    road: "a person's change of her own address, by link or by mailed code (400)",
    file: 'src/infrastructure/auth/better-auth/account-creation-guard.ts',
    call: "'/change-email': (body) => body?.['newEmail'],",
  },
  {
    road: "an administrator's change of an account's address (400)",
    file: 'src/infrastructure/auth/better-auth/account-creation-guard.ts',
    call: "'/admin/update-user': (body) => (body?.['data'] as Body)?.['email'],",
  },
  {
    road: 'a SCIM change of a provisioned user (PATCH, PUT), which never changes its address',
    file: 'src/domain/models/app/auth/scim-service.ts',
    call: 'ignored attributes (roles, emails…) ask for none',
  },
]

const ROOT = join(import.meta.dir, '..', '..', '..', '..')

describe('every road that creates an account refuses an unreachable address', () => {
  for (const { road, file, call } of ROADS) {
    test(road, () => {
      expect(readFileSync(join(ROOT, file), 'utf8')).toContain(call)
    })
  }
})

describe('the checks themselves', () => {
  const UNREACHABLE = ['', 'nobody', 'apprentie@atelier.invalid', 'x@placeholder.INVALID.']

  test('the account write is refused, a reachable one goes on', () => {
    for (const email of UNREACHABLE) expect(refuseUnreachableAccount({ email })).toBe(false)
    expect(refuseUnreachableAccount({ email: 'apprentie@atelier-marceau.example' })).toBeUndefined()
  })

  test("the administrator's creation is told why, with 400", async () => {
    const refusal = await applyUnreachableAddressRequestGuard(
      { path: '/admin/create-user', body: { email: 'apprentie@atelier.invalid' } },
      admitted
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refusal).toBeInstanceOf(APIError)
    expect((refusal as APIError).statusCode).toBe(400)
    expect((refusal as APIError).body?.message).toBe(UNREACHABLE_ADDRESS_MESSAGE)
    await applyUnreachableAddressRequestGuard(
      { path: '/admin/create-user', body: { email: 'apprentie@atelier-marceau.example' } },
      admitted
    )
  })

  test('a caller the endpoint refuses is not told about the address: the endpoint answers', async () => {
    let asked = 0
    const refused = async () => {
      asked += 1
      return false
    }
    await applyUnreachableAddressRequestGuard(
      { path: '/admin/create-user', body: { email: 'apprentie@atelier.invalid' } },
      refused
    )
    expect(asked).toBe(1)
    // A reachable address never asks who is calling.
    await applyUnreachableAddressRequestGuard(
      { path: '/admin/create-user', body: { email: 'apprentie@atelier-marceau.example' } },
      refused
    )
    expect(asked).toBe(1)
  })

  test('an address change is told why, with 400, the address read where each road sends it', async () => {
    const changes = [
      { path: '/admin/update-user', body: { userId: 'u1', data: { email: 'a@atelier.invalid' } } },
      { path: '/change-email', body: { newEmail: 'a@atelier.invalid' } },
      { path: '/email-otp/request-email-change', body: { newEmail: guestPlaceholderAddress('x') } },
      { path: '/email-otp/change-email', body: { newEmail: '  ', otp: '123456' } },
    ]
    for (const change of changes) {
      const refusal = await applyUnreachableAddressRequestGuard(change, admitted).then(
        () => undefined,
        (error: unknown) => error
      )
      expect((refusal as APIError).statusCode, change.path).toBe(400)
      expect((refusal as APIError).body?.message).toBe(UNREACHABLE_ADDRESS_MESSAGE)
    }
    // A reachable address, and a change that leaves the address alone, go on.
    await applyUnreachableAddressRequestGuard(
      { path: '/change-email', body: { newEmail: 'apprentie@atelier-marceau.example' } },
      admitted
    )
    await applyUnreachableAddressRequestGuard(
      { path: '/admin/update-user', body: { userId: 'u1', data: { name: 'Apolline' } } },
      admitted
    )
  })

  test('the refusal names the address as unreachable, never an account', () => {
    expect(unreachableAddressRefusal('apprentie@atelier.invalid')).toMatch(/address/i)
    expect(unreachableAddressRefusal('apprentie@atelier-marceau.example')).toBeUndefined()
  })
})

/**
 * The exception: a guest sign-in makes an account with no
 * address, holding the engine's own placeholder on the reserved `.invalid`
 * domain. It is one of the two engine roads that write such an account (the
 * phone sign-in is the other, below): the placeholder is never mailed, never
 * matched by `allowedEmailDomains`, and read as `null` everywhere. Every other
 * road still refuses it, the placeholder included.
 */
describe('the guest sign-in is the one road exempt, and only for its own placeholder', () => {
  const AUTH = {
    strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
  } as unknown as Auth
  const placeholder = guestPlaceholderAddress('5b9454c4')

  test('the guest sign-in writes its placeholder, and the account write knows it', () => {
    const guest = { email: placeholder, isAnonymous: true }
    expect(isGuestCreation(guest, { path: '/sign-in/anonymous' }, AUTH)).toBe(true)
    expect(
      readFileSync(join(ROOT, 'src/infrastructure/auth/better-auth/auth-database-hooks.ts'), 'utf8')
    ).toContain('if (!guest && refuseUnreachableAccount(user) === false) return false')
  })

  test('no other road, and no other address, is exempt', () => {
    expect(
      isGuestCreation({ email: placeholder, isAnonymous: true }, { path: '/sign-up/email' }, AUTH)
    ).toBe(false)
    expect(isGuestCreation({ email: placeholder }, { path: '/sign-in/anonymous' }, AUTH)).toBe(
      false
    )
    expect(
      isGuestCreation(
        { email: 'x@atelier.invalid', isAnonymous: true },
        { path: '/sign-in/anonymous' },
        AUTH
      )
    ).toBe(false)
    expect(
      isGuestCreation(
        { email: placeholder, isAnonymous: true },
        { path: '/sign-in/anonymous' },
        undefined
      )
    ).toBe(false)
    expect(refuseUnreachableAccount({ email: placeholder })).toBe(false)
    expect(unreachableAddressRefusal(placeholder)).toBe(UNREACHABLE_ADDRESS_MESSAGE)
  })
})

/**
 * The second exception: a phone sign-in makes an account with no address
 * either (the rule allows these two roads and no other), because a
 * number confirmed by a texted code is how its owner is reached. It writes the
 * placeholder of the same family, so every rule for an addressless account
 * applies to it by the same mechanisms: never mailed, never matched by
 * `allowedEmailDomains`, never linked by address, read as `null`.
 */
describe('the phone sign-in is the other road exempt, and only for its own confirmed number', () => {
  const AUTH = {
    strategies: [{ type: 'emailAndPassword' }, { type: 'phone', allowSignUp: true }],
  } as unknown as Auth
  const placeholder = phonePlaceholderAddress('5b9454c4')
  const account = { email: placeholder, phoneNumber: '+33639985678', phoneNumberVerified: true }

  test('the phone sign-in writes its placeholder, and the account write knows it', () => {
    expect(isPhoneCreation(account, { path: '/phone-number/verify' }, AUTH)).toBe(true)
    expect(
      readFileSync(join(ROOT, 'src/infrastructure/auth/better-auth/auth-database-hooks.ts'), 'utf8')
    ).toContain('isPhoneCreation(user, ctx, authConfig)')
  })

  test('no other road, no unconfirmed number and no other address is exempt', () => {
    expect(isPhoneCreation(account, { path: '/sign-up/email' }, AUTH)).toBe(false)
    expect(
      isPhoneCreation(
        { ...account, phoneNumberVerified: false },
        { path: '/phone-number/verify' },
        AUTH
      )
    ).toBe(false)
    expect(
      isPhoneCreation(
        { ...account, email: 'x@atelier.invalid' },
        { path: '/phone-number/verify' },
        AUTH
      )
    ).toBe(false)
    expect(isPhoneCreation(account, { path: '/phone-number/verify' }, undefined)).toBe(false)
    expect(refuseUnreachableAccount({ email: placeholder })).toBe(false)
  })
})
