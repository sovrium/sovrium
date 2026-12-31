/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for capability gating of console surfaces under a mount.
 *
 * Source: src/domain/models/app/pages/requires.ts
 * Source: src/domain/models/app/pages/page-requires.ts
 * Source: docs/user-stories/as-business-admin/admin/dashboard/page-requires.md
 *
 * The console ships surfaces whose usefulness depends on the OPERATOR's config,
 * not its own. `/api-keys` is the shipped example: it exists only where the
 * operator declared `auth.apiKeys`. The preset page carries `page.requires: [auth.apiKeys]`,
 * evaluated by `prunePagesByRequirements` when the mount is built. The client-level specs are in
 * `specs/pages/creating-pages/page-capability-requirements.spec.ts`; these two read the same rule
 * through the console.
 *
 * The absence is asserted against a SIGNED-IN ADMIN, never an anonymous caller:
 * anonymous is 404 on every console surface (standing rule S1), so it would pass
 * whether or not the gate exists. Each 404 is paired with a 200 on another
 * console surface of the SAME server, so it is the gate and not a dead mount.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Gate Admin' }

/** The operator declares API keys, so the console surface exists. */
const withApiKeys = {
  name: 'console-requires-capable-app',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** The same operator app without them, so it must not. */
const withoutApiKeys = {
  name: 'console-requires-incapable-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

test.describe('US-ADMIN-DASHBOARD-PAGE-REQUIRES: Console Surface Capability Gating', () => {
  test(
    'ADMIN-DASHBOARD-PAGE-REQUIRES-001: a console surface whose operator capability is declared is reachable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an operator app declaring auth.apiKeys, and a signed-in admin
      await startServerWithSchema(withApiKeys)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the admin opens the API-keys surface inside the mount
      const response = await page.goto('/_admin/api-keys')

      // THEN: it is served
      expect(response?.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGE-REQUIRES-002: the same surface is absent when the operator declares nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same console over an operator app WITHOUT auth.apiKeys
      await startServerWithSchema(withoutApiKeys)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: the SAME admin — not an anonymous caller — opens it
      const gated = await page.goto('/_admin/api-keys')

      // THEN: 404. An admin is the strongest caller there is, so a 404 here is
      // the capability gate and nothing else; against an anonymous caller the
      // assertion would pass on every console surface and prove nothing.
      expect(gated?.status()).toBe(404)

      // AND the positive control on the SAME server: the console root serves,
      // so the mount is alive and the operator is genuinely signed in
      const control = await page.goto('/_admin')
      expect(control?.status()).toBe(200)
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-PAGE-REQUIRES-REGRESSION: the console shows a capability-backed surface only where the operator declared it',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      await test.step('ADMIN-DASHBOARD-PAGE-REQUIRES-001: declared, so reachable', async () => {
        await startServerWithSchema(withApiKeys)
        await createAuthenticatedAdmin(ADMIN)
        expect((await page.goto('/_admin/api-keys'))?.status()).toBe(200)
      })

      // A distinct operator for the second boot: the two servers share a
      // database within one test, so reusing the address above would fail on
      // sign-up rather than on the gate this step is about.
      await test.step('ADMIN-DASHBOARD-PAGE-REQUIRES-002: undeclared, so absent for an admin, while the console still serves', async () => {
        await startServerWithSchema(withoutApiKeys)
        await createAuthenticatedAdmin({ ...ADMIN, email: 'second-admin@example.com' })
        expect((await page.goto('/_admin/api-keys'))?.status()).toBe(404)
        expect((await page.goto('/_admin'))?.status()).toBe(200)
      })
    }
  )
})
