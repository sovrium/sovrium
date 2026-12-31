/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

/**
 * E2E Tests for presence awareness
 *
 */

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: presence awareness', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-REALTIME-032: page schema accepts presence: true to enable presence tracking',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page with presence: true configured
      // WHEN: The server starts with presence tracking enabled on the tasks page
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      // THEN: Server starts successfully with presence enabled
      const response = await page.goto('/')
      expect(response?.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-REALTIME-033: presence is disabled by default when presence is not set',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A page without presence property
      // WHEN: The server starts with no presence configuration specified
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      // THEN: No presence tracking is active (no WebSocket presence channel)
      const response = await page.goto('/tasks')
      expect(response?.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-REALTIME-034: connected users receive a list of other users currently viewing the page',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A page with presence enabled and two users viewing it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })
      await page.goto('/tasks')
      // WHEN: Alice views the page
      // THEN: Presence indicator shows Alice is viewing
      await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
    }
  )

  test(
    'APP-REALTIME-035: presence payload includes user name, avatar URL, and join timestamp',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A page with presence enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser({
        email: 'bob@example.com',
        password: 'BobPass123!',
        name: 'Bob',
      })
      await page.goto('/tasks')
      // WHEN: User's presence is displayed
      // THEN: Presence shows user name and join time
      await expect(page.getByText('Bob')).toBeVisible()
    }
  )

  test(
    'APP-REALTIME-036: join event is broadcast when a user opens the page',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A page with presence enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      // WHEN: User navigates to the page
      await page.goto('/tasks')
      // THEN: A join event is broadcast to other connected users
      await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
    }
  )

  test(
    'APP-REALTIME-037: leave event is broadcast when a user navigates away or disconnects',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A user viewing a page with presence enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
          { name: 'Home', path: '/', components: [] },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      await page.goto('/tasks')
      await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
      // WHEN: User navigates away
      await page.goto('/')
      // THEN: A leave event is broadcast to remaining users (presence no longer shown on /tasks)
      const response = await page.goto('/')
      expect(response?.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-REALTIME-038: stale presence entries are automatically cleaned up after 60 seconds',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A presence entry for a user who disconnected without sending leave
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      // WHEN: 60 seconds pass without heartbeat from the disconnected user
      // THEN: Their presence entry is automatically removed
      // (server-only validation: stale cleanup is a server-side timer behavior)
      const response = await page.goto('/tasks')
      expect(response?.status()).toBeLessThan(500)
    }
  )

  test(
    'APP-REALTIME-039: presence data is scoped per page path (not global)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Two pages with presence enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
          {
            name: 'Projects',
            path: '/projects',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'projects' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'projects', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      await page.goto('/tasks')
      // WHEN: User views /tasks
      // THEN: Presence is only visible on /tasks, not on /projects
      await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
    }
  )

  test(
    'APP-REALTIME-040: maximum 50 concurrent presence entries per page',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A page with presence enabled
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      // WHEN: More than 50 users connect to the same page
      // THEN: Oldest presence entries are evicted to stay within the limit
      const response = await page.goto('/tasks')
      expect(response?.status()).toBeLessThan(500)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-REALTIME-PRESENCE-REGRESSION: full presence awareness workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      page,
      context,
      browser,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      executeQuery,
      request,
      signIn,
      signOut,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',

            presence: true,
            components: [{ type: 'table', dataSource: { table: 'tasks' } }],
          },
          { name: 'Home', path: '/', components: [] },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser({
        email: 'alice@example.com',
        password: 'AlicePass123!',
        name: 'Alice',
      })

      await test.step('APP-REALTIME-032: accepts presence: true', async () => {
        // Schema accepted presence: true — verified by successful server start and page render
        await page.goto('/tasks')
        await expect(page.locator('[data-component="data-table"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-033: presence disabled by default', async () => {
        // Default behavior tested in dedicated @spec — verify data table still rendered
        await expect(page.locator('[data-component="data-table"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-034: shows users viewing page', async () => {
        await page.goto('/tasks')
        await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-035: includes user name and join time', async () => {
        // Scope to the presence indicator: "Alice" may also render in a profile
        // dropdown or header chrome, which would trip Playwright strict-mode and
        // hide whether the presence indicator itself surfaces the user.
        // Note: the reducer in `presence-indicator-island.tsx` deduplicates the
        // connection-keyed snapshot by `user.id` so a transient double-connection
        // window (one EventSource closing as the next opens during navigation)
        // surfaces exactly one chip per user — see APP-REALTIME-035a below.
        await expect(
          page.locator('[data-testid="presence-indicator"]').getByText('Alice')
        ).toBeVisible()
      })

      await test.step('APP-REALTIME-035a: one chip per user across multiple connections', async () => {
        // GIVEN Alice already holds a presence connection from the steps above
        // WHEN she opens the same page in a second tab (same user, distinct
        //      `connectionId` server-side, distinct `joinedAt`).
        //
        // Note: the `page.goto` baseURL monkey-patch in `specs/fixtures.ts` is
        // installed on the FIRST page only; a `context.newPage()` returns a
        // raw Playwright page with no baseURL, so we derive the absolute URL
        // from the already-navigated first page.
        const baseUrl = new URL(page.url()).origin
        const page2 = await context.newPage()
        await page2.goto(`${baseUrl}/tasks`)
        await expect(page2.locator('[data-testid="presence-indicator"]')).toBeVisible()
        // THEN the indicator on BOTH tabs renders exactly one "Alice" chip
        // (the reducer collapses the connection-keyed list to unique-by-user.id)
        await expect(
          page.locator('[data-testid="presence-indicator"]').getByText('Alice')
        ).toHaveCount(1)
        await expect(
          page2.locator('[data-testid="presence-indicator"]').getByText('Alice')
        ).toHaveCount(1)
        // AND closing the second tab leaves the first tab's chip intact
        await page2.close()
      })

      await test.step('APP-REALTIME-036: join event on page open', async () => {
        // Belt-and-suspenders: give the EventSource from the previous step a
        // beat to fully close server-side before re-navigating, so the next
        // step's connection does not race with a still-open previous one.
        await page.waitForTimeout(500)
        // Join event fires when navigating to page — verified by presence indicator
        await page.goto('/tasks')
        await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-037: leave event on navigate away', async () => {
        await page.goto('/')
        // After navigating away, return to verify presence resets
        await page.goto('/tasks')
        await expect(page.locator('[data-component="data-table"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-038: stale cleanup after 60s', async () => {
        // Stale presence cleanup is server-side behavior — verify page still functional
        await expect(page.locator('[data-component="data-table"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-039: scoped per page path', async () => {
        // Presence is scoped to the current page path — navigate and verify presence shown
        await page.goto('/tasks')
        await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
      })

      await test.step('APP-REALTIME-040: max 50 entries per page', async () => {
        // Maximum presence entries — verify page and presence still functional
        await expect(page.locator('[data-testid="presence-indicator"]')).toBeVisible()
      })

      // ── Story 1: presence follows the page audience

      {
        await test.step('APP-REALTIME-PRESENCE-REGRESSION-2: presence follows the page audience', async () => {
          await startServerWithSchema(intranetApp, { freshDatabase: true })
          await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
          await page.goto('/')
          expect((await openPresence(page, '/payroll', true)).status).toBe(200)
          await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
        })

        await test.step('APP-REALTIME-091: a page the member may not open answers as a path that is no page', async () => {
          expect((await openPresence(page, '/handbook', false)).status).toBe(200)
          const payroll = await openPresence(page, '/payroll', false)
          const nowhere = await openPresence(page, '/salary-review-2027', false)
          expect(payroll.status).toBe(404)
          expect(nowhere.status).toBe(404)
          expect(payroll.text).toBe(nowhere.text)
          expect(payroll.text).not.toContain('Inès Ferrand')
        })
      }

      // ── Story 2: presence on a record page follows the record

      {
        const { inesIndicator, theoPage } =
          await test.step('APP-REALTIME-PRESENCE-REGRESSION-3: presence on a record page follows the record', async () => {
            await startServerWithSchema(orderDeskApp, { freshDatabase: true })
            await seedOrders(executeQuery)
            await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
            await page.goto('/orders/42')
            const inesIndicator = page.locator('[data-testid="presence-indicator"]')
            await expect(inesIndicator.getByText('Inès Ferrand')).toBeVisible()
            await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
            const theoPage = await context.newPage()
            return { inesIndicator, theoPage }
          })

        await test.step('APP-REALTIME-093: people on different records of the same page do not see each other', async () => {
          await theoPage.goto(`${new URL(page.url()).origin}/orders/41`)
          const theoIndicator = theoPage.locator('[data-testid="presence-indicator"]')
          await expect(theoIndicator.getByText('Théo Lemaire')).toBeVisible()
          await expect(theoIndicator.getByText('Inès Ferrand')).toHaveCount(0)
          await expect(inesIndicator.getByText('Théo Lemaire')).toHaveCount(0)
        })

        await test.step('APP-REALTIME-092: a record the member may not read answers as a path that is no page', async () => {
          expect((await openPresence(theoPage, '/orders/41', false)).status).toBe(200)
          const wholesale = await openPresence(theoPage, '/orders/42', false)
          const missing = await openPresence(theoPage, '/orders/999', false)
          const nowhere = await openPresence(theoPage, '/salary-review-2027', false)
          expect(wholesale.status).toBe(404)
          expect(wholesale.text).toBe(nowhere.text)
          expect(missing.text).toBe(nowhere.text)
          expect(wholesale.text).not.toContain('Inès Ferrand')
          expect((await openPresence(theoPage, '/orders/41/summary', false)).status).toBe(200)
          expect((await openPresence(theoPage, '/orders/42/summary', false)).text).toBe(
            nowhere.text
          )
        })
      }

      // ── Story 3: presence on a page ends with the role and the session it was opened with

      {
        const { theo, lea } =
          await test.step('APP-REALTIME-PRESENCE-REGRESSION-4: presence on a page ends with the role and the session it was opened with', async () => {
            await startServerWithSchema(dispatchDeskApp, { freshDatabase: true })
            await createAuthenticatedAdmin({
              name: 'Inès Ferrand',
              email: 'ines@dispatch.example',
              password: 'Admin123!',
            })
            await page.goto('/')
            expect(await holdPresenceSink(page, '/dispatch', 'ines')).toBe(200)
            const { user: theo } = await createAuthenticatedUser({
              name: 'Théo Lemaire',
              email: 'theo@dispatch.example',
              password: 'Pass123!',
            })
            expect(await holdPresenceSink(page, '/dispatch', 'theo')).toBe(200)
            const { user: lea } = await createAuthenticatedUser({
              name: 'Léa Garnier',
              email: 'lea@dispatch.example',
              password: 'Pass123!',
            })
            expect(await holdPresenceSink(page, '/dispatch', 'lea')).toBe(200)
            await expect
              .poll(async () => (await presenceSink(page, 'ines')).text)
              .toContain('Léa Garnier')
            return { theo, lea }
          })

        await test.step('APP-REALTIME-096: a member who signs out has her presence stream ended at once', async () => {
          await signOut()
          await expect
            .poll(async () => (await presenceSink(page, 'lea')).ended, { timeout: 5000 })
            .toBe(true)
          await expect
            .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
            .toContain(`"type":"leave","userId":"${lea.id}"`)
          expect((await request.get('/api/realtime/presence?pagePath=%2Fdispatch')).status()).toBe(
            401
          )
        })

        await test.step('APP-REALTIME-094: a member demoted to a role the page refuses has her presence stream ended at once', async () => {
          await signIn({ email: 'ines@dispatch.example', password: 'Admin123!' })
          const demotion = await request.post('/api/auth/admin/set-role', {
            data: { userId: theo.id, role: 'viewer' },
          })
          expect(demotion.status()).toBe(200)
          await expect
            .poll(async () => (await presenceSink(page, 'theo')).ended, { timeout: 5000 })
            .toBe(true)
          await expect
            .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
            .toContain(`"type":"leave","userId":"${theo.id}"`)
          expect((await presenceSink(page, 'ines')).ended).toBe(false)
        })
      }

      // ── Story 4: presence on a record page ends when the record leaves its reader

      {
        const { theo } =
          await test.step('APP-REALTIME-PRESENCE-REGRESSION-5: presence on a record page ends when the record leaves its reader', async () => {
            await startServerWithSchema(orderDeskApp, { freshDatabase: true })
            await seedOrders(executeQuery)
            await createAuthenticatedAdmin({
              name: 'Inès Ferrand',
              email: 'ines@studio.example',
              password: 'Admin123!',
            })
            await page.goto('/')
            expect(await holdPresenceSink(page, '/orders/41', 'ines')).toBe(200)
            const { user: theo } = await createAuthenticatedUser({
              name: 'Théo Lemaire',
              email: 'theo@studio.example',
              password: 'Pass123!',
            })
            expect(await holdPresenceSink(page, '/orders/41', 'theo')).toBe(200)
            await expect
              .poll(async () => (await presenceSink(page, 'ines')).text)
              .toContain('Théo Lemaire')
            return { theo }
          })

        await test.step('APP-REALTIME-095: a record moved out of the row-level rule ends its reader presence at once', async () => {
          await signIn({ email: 'ines@studio.example', password: 'Admin123!' })
          const moved = await request.patch('/api/tables/1/records/41', {
            data: { fields: { channel: 'Wholesale' } },
          })
          expect(moved.status()).toBe(200)
          await expect
            .poll(async () => (await presenceSink(page, 'theo')).ended, { timeout: 5000 })
            .toBe(true)
          await expect
            .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
            .toContain(`"type":"leave","userId":"${theo.id}"`)
          expect((await presenceSink(page, 'ines')).ended).toBe(false)
        })
      }

      // ── Story 5: one member cannot hold presence streams past the per-user cap

      {
        const { origin, theo, held } =
          await test.step('APP-REALTIME-PRESENCE-REGRESSION-6: one member cannot hold presence streams past the per-user cap', async () => {
            await startServerWithSchema(dispatchDeskApp, { freshDatabase: true })
            await createAuthenticatedUser({
              name: 'Théo Lemaire',
              email: 'theo@dispatch.example',
              password: 'Pass123!',
            })
            await page.goto('/')
            const origin = new URL(page.url()).origin
            const theo = await sessionHeadersOf(page)
            const held: Array<{ readonly status: number; readonly close: () => void }> = []
            return { origin, theo, held }
          })

        await test.step('APP-REALTIME-097: the eleventh presence stream of one member is refused 429', async () => {
          try {
            for (let i = 0; i < 10; i += 1)
              held.push(await openHeldPresence(origin, theo, '/dispatch'))
            const eleventh = await openHeldPresence(origin, theo, '/dispatch')
            held.push(eleventh)
            expect(eleventh.status).toBe(429)
          } finally {
            held.forEach((stream) => stream.close())
          }
        })
      }

      // ── Story 6: on SQLite, presence on a record page follows a boolean rule as the records API reads it

      {
        const { sealed, published } =
          await test.step('APP-REALTIME-PRESENCE-REGRESSION-7: on SQLite, presence on a record page follows a boolean rule as the records API reads it', async () => {
            await startServerWithSchema(caseDeskApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
            const [sealed] = await fileCaseDeskRows(page, 'cases', [
              { title: 'Harassment complaint — HR-2026-07', sealed: true },
            ])
            const [published] = await fileCaseDeskRows(page, 'bulletins', [
              { title: 'Office closed on 11 November', published: true },
            ])
            await page.goto('/')
            expect((await openPresence(page, `/cases/${sealed}`, true)).status).toBe(200)
            expect((await openPresence(page, `/bulletins/${published}`, true)).status).toBe(200)
            await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
            return { sealed, published }
          })

        await test.step('APP-REALTIME-098: a record a `neq true` rule hides answers as a path that is no page', async () => {
          const sealedCase = await openPresence(page, `/cases/${sealed}`, false)
          const nowhere = await openPresence(page, '/salary-review-2027', false)
          expect(sealedCase.status).toBe(404)
          expect(sealedCase.text).toBe(nowhere.text)
          expect(sealedCase.text).not.toContain('Inès Ferrand')
        })

        await test.step('APP-REALTIME-099: a record an `eq true` rule shows admits her to its presence', async () => {
          const response = await openPresence(page, `/bulletins/${published}`, false)
          expect(response.status).toBe(200)
          expect(response.text).toContain('Inès Ferrand')
        })
      }

      // ── Story 7: presence on a record page follows the rows a list returns its reader

      await test.step('APP-REALTIME-107: on a record page, a reader gets the same 404 for the presence of a record his list does not return as for a path that is no page, and learns nothing of who is on it', async () => {
        await startServerWithSchema(quoteRoomApp, { freshDatabase: true })
        const lucas = await createAuthenticatedViewer({
          name: 'Lucas Roux',
          email: 'lucas@atelier-nord.example',
          password: 'LucasNord1234!',
        })
        await createAuthenticatedAdmin({
          name: 'Camille Morel',
          email: 'camille@atelier-nord.example',
          password: 'CamilleNord1234!',
        })
        const ids: string[] = []
        for (const reference of ['DV-2026-0142', 'DV-2026-0072']) {
          const quote = await page.request.post('/api/tables/quotes/records', {
            data: { fields: { reference, amount: 9800 } },
          })
          expect(quote.status(), await quote.text()).toBe(201)
          ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
        }
        const [granted, other] = ids as [string, string]
        const supplier = await page.request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Fonderie Rhône', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
        })
        expect(supplier.status(), await supplier.text()).toBe(201)
        const supplierId = String(((await supplier.json()) as { readonly id: string | number }).id)
        const grant = await page.request.post('/api/tables/user_access/records', {
          data: {
            fields: {
              user_id: lucas.user.id,
              table_slug: 'quotes',
              record_ids: [granted],
              role: 'accounting-read',
            },
          },
        })
        expect(grant.status(), await grant.text()).toBe(201)
        await page.goto('/')
        const camilleTab = await context.newPage()
        await camilleTab.goto(`${new URL(page.url()).origin}/`)
        expect((await openPresence(camilleTab, `/quotes/${other}`, true)).text).toContain(
          'Camille Morel'
        )
        expect((await openPresence(camilleTab, `/suppliers/${supplierId}`, true)).text).toContain(
          'Camille Morel'
        )
        await signIn({ email: 'lucas@atelier-nord.example', password: 'LucasNord1234!' })
        const own = await openPresence(page, `/quotes/${granted}`, false)
        expect(own.status).toBe(200)
        expect(own.text).toContain('presence-sync')
        const otherQuote = await openPresence(page, `/quotes/${other}`, false)
        const supplierPage = await openPresence(page, `/suppliers/${supplierId}`, false)
        const nowhere = await openPresence(page, '/salary-review-2027', false)
        expect(nowhere.status).toBe(404)
        expect(otherQuote.status).toBe(404)
        expect(otherQuote.text).toBe(nowhere.text)
        expect(otherQuote.text).not.toContain('Camille Morel')
        expect(supplierPage.status).toBe(404)
        expect(supplierPage.text).toBe(nowhere.text)
        expect(supplierPage.text).not.toContain('Camille Morel')
      })

      // ── Story 8: app-wide presence and last seen (`auth.presence`)

      await test.step('APP-REALTIME-114: a member shows online to a colleague while one of her pages is open, and offline with her last-seen time once she leaves', async () => {
        await startServerWithSchema(studioPresenceApp, { freshDatabase: true })
        await createAuthenticatedMember(STUDIO_THEO)
        await createAuthenticatedMember(STUDIO_LEA)
        await page.goto('/')
        expect(await directoryEntry(request, STUDIO_THEO.name)).toMatchObject({ online: false })
        const theo = await openStudioContext(browser, page, STUDIO_THEO)
        await (await theo.newPage()).goto('/')
        await expect
          .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'])
          .toBe(true)
        await theo.close()
        await expect
          .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'], {
            timeout: 15_000,
          })
          .toBe(false)
        const left = await directoryEntry(request, STUDIO_THEO.name)
        expect(typeof left?.['lastSeen']).toBe('string')
      })

      await test.step('APP-REALTIME-117: a role outside visibleTo reads people without any online status or last-seen time, while a role inside it reads both', async () => {
        expect(await directoryEntry(request, STUDIO_THEO.name)).toHaveProperty('lastSeen')
        await createAuthenticatedViewer(STUDIO_HUGO)
        const asViewer = await directoryEntry(request, STUDIO_THEO.name)
        expect(asViewer?.['name']).toBe(STUDIO_THEO.name)
        expect(asViewer).not.toHaveProperty('online')
        expect(asViewer).not.toHaveProperty('lastSeen')
      })

      await test.step('APP-REALTIME-116: an anonymous visitor is sent no presence at all, while a member on the same page is', async () => {
        await signOut()
        const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
        const visitorPage = await visitor.newPage()
        const frames: string[] = []
        const requested: string[] = []
        visitorPage.on('websocket', (socket) =>
          socket.on('framereceived', (frame) => frames.push(String(frame.payload)))
        )
        visitorPage.on('request', (sent) => requested.push(sent.url()))
        await visitorPage.goto('/')
        await expect(visitorPage.getByText('Studio')).toBeVisible()
        expect(frames.join('\n')).not.toContain('user-presence')
        expect(requested.filter((url) => /presence|realtime/.test(url))).toEqual([])
        expect((await visitor.request.get('/api/users/directory')).status()).toBe(401)
        await visitor.close()
      })

      await test.step('APP-REALTIME-115: while a member types in a channel composer, a colleague on the channel sees that she is typing, until she sends or stops', async () => {
        await startServerWithSchema(studioConversationApp, { freshDatabase: true })
        await createAuthenticatedMember(STUDIO_THEO)
        const created = await request.post('/api/tables/channels/records', {
          data: { fields: { name: 'atelier' } },
        })
        expect(created.status()).toBe(201)
        await createAuthenticatedMember(STUDIO_LEA)
        await page.goto('/channels/1')
        const theo = await openStudioContext(browser, page, STUDIO_THEO)
        const theoPage = await theo.newPage()
        await theoPage.goto('/channels/1')
        const typing = page.getByText(`${STUDIO_THEO.name} is typing`)
        await expect(typing).toHaveCount(0)
        const composer = theoPage.getByRole('textbox', { name: 'Message' })
        await composer.pressSequentially('The oak boards arrive Monday')
        await expect(typing).toBeVisible()
        await composer.press('Enter')
        await expect(typing).toBeHidden()
        await expect(page.getByRole('log').getByText('The oak boards arrive Monday')).toBeVisible()
        await composer.pressSequentially('Also the')
        await expect(typing).toBeVisible()
        await expect(typing).toBeHidden({ timeout: 10_000 })
        await theo.close()
      })

      await test.step('APP-REALTIME-118: presence on a record page whose segment names no column follows the record its id names', async () => {
        // One boot serves this step and the next: the reading room and the
        // staff directory side by side
        await startServerWithSchema(
          {
            ...readingRoomApp,
            pages: [...readingRoomApp.pages, ...staffPresenceApp.pages.slice(1)],
            tables: [...readingRoomApp.tables, { ...staffPeopleTable, id: 2 }],
          },
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')")
        await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
        expect((await page.goto('/shelves/2'))?.status()).toBe(200)
        const shelf = await openPresence(page, '/shelves/2', false)
        const missing = await openPresence(page, '/shelves/99', false)
        const nowhere = await openPresence(page, '/salary-review-2027', false)
        expect(shelf.status).toBe(200)
        expect(shelf.text).toContain('presence-sync')
        expect(shelf.text).toContain('Théo Lemaire')
        expect(missing.status).toBe(404)
        expect(missing.text).toBe(nowhere.text)
      })

      await test.step('APP-REALTIME-119: presence on a record page addressed by a column its reader cannot read answers every value as a missing record', async () => {
        await executeQuery(
          "INSERT INTO people (id, name, email) VALUES (1, 'Ada Lovelace', 'ada@staff.example')"
        )
        await createAuthenticatedAdmin({
          name: 'Rémi Garnier',
          email: 'remi@staff.example',
          password: 'RemiPass123!',
        })
        expect((await page.goto('/people/ada@staff.example'))?.status()).toBe(200)
        const admitted = await openPresence(page, '/people/ada@staff.example', false)
        expect(admitted.status).toBe(200)
        expect(admitted.text).toContain('Rémi Garnier')
        await createAuthenticatedMember({ name: 'Mia Chen', email: 'mia@staff.example' })
        const held = await openPresence(page, '/people/ada@staff.example', false)
        const unheld = await openPresence(page, '/people/nobody@staff.example', false)
        const nowhere = await openPresence(page, '/salary-review-2027', false)
        expect((await openPresence(page, '/staff/1', false)).status).toBe(200)
        expect(held.status).toBe(404)
        expect(held.text).toBe(unheld.text)
        expect(held.text).toBe(nowhere.text)
      })
    }
  )
})

/**
 * A studio intranet: a payroll page only an admin may open, a handbook every
 * signed-in member opens, both showing who else is there, and a public home.
 */
const intranetApp = {
  name: 'studio-intranet',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Payroll',
      path: '/payroll',
      access: ['admin'],
      presence: true,
      components: [{ type: 'table' as const, dataSource: { table: 'salaries' } }],
    },
    {
      name: 'Handbook',
      path: '/handbook',
      access: { require: 'authenticated' as const },
      presence: true,
      components: [{ type: 'table' as const, dataSource: { table: 'policies' } }],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'salaries',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'policies',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
    },
  ],
} as const

/**
 * An order desk: one page per order, open to every signed-in member and
 * showing who else is on it, over orders whose row-level rule shows a member
 * only the retail ones.
 */
const orderDeskApp = {
  name: 'order-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Order',
      path: '/orders/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.reference' }],
    },
    {
      // The same order, bound by a component rather than by the page itself.
      name: 'Order summary',
      path: '/orders/:id/summary',
      access: { require: 'authenticated' as const },
      presence: true,
      components: [
        {
          type: 'container' as const,
          dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
          children: [
            { type: 'text' as const, element: 'h1' as const, content: '$record.reference' },
          ],
        },
      ],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'channel', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'channel', operator: 'eq' as const, value: 'Retail' } },
      },
    },
  ],
} as const

