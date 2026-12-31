/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyAllowedDomainsTokenGuard,
  refuseSessionOutsideAllowedDomains,
} from './allowed-domains-guard'
import { PASSKEY_SIGN_IN_PATH } from './plugins/passkey'
import type { Auth } from '@/domain/models/app/auth'

const auth = {
  strategies: [{ type: 'emailAndPassword' }],
  allowedEmailDomains: ['atelier.example'],
} as unknown as Auth

const sessionCtx = (path: string, user: Readonly<Record<string, unknown>>) => ({
  path,
  context: { internalAdapter: { findUserById: async () => user } },
})

describe('a session for an account whose listed address was never proved', () => {
  test('a passkey opens nothing, answered as a failed passkey', async () => {
    const unproved = { email: 'bastien@atelier.example', emailVerified: false }
    const refused = await refuseSessionOutsideAllowedDomains(
      'u1',
      sessionCtx(PASSKEY_SIGN_IN_PATH, unproved),
      auth
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect((refused as { readonly body?: { readonly code?: string } })?.body?.code).toBe(
      'AUTHENTICATION_FAILED'
    )
  })

  test('a password opens nothing, answered as a wrong password', async () => {
    const unproved = { email: 'bastien@atelier.example', emailVerified: false }
    const refused = await refuseSessionOutsideAllowedDomains(
      'u1',
      sessionCtx('/sign-in/email', unproved),
      auth
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect((refused as { readonly body?: { readonly code?: string } })?.body?.code).toBe(
      'INVALID_EMAIL_OR_PASSWORD'
    )
  })

  test('once proved, the same passkey opens a session', async () => {
    const proved = { email: 'bastien@atelier.example', emailVerified: true }
    expect(
      await refuseSessionOutsideAllowedDomains('u1', sessionCtx(PASSKEY_SIGN_IN_PATH, proved), auth)
    ).toBeUndefined()
  })

  test('without the list nothing is judged', async () => {
    const unproved = { email: 'bastien@elsewhere.example', emailVerified: false }
    expect(
      await refuseSessionOutsideAllowedDomains('u1', sessionCtx(PASSKEY_SIGN_IN_PATH, unproved), {
        strategies: [{ type: 'emailAndPassword' }],
      } as unknown as Auth)
    ).toBeUndefined()
  })
})

/** The SHA-256 of a token, base64url without padding: how the provider stores it. */
const storedKey = (token: string): string =>
  new Bun.CryptoHasher('sha256').update(token).digest('base64url')

const tokenCtx = (options: {
  readonly requestBody: Readonly<Record<string, unknown>>
  readonly returned: Readonly<Record<string, unknown>>
  readonly rows: Readonly<Record<string, { readonly userId: string }>>
  readonly users: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}) =>
  ({
    path: '/oauth2/token',
    body: options.requestBody,
    json: (value: unknown) => value,
    context: {
      returned: options.returned,
      adapter: {
        findOne: async ({ where }: { readonly where: readonly { readonly value: string }[] }) =>
          options.rows[where[0]!.value] ?? null,
      },
      internalAdapter: { findUserById: async (id: string) => options.users[id] ?? null },
    },
  }) as never

/** A token context whose every stored-token lookup fails. */
const failingLookups = (requestBody: Readonly<Record<string, unknown>>) =>
  ({
    path: '/oauth2/token',
    body: requestBody,
    json: (value: unknown) => value,
    context: {
      returned: { access_token: 'opaque-access', refresh_token: 'new-refresh' },
      adapter: {
        findOne: async () => {
          throw new Error('the database is unreachable')
        },
      },
      internalAdapter: { findUserById: async () => null },
    },
  }) as never

describe('a refresh grant is judged by the refresh token it exchanges', () => {
  const users = {
    yanis: { email: 'yanis@elsewhere.example', emailVerified: true },
    elise: { email: 'elise@atelier.example', emailVerified: true },
  }

  test('an opaque access token for an account outside the list is refused', async () => {
    const refused = await applyAllowedDomainsTokenGuard(
      tokenCtx({
        requestBody: { grant_type: 'refresh_token', refresh_token: 'old-refresh' },
        returned: { access_token: 'opaque-access', refresh_token: 'new-refresh' },
        rows: { [storedKey('old-refresh')]: { userId: 'yanis' } },
        users,
      }),
      auth
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect((refused as { readonly body?: { readonly code?: string } })?.body?.code).toBe(
      'INVALID_GRANT'
    )
  })

  test('the same refresh for a listed, proved account goes through', async () => {
    expect(
      await applyAllowedDomainsTokenGuard(
        tokenCtx({
          requestBody: { grant_type: 'refresh_token', refresh_token: 'old-refresh' },
          returned: { access_token: 'opaque-access', refresh_token: 'new-refresh' },
          rows: { [storedKey('old-refresh')]: { userId: 'elise' } },
          users,
        }),
        auth
      )
    ).toBeUndefined()
  })

  test('another grant with an opaque access token is judged by its stored row', async () => {
    const refused = await applyAllowedDomainsTokenGuard(
      tokenCtx({
        requestBody: { grant_type: 'authorization_code', code: 'c' },
        returned: { access_token: 'opaque-access' },
        rows: { [storedKey('opaque-access')]: { userId: 'yanis' } },
        users,
      }),
      auth
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refused).toBeDefined()
  })

  test('a refresh whose account no lookup could read mints nothing', async () => {
    const refused = await applyAllowedDomainsTokenGuard(
      failingLookups({ grant_type: 'refresh_token', refresh_token: 'old-refresh' }),
      auth
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect((refused as { readonly body?: { readonly code?: string } })?.body?.code).toBe(
      'INVALID_GRANT'
    )
  })

  test('a refresh whose tokens no row holds is left to the endpoint', async () => {
    expect(
      await applyAllowedDomainsTokenGuard(
        tokenCtx({
          requestBody: { grant_type: 'refresh_token', refresh_token: 'old-refresh' },
          returned: { access_token: 'opaque-access', refresh_token: 'new-refresh' },
          rows: {},
          users,
        }),
        auth
      )
    ).toBeUndefined()
  })
})

/** An introspection answering active for an account outside the list, with or without an HTTP request. */
const introspectCtx = (request: Request | undefined) =>
  ({
    path: '/oauth2/introspect',
    request,
    body: {},
    json: (value: unknown) => value,
    context: {
      returned: { active: true, sub: 'yanis' },
      adapter: { findOne: async () => null },
      internalAdapter: {
        findUserById: async () => ({ email: 'yanis@elsewhere.example', emailVerified: true }),
      },
    },
  }) as never

describe('an introspection of a token for an account outside the list', () => {
  test('over HTTP is answered inactive', async () => {
    const answer = await applyAllowedDomainsTokenGuard(
      introspectCtx(new Request('http://localhost/api/auth/oauth2/introspect', { method: 'POST' })),
      auth
    )
    expect(answer).toEqual({ active: false })
  })

  test('inside the process is left to its caller, which judges the account itself', async () => {
    expect(await applyAllowedDomainsTokenGuard(introspectCtx(undefined), auth)).toBeUndefined()
  })
})
