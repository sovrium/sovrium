/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { SignJWT } from 'jose'
import { buildAuthPlugins } from './auth'
import { createEmailHandlers } from './email-handlers'
import { magicLinkIdentifierOf, VERIFY_ROADS } from './invitee-verify-road-guard'
import { refusalFor } from './network-session-guard'
import type { Auth } from '@/domain/models/app/auth'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')

/**
 * The roads that give an account a way in (a confirmed address or number, a
 * password) from a token or a code, before any session is written. Each is
 * judged before its endpoint runs.
 */
const GATED_VERIFY_ROADS = [
  '/email-otp/reset-password',
  '/email-otp/verify-email',
  '/magic-link/verify',
  '/phone-number/verify',
  '/sign-in/email-otp',
  '/verify-email',
]

/**
 * Every other endpoint a token or a code reaches, and why the verify judgement
 * is not its gate. A road the auth library adds lands in neither list and
 * fails the census below until it is classed.
 */
const NOT_VERIFY_ROADS: Readonly<Record<string, string>> = {
  '/sign-in/magic-link': 'asks for a link: the mail gate sends nothing to a held-open address',
  '/email-otp/send-verification-otp': 'asks for a code: the mail gate sends nothing',
  '/email-otp/request-password-reset': 'asks for a code: the mail gate sends nothing',
  '/forget-password/email-otp': 'asks for a code: the mail gate sends nothing',
  '/email-otp/check-verification-otp': 'reads a code without spending it or changing the account',
  '/email-otp/request-email-change': 'needs a session, which a held-open account never gets',
  '/email-otp/change-email': 'needs a session, which a held-open account never gets',
  '/phone-number/send-otp': 'asks for a texted code to a number, confirming nothing',
  '/two-factor/send-otp': 'needs a password sign-in in progress, refused before it',
  '/two-factor/verify-otp': 'needs a password sign-in in progress, refused before it',
  '/two-factor/verify-totp': 'needs a password sign-in in progress, refused before it',
  '/two-factor/verify-backup-code': 'needs a password sign-in in progress, refused before it',
  '/two-factor/generate-backup-codes': 'needs a session',
  '/two-factor/get-totp-uri': 'needs a session',
  '/oauth2/token': 'exchanges a grant a signed-in account gave: the session gate held first',
  '/token': 'reads the session already held',
}

/** An app declaring every strategy that adds a token or code road. */
const EVERY_ROAD_APP = {
  strategies: [
    { type: 'emailAndPassword' },
    { type: 'magicLink' },
    { type: 'phone', allowSignUp: true },
    { type: 'anonymous' },
    { type: 'passkey' },
    { type: 'wallet' },
  ],
  emailTemplates: { emailOtp: { subject: 'Code', text: '$otp' } },
  twoFactor: {},
  apiKeys: {},
  oauthServer: {},
} as unknown as Auth

/** The paths of every plugin endpoint a token or a code reaches. */
const tokenRoadsOf = (): readonly string[] =>
  buildAuthPlugins(createEmailHandlers(), EVERY_ROAD_APP)
    .flatMap((plugin) =>
      Object.values(
        (plugin as { readonly endpoints?: Record<string, { path?: string }> }).endpoints ?? {}
      )
    )
    .map((endpoint) => endpoint.path ?? '')
    .filter((path) => /verify|otp|magic-link|backup-code|totp|token/i.test(path))

describe('every verify road refuses an account an invitation holds open, before it changes anything', () => {
  test('the judgement covers exactly the gated verify roads', () => {
    expect(Object.keys(VERIFY_ROADS).toSorted()).toEqual(GATED_VERIFY_ROADS)
  })

  test("every token or code road of the auth library's plugins is classed", () => {
    // `/verify-email` is the library's own endpoint, not a plugin's.
    const unclassed = tokenRoadsOf().filter(
      (path) => !(path in VERIFY_ROADS) && NOT_VERIFY_ROADS[path] === undefined
    )
    expect(unclassed).toEqual([])
  })

  test('each gated road answers with its own invalid-token or invalid-code refusal', () => {
    for (const path of GATED_VERIFY_ROADS) {
      const refusal = refusalFor({
        path,
        query: { callbackURL: '/' },
        context: { baseURL: 'http://localhost:3000/api/auth' },
        redirect: (url: string) => new APIError('FOUND', { message: url }),
      })
      expect(refusal, path).toBeInstanceOf(APIError)
      const answer = refusal as APIError
      const code = String(answer.body?.code ?? answer.body?.message ?? '')
      expect(code, path).toMatch(/INVALID|PHONE_CODE_INVALID|error=INVALID_TOKEN/)
    }
  })

  test('the plugin is installed by the auth instance', () => {
    expect(read('src/infrastructure/auth/better-auth/auth.ts')).toContain(
      '...buildInviteeVerifyGuardPlugin(extras.hookContext?.database.client),'
    )
  })
})