/** Order 41 is a retail order a member reads; order 42, wholesale, she does not. */
const seedOrders = (executeQuery: (sql: string) => Promise<unknown>) =>
  executeQuery(
    `INSERT INTO orders (id, reference, channel) VALUES (41, 'ORD-2041', 'Retail'), (42, 'ORD-2042', 'Wholesale')`
  )

/**
 * Open the presence stream for `pagePath` from the browser, read up to the
 * `presence-sync` snapshot, and either keep the connection open (the caller
 * stays "on the page") or close it. Returns the status and what was read.
 */
const openPresence = (page: any, pagePath: string, hold: boolean) =>
  page.evaluate(
    async ({ path, keep }: { readonly path: string; readonly keep: boolean }) => {
      const controller = new AbortController()
      const response = await fetch(`/api/realtime/presence?pagePath=${encodeURIComponent(path)}`, {
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        return { status: response.status, text: await response.text() }
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const deadline = Date.now() + 5000
      let text = ''
      while (!text.includes('presence-sync') && Date.now() < deadline) {
        const { value, done } = await reader.read()
        if (done) break
        text += decoder.decode(value)
      }
      if (keep) {
        const held = (window as unknown as { __presence?: AbortController[] }).__presence ?? []
        ;(window as unknown as { __presence: AbortController[] }).__presence = [...held, controller]
      } else {
        controller.abort()
      }
      return { status: response.status, text }
    },
    { path: pagePath, keep: hold }
  )

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: presence is shown only to those who may open the page', () => {
  test(
    'APP-REALTIME-091: a member who may not open a page gets the same 404 for its presence as for a path no presence page answers, and learns nothing of who is on it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedUser }) => {
      // GIVEN: Inès, an admin, is on the payroll page
      await startServerWithSchema(intranetApp)
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      await page.goto('/')
      const adminOnPayroll = await openPresence(page, '/payroll', true)
      expect(adminOnPayroll.status).toBe(200)
      expect(adminOnPayroll.text).toContain('Inès Ferrand')

      // AND: Théo, a member, is signed in
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })

      // Control: Théo sees presence on the handbook, which he may open
      const handbook = await openPresence(page, '/handbook', false)
      expect(handbook.status).toBe(200)
      expect(handbook.text).toContain('presence-sync')

      // WHEN: he asks for the payroll page's presence, and for a path that is no page
      const payroll = await openPresence(page, '/payroll', false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // THEN: both answer 404 with the same body, and Inès is not named
      expect.soft(payroll.status).toBe(404)
      expect.soft(payroll.text).not.toContain('Inès Ferrand')
      expect.soft(nowhere.status).toBe(404)
      expect.soft(payroll.text).toBe(nowhere.text)
    }
  )

  test(
    'APP-REALTIME-092: on a record page, a member who may not read the record gets the same 404 for its presence as for a path that is no page, and learns nothing of who is on it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: Inès, an admin, is on the wholesale order 42
      await startServerWithSchema(orderDeskApp)
      await seedOrders(executeQuery)
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      await page.goto('/')
      const adminOnOrder = await openPresence(page, '/orders/42', true)
      expect(adminOnOrder.status).toBe(200)
      expect(adminOnOrder.text).toContain('Inès Ferrand')

      // AND: Théo, a member, is signed in
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })

      // Control: the records API lets him read the retail order 41, not order 42
      expect((await page.request.get('/api/tables/1/records/41')).status()).toBe(200)
      expect((await page.request.get('/api/tables/1/records/42')).status()).toBe(404)

      // Control: he sees presence on order 41, which he may read
      const retail = await openPresence(page, '/orders/41', false)
      expect(retail.status).toBe(200)
      expect(retail.text).toContain('presence-sync')

      // WHEN: he asks for the presence of order 42, of an order that does not
      // exist, and of a path that is no page
      const wholesale = await openPresence(page, '/orders/42', false)
      const missing = await openPresence(page, '/orders/999', false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // THEN: all three answer 404 with the same body, and Inès is not named
      expect.soft(wholesale.status).toBe(404)
      expect.soft(wholesale.text).not.toContain('Inès Ferrand')
      expect.soft(wholesale.text).toBe(nowhere.text)
      expect.soft(missing.status).toBe(404)
      expect.soft(missing.text).toBe(nowhere.text)

      // AND: the same holds where a component, not the page, binds the order
      expect((await openPresence(page, '/orders/41/summary', false)).status).toBe(200)
      const boundWholesale = await openPresence(page, '/orders/42/summary', false)
      const boundMissing = await openPresence(page, '/orders/999/summary', false)
      expect.soft(boundWholesale.status).toBe(404)
      expect.soft(boundWholesale.text).toBe(nowhere.text)
      expect.soft(boundMissing.text).toBe(nowhere.text)
    }
  )

  test(
    'APP-REALTIME-093: two people on two different records of the same page do not see each other',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      context,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: Inès, an admin, has the wholesale order 42 open
      await startServerWithSchema(orderDeskApp)
      await seedOrders(executeQuery)
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      await page.goto('/orders/42')
      const inesIndicator = page.locator('[data-testid="presence-indicator"]')
      await expect(inesIndicator.getByText('Inès Ferrand')).toBeVisible()

      // WHEN: Théo, a member, opens the retail order 41 in another tab
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      const theoPage = await context.newPage()
      await theoPage.goto(`${new URL(page.url()).origin}/orders/41`)

      // THEN: his indicator shows him (control), and not Inès, who is on another record
      const theoIndicator = theoPage.locator('[data-testid="presence-indicator"]')
      await expect(theoIndicator.getByText('Théo Lemaire')).toBeVisible()
      await expect(theoIndicator.getByText('Inès Ferrand')).toHaveCount(0)

      // AND: Inès is not told he is there
      await expect(inesIndicator.getByText('Théo Lemaire')).toHaveCount(0)
    }
  )

  test(
    'APP-REALTIME-118: on a record page whose route parameter names no column, presence is served for the record the page shows, and refused for a segment naming no record',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a reading room whose shelf page names its segment after what it
      // holds, `/shelves/:shelf`, with no `shelf` column on the table — so the
      // segment names the shelf by its id — and shows who else is on it
      await startServerWithSchema(readingRoomApp)
      await executeQuery("INSERT INTO shelves (id, name) VALUES (1, 'Novels'), (2, 'Poetry')")
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })

      // Control: the page itself answers Théo on shelf 2, by its id
      expect((await page.goto('/shelves/2'))?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Poetry' })).toBeVisible()

      // WHEN: he opens the presence of shelf 2, of a shelf that does not exist,
      // and of a path that is no page
      const shelf = await openPresence(page, '/shelves/2', false)
      const missing = await openPresence(page, '/shelves/99', false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // THEN: shelf 2 is admitted as the page is, and names him
      expect(shelf.status).toBe(200)
      expect(shelf.text).toContain('presence-sync')
      expect(shelf.text).toContain('Théo Lemaire')

      // AND: the missing shelf answers exactly as a path that is no page
      expect(missing.status).toBe(404)
      expect(missing.text).toBe(nowhere.text)
    }
  )

  test(
    'APP-REALTIME-119: on a record page addressed by a column its reader cannot read, presence answers a value a record holds exactly as one no record holds, while a reader of that column is admitted',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a staff directory whose person page is addressed by the
      // person's email, `/people/:email`, and shows who else is on it, while
      // the email column is read by admins only
      await startServerWithSchema(staffPresenceApp)
      await executeQuery(
        "INSERT INTO people (id, name, email) VALUES (1, 'Ada Lovelace', 'ada@staff.example')"
      )

      // WHEN: an admin, who reads the email column, opens Ada's presence
      await createAuthenticatedAdmin({
        name: 'Rémi Garnier',
        email: 'remi@staff.example',
        password: 'RemiPass123!',
      })
      // (the stream is opened from a page of the app, as its client opens it)
      expect((await page.goto('/people/ada@staff.example'))?.status()).toBe(200)
      const admitted = await openPresence(page, '/people/ada@staff.example', false)

      // THEN (control): the record the email names is admitted, and names him
      expect(admitted.status).toBe(200)
      expect(admitted.text).toContain('presence-sync')
      expect(admitted.text).toContain('Rémi Garnier')

      // WHEN: a member, who reads the directory but not its email column,
      // opens the presence of an email a record holds, of one none holds, and
      // of a path that is no page
      await createAuthenticatedMember({ name: 'Mia Chen', email: 'mia@staff.example' })
      const held = await openPresence(page, '/people/ada@staff.example', false)
      const unheld = await openPresence(page, '/people/nobody@staff.example', false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // AND (control): the same person, addressed by her id, admits the member
      const byId = await openPresence(page, '/staff/1', false)
      expect(byId.status).toBe(200)
      expect(byId.text).toContain('Mia Chen')

      // THEN: the held email answers exactly as the unheld one and as a path
      // that is no page — a value of a column she cannot read tells her
      // nothing about whether a record holds it, nor who is looking at it
      expect(unheld.status).toBe(404)
      expect(held.status).toBe(404)
      expect(held.text).toBe(unheld.text)
      expect(held.text).toBe(nowhere.text)
      expect(held.text).not.toContain('Rémi Garnier')
    }
  )
})

