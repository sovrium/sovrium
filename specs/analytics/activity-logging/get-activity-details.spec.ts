/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for Get Activity Log Details
 *
 * Source: specs/api/activity/{activityId}/get.spec.ts
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (7 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-002: GET /api/activity/:activityId - Get Activity Log Details', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-ACTIVITY-DETAILS-001: should return 200 with activity details',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with a specific activity log
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      const activityResult = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (gen_random_uuid()::text, '1', '${user.id}', 'create', 'tasks', '1', '{"title": "Task 1", "priority": 5}', NOW())
        RETURNING id
      `)
      const activityId = activityResult.id

      // WHEN: User requests specific activity details
      const response = await page.request.get(`/api/activity/${activityId}`)

      // THEN: Returns 200 with complete activity details
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('id', activityId)
      expect(data).toHaveProperty('userId', user.id)
      expect(data).toHaveProperty('action', 'create')
      expect(data).toHaveProperty('tableName', 'tasks')
      expect(data).toHaveProperty('recordId', '1')
      expect(data).toHaveProperty('changes')
      expect(data.changes).toEqual({ title: 'Task 1', priority: 5 })
      expect(data).toHaveProperty('createdAt')
    }
  )

  test(
    'API-ACTIVITY-DETAILS-002: should return 401 when user is not authenticated',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application with auth enabled but user not signed in
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Unauthenticated user requests activity details
      const response = await page.request.get('/api/activity/123')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-DETAILS-003: should return 404 when activity does not exist',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user and no activity at this UUID
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests non-existent activity
      const response = await page.request.get('/api/activity/00000000-0000-4000-8000-000000000000')

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-DETAILS-004: should include user metadata in activity details',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with activity log and user information
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser({ name: 'Bob Smith' })

      const activityResult = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (gen_random_uuid()::text, '1', '${user.id}', 'update', 'tasks', '1', '{"title": {"old": "Old", "new": "New"}}', NOW())
        RETURNING id
      `)
      const activityId = activityResult.id

      // WHEN: User requests activity details
      const response = await page.request.get(`/api/activity/${activityId}`)

      // THEN: Activity includes user metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user.name).toBe('Bob Smith')
      expect(data.user.email).toBe(user.email)
    }
  )

  test(
    'API-ACTIVITY-DETAILS-005: should return activity with null changes for delete action',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Application with delete activity log
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      const { user } = await createAuthenticatedUser()

      const activityResult = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (gen_random_uuid()::text, '1', '${user.id}', 'delete', 'tasks', '1', NULL, NOW())
        RETURNING id
      `)
      const activityId = activityResult.id

      // WHEN: User requests delete activity details
      const response = await page.request.get(`/api/activity/${activityId}`)

      // THEN: Returns activity with null changes
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.action).toBe('delete')
      expect(data.changes).toBeNull()
    }
  )

  test(
    'API-ACTIVITY-DETAILS-006: should return 400 when activityId is invalid format',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Application with authenticated user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      await createAuthenticatedUser()

      // WHEN: User requests activity with invalid ID format
      const response = await page.request.get('/api/activity/invalid-id')

      // THEN: Returns 400 Bad Request
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data).toHaveProperty('success')
      expect(data).toHaveProperty('message')
      expect(data).toHaveProperty('code')
    }
  )

  test(
    'API-ACTIVITY-DETAILS-007: should return 401 Unauthorized when auth is not configured',
    { tag: ['@spec', '@domain:activity'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Application WITHOUT auth configured
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        // NOTE: No auth field - activity endpoints still require authentication
      })

      // WHEN: Unauthenticated user requests activity details
      const response = await page.request.get('/api/activity/123')

      // THEN: Returns 401 Unauthorized (activity APIs always require auth)
      expect(response.status()).toBe(401)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-ACTIVITY-DETAILS-REGRESSION: user can retrieve specific activity with full metadata',
    { tag: ['@regression', '@domain:activity'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signIn,
    }) => {
      test.setTimeout(60_000)

      // Setup: Start server with activity logging
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
          },
        ],
      })

      // --- Step 002: 401 Unauthorized (BEFORE authentication) ---
      await test.step('API-ACTIVITY-DETAILS-002: Return 401 when not authenticated', async () => {
        const response = await request.get('/api/activity/123')
        expect(response.status()).toBe(401)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Authenticate ---
      const { user } = await createAuthenticatedUser({ name: 'Charlie Davis' })
      const userId = user.id

      // --- Insert activity logs for testing ---
      const updateResult = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (
          gen_random_uuid()::text,
          '1',
          '${userId}',
          'update',
          'tasks',
          '42',
          '{"status": {"old": "pending", "new": "completed"}, "updatedAt": "2025-12-16T10:00:00Z"}',
          NOW()
        )
        RETURNING id
      `)
      const updateActivityId = updateResult.id

      const deleteResult = await executeQuery(`
        INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
        VALUES (gen_random_uuid()::text, '1', '${userId}', 'delete', 'tasks', '99', NULL, NOW())
        RETURNING id
      `)
      const deleteActivityId = deleteResult.id

      // --- Step 001: Get activity details ---
      await test.step('API-ACTIVITY-DETAILS-001: Return 200 with activity details', async () => {
        const response = await request.get(`/api/activity/${updateActivityId}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('id', updateActivityId)
        expect(data).toHaveProperty('userId', userId)
        expect(data).toHaveProperty('action', 'update')
        expect(data).toHaveProperty('tableName', 'tasks')
        expect(data).toHaveProperty('recordId', '42')
        expect(data).toHaveProperty('changes')
        expect(data.changes.status.old).toBe('pending')
        expect(data.changes.status.new).toBe('completed')
        expect(data).toHaveProperty('createdAt')
      })

      // --- Step 004: User metadata ---
      await test.step('API-ACTIVITY-DETAILS-004: Include user metadata in activity details', async () => {
        const response = await request.get(`/api/activity/${updateActivityId}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data).toHaveProperty('user')
        expect(data.user.name).toBe('Charlie Davis')
        expect(data.user.id).toBe(userId)
      })

      // --- Step 005: Delete action with null changes ---
      await test.step('API-ACTIVITY-DETAILS-005: Return activity with null changes for delete action', async () => {
        const response = await request.get(`/api/activity/${deleteActivityId}`)
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.action).toBe('delete')
        expect(data.changes).toBeNull()
      })

      // --- Step 003: 404 for non-existent activity ---
      await test.step('API-ACTIVITY-DETAILS-003: Return 404 when activity does not exist', async () => {
        const response = await request.get('/api/activity/00000000-0000-4000-8000-000000000000')
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Step 006: Invalid ID format ---
      await test.step('API-ACTIVITY-DETAILS-006: Return 400 when activityId is invalid format', async () => {
        const response = await request.get('/api/activity/invalid-id')
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
      })

      // --- Step 007 skipped: requires different schema (no auth configured) ---
      // LAST: this step RE-BOOTS with no auth block at all, which ends the
      // session every step above depends on.
      await test.step('API-ACTIVITY-DETAILS-007: Return 401 when auth is not configured', async () => {
        // `tasks` is re-declared with the SAME id and the SAME three fields: this
        // test has ONE database across re-boots, and dropping `status` here would
        // be a destructive migration that schema-init refuses to boot.
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text', required: true },
                { id: 3, name: 'status', type: 'single-line-text' },
              ],
              primaryKey: { type: 'composite', fields: ['id'] },
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          // No auth field -- activity endpoints still require authentication.
        })

        const response = await request.get('/api/activity/123')
        expect(response.status()).toBe(401)

        // Control that the app is actually up on this boot, so the 401 above is
        // the endpoint refusing rather than the server being gone.
        expect((await request.get('/api/health')).status()).toBe(200)
      })

      // ── Story: API-ACTIVITY-DETAILS-REGRESSION-2 ──
      {
        const { idOf } =
          await test.step('API-ACTIVITY-DETAILS-REGRESSION-2: one activity entry is gated and masked as the records API would', async () => {
            await startServerWithSchema(backOfficeApp, { freshDatabase: true })
            const { user: admin } = await createAuthenticatedAdmin({
              name: 'Inès Ferrand',
              email: 'ines@studio.example',
            })
            await seedBackOfficeActivity(executeQuery, admin)
            const all = (await (await page.request.get('/api/activity')).json()).activities
            const idOf = (key: string) =>
              all.find((a: any) => `${a.tableName}/${a.recordId}` === key).id as string
            return { idOf }
          })

        await test.step('API-ACTIVITY-DETAILS-009: a member reads a project entry without its budget or the actor email', async () => {
          await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
          const response = await page.request.get(`/api/activity/${idOf('projects/1')}`)
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.changes.after).toEqual({ name: 'Harbour museum' })
          expect(body.user.name).toBe('Inès Ferrand')
          expect(JSON.stringify(body)).not.toContain('ines@studio.example')
        })

        await test.step('API-ACTIVITY-DETAILS-008: a viewer gets the missing-entry 404 for an entry she may not read', async () => {
          await createAuthenticatedViewer({ name: 'Rania Haddad', email: 'rania@studio.example' })
          const missing = await page.request.get(
            '/api/activity/7d3c1a52-4b8e-4f0a-9c61-2e5f8b9d0a14'
          )
          expect(missing.status()).toBe(404)
          const missingBody = await missing.json()
          for (const key of ['salaries/1', 'articles/2']) {
            const response = await page.request.get(`/api/activity/${idOf(key)}`)
            expect(response.status()).toBe(404)
            expect(await response.json()).toEqual(missingBody)
          }
        })
      }

      // ── Story: API-ACTIVITY-DETAILS-REGRESSION-3 ──
      {
        const { pinnedId, entryId } =
          await test.step('API-ACTIVITY-DETAILS-REGRESSION-3: on SQLite, a member opens the activity entry of a pinned notice she reads', async () => {
            await startServerWithSchema(pinnedNoticesApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
            const created = await page.request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Office closed on Friday', pinned: true } },
            })
            const pinnedId = String((await created.json()).id)
            const entries = (await (await page.request.get('/api/activity')).json()).activities
            const entryId = entries.find((a: any) => a.recordId === pinnedId).id as string
            return { pinnedId, entryId }
          })

        await test.step('API-ACTIVITY-DETAILS-010: on SQLite, a member opens the activity entry of a row a boolean row-level rule admits, as the records API opens the row', async () => {
          await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
          expect((await page.request.get(`/api/tables/notices/records/${pinnedId}`)).status()).toBe(
            200
          )
          const response = await page.request.get(`/api/activity/${entryId}`)
          expect(response.status()).toBe(200)
        })
      }

      // ── Story: API-ACTIVITY-DETAILS-REGRESSION-4 ──
      {
        await test.step('API-ACTIVITY-DETAILS-REGRESSION-4: one activity entry opens for exactly the rows the records list admits its reader', async () => {
          await openQuoteEntries({
            // The boot reports its per-request query count, for API-ACTIVITY-DETAILS-013.
            startServerWithSchema: (app, options) =>
              freshOnFirstBoot(startServerWithSchema)(app, {
                ...options,
                env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
              }),
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          })
        })

        await test.step('API-ACTIVITY-DETAILS-011: a reader the records list admits to no row of a table gets, for an entry of a row of it, the same 404 as for an entry that does not exist', async () => {
          await expectNoRowReaderEntriesRefused({ page, signIn })
        })

        await test.step('API-ACTIVITY-DETAILS-012: a reader the records list admits only to the rows a grant opens opens the entry of a granted row, and gets the 404 of an entry that does not exist for the entry of any other row', async () => {
          await expectGrantedRowReaderEntriesOnly({ page, signIn })
        })

        await test.step('API-ACTIVITY-DETAILS-013: opening one activity entry reads the reader row grants once, shared by the admission check and the projection of the entry changes', async () => {
          await expectGrantsReadOnce({ page, signIn })
        })
      }
    }
  )
})

