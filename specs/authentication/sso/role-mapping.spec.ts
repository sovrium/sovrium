/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  SSO_SUCCESS_PATH,
  accountsWithEmail,
  signInThroughProvider,
  signOutOf,
} from '@/specs/fixtures/sso'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SSO role mapping
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-003)
 * Schema: src/domain/models/app/auth/sso/ (`auth.sso[].roleMapping`)
 *
 * The admin guard is the point of this file. `default: viewer` is the fallback,
 * `it-admins → admin` is the only path to admin, and a value the map does not
 * list (`superusers`, which LOOKS privileged) must land on the fallback. The
 * role is read back from the database AND from the admin plane, so a role
 * column that says `admin` but grants nothing — or the reverse — reddens.
 */

const oidcAppWithRoles = (provider: LocalOidcProvider) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'OKTA_CLIENT_SECRET' }],
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      defaultRole: 'member',
      sso: [
        {
          id: 'okta',
          type: 'oidc',
          label: 'Sign in with Okta',
          domains: ['acme.example'],
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: '$env.OKTA_CLIENT_SECRET',
            scopes: ['openid', 'email', 'profile', 'groups'],
          },
          roleMapping: {
            claim: 'groups',
            map: { 'it-admins': 'admin', staff: 'member' },
            default: 'viewer',
          },
        },
      ],
    },
  }) as const

const envFor = (provider: LocalOidcProvider) => ({ OKTA_CLIENT_SECRET: provider.clientSecret })

/** Sign in through the provider as someone carrying `groups`, then sign out. */
const signInWithGroups = async (
  page: Page,
  provider: LocalOidcProvider,
  person: { readonly sub: string; readonly email: string; readonly name: string },
  groups: readonly string[]
): Promise<void> => {
  provider.signInAs({ ...person, groups })
  expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_SUCCESS_PATH)
}

const roleOf = async (executeQuery: ExecuteQueryFn, email: string): Promise<string | null> =>
  (await accountsWithEmail(executeQuery, email))[0]?.role ?? null

const ADMIN_PLANE_PROBE = '/api/auth/admin/list-users'

const LEA = { sub: 'okta|00u1lea', email: 'lea.martin@acme.example', name: 'Léa Martin' } as const
const HUGO = { sub: 'okta|00u1hugo', email: 'hugo.leroy@acme.example', name: 'Hugo Leroy' } as const
const SAMIR = {
  sub: 'okta|00u1samir',
  email: 'samir.haddad@acme.example',
  name: 'Samir Haddad',
} as const

/** -001: a staff member becomes a member. */
const expectMappedValueGrantsRole = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  await signInWithGroups(page, provider, LEA, ['staff', 'paris-office'])
  expect(await roleOf(executeQuery, LEA.email)).toBe('member')
  await signOutOf(page)
}

/** -002: only the explicit entry grants admin; an unlisted value falls back to viewer. */
const expectAdminOnlyByExplicitEntry = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  await signInWithGroups(page, provider, HUGO, ['it-admins'])
  expect(await roleOf(executeQuery, HUGO.email)).toBe('admin')
  expect((await page.request.get(ADMIN_PLANE_PROBE)).status()).toBe(200)
  await signOutOf(page)

  await signInWithGroups(page, provider, SAMIR, ['superusers', 'root', 'administrators'])
  expect(await roleOf(executeQuery, SAMIR.email)).toBe('viewer')
  expect((await page.request.get(ADMIN_PLANE_PROBE)).status()).toBe(404)
  await signOutOf(page)
}

/** -003: removed from it-admins upstream, Hugo is demoted on his next sign-in. */
const expectMappingReappliedAtSignIn = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  provider: LocalOidcProvider
): Promise<void> => {
  await signInWithGroups(page, provider, HUGO, ['it-admins'])
  expect(await roleOf(executeQuery, HUGO.email)).toBe('admin')
  await signOutOf(page)

  await signInWithGroups(page, provider, HUGO, ['staff'])
  expect(await roleOf(executeQuery, HUGO.email)).toBe('member')
  expect((await page.request.get(ADMIN_PLANE_PROBE)).status()).toBe(404)
  await signOutOf(page)
}

test.describe('US-AUTH-SSO-003: Role Mapping', () => {
  test(
    'API-AUTH-SSO-ROLES-001: a user carrying a mapped claim value receives the mapped role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: a provider whose groups claim maps staff to member
        await startServerWithSchema(oidcAppWithRoles(provider), { env: envFor(provider) })

        // WHEN: Léa, in staff and paris-office, signs in
        // THEN: her account carries the member role
        await expectMappedValueGrantsRole(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-ROLES-002: only an explicit entry grants admin and a value the map does not list falls back to the default',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: it-admins mapped to admin, and default viewer
        await startServerWithSchema(oidcAppWithRoles(provider), { env: envFor(provider) })

        // WHEN: Hugo (it-admins) and Samir (superusers, root, administrators) sign in
        // THEN: Hugo is an admin who reaches the admin plane; Samir is a viewer refused with 404
        await expectAdminOnlyByExplicitEntry(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-ROLES-003: the mapping is applied again at each sign-in so a user removed from the admin group is demoted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        // GIVEN: Hugo signed in once as a member of it-admins
        await startServerWithSchema(oidcAppWithRoles(provider), { env: envFor(provider) })

        // WHEN: the identity provider moves him to staff and he signs in again
        // THEN: he is a member and the admin plane answers 404
        await expectMappingReappliedAtSignIn(page, executeQuery, provider)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'API-AUTH-SSO-ROLES-REGRESSION: roles follow the identity provider across sign-ins and admin is granted only by an explicit entry',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const provider = await createLocalOidcProvider()
      try {
        await startServerWithSchema(oidcAppWithRoles(provider), { env: envFor(provider) })

        await test.step('API-AUTH-SSO-ROLES-001: staff maps to member', async () => {
          await expectMappedValueGrantsRole(page, executeQuery, provider)
        })

        await test.step('API-AUTH-SSO-ROLES-002: admin only through the explicit entry', async () => {
          await expectAdminOnlyByExplicitEntry(page, executeQuery, provider)
        })

        await test.step('API-AUTH-SSO-ROLES-003: a later sign-in demotes', async () => {
          await expectMappingReappliedAtSignIn(page, executeQuery, provider)
        })
      } finally {
        await provider.close()
      }
    }
  )
})