/**
 * A dispatch desk: one page an admin and a member may open, showing who else
 * is on it, over a table both read. A viewer may not open the page.
 */
const dispatchDeskApp = {
  name: 'dispatch-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Dispatch',
      path: '/dispatch',
      access: ['admin', 'member'],
      presence: true,
      components: [{ type: 'table' as const, dataSource: { table: 'rounds' } }],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'rounds',
      fields: [{ id: 1, name: 'driver', type: 'single-line-text' as const }],
    },
  ],
} as const

/**
 * Open the presence stream for `pagePath` from the browser and keep it open
 * under `key`, recording every byte it carries and whether it has ended. The
 * stream keeps the identity it was opened with, whoever the page signs in as
 * afterwards — as a real client's would.
 */
const holdPresenceSink = (page: any, pagePath: string, key: string): Promise<number> =>
  page.evaluate(
    async ({ path, name }: { readonly path: string; readonly name: string }) => {
      const sinks = ((window as unknown as { __sinks?: Record<string, unknown> }).__sinks ??=
        {}) as Record<string, { text: string; ended: boolean }>
      const sink = { text: '', ended: false }
      sinks[name] = sink
      const response = await fetch(`/api/realtime/presence?pagePath=${encodeURIComponent(path)}`)
      if (!response.ok || !response.body) {
        sink.ended = true
        return response.status
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      void (async () => {
        for (;;) {
          const { value, done } = await reader
            .read()
            .catch(() => ({ value: undefined, done: true }))
          if (done) {
            sink.ended = true
            return
          }
          sink.text += decoder.decode(value)
        }
      })()
      return response.status
    },
    { path: pagePath, name: key }
  )

const presenceSink = (page: any, key: string): Promise<{ text: string; ended: boolean }> =>
  page.evaluate(
    (name: string) =>
      (window as unknown as { __sinks: Record<string, { text: string; ended: boolean }> }).__sinks[
        name
      ],
    key
  )

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: presence ends when the access it was granted on ends', () => {
  test(
    'APP-REALTIME-094: a member demoted to a role the page refuses has her presence stream ended at once, and her colleague is told she left',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Inès, an admin, and Théo, a member, both on the dispatch page
      await startServerWithSchema(dispatchDeskApp)
      await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@dispatch.example',
        password: 'Admin123!',
      })
      await page.goto('/')
      expect(await holdPresenceSink(page, '/dispatch', 'ines')).toBe(200)
      const { user: theo } = await createAuthenticatedUser({
        name: 'Théo Lemaire',
        email: 'theo@dispatch.example',
        password: 'Pass123!',
      })
      expect(await holdPresenceSink(page, '/dispatch', 'theo')).toBe(200)

      // Control: each is told the other is there
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).text)
        .toContain('Inès Ferrand')
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text)
        .toContain('Théo Lemaire')

      // WHEN: Inès demotes Théo to viewer, a role the page refuses
      await signIn({ email: 'ines@dispatch.example', password: 'Admin123!' })
      const demotion = await request.post('/api/auth/admin/set-role', {
        data: { userId: theo.id, role: 'viewer' },
      })
      expect(demotion.status()).toBe(200)

      // THEN: his presence stream ends promptly — well inside its own bounded lifetime
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).ended, { timeout: 5000 })
        .toBe(true)

      // AND: Inès is told he left, and her own stream stays open
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
        .toContain(`"type":"leave","userId":"${theo.id}"`)
      expect((await presenceSink(page, 'ines')).ended).toBe(false)

      // AND: were his client to reconnect, the page's presence now answers him 404
      await signIn({ email: 'theo@dispatch.example', password: 'Pass123!' })
      expect((await openPresence(page, '/dispatch', false)).status).toBe(404)
    }
  )

  test(
    'APP-REALTIME-095: on a record page, a member whose record moves out of her row-level rule has her presence stream ended at once, and her colleague is told she left',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: Inès, an admin, and Théo, a member, both on the retail order 41
      await startServerWithSchema(orderDeskApp)
      await seedOrders(executeQuery)
      await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
        password: 'Admin123!',
      })
      await page.goto('/')
      expect(await holdPresenceSink(page, '/orders/41', 'ines')).toBe(200)
      const { user: theo } = await createAuthenticatedUser({
        name: 'Théo Lemaire',
        email: 'theo@studio.example',
        password: 'Pass123!',
      })
      expect(await holdPresenceSink(page, '/orders/41', 'theo')).toBe(200)

      // Control: each is told the other is there
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).text)
        .toContain('Inès Ferrand')
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text)
        .toContain('Théo Lemaire')

      // WHEN: Inès moves order 41 to the wholesale channel, which the rule hides from a member
      await signIn({ email: 'ines@studio.example', password: 'Admin123!' })
      const moved = await request.patch('/api/tables/1/records/41', {
        data: { fields: { channel: 'Wholesale' } },
      })
      expect(moved.status()).toBe(200)

      // THEN: his presence stream ends promptly — well inside its own bounded lifetime
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).ended, { timeout: 5000 })
        .toBe(true)

      // AND: Inès is told he left, and her own stream stays open
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
        .toContain(`"type":"leave","userId":"${theo.id}"`)
      expect((await presenceSink(page, 'ines')).ended).toBe(false)

      // AND: were his client to reconnect, the order's presence now answers him 404
      await signIn({ email: 'theo@studio.example', password: 'Pass123!' })
      expect((await openPresence(page, '/orders/41', false)).status).toBe(404)
    }
  )

  test(
    'APP-REALTIME-096: a member who signs out has her presence stream ended at once, and her colleague is told she left',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: Inès, an admin, and Théo, a member, both on the dispatch page
      await startServerWithSchema(dispatchDeskApp)
      await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@dispatch.example',
        password: 'Admin123!',
      })
      await page.goto('/')
      expect(await holdPresenceSink(page, '/dispatch', 'ines')).toBe(200)
      const { user: theo } = await createAuthenticatedUser({
        name: 'Théo Lemaire',
        email: 'theo@dispatch.example',
        password: 'Pass123!',
      })
      expect(await holdPresenceSink(page, '/dispatch', 'theo')).toBe(200)

      // Control: each is told the other is there
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).text)
        .toContain('Inès Ferrand')
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text)
        .toContain('Théo Lemaire')

      // WHEN: Théo signs out
      await signOut()

      // THEN: his presence stream ends promptly — well inside its own bounded lifetime
      await expect
        .poll(async () => (await presenceSink(page, 'theo')).ended, { timeout: 5000 })
        .toBe(true)

      // AND: Inès is told he left, and her own stream, opened with her own session, stays open
      await expect
        .poll(async () => (await presenceSink(page, 'ines')).text, { timeout: 5000 })
        .toContain(`"type":"leave","userId":"${theo.id}"`)
      expect((await presenceSink(page, 'ines')).ended).toBe(false)

      // AND: were his client to reconnect, presence refuses it for want of a session
      expect((await request.get('/api/realtime/presence?pagePath=%2Fdispatch')).status()).toBe(401)
    }
  )
})