/**
 * A studio's back office: a payroll register only an admin reads, a project
 * list every signed-in user reads but whose `budget` only an admin reads, and
 * a newsroom whose drafts stay hidden from everyone but an admin.
 */
const backOfficeApp = {
  name: 'studio-back-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'salaries',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'budget', type: 'integer' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        fields: [{ field: 'budget', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'articles',
      fields: [
        { id: 1, name: 'headline', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'Published' } },
      },
    },
  ],
} as const

/**
 * The admin creates one row in each table and the log records it. Returns the
 * admin's id and email so a test can look for them in what another reader gets.
 */
const seedBackOfficeActivity = async (
  executeQuery: (sql: string) => Promise<any>,
  admin: { readonly id: string }
) => {
  await executeQuery(
    `INSERT INTO salaries (id, employee, amount) VALUES (1, 'Lucie Martin', 92500)`
  )
  await executeQuery(`INSERT INTO projects (id, name, budget) VALUES (1, 'Harbour museum', 480000)`)
  await executeQuery(
    `INSERT INTO articles (id, headline, status) VALUES (1, 'Opening night', 'Published'), (2, 'Layoffs memo', 'Draft')`
  )
  await executeQuery(`
    INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at)
    VALUES
      (gen_random_uuid()::text, '1', '${admin.id}', 'create', 'salaries', '1', '{"after": {"employee": "Lucie Martin", "amount": 92500}}', NOW() - INTERVAL '4 minutes'),
      (gen_random_uuid()::text, '2', '${admin.id}', 'create', 'projects', '1', '{"after": {"name": "Harbour museum", "budget": 480000}}', NOW() - INTERVAL '3 minutes'),
      (gen_random_uuid()::text, '3', '${admin.id}', 'create', 'articles', '1', '{"after": {"headline": "Opening night", "status": "Published"}}', NOW() - INTERVAL '2 minutes'),
      (gen_random_uuid()::text, '3', '${admin.id}', 'create', 'articles', '2', '{"after": {"headline": "Layoffs memo", "status": "Draft"}}', NOW() - INTERVAL '1 minutes')
  `)
}

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-002: one activity entry shows a reader only what the records API would show her', () => {
  test(
    'API-ACTIVITY-DETAILS-008: a member or a viewer gets the same 404 for an entry of a table or row she may not read as for an entry that does not exist',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      executeQuery,
    }) => {
      // GIVEN: the admin's four creations are in the log
      await startServerWithSchema(backOfficeApp)
      const { user: admin } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await seedBackOfficeActivity(executeQuery, admin)
      const all = (await (await page.request.get('/api/activity')).json()).activities
      const idOf = (key: string) =>
        all.find((a: any) => `${a.tableName}/${a.recordId}` === key).id as string
      const missingId = '7d3c1a52-4b8e-4f0a-9c61-2e5f8b9d0a14'

      for (const signIn of [
        () => createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' }),
        () => createAuthenticatedViewer({ name: 'Rania Haddad', email: 'rania@studio.example' }),
      ]) {
        await signIn()

        // Control: an entry that does not exist is a 404
        const missing = await page.request.get(`/api/activity/${missingId}`)
        expect(missing.status()).toBe(404)
        const missingBody = await missing.json()

        // WHEN: she opens the payroll entry and the draft article's entry
        for (const key of ['salaries/1', 'articles/2']) {
          const response = await page.request.get(`/api/activity/${idOf(key)}`)

          // THEN: each answers exactly as the missing entry does
          expect.soft(response.status()).toBe(404)
          expect.soft(await response.json()).toEqual(missingBody)
        }
      }
    }
  )

  test(
    'API-ACTIVITY-DETAILS-009: an entry a member may read shows its before and after values without the fields she may not read, and without the email of another actor',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: the admin's creation of the harbour museum project is in the log
      await startServerWithSchema(backOfficeApp)
      const { user: admin } = await createAuthenticatedAdmin({
        name: 'Inès Ferrand',
        email: 'ines@studio.example',
      })
      await seedBackOfficeActivity(executeQuery, admin)
      const all = (await (await page.request.get('/api/activity')).json()).activities
      const projectEntryId = all.find((a: any) => a.tableName === 'projects').id as string

      // Control: the admin reads the budget in the entry
      const adminView = await page.request.get(`/api/activity/${projectEntryId}`)
      expect(adminView.status()).toBe(200)
      expect((await adminView.json()).changes.after.budget).toBe(480_000)

      // WHEN: Théo, a member, opens the same entry
      await createAuthenticatedUser({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      const response = await page.request.get(`/api/activity/${projectEntryId}`)

      // THEN: he reads the project's name, not its budget
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect.soft(body.changes.after).toEqual({ name: 'Harbour museum' })

      // AND: the actor is named, but her email is not his to read
      expect.soft(body.user.name).toBe('Inès Ferrand')
      expect.soft(body.user.email).toBeUndefined()
      expect.soft(JSON.stringify(body)).not.toContain('ines@studio.example')
    }
  )
})

