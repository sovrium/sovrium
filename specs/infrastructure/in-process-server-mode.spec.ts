/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * Isolation canary for `serverMode: 'inprocess'`.
 *
 * Source: specs/fixtures/server-inprocess.ts
 *
 * Feature: US-INFRASTRUCTURE-IN-PROCESS-SERVER-MODE.
 *
 * WHAT THIS GUARDS
 * ----------------
 * The spawned server gets isolation for free: a fresh child process per boot
 * cannot see the previous test's state because it never shared an address
 * space with it. The in-process server gives that up — the Playwright worker
 * is reused across every test in a file, so `getDb()`'s module-level memo, the
 * page and CSS caches, and `process.env` all persist between tests unless the
 * fixture resets them.
 *
 * These two tests run BACK TO BACK IN ONE WORKER on purpose. Splitting them, or
 * letting them run in parallel, destroys the property under test: the second
 * test is only meaningful because the first one ran before it in the same
 * process. `test.describe.configure({ mode: 'serial' })` pins that.
 *
 * THE POSITIVE CONTROL IS LOAD-BEARING
 * ------------------------------------
 * "The previous test's rows are gone" passes trivially against a server that
 * returns nothing at all — a broken boot, a 404 route, an empty database it
 * never migrated. So the second test also asserts that its OWN row IS visible.
 * Without that clause the canary would keep passing while the fixture silently
 * stopped working, which is the exact failure it exists to catch.
 */

const ALPHA_APP = {
  name: 'inprocess-canary-alpha',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'alpha',
      fields: [{ name: 'title', type: 'single-line-text' }],
    },
  ],
} as const

const BETA_APP = {
  name: 'inprocess-canary-beta',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'beta',
      fields: [{ name: 'title', type: 'single-line-text' }],
    },
  ],
} as const

test.use({ serverMode: 'inprocess' })