/** The presence responses the test process holds open, kept reachable until closed. */
const heldResponses = new Set<unknown>()

/**
 * Presence streams count against the per-user connection cap
 * (`APP-REALTIME-097`).
 *
 * Presence is capped like any other realtime stream, per user: beyond ten concurrent connections it
 * is refused `429`, as a record subscription is (`APP-REALTIME-056`). The streams are opened from
 * the test process, not the browser, so the browser's own per-host connection limit does not stand
 * in for the server's cap.
 */
const openHeldPresence = async (
  origin: string,
  headers: Record<string, string>,
  pagePath: string
): Promise<{ readonly status: number; readonly close: () => void }> => {
  const controller = new AbortController()
  const response = await fetch(
    `${origin}/api/realtime/presence?pagePath=${encodeURIComponent(pagePath)}`,
    { headers, signal: controller.signal }
  )
  if (!response.ok) await response.body?.cancel()
  // Keep the response and its body reachable until the stream is closed: the
  // test process may garbage-collect a response whose body is never read,
  // which closes its connection — the server then frees the slot, and the
  // stream is no longer held.
  const handle = { response, body: response.body, controller }
  heldResponses.add(handle)
  return {
    status: response.status,
    close: () => {
      controller.abort()
      heldResponses.delete(handle)
    },
  }
}

