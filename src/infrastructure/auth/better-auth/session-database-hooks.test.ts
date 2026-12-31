/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildSessionHooks } from './session-database-hooks'
import type { Auth } from '@/domain/models/app/auth'

const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as unknown as Auth

const SESSION = { userId: 'u1', token: 't1', expiresAt: new Date(), createdAt: new Date() }

/** The data the `create.before` hook writes for a session the request at `ctx` opens. */
const written = async (ctx: { readonly path: string; readonly params?: unknown }) => {
  const result = (await buildSessionHooks(AUTH).create.before(SESSION, ctx)) as {
    readonly data: Readonly<Record<string, unknown>>
  }
  return result.data
}

/** The organisation `hooks` write on a session a password opens. */
const activeOf = async (hooks: ReturnType<typeof buildSessionHooks>) => {
  const result = (await hooks.create.before(SESSION, { path: '/sign-in/email' })) as {
    readonly data: Readonly<Record<string, unknown>>
  }
  return result.data['activeOrganizationId']
}

/** Hooks starting the account of {@link SESSION}, and no other, in `organization`. */
const hooksStartingAt = (organization: string | null) =>
  buildSessionHooks(AUTH, undefined, undefined, (userId) =>
    Promise.resolve(userId === SESSION.userId ? organization : 'somebody-else')
  )

describe('the organisation a new session works in', () => {
  test("is the app's one organisation when nothing else is asked", async () => {
    expect(await activeOf(buildSessionHooks(AUTH))).toBe('sovrium-org')
  })

  test('is the one named for the account, or none, in an app serving several', async () => {
    expect(await activeOf(hooksStartingAt('org-1'))).toBe('org-1')
    expect(await activeOf(hooksStartingAt(null))).toBeNull()
  })
})

describe('the way a session was opened is recorded on it', () => {
  test('an identity provider callback or assertion consumer records its provider', async () => {
    const oidc = await written({
      path: '/sso/callback/:providerId',
      params: { providerId: 'entra-id' },
    })
    expect(oidc['signInMethod']).toBe('sso:entra-id')
    const saml = await written({
      path: '/sso/saml2/sp/acs/:providerId',
      params: { providerId: 'adfs' },
    })
    expect(saml['signInMethod']).toBe('sso:adfs')
  })

  test('a sign-on end that names no provider records none, so the session judge ends it', async () => {
    expect((await written({ path: '/sso/callback/:providerId', params: {} }))['signInMethod']).toBe(
      'sso:'
    )
  })

  test('a password sign-in records no provider, whatever the account is linked to', async () => {
    expect((await written({ path: '/sign-in/email' }))['signInMethod']).toBeUndefined()
    expect((await written({ path: '/sign-in/wallet' }))['signInMethod']).toBeUndefined()
  })
})