/**
 * A boolean row-level rule on SQLite (`API-ACTIVITY-DETAILS-010`): a member
 * reads only the pinned notices (`pinned eq true`), which SQLite stores as `1`.
 * The records API opens the pinned notice; its activity entry must open too.
 */
const pinnedNoticesApp = {
  name: 'pinned-notice-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'pinned', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'pinned', operator: 'eq' as const, value: true } },
      },
    },
  ],
} as const

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-002: a boolean row-level rule opens the same entries as the records API', () => {
  test(
    'API-ACTIVITY-DETAILS-010: on SQLite, a member opens the activity entry of a row a boolean row-level rule admits, as the records API opens the row',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a SQLite notice board where Inès, an admin, posts a pinned notice
      await startServerWithSchema(pinnedNoticesApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin({ name: 'Inès Ferrand', email: 'ines@studio.example' })
      const created = await page.request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Office closed on Friday', pinned: true } },
      })
      expect(created.status()).toBe(201)
      const pinnedId = String((await created.json()).id)
      // AND: she adds Monday to it, which leaves the entry Théo will open
      const renamed = await page.request.patch(`/api/tables/notices/records/${pinnedId}`, {
        data: { fields: { title: 'Office closed on Friday and Monday' } },
      })
      expect(renamed.status()).toBe(200)
      const entries = (await (await page.request.get('/api/activity')).json()).activities
      const entryId = entries.find((a: any) => a.recordId === pinnedId && a.action === 'update')
        .id as string

      // AND (control): Théo, a member, opens the pinned notice through the records API
      await createAuthenticatedMember({ name: 'Théo Lemaire', email: 'theo@studio.example' })
      expect((await page.request.get(`/api/tables/notices/records/${pinnedId}`)).status()).toBe(200)

      // WHEN: he opens the notice's activity entry
      const response = await page.request.get(`/api/activity/${entryId}`)

      // THEN: the entry opens, with the title the change gave the notice
      expect(response.status()).toBe(200)
      expect((await response.json()).changes.after).toMatchObject({
        title: 'Office closed on Friday and Monday',
      })
    }
  )
})