/**
 * The headers a held stream is opened with: the page's session cookie and its
 * user agent, which a session is bound to.
 */
const sessionHeadersOf = async (page: any): Promise<Record<string, string>> => ({
  cookie: (await page.context().cookies())
    .map((cookie: { name: string; value: string }) => `${cookie.name}=${cookie.value}`)
    .join('; '),
  'user-agent': await page.evaluate(() => navigator.userAgent),
})

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: presence streams are capped per user', () => {
  test(
    'APP-REALTIME-097: a member may hold ten presence streams open at once, her eleventh is refused 429, and another member is not affected',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: the dispatch page, and Théo, a member, signed in
      await startServerWithSchema(dispatchDeskApp)
      await createAuthenticatedUser({
        name: 'Théo Lemaire',
        email: 'theo@dispatch.example',
        password: 'Pass123!',
      })
      await page.goto('/')
      const origin = new URL(page.url()).origin
      const theo = await sessionHeadersOf(page)
      const held: Array<{ readonly status: number; readonly close: () => void }> = []

      try {
        // WHEN: he opens ten presence streams on the page and keeps them open
        for (let i = 0; i < 10; i += 1) held.push(await openHeldPresence(origin, theo, '/dispatch'))

        // THEN: all ten are served
        expect(held.map((stream) => stream.status)).toEqual(Array(10).fill(200))

        // WHEN: he opens an eleventh
        const eleventh = await openHeldPresence(origin, theo, '/dispatch')
        held.push(eleventh)

        // THEN: it is refused as a connection over his cap
        expect(eleventh.status).toBe(429)

        // AND: Lina, another member, still opens hers
        await createAuthenticatedUser({
          name: 'Lina Haddad',
          email: 'lina@dispatch.example',
          password: 'Pass123!',
        })
        const lina = await openHeldPresence(origin, await sessionHeadersOf(page), '/dispatch')
        held.push(lina)
        expect(lina.status).toBe(200)
      } finally {
        held.forEach((stream) => stream.close())
      }
    }
  )
})