describe('reading the account a verify road names, without spending its token', () => {
  const NO_DB = {} as PortableDb

  test('a sign-in link is looked up under the key the link plugin stores it by', async () => {
    const token = 'jRRzNQOIhCpkBWmxFgPDHEjAhharRjdb'
    const expected = createHash('sha256').update(token).digest('base64url')
    expect(await magicLinkIdentifierOf(token)).toBe(`magic-link:${expected}`)
  })

  test('the code roads read the address, and the texted road the number, from the body', async () => {
    const body = { email: 'invitee@atelier-marceau.example', phoneNumber: '+33639985678' }
    expect(await VERIFY_ROADS['/sign-in/email-otp']!({ body }, NO_DB)).toEqual({
      email: body.email,
    })
    expect(await VERIFY_ROADS['/email-otp/verify-email']!({ body }, NO_DB)).toEqual({
      email: body.email,
    })
    expect(await VERIFY_ROADS['/email-otp/reset-password']!({ body }, NO_DB)).toEqual({
      email: body.email,
    })
    expect(await VERIFY_ROADS['/phone-number/verify']!({ body }, NO_DB)).toEqual({
      phoneNumber: body.phoneNumber,
    })
    expect(await VERIFY_ROADS['/sign-in/email-otp']!({ body: {} }, NO_DB)).toBeUndefined()
  })

  test('an address-confirmation link is decoded for its address, whatever key signed it', async () => {
    const token = await new SignJWT({ email: 'invitee@atelier-marceau.example' })
      .setProtectedHeader({ alg: 'HS256' })
      .sign(new TextEncoder().encode('not-the-server-secret'))
    expect(await VERIFY_ROADS['/verify-email']!({ query: { token } }, NO_DB)).toEqual({
      email: 'invitee@atelier-marceau.example',
    })
    expect(
      await VERIFY_ROADS['/verify-email']!({ query: { token: 'nope' } }, NO_DB)
    ).toBeUndefined()
  })
})

/**
 * The roads the verify judgement and the session gate do not reach, and why a
 * held-open account is still closed on each. Every row names where that holds.
 */
const OTHER_ROADS: readonly {
  readonly road: string
  readonly file: string
  readonly call: string
}[] = [
  {
    road: 'an API key: only an administrator mints one for another account, a grant of its own',
    file: 'src/infrastructure/auth/better-auth/plugins/api-key.ts',
    call: 'isBanInForce',
  },
  {
    road: "the app's OAuth provider and its MCP tokens: a grant needs a signed-in account first",
    file: 'src/infrastructure/auth/better-auth/session-database-hooks.ts',
    call: 'refuseSessionOfUnacceptedInvitee(',
  },
  {
    road: 'a device sign-in: approved by an account already signed in on another device',
    file: 'src/infrastructure/auth/better-auth/session-database-hooks.ts',
    call: 'refuseSessionOfUnacceptedInvitee(',
  },
  {
    road: "an administrator's impersonation: the session it writes is refused like any other",
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'if (ctx.path === undefined) return false',
  },
  {
    road: "a claimed domain's link to choose a password: never mailed to a held-open address",
    file: 'src/infrastructure/auth/better-auth/invitee-sign-in-gate.ts',
    call: 'choosePassword: withheldFrom(handlers.choosePassword',
  },
]

describe('every other road is closed to an account an invitation holds open', () => {
  for (const { road, file, call } of OTHER_ROADS) {
    test(road, () => {
      expect(read(file)).toContain(call)
    })
  }

  test('a provider identity is linked by address only to a confirmed local address: the library default holds', () => {
    // A held-open account's address is unconfirmed, so the auth library itself
    // refuses to link a provider to it, before the account hook does. Sovrium
    // never turns that off, and an upgrade that flips the default fails here.
    const linkAccount = join(
      dirname(Bun.resolveSync('better-auth', ROOT)),
      'oauth2',
      'link-account.mjs'
    )
    expect(readFileSync(linkAccount, 'utf8')).toContain(
      'accountLinking?.requireLocalEmailVerified ?? true'
    )
    expect(read('src/infrastructure/auth/better-auth/auth.ts')).not.toContain(
      'requireLocalEmailVerified'
    )
  })
})