/**
 * One activity entry opens for exactly the rows the records list admits its
 * reader (`API-ACTIVITY-DETAILS-011`, `-012`).
 *
 * On a table whose field rules leave a reader's own role no field to read,
 * the records API admits her only to the rows a grant opens to her under a
 * role that reads one, and to none without such a grant. The entry of a row
 * the list does not admit answers exactly as an entry that does not exist.
 */
const quoteEntryApp = {
  name: 'atelier-nord-quote-entries',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 51,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
    },
  ],
} as const

/** The two entries the workshop logs, one per quote, by their fixed ids. */
const QUOTE_ENTRY = {
  granted: '3f6b2c1e-8a4d-4c7e-9b15-6d2a0e8f4c31',
  other: '9a1d7e4b-2c6f-4e83-a5d0-7b3e1c9f2a68',
  missing: '5e8c3a7d-1b9f-4d26-8e40-2f7a6c1d9b53',
} as const

/** Hugo Martin, a member holding no grant on the quotes. */
const QUOTE_HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** Lucas Roux, a member granted quote DV-2026-0142 alone, for invoicing. */
const QUOTE_LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/**
 * Boots the workshop: Camille, the admin, creates quote 100 (DV-2026-0142)
 * and quote 101 (DV-2026-0072), one entry each. Lucas holds a grant on quote
 * 100 under the invoicing role; Hugo holds none. Leaves Camille signed in.
 */