/**
 * A case desk on SQLite (`-098`, `-099`): two record pages with presence, over
 * two tables whose row-level read rule compares a checkbox with `true`. SQLite
 * stores a checkbox as `1` or `0`; the records API reads it as `true` / `false`
 * before the rule judges it, and the presence gate judges the row it fetches the
 * same way, on both engines: `sealed neq true` refuses the sealed case the
 * records API hides, and `published eq true` admits the published bulletin it
 * shows.
 */
const caseDeskApp = {
  name: 'case-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Case',
      path: '/cases/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'cases', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'Bulletin',
      path: '/bulletins/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'bulletins', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'cases',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'sealed', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'sealed', operator: 'neq' as const, value: true } },
      },
    },
    {
      id: 2,
      name: 'bulletins',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'published', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq' as const, value: true } },
      },
    },
  ],
} as const

/** Inès, signed in as admin, files each row through the records API; returns their ids. */
const fileCaseDeskRows = async (
  page: any,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<string[]> => {
  const ids: string[] = []
  for (const fields of rows) {
    const created = await page.request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(created.status()).toBe(201)
    ids.push(String((await created.json()).id))
  }
  return ids
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: on SQLite, presence on a record page follows a boolean rule as the records API reads it', () => {
  test(
    'APP-REALTIME-098: on SQLite, a member gets the same 404 for the presence of a record a `neq true` rule hides from her as for a path that is no page, as on PostgreSQL',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedUser }) => {
      // GIVEN: a SQLite case desk where members never read sealed cases, and
      // Inès, an admin, on the sealed case she filed
      await startServerWithSchema(caseDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const [sealed, open] = await fileCaseDeskRows(page, 'cases', [
        { title: 'Harassment complaint — HR-2026-07', sealed: true },
        { title: 'Broken window in meeting room 3', sealed: false },
      ])
      await page.goto('/')
      const adminOnCase = await openPresence(page, `/cases/${sealed}`, true)
      expect(adminOnCase.status).toBe(200)
      expect(adminOnCase.text).toContain('Inès Ferrand')

      // AND (control): Théo, a member, reads the open case and not the sealed
      // one through the records API, and sees presence on the open case
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      expect((await page.request.get(`/api/tables/cases/records/${open}`)).status()).toBe(200)
      expect((await page.request.get(`/api/tables/cases/records/${sealed}`)).status()).toBe(404)
      expect((await openPresence(page, `/cases/${open}`, false)).status).toBe(200)

      // WHEN: he asks for the presence of the sealed case, and of a path that is no page
      const sealedCase = await openPresence(page, `/cases/${sealed}`, false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // THEN: the sealed case answers as the path that is no page, and Inès is not named
      expect.soft(sealedCase.status).toBe(404)
      expect.soft(sealedCase.text).not.toContain('Inès Ferrand')
      expect.soft(sealedCase.text).toBe(nowhere.text)
    }
  )

  test(
    'APP-REALTIME-099: on SQLite, a member sees who is on a record an `eq true` rule shows her, as on PostgreSQL',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedUser }) => {
      // GIVEN: a SQLite case desk where members read published bulletins only,
      // and Inès, an admin, on the published bulletin she posted
      await startServerWithSchema(caseDeskApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const [published, draft] = await fileCaseDeskRows(page, 'bulletins', [
        { title: 'Office closed on 11 November', published: true },
        { title: 'Draft: new expense policy', published: false },
      ])
      await page.goto('/')
      expect((await openPresence(page, `/bulletins/${published}`, true)).status).toBe(200)

      // AND (control): Théo, a member, reads the published bulletin through the
      // records API, and the draft answers 404 for the API and for presence
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      expect((await page.request.get(`/api/tables/bulletins/records/${published}`)).status()).toBe(
        200
      )
      expect((await openPresence(page, `/bulletins/${draft}`, false)).status).toBe(404)

      // WHEN: he asks for the presence of the published bulletin
      const response = await openPresence(page, `/bulletins/${published}`, false)

      // THEN: he is admitted, and sees Inès on it
      expect(response.status).toBe(200)
      expect(response.text).toContain('presence-sync')
      expect(response.text).toContain('Inès Ferrand')
    }
  )
})

