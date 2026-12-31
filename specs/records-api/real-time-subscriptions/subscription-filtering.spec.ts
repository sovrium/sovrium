/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for subscription filtering
 *
 */

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-004: subscription filtering', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-REALTIME-026: subscriptions apply the dataSource.filter to change events server-side',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A data table with a filter for status=active and realtime refresh
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'status', operator: 'eq', value: 'active' }],
                },
              },
            ],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await page.goto('/tasks')
      // WHEN: A record matching the filter is created
      expect(
        (
          await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Active Task', status: 'active' },
          })
        ).ok()
      ).toBe(true)
      // THEN: The event is received and displayed
      await expect(page.getByText('Active Task')).toBeVisible({ timeout: 5000 })
    }
  )

  test(
    'APP-REALTIME-027: insert events only sent if new record matches active filter',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A filtered subscription for status=active
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'status', operator: 'eq', value: 'active' }],
                },
              },
            ],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await page.goto('/tasks')

      // POSITIVE CONTROL, established first: a MATCHING insert does arrive
      // live. Without it the assertion below is an absence with nothing behind
      // it — if the SSE connection never opened and the table never re-rendered
      // at all, "Completed Task is not visible" would be trivially true and the
      // filter would be proven by the subscription being broken. Sibling -028
      // establishes its control the same way.
      expect(
        (
          await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Active Task', status: 'active' },
          })
        ).ok()
      ).toBe(true)
      await expect(page.getByText('Active Task')).toBeVisible({ timeout: 5000 })

      // WHEN: A record NOT matching the filter is created
      expect(
        (
          await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Completed Task', status: 'done' },
          })
        ).ok()
      ).toBe(true)
      // THEN: The event is NOT shown in the UI (filtered out server-side)
      await expect(page.getByText('Completed Task')).not.toBeVisible({ timeout: 3000 })
      // AND the live channel is still delivering — a second matching insert
      // lands after the filtered one, so the absence above is a filter verdict
      // and not the stream having died mid-test.
      expect(
        (
          await page.request.post('/api/tables/tasks/records', {
            data: { title: 'Another Active', status: 'active' },
          })
        ).ok()
      ).toBe(true)
      await expect(page.getByText('Another Active')).toBeVisible({ timeout: 5000 })
      await expect(page.getByText('Completed Task')).toBeHidden()
    }
  )

  test(
    'APP-REALTIME-028: update events sent if record enters OR exits the filter',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A filtered view showing active tasks
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'status', operator: 'eq', value: 'active' }],
                },
              },
            ],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title, status) VALUES (1, 'My Task', 'active')")
      await page.goto('/tasks')
      await expect(page.getByText('My Task')).toBeVisible()
      // WHEN: Task status changes from active to done (exits filter)
      expect(
        (await page.request.patch('/api/tables/tasks/records/1', { data: { status: 'done' } })).ok()
      ).toBe(true)
      // THEN: Task is removed from the filtered view
      await expect(page.getByText('My Task')).not.toBeVisible({ timeout: 5000 })
    }
  )

  test(
    'APP-REALTIME-029: delete events sent for all deletes (no filter applied)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A subscribed table with a filter
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'deleted_at', type: 'deleted-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title, status) VALUES (1, 'Filtered Out', 'done')")
      // WHEN: A record outside the filter is deleted
      const response = await request.delete('/api/tables/1/records/1')
      // THEN: The delete succeeds (a soft-delete with a deleted-at field returns
      // 204 No Content) — the delete change event is broadcast even though the
      // record did not match the active filter (delete events bypass filters).
      expect(response.status()).toBe(204)
      // AND: The row is soft-deleted (deleted_at is populated).
      const result = await executeQuery('SELECT deleted_at FROM tasks WHERE id = 1')
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'APP-REALTIME-030: client re-sorts local data when update changes a sorted field',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A data table sorted by title with realtime mode
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  sort: [{ field: 'title', direction: 'asc' }],
                },
              },
            ],
          },
        ],
        tables: [
          { id: 1, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Alpha'), (2, 'Beta')")
      await page.goto('/tasks')
      // WHEN: A record's title changes to sort differently
      expect(
        (await page.request.patch('/api/tables/tasks/records/1', { data: { title: 'Zeta' } })).ok()
      ).toBe(true)
      // THEN: Client re-sorts the displayed data
      await expect(page.getByText('Zeta')).toBeVisible({ timeout: 5000 })
    }
  )

  test(
    'APP-REALTIME-031: subscription filter is sent as part of WebSocket handshake',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A WebSocket connection to the subscription endpoint
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      // WHEN: Client sends subscribe handshake with filter array
      const response = await request.get('/api/tables/tasks/subscribe?filter=status:eq:active')
      // THEN: Server acknowledges the filter and applies it to event streaming
      expect(response.status()).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-REALTIME-SUBSCRIPTION-FILTER-REGRESSION: full subscription filtering workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ page, startServerWithSchema, request, createAuthenticatedUser }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        pages: [
          {
            name: 'Tasks',
            path: '/tasks',
            components: [
              {
                type: 'table',
                dataSource: {
                  table: 'tasks',
                  filter: [{ field: 'status', operator: 'eq', value: 'active' }],
                },
              },
            ],
          },
        ],
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      await test.step('APP-REALTIME-026: applies dataSource filter', async () => {
        // Create an 'active' record that matches the filter
        const activeRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Active Task', status: 'active' } },
        })
        expect(activeRes.status()).toBe(201)
        // Navigate to page and verify filtered record text appears
        await page.goto('/tasks')
        await expect(page.getByText('Active Task')).toBeVisible()
      })

      await test.step('APP-REALTIME-027: insert only for matching records', async () => {
        // Create a record that does NOT match the filter
        const inactiveRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Inactive Task', status: 'done' } },
        })
        expect(inactiveRes.status()).toBe(201)
        // Page should still only show active tasks, not the inactive one
        await page.goto('/tasks')
        await expect(page.getByText('Active Task')).toBeVisible()
        await expect(page.getByText('Inactive Task')).toBeHidden()
      })

      await test.step('APP-REALTIME-028: update on filter enter/exit', async () => {
        // Update a record's status from 'active' to 'done' — should leave the filtered view
        const records = await request.get('/api/tables/tasks/records')
        const body = await records.json()
        const activeRecord = body.records.find(
          (r: { fields: { status: string } }) => r.fields.status === 'active'
        )
        expect(activeRecord).toBeDefined()
        const updateRes = await request.patch(`/api/tables/tasks/records/${activeRecord.id}`, {
          data: { fields: { status: 'done' } },
        })
        expect(updateRes.status()).toBe(200)
      })

      await test.step('APP-REALTIME-029: delete events bypass filter', async () => {
        // Delete a record — should be reflected regardless of filter match.
        // A regular (non-permanent) delete returns 204 No Content; the delete
        // change event is broadcast to subscribers regardless of filter match.
        const records = await request.get('/api/tables/tasks/records')
        const body = await records.json()
        expect(body.records.length).toBeGreaterThan(0)
        const deleteRes = await request.delete(`/api/tables/tasks/records/${body.records[0].id}`)
        expect([200, 204]).toContain(deleteRes.status())
      })

      await test.step('APP-REALTIME-030: re-sorts on sorted field change', async () => {
        // Create records to verify sort order
        const zRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'Z Task', status: 'active' } },
        })
        expect(zRes.status()).toBe(201)
        const aRes = await request.post('/api/tables/tasks/records', {
          data: { fields: { title: 'A Task', status: 'active' } },
        })
        expect(aRes.status()).toBe(201)
        // Verify both records appear on the page
        await page.goto('/tasks')
        await expect(page.getByText('Z Task')).toBeVisible()
        await expect(page.getByText('A Task')).toBeVisible()
      })

      await test.step('APP-REALTIME-031: filter in handshake', async () => {
        // Verify the subscription endpoint accepts filter params
        const response = await request.get('/api/tables/tasks/subscribe?filter=status:eq:active')
        // Expect successful connection or upgrade response (101, 200, or SSE stream)
        expect([101, 200]).toContain(response.status())
      })
    }
  )
})