const openQuoteEntries = async ({
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: Pick<
  ServerFixtures,
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
>): Promise<void> => {
  await startServerWithSchema(quoteEntryApp)
  await createAuthenticatedMember(QUOTE_HUGO)
  const { user: lucas } = await createAuthenticatedMember(QUOTE_LUCAS)
  const { user: camille } = await createAuthenticatedAdmin({
    email: 'camille@atelier-nord.example',
    password: 'CamilleNord1234!',
    name: 'Camille Durand',
  })
  await executeQuery([
    `INSERT INTO quotes (id, reference, amount) VALUES
       (100, 'DV-2026-0142', 18450), (101, 'DV-2026-0072', 9800)`,
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role)
       VALUES ('${lucas.id}', 'quotes', ARRAY['100'], 'accounting-read')`,
    `INSERT INTO system.activity_logs (id, table_id, user_id, action, table_name, record_id, changes, created_at) VALUES
       ('${QUOTE_ENTRY.granted}', '51', '${camille.id}', 'create', 'quotes', '100', '{"after": {"reference": "DV-2026-0142", "amount": 18450}}', NOW() - INTERVAL '2 minutes'),
       ('${QUOTE_ENTRY.other}', '51', '${camille.id}', 'create', 'quotes', '101', '{"after": {"reference": "DV-2026-0072", "amount": 9800}}', NOW() - INTERVAL '1 minutes')`,
  ])
  await signIn({ email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' })
}

test.describe('US-ACTIVITY-ACTIVITY-LOGGING-002: one activity entry opens for the rows the records list admits', () => {
  test(
    'API-ACTIVITY-DETAILS-011: a reader the records list admits to no row of a table gets, for an entry of a row of it, the same 404 as for an entry that does not exist',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: one entry per quote, and Hugo, a member whose role reads no
      // field of the quotes and who holds no grant on them
      await openQuoteEntries({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Hugo opens the entry of each quote
      // THEN: each answers exactly as an entry that does not exist
      await expectNoRowReaderEntriesRefused({ page, signIn })
    }
  )

  test(
    'API-ACTIVITY-DETAILS-012: a reader the records list admits only to the rows a grant opens opens the entry of a granted row, and gets the 404 of an entry that does not exist for the entry of any other row',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: one entry per quote, and Lucas, a member whose role reads no
      // field of the quotes, granted quote 100 alone for invoicing
      await openQuoteEntries({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
      // WHEN: Lucas opens the entry of each quote
      // THEN: the entry of quote 100 answers, and that of quote 101 answers as an entry that does not exist
      await expectGrantedRowReaderEntriesOnly({ page, signIn })
    }
  )

  test(
    'API-ACTIVITY-DETAILS-013: opening one activity entry reads the reader row grants once, shared by the admission check and the projection of the entry changes',
    { tag: ['@spec', '@domain:activity'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: one entry per quote, served by a process that reports its
      // per-request query count, and Lucas granted quote 100 alone
      await openQuoteEntries({
        startServerWithSchema: (app, options) =>
          startServerWithSchema(app, { ...options, env: { SOVRIUM_DB_QUERY_HEADER: 'on' } }),
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })

      // WHEN: the admin, then Lucas, opens the entry of quote 100
      // THEN: Lucas's grants are read once, his entry at most three statements dearer
      await expectGrantsReadOnce({ page, signIn })
    }
  )
})

/**
 * Lucas opens the entry of his granted quote at most three statements dearer
 * than the admin: his grants are read once, shared by the admission and the
 * projection of the entry's changes. Needs a boot reporting its query count.
 */
async function expectGrantsReadOnce(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  await signIn({ email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' })
  // AND (control): the admin, who holds no grant to read, opens the entry
  // once to warm the process, then once measured
  await page.request.get(`/api/activity/${QUOTE_ENTRY.granted}`)
  const asAdmin = await page.request.get(`/api/activity/${QUOTE_ENTRY.granted}`)
  expect(asAdmin.status()).toBe(200)
  const adminQueries = readQueryCount(asAdmin)

  // WHEN: Lucas opens the entry of the quote his grant opens
  await signIn(QUOTE_LUCAS)
  await page.request.get(`/api/activity/${QUOTE_ENTRY.granted}`)
  const asLucas = await page.request.get(`/api/activity/${QUOTE_ENTRY.granted}`)

  // THEN: it answers with the changes his grant shows him…
  expect(asLucas.status()).toBe(200)
  expect((await asLucas.json()).recordId).toBe('100')

  // …and his grants are read once, not once to admit the entry and again to
  // project its changes. Shared, the gap is at most three statements.
  const lucasQueries = readQueryCount(asLucas)
  expect(
    lucasQueries - adminQueries,
    `Lucas's entry issued ${String(lucasQueries)} queries against ${String(adminQueries)} for the admin`
  ).toBeLessThanOrEqual(3)
}

/** Hugo, admitted to no quote, meets the missing-entry 404 on each quote entry. */
async function expectNoRowReaderEntriesRefused(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  // AND (control): the admin opens both entries
  for (const id of [QUOTE_ENTRY.granted, QUOTE_ENTRY.other]) {
    expect((await page.request.get(`/api/activity/${id}`)).status()).toBe(200)
  }

  // AND (control): the records API answers Hugo the quotes as a table that does not exist
  await signIn(QUOTE_HUGO)
  expect((await page.request.get('/api/tables/quotes/records')).status()).toBe(404)
  const missing = await page.request.get(`/api/activity/${QUOTE_ENTRY.missing}`)
  expect(missing.status()).toBe(404)
  const missingBody = await missing.json()

  // WHEN: Hugo opens the entry of each quote
  for (const id of [QUOTE_ENTRY.granted, QUOTE_ENTRY.other]) {
    const response = await page.request.get(`/api/activity/${id}`)

    // THEN: each answers exactly as the entry that does not exist
    expect(response.status(), id).toBe(404)
    const wire = await response.text()
    expect(JSON.parse(wire), id).toEqual(missingBody)
  }
}

/** Lucas, admitted to quote 100 alone, opens its entry and no other. */
async function expectGrantedRowReaderEntriesOnly(
  fixtures: { readonly page: Page } & Pick<ServerFixtures, 'signIn'>
): Promise<void> {
  const { page, signIn } = fixtures
  await signIn(QUOTE_LUCAS)
  const missingBody = await (await page.request.get(`/api/activity/${QUOTE_ENTRY.missing}`)).json()

  // AND (control): the records API reads him quote 100 and refuses quote 101
  expect((await page.request.get('/api/tables/quotes/records/100')).status()).toBe(200)
  expect((await page.request.get('/api/tables/quotes/records/101')).status()).toBe(404)

  // WHEN: he opens the entry of quote 100, the row his grant opens
  const granted = await page.request.get(`/api/activity/${QUOTE_ENTRY.granted}`)

  // THEN: it answers, naming quote 100
  expect(granted.status()).toBe(200)
  expect((await granted.json()).recordId).toBe('100')

  // WHEN: he opens the entry of quote 101, which no grant of his names
  const other = await page.request.get(`/api/activity/${QUOTE_ENTRY.other}`)

  // THEN: it answers exactly as the entry that does not exist
  expect(other.status()).toBe(404)
  const wire = await other.text()
  expect(JSON.parse(wire)).toEqual(missingBody)
}

/**
 * The per-request statement count, guarded: a missing header would read as
 * NaN and let every comparison pass against a build reporting nothing.
 */
function readQueryCount(response: { headers: () => Record<string, string> }): number {
  const raw = response.headers()['x-sovrium-db-queries']
  expect(raw, 'X-Sovrium-Db-Queries missing: the query-count seam is not reporting').toBeDefined()
  return Number(raw)
}