test.describe('US-INFRASTRUCTURE-IN-PROCESS-SERVER-MODE: in-process server isolation', () => {
  // Serial: test 2 asserts on what test 1 left behind in the SAME worker.
  test.describe.configure({ mode: 'serial' })

  test(
    'STATIC-INPROCESS-ISOLATION-001: a test writes a record and creates a user in the in-process server',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: an in-process server whose config declares an `alpha` table
      await startServerWithSchema(ALPHA_APP)

      // WHEN: the test creates a user and writes one record
      await createAuthenticatedUser({
        email: 'canary-alpha@example.com',
        password: 'SecurePass123!',
        name: 'Canary Alpha',
      })
      const created = await page.request.post('/api/tables/alpha/records', {
        data: { title: 'alpha-row' },
      })

      // THEN: both land in this test's own database
      expect(created.status()).toBe(201)
      const listed = await page.request.get('/api/tables/alpha/records')
      expect(listed.status()).toBe(200)
      const body = (await listed.json()) as { records: readonly { fields: { title: string } }[] }
      expect(body.records).toHaveLength(1)
      expect(body.records[0]?.fields.title).toBe('alpha-row')
    }
  )

  test(
    'STATIC-INPROCESS-ISOLATION-002: the next test in the same worker sees none of it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser }) => {
      // GIVEN: a DIFFERENT config booted in the same worker process, right after
      // the previous test — no `alpha` table, its own fresh database
      await startServerWithSchema(BETA_APP)

      // Authenticate FIRST. An unauthenticated read answers 401 before it ever
      // reaches "that table does not exist", which would make the 404 below
      // unreachable and the assertion a test of authz rather than of isolation.
      await createAuthenticatedUser({
        email: 'canary-beta@example.com',
        password: 'SecurePass123!',
        name: 'Canary Beta',
      })

      // WHEN/THEN: the previous test's TABLE is not reachable. A stale `getDb()`
      // memo pointing at the previous database is what would make this pass.
      const alpha = await page.request.get('/api/tables/alpha/records')
      expect(alpha.status()).toBe(404)

      // AND: the previous test's USER is gone. Signing in with those exact
      // credentials must fail — Better Auth state lives in the same database,
      // so a leaked connection would authenticate this successfully.
      const staleSignIn = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'canary-alpha@example.com', password: 'SecurePass123!' },
      })
      expect(staleSignIn.status()).not.toBe(200)

      // AND: this test's own table starts empty
      const emptyBeta = await page.request.get('/api/tables/beta/records')
      expect(emptyBeta.status()).toBe(200)
      const emptyBody = (await emptyBeta.json()) as { records: readonly unknown[] }
      expect(emptyBody.records).toHaveLength(0)

      // POSITIVE CONTROL — without this, every assertion above would also pass
      // against a server that was broken, unmigrated, or serving nothing. This
      // test's own row MUST be visible (its user was created above).
      const ownRow = await page.request.post('/api/tables/beta/records', {
        data: { title: 'beta-row' },
      })
      expect(ownRow.status()).toBe(201)
      const ownList = await page.request.get('/api/tables/beta/records')
      const ownBody = (await ownList.json()) as {
        records: readonly { fields: { title: string } }[]
      }
      expect(ownBody.records).toHaveLength(1)
      expect(ownBody.records[0]?.fields.title).toBe('beta-row')
    }
  )

  test(
    'STATIC-INPROCESS-ISOLATION-003: adminBootstrap creates a signable admin in-process',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, signIn }) => {
      // GIVEN: a server booted with `adminBootstrap`, which turns
      // AUTH_ADMIN_EMAIL / AUTH_ADMIN_PASSWORD into a real admin user.
      //
      // This guards the fixture, not a feature: `serverFactory.create` binds a
      // listener and nothing else, and the boot sequence that runs migrations and
      // then `bootstrapAdmin` lives in `startServer`. A fixture that skipped it
      // would create no admin, and every spec using `adminBootstrap` would sign in
      // against a user that does not exist. The isolation tests above cannot see
      // that, because they create their users through the API rather than through
      // the boot path.
      await startServerWithSchema(ALPHA_APP, {
        adminBootstrap: {
          email: 'canary-admin@example.com',
          password: 'SecurePass123!',
          name: 'Canary Admin',
        },
      })

      // WHEN/THEN: the bootstrapped admin can sign in. `signIn` throws on a
      // non-2xx, so reaching the assertion is itself the result; the returned
      // user is asserted so the check cannot pass on an empty response.
      const result = await signIn({
        email: 'canary-admin@example.com',
        password: 'SecurePass123!',
      })
      expect(result.user.email).toBe('canary-admin@example.com')
    }
  )

  test(
    'STATIC-INPROCESS-ISOLATION-REGRESSION: consecutive in-process boots in one worker stay isolated',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, page, createAuthenticatedUser, signIn }) => {
      await test.step('STATIC-INPROCESS-ISOLATION-001: write a record and a user', async () => {
        await startServerWithSchema(ALPHA_APP)
        await createAuthenticatedUser({
          email: 'canary-alpha@example.com',
          password: 'SecurePass123!',
          name: 'Canary Alpha',
        })
        const created = await page.request.post('/api/tables/alpha/records', {
          data: { title: 'alpha-row' },
        })
        expect(created.status()).toBe(201)
      })

      await test.step('STATIC-INPROCESS-ISOLATION-002: a second boot runs the full reset path and still serves', async () => {
        // Re-boot the SAME config. This re-runs everything the fixture resets
        // between servers — `resetDbCache`, the page and CSS cache clears, the
        // env snapshot/restore — and then proves the process is still able to
        // serve from a freshly built server.
        //
        // It deliberately re-boots the SAME config rather than a different one. A
        // re-boot inside ONE test reuses that test's database on purpose
        // (`startServerWithSchema` reuses `testInfo._testDatabaseName`), and booting a
        // DIFFERENT config over it puts the schema through a migration, which is not
        // what this canary is about.
        //
        // The real cross-config, cross-database guarantee cannot be expressed
        // inside one test at all, because a new database arrives with a new
        // TEST. `STATIC-INPROCESS-ISOLATION-002` is where that is proven.
        // Re-boot: the second in-process boot of the same app is the subject
        await startServerWithSchema(ALPHA_APP)

        await createAuthenticatedUser({
          email: 'canary-alpha-2@example.com',
          password: 'SecurePass123!',
          name: 'Canary Alpha 2',
        })

        // The first boot's row is still here — the documented in-test reuse
        // contract, and a positive control that the second server is genuinely
        // reading this test's database rather than an empty one.
        const listed = await page.request.get('/api/tables/alpha/records')
        expect(listed.status()).toBe(200)
        const body = (await listed.json()) as { records: readonly { fields: { title: string } }[] }
        expect(body.records).toHaveLength(1)
        expect(body.records[0]?.fields.title).toBe('alpha-row')

        // And the second server accepts writes, so the reset path left it fully
        // functional rather than merely reachable.
        const second = await page.request.post('/api/tables/alpha/records', {
          data: { title: 'alpha-row-2' },
        })
        expect(second.status()).toBe(201)
        const after = await page.request.get('/api/tables/alpha/records')
        const afterBody = (await after.json()) as {
          records: readonly { fields: { title: string } }[]
        }
        expect(afterBody.records).toHaveLength(2)
      })

      await test.step('STATIC-INPROCESS-ISOLATION-003: adminBootstrap creates a signable admin', async () => {
        // Re-boot with `adminBootstrap`, exercising the boot sequence — not
        // merely the listener — on a LATER boot in the same worker.
        await startServerWithSchema(ALPHA_APP, {
          adminBootstrap: {
            email: 'canary-admin@example.com',
            password: 'SecurePass123!',
            name: 'Canary Admin',
          },
        })
        // Bootstrap is a FRESH-INSTALL flow: it creates the admin only while no
        // sign-in-capable user exists. By this step the earlier steps have created
        // one, so the correct outcome is that no admin is created and the sign-in is
        // refused.
        //
        // This is NOT a vacuous negative: `STATIC-INPROCESS-ISOLATION-003`
        // above is its positive control, booting the identical config against a
        // FRESH database and signing the admin in successfully. Together the two
        // discriminate "bootstrap ran" from "bootstrap correctly skipped"; alone,
        // either would pass against a fixture that never bootstrapped anything.
        await expect(
          signIn({ email: 'canary-admin@example.com', password: 'SecurePass123!' })
        ).rejects.toThrow(/401/)
      })
    }
  )
})
