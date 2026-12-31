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
import { createEmailHandlers } from './email-handlers'
import {
  refuseSessionOfUnacceptedInvitee,
  refusesProviderLinkToInvitee,
  withInviteeMailGate,
  type InviteeQuery,
} from './invitee-sign-in-gate'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')

/**
 * Every road that could sign in to an account by its address, and where it is
 * closed to an account an invitation still holds open. A road added without
 * its gate, or a gate removed, fails this census.
 *
 * Three gates hold them all: the mailers (nothing is sent to the address), the
 * account write (no provider identity is attached by address), and the
 * session write (no session is opened, by any road, the one the acceptance
 * opens after consuming the invitation excepted).
 */
const ROADS: readonly { readonly road: string; readonly file: string; readonly call: string }[] = [
  {
    road: 'a password sign-in (no password exists; one set later is a way in of its own)',
    file: 'src/infrastructure/auth/better-auth/session-database-hooks.ts',
    call: 'refuseSessionOfUnacceptedInvitee(',
  },
  {
    road: 'a mailed sign-in link: never sent',
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'magicLink: withheldFrom(handlers.magicLink',
  },
  {
    road: 'a mailed code (sign-in, address confirmation, reset by code): never sent',
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'emailOtp: withheldFrom(handlers.emailOtp',
  },
  {
    road: 'a password reset link: never sent',
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'passwordReset: withheldFrom(handlers.passwordReset',
  },
  {
    road: 'an address verification link, which confirms the address and signs in: never sent',
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'verification: withheldFrom(handlers.verification',
  },
  {
    road: 'every mailer the auth instance sends through is the gated one',
    file: 'src/infrastructure/auth/better-auth/auth.ts',
    call: 'const handlers = mailersOf(authConfig, wiring)',
  },
  {
    road: 'a social, one-tap or single sign-on identity attached by address',
    file: 'src/infrastructure/auth/better-auth/auth-database-hooks.ts',
    call: 'if (await refusesProviderLinkToInvitee(account, isInvitee)) return false',
  },
  {
    road: 'any session, whatever road opens it (link, code, provider, passkey, phone, wallet)',
    file: 'src/infrastructure/auth/better-auth/auth-database-hooks.ts',
    call: 'buildSessionHooks(authConfig, hookContext.openedSessions, isInvitee, startsIn)',
  },
  {
    road: 'an expired invitation keeps the account closed: its row survives the sweeps',
    file: 'src/infrastructure/database/auth-expired-rows-sweep.ts',
    call: "AND identifier NOT LIKE ${'invitation:%'}",
  },
  {
    road: "an expired invitation keeps the account closed: the library's lookup sweep is off",
    file: 'src/infrastructure/auth/better-auth/verification-storage.ts',
    call: 'disableCleanup: true,',
  },
  {
    road: 'an expired invitation keeps the account closed: the instance takes those options',
    file: 'src/infrastructure/auth/better-auth/auth.ts',
    call: 'verification: VERIFICATION_OPTIONS,',
  },
]

describe('every sign-in road is closed to an account an invitation still holds open', () => {
  for (const { road, file, call } of ROADS) {
    test(road, () => {
      expect(read(file)).toContain(call)
    })
  }
})

/** A database the gate never reaches: the query is injected. */
const NO_DB = {} as PortableDb
const INVITEE = 'invited@atelier-marceau.example'

/** A mail of an address-bound road, to `email`. */
const account = (email: string) => ({ user: { email }, url: 'https://x.test/a', token: 't' })

/** An account lookup whose database is unavailable. */
const failingLookup = async (): Promise<string | undefined> => {
  throw new Error('database unavailable')
}

/** A query answering "held open" for the one invitee id. */
const onlyInvitee: InviteeQuery = async (userId) => userId === 'invitee-id'

describe('the mail gate', () => {
  const sent: string[] = []
  const handlers = createEmailHandlers(undefined, 'Atelier', async (mail) => {
    sent.push(String(mail.to))
    return 'sent'
  })

  test('sends nothing to the address of an account held open, and the rest as before', async () => {
    const lookup = async (email: string) => (email === INVITEE ? 'invitee-id' : 'other-id')
    const gated = withInviteeMailGate(handlers, NO_DB, onlyInvitee, lookup)

    await gated.passwordReset(account(INVITEE))
    await gated.verification(account(INVITEE))
    await gated.magicLink(account(INVITEE))
    await gated.emailOtp({ email: INVITEE, otp: '123456', type: 'sign-in' })
    expect(sent).toEqual([])

    await gated.passwordReset(account('member@atelier-marceau.example'))
    await gated.emailOtp({
      email: 'member@atelier-marceau.example',
      otp: '123456',
      type: 'sign-in',
    })
    expect(sent).toEqual(['member@atelier-marceau.example', 'member@atelier-marceau.example'])
  })

  test('a check that fails sends nothing', async () => {
    sent.length = 0
    const gated = withInviteeMailGate(handlers, NO_DB, onlyInvitee, failingLookup)
    await gated.passwordReset({ user: { email: INVITEE }, url: 'https://x.test/a', token: 't' })
    expect(sent).toEqual([])
  })

  test('an address with no account is not held open', async () => {
    sent.length = 0
    const gated = withInviteeMailGate(handlers, NO_DB, onlyInvitee, async () => undefined)
    await gated.passwordReset({ user: { email: INVITEE }, url: 'https://x.test/a', token: 't' })
    expect(sent).toEqual([INVITEE])
  })
})

describe('the account and session gates', () => {
  test('a provider identity is refused, the password row is not', async () => {
    expect(
      await refusesProviderLinkToInvitee(
        { userId: 'invitee-id', providerId: 'google' },
        onlyInvitee
      )
    ).toBe(true)
    expect(
      await refusesProviderLinkToInvitee(
        { userId: 'invitee-id', providerId: 'credential' },
        onlyInvitee
      )
    ).toBe(false)
    expect(
      await refusesProviderLinkToInvitee({ userId: 'other-id', providerId: 'google' }, onlyInvitee)
    ).toBe(false)
  })

  test('no session for the account held open, each road answering as a wrong credential', async () => {
    const refusal = await refuseSessionOfUnacceptedInvitee(
      'invitee-id',
      { path: '/sign-in/email' },
      onlyInvitee
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refusal).toBeInstanceOf(APIError)
    expect((refusal as APIError).statusCode).toBe(401)
    // A session written with no request (none but the acceptance's) is refused outright.
    expect(await refuseSessionOfUnacceptedInvitee('invitee-id', null, onlyInvitee)).toBe(false)
    expect(
      await refuseSessionOfUnacceptedInvitee('other-id', { path: '/sign-in/email' }, onlyInvitee)
    ).toBeUndefined()
  })
})