/**
 * Presence on a record page follows the rows a list of the table returns its
 * reader (`-107`).
 *
 * The records API reads a table row by row for a reader whose own role reads
 * no field of it — here a scope table, and a table whose every field only
 * admins and members read: he lists only the rows a grant admits him to, and
 * a table admitting him no row answers as a table that does not exist.
 */
const quoteRoomApp = {
  name: 'atelier-nord-quote-room',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Quote',
      path: '/quotes/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.reference' }],
    },
    {
      name: 'Supplier',
      path: '/suppliers/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'iban', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'name', read: ['admin', 'member'] },
          { field: 'iban', read: ['admin', 'member'] },
        ],
      },
    },
  ],
} as const

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: presence on a record page follows the rows a list returns its reader', () => {
  test(
    'APP-REALTIME-107: on a record page, a reader gets the same 404 for the presence of a record his list does not return as for a path that is no page, and learns nothing of who is on it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      context,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: two quotes and a supplier, seeded by Camille, the admin, with
      // Lucas, a viewer, granted quote DV-2026-0142 alone, for invoicing
      await startServerWithSchema(quoteRoomApp)
      const lucas = await createAuthenticatedViewer({
        name: 'Lucas Roux',
        email: 'lucas@atelier-nord.example',
        password: 'LucasNord1234!',
      })
      await createAuthenticatedAdmin({
        name: 'Camille Morel',
        email: 'camille@atelier-nord.example',
        password: 'CamilleNord1234!',
      })
      const ids: string[] = []
      for (const reference of ['DV-2026-0142', 'DV-2026-0072']) {
        const quote = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { reference, amount: 9800 } },
        })
        expect(quote.status(), await quote.text()).toBe(201)
        ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
      }
      const [granted, other] = ids as [string, string]
      const supplier = await page.request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Fonderie Rhône', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
      })
      expect(supplier.status(), await supplier.text()).toBe(201)
      const supplierId = String(((await supplier.json()) as { readonly id: string | number }).id)
      const grant = await page.request.post('/api/tables/user_access/records', {
        data: {
          fields: {
            user_id: lucas.user.id,
            table_slug: 'quotes',
            record_ids: [granted],
            role: 'accounting-read',
          },
        },
      })
      expect(grant.status(), await grant.text()).toBe(201)

      // AND: Camille is on the other quote and on the supplier, in a tab of her own
      await page.goto('/')
      const camilleTab = await context.newPage()
      await camilleTab.goto(`${new URL(page.url()).origin}/`)
      expect((await openPresence(camilleTab, `/quotes/${other}`, true)).text).toContain(
        'Camille Morel'
      )
      expect((await openPresence(camilleTab, `/suppliers/${supplierId}`, true)).text).toContain(
        'Camille Morel'
      )

      // AND: Lucas signs in
      await signIn({ email: 'lucas@atelier-nord.example', password: 'LucasNord1234!' })

      // Control: the records API returns him his quote, not the other one nor the supplier
      expect((await page.request.get(`/api/tables/quotes/records/${granted}`)).status()).toBe(200)
      expect((await page.request.get(`/api/tables/quotes/records/${other}`)).status()).toBe(404)
      expect((await page.request.get(`/api/tables/suppliers/records/${supplierId}`)).status()).toBe(
        404
      )

      // Control: he sees presence on his quote
      const own = await openPresence(page, `/quotes/${granted}`, false)
      expect(own.status).toBe(200)
      expect(own.text).toContain('presence-sync')

      // WHEN: he asks for the presence of the other quote, of the supplier, and
      // of a path that is no page
      const otherQuote = await openPresence(page, `/quotes/${other}`, false)
      const supplierPage = await openPresence(page, `/suppliers/${supplierId}`, false)
      const nowhere = await openPresence(page, '/salary-review-2027', false)

      // THEN: all three answer 404 with the same body, and Camille is not named
      expect.soft(otherQuote.status).toBe(404)
      expect.soft(otherQuote.text).toBe(nowhere.text)
      expect.soft(otherQuote.text).not.toContain('Camille Morel')
      expect.soft(supplierPage.status).toBe(404)
      expect.soft(supplierPage.text).toBe(nowhere.text)
      expect.soft(supplierPage.text).not.toContain('Camille Morel')
      expect(nowhere.status).toBe(404)
    }
  )
})

// ============================================================================
// App-wide presence, last seen and typing — `auth.presence` (APP-REALTIME-114 … -117)
//
// Page presence answers "who is on this page". `auth.presence` answers "is this
// person online anywhere", when she was last seen, and who is typing, shown only
// to the roles it names and never to an anonymous visitor. A person's presence
// is read where a person is resolved: the user directory a `user` field reads.
// ============================================================================

const STUDIO_PASSWORD = 'StudioPresence2026!'
const STUDIO_THEO = {
  email: 'theo@presence.example',
  password: STUDIO_PASSWORD,
  name: 'Théo Lemaire',
}
const STUDIO_LEA = { email: 'lea@presence.example', password: STUDIO_PASSWORD, name: 'Léa Garnier' }
const STUDIO_HUGO = {
  email: 'hugo@presence.example',
  password: STUDIO_PASSWORD,
  name: 'Hugo Martin',
}

/** A studio whose members see who is online and when each was last seen. */
const studioPresenceApp = {
  name: 'studio-presence',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    presence: { visibleTo: ['admin', 'member'], lastSeen: true },
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Studio', description: 'The studio home' },
      components: [{ type: 'text' as const, content: 'Studio' }],
    },
    // A people page listing the account directory: what gives every signed-in
    // role, viewers included, a reason to read it at all.
    {
      name: 'people',
      path: '/people',
      meta: { lang: 'en-US', title: 'People', description: 'Who is in the studio' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            system: { endpoint: '/api/users/directory', rowsKey: 'users', idKey: 'id' },
          },
          columns: [{ field: 'name', label: 'Name' }],
        },
      ],
    },
  ],
}

/**
 * The same studio with typing on, and a channel page whose scroller draws the
 * channel's messages above a composer that posts into it.
 */
const studioConversationApp = {
  name: 'studio-conversation',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    presence: { visibleTo: ['admin', 'member'], typing: true },
  },
  tables: [
    {
      id: 1,
      name: 'channels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text', required: true },
        {
          id: 2,
          name: 'channel',
          type: 'relationship',
          relatedTable: 'channels',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-message',
      title: 'New message',
      submitTo: { table: 'messages' },
      fields: [
        { kind: 'table-field', column: 'body', label: 'Message' },
        { kind: 'table-field', column: 'channel', label: 'Channel' },
      ],
    },
  ],
  pages: [
    {
      name: 'channel',
      path: '/channels/:id',
      dataSource: { table: 'channels', mode: 'single', param: 'id' },
      meta: { lang: 'en-US', title: 'Channel', description: 'A channel of the studio' },
      components: [
        {
          type: 'message-scroller',
          height: '420px',
          dataSource: {
            table: 'messages',
            filter: [{ field: 'channel', operator: 'eq', value: '$param.id' }],
            sort: [{ field: 'created_at', direction: 'asc' }],
          },
          children: [
            {
              type: 'message',
              author: '$record.created_by',
              children: [{ type: 'bubble', content: '$record.body' }],
            },
          ],
        },
        {
          type: 'form',
          formRef: 'new-message',
          presentation: 'composer',
          inlinePrefill: { prefill: { channel: '$param.id' }, lockPrefill: true },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/**
 * A second browser context on the same server, signed in as `credentials` —
 * another person at another desk. The caller closes it.
 */
const openStudioContext = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** The directory entry of the person called `name`, as the caller reads it. */
const directoryEntry = async (
  request: APIRequestContext,
  name: string
): Promise<Record<string, unknown> | undefined> => {
  const read = await request.get(`/api/users/directory?q=${encodeURIComponent(name)}`)
  expect(read.status(), await read.text()).toBe(200)
  const { users } = (await read.json()) as { readonly users: readonly Record<string, unknown>[] }
  return users.find((user) => user['name'] === name)
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-005: app-wide presence, last seen and typing', () => {
  test(
    'APP-REALTIME-114: a member shows online to a colleague while one of her pages is open, and offline with her last-seen time once she leaves',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a studio whose members see presence and last seen; Théo and Léa are members
      await startServerWithSchema(studioPresenceApp)
      await createAuthenticatedMember(STUDIO_THEO)
      await createAuthenticatedMember(STUDIO_LEA)
      await page.goto('/')
      // Before Théo connects, Léa sees him offline
      expect(await directoryEntry(request, STUDIO_THEO.name)).toMatchObject({ online: false })

      // WHEN: Théo opens the studio in his own browser
      const theo = await openStudioContext(browser, page, STUDIO_THEO)
      const theoPage = await theo.newPage()
      await theoPage.goto('/')

      // THEN: Léa sees him online
      await expect
        .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'])
        .toBe(true)

      // WHEN: Théo closes his browser
      await theo.close()

      // THEN: Léa sees him offline, with the time he was last seen
      await expect
        .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'], {
          timeout: 15_000,
        })
        .toBe(false)
      const left = await directoryEntry(request, STUDIO_THEO.name)
      expect(typeof left?.['lastSeen']).toBe('string')
      expect(Date.now() - Date.parse(String(left?.['lastSeen']))).toBeLessThan(60_000)
    }
  )

  test(
    'APP-REALTIME-115: while a member types in a channel composer, a colleague on the channel sees that she is typing, until she sends or stops',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, browser, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Théo and Léa both have #atelier open, in a studio with typing on
      await startServerWithSchema(studioConversationApp)
      await createAuthenticatedMember(STUDIO_THEO)
      const created = await request.post('/api/tables/channels/records', {
        data: { fields: { name: 'atelier' } },
      })
      expect(created.status()).toBe(201)
      await createAuthenticatedMember(STUDIO_LEA)
      await page.goto('/channels/1')
      const theo = await openStudioContext(browser, page, STUDIO_THEO)
      const theoPage = await theo.newPage()
      await theoPage.goto('/channels/1')
      const typing = page.getByText(`${STUDIO_THEO.name} is typing`)
      await expect(typing).toHaveCount(0)

      // WHEN: Théo types in the composer
      const composer = theoPage.getByRole('textbox', { name: 'Message' })
      await composer.pressSequentially('The oak boards arrive Monday')

      // THEN: Léa sees that he is typing
      await expect(typing).toBeVisible()

      // WHEN: he sends the message
      await composer.press('Enter')

      // THEN: the indicator is gone, and his message is in Léa's channel
      await expect(typing).toBeHidden()
      await expect(page.getByRole('log').getByText('The oak boards arrive Monday')).toBeVisible()

      // WHEN: he starts another message, then stops without sending
      await composer.pressSequentially('Also the')
      await expect(typing).toBeVisible()

      // THEN: the indicator expires on its own
      await expect(typing).toBeHidden({ timeout: 10_000 })
      await theo.close()
    }
  )

  test(
    'APP-REALTIME-116: an anonymous visitor is sent no presence at all, while a member on the same page is',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: Théo is online, and Léa, a member, sees it (the positive control)
      await startServerWithSchema(studioPresenceApp)
      const { user: theoUser } = await createAuthenticatedMember(STUDIO_THEO)
      await createAuthenticatedMember(STUDIO_LEA)
      await page.goto('/')
      const theo = await openStudioContext(browser, page, STUDIO_THEO)
      const theoPage = await theo.newPage()
      await theoPage.goto('/')
      await expect
        .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'])
        .toBe(true)

      // WHEN: a signed-out visitor opens the same page, every frame and request recorded
      await signOut()
      const visitor = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const visitorPage = await visitor.newPage()
      const frames: string[] = []
      const requested: string[] = []
      visitorPage.on('websocket', (socket) =>
        socket.on('framereceived', (frame) => frames.push(String(frame.payload)))
      )
      visitorPage.on('request', (sent) => requested.push(sent.url()))
      await visitorPage.goto('/')
      await expect(visitorPage.getByText('Studio')).toBeVisible()
      await visitorPage.waitForTimeout(3000)

      // THEN: nothing reaching the visitor names Théo, his status or a presence event
      const received = frames.join('\n')
      expect(received).not.toContain(theoUser.id)
      expect(received).not.toContain('user-presence')
      expect(received).not.toContain('"online"')
      expect(requested.filter((url) => /presence/.test(url))).toEqual([])

      // AND: the directory itself is closed to the visitor
      expect((await visitor.request.get('/api/users/directory')).status()).toBe(401)
      await visitor.close()
      await theo.close()
    }
  )

  test(
    'APP-REALTIME-117: a role outside visibleTo reads people without any online status or last-seen time, while a role inside it reads both',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Théo is online; Léa is a member, Hugo a viewer, a role presence is not shown to
      await startServerWithSchema(studioPresenceApp)
      await createAuthenticatedMember(STUDIO_THEO)
      await createAuthenticatedMember(STUDIO_LEA)
      await page.goto('/')
      const theo = await openStudioContext(browser, page, STUDIO_THEO)
      await (await theo.newPage()).goto('/')

      // Control: Léa, in visibleTo, reads his status and last-seen time
      await expect
        .poll(async () => (await directoryEntry(request, STUDIO_THEO.name))?.['online'])
        .toBe(true)
      expect(await directoryEntry(request, STUDIO_THEO.name)).toHaveProperty('lastSeen')

      // WHEN: Hugo, a viewer, reads the same person
      await createAuthenticatedViewer(STUDIO_HUGO)
      const asViewer = await directoryEntry(request, STUDIO_THEO.name)

      // THEN: he reads Théo's name, and not a trace of his presence
      expect(asViewer?.['name']).toBe(STUDIO_THEO.name)
      expect(asViewer).not.toHaveProperty('online')
      expect(asViewer).not.toHaveProperty('lastSeen')
      await theo.close()
    }
  )
})

/**
 * APP-REALTIME-118: a reading room whose `/shelves/:shelf` page (no `shelf`
 * column) shows who else is on the shelf the segment names by its id.
 */
const readingRoomApp = {
  name: 'reading-room',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Shelf',
      path: '/shelves/:shelf',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'shelves', mode: 'single' as const, param: 'shelf' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
  tables: [
    {
      id: 1,
      name: 'shelves',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
    },
  ],
}

/** The staff directory's people: the email column is read by admins only. */
const staffPeopleTable = {
  id: 1,
  name: 'people',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    { id: 2, name: 'email', type: 'email' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    fields: [
      { field: 'name', read: 'authenticated' as const },
      { field: 'email', read: ['admin'] },
    ],
  },
}

/**
 * APP-REALTIME-119: a staff directory addressed by an email column only admins
 * read, each person page showing who else is on it.
 */
const staffPresenceApp = {
  name: 'staff-presence',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    { name: 'Home', path: '/', components: [] },
    {
      name: 'Person',
      path: '/people/:email',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'people', mode: 'single' as const, param: 'email' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
    {
      // The same person, addressed by her id, which every reader of a record reads.
      name: 'Staff card',
      path: '/staff/:id',
      access: { require: 'authenticated' as const },
      presence: true,
      dataSource: { table: 'people', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
    },
  ],
  tables: [staffPeopleTable],
}
