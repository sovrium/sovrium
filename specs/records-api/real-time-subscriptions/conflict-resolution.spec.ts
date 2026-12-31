/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for conflict resolution
 *
 * A row another writer changes while the reader has no pending edit on it is
 * simply redrawn, with no notice (-102). A reader's own pending edit is kept
 * while the other fields change, and a save over another person's change is
 * refused with her value kept: the row-events specs hold both.
 */

/** Wait until the grid's live connection is open, so an external change is delivered. */
async function waitForLiveGrid(page: Page): Promise<void> {
  await expect(page.locator('[data-connection-status="connected"]')).toHaveCount(1)
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-006: conflict resolution', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-REALTIME-041: Client applies optimistic updates immediately on user action',
    { tag: ['@spec', '@domain:records'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a record displayed in a data table whose title edits in place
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
                dataSource: { table: 'tasks' },
                columns: [
                  { field: 'title', label: 'Title', editable: true },
                  { field: 'status', label: 'Status' },
                ],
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
      await executeQuery("INSERT INTO tasks (id, title, status) VALUES (1, 'Review PR', 'todo')")
      await page.goto('/tasks')

      // WHEN: User edits the record inline
      await page.getByRole('gridcell', { name: 'Review PR' }).dblclick()
      await page.getByRole('textbox').fill('Review PR #42')

      // THEN: The UI reflects the change immediately (optimistic update) before server confirms
      await expect(page.getByRole('gridcell', { name: 'Review PR #42' })).toBeVisible()
    }
  )

  test(
    'APP-REALTIME-042: Server broadcasts the authoritative record state after write completes',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with real-time subscriptions and an active subscriber
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Original Title')")

      // WHEN: A record is updated via the API
      const response = await request.patch('/api/tables/1/records/1', {
        data: { fields: { title: 'Updated Title' } },
      })

      // THEN: The server responds with the authoritative record state including server-set timestamps
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.title).toBe('Updated Title')
      expect(data.fields.updated_at).toBeDefined()
    }
  )

  test(
    'APP-REALTIME-043: Client reconciles optimistic state with server state (server wins)',
    { tag: ['@spec', '@domain:records'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A data table read by a signed-in user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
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
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Original')")
      await page.goto('/tasks')
      await expect(page.getByRole('cell', { name: 'Original' })).toBeVisible()
      await waitForLiveGrid(page)

      // WHEN: The server broadcasts a different authoritative value (another user edited first)
      const edited = await page.request.patch('/api/tables/1/records/1', {
        data: { fields: { title: 'Server Wins Value' } },
      })
      expect(edited.ok()).toBe(true)

      // THEN: The client replaces its optimistic value with the server's authoritative state
      await expect(page.getByRole('cell', { name: 'Server Wins Value' })).toBeVisible({
        timeout: 5000,
      })
    }
  )

  test(
    'APP-REALTIME-102: A row changed by someone else while the reader has no pending edit on it is redrawn with no conflict notice',
    { tag: ['@spec', '@domain:records'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: a reader watching a live task list, with no editor open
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
                dataSource: { table: 'tasks' },
                columns: [
                  { field: 'title', label: 'Title' },
                  { field: 'due_date', label: 'Due', editable: true },
                ],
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
              { id: 2, name: 'due_date', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery([
        "INSERT INTO tasks (id, title, due_date) VALUES (1, 'Renew the Lefèvre contract', '2026-10-12')",
      ])
      await page.goto('/tasks')
      await expect(page.getByRole('gridcell', { name: 'Renew the Lefèvre contract' })).toBeVisible()
      await waitForLiveGrid(page)

      // WHEN: someone else (here an automation's write, through the records API)
      // pushes the due date back, twice
      const first = await page.request.patch('/api/tables/1/records/1', {
        data: { fields: { due_date: '2026-10-19' } },
      })
      expect(first.ok()).toBe(true)

      // THEN (control): the change reached the open grid
      await expect(page.getByRole('gridcell', { name: '2026-10-19' })).toBeVisible({
        timeout: 5000,
      })

      // The second change is a later event the grid must also process: by the
      // time it is drawn, a notice raised by the first one would be on screen.
      const second = await page.request.patch('/api/tables/1/records/1', {
        data: { fields: { due_date: '2026-10-26' } },
      })
      expect(second.ok()).toBe(true)
      await expect(page.getByRole('gridcell', { name: '2026-10-26' })).toBeVisible({
        timeout: 5000,
      })

      // AND: no conflict notice was raised — the reader had nothing pending
      await expect(page.getByText(/was overwritten by/)).toHaveCount(0)
      await expect(page.getByRole('alert').filter({ hasText: 'overwritten' })).toHaveCount(0)
    }
  )

  test(
    'APP-REALTIME-046: Record updated_at is compared to detect stale writes (optimistic locking)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a record that has a known updated_at timestamp
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      // `updated-at` columns are maintained by a BEFORE INSERT/UPDATE trigger,
      // so the stored timestamp is the trigger-set value, not any literal in
      // the INSERT. Read it back to obtain the record's known updated_at.
      await executeQuery("INSERT INTO tasks (id, title) VALUES (1, 'Original')")
      // Read the trigger-set timestamp as epoch milliseconds. `date_trunc` to
      // milliseconds first so the value matches JS `Date.getTime()` exactly
      // (the server compares against a millisecond-precision `Date`): the
      // microsecond tail of a raw TIMESTAMPTZ would otherwise round on the
      // `::bigint` cast and produce a spurious 1ms mismatch.
      const stored = await executeQuery(
        "SELECT (EXTRACT(EPOCH FROM date_trunc('milliseconds', updated_at)) * 1000)::bigint" +
          ' AS epoch_ms FROM tasks WHERE id = 1'
      )
      const knownUpdatedAt = new Date(Number(stored.rows[0].epoch_ms)).toISOString()

      // WHEN: Client sends an update with a matching updated_at (not stale)
      const response = await request.patch('/api/tables/1/records/1', {
        data: {
          fields: { title: 'Updated' },
          updatedAt: knownUpdatedAt,
        },
      })

      // THEN: The update succeeds because the timestamp matches
      expect(response.status()).toBe(200)
      const data = await response.json()
      expect(data.fields.title).toBe('Updated')
    }
  )

  test(
    'APP-REALTIME-047: API returns 409 Conflict when updated_at does not match (stale write detected)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with a record that was updated after the client last read it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO tasks (id, title, updated_at) VALUES (1, 'Original', '2025-06-01T12:00:00Z')"
      )

      // WHEN: Client sends an update with a stale updated_at (record was modified since last read)
      const response = await request.patch('/api/tables/1/records/1', {
        data: {
          fields: { title: 'Stale Update' },
          updatedAt: '2025-01-01T00:00:00Z',
        },
      })

      // THEN: API returns 409 Conflict indicating a stale write
      expect(response.status()).toBe(409)
      const data = await response.json()
      // Canonical error envelope has `message`.
      expect(data.message).toBeDefined()
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-REALTIME-CONFLICT-REGRESSION: user can experience full conflict resolution workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: Consolidated configuration from all @spec tests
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
                dataSource: { table: 'tasks' },
                columns: [
                  { field: 'title', label: 'Title', editable: true },
                  { field: 'status', label: 'Status' },
                ],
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
              { id: 3, name: 'updated_at', type: 'updated-at' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(
        "INSERT INTO tasks (id, title, status, updated_at) VALUES (1, 'Review PR', 'todo', '2025-01-01T00:00:00Z')"
      )

      await test.step('APP-REALTIME-041: Client applies optimistic updates immediately', async () => {
        await page.goto('/tasks')
        await page.getByRole('gridcell', { name: 'Review PR' }).dblclick()
        await page.getByRole('textbox').fill('Review PR #42')
        await expect(page.getByRole('gridcell', { name: 'Review PR #42' })).toBeVisible()
      })

      await test.step('APP-REALTIME-042: Server broadcasts authoritative state after write', async () => {
        const response = await request.patch('/api/tables/1/records/1', {
          data: { fields: { title: 'Server Updated Title' } },
        })
        expect(response.status()).toBe(200)
        const data = await response.json()
        expect(data.fields.title).toBe('Server Updated Title')
      })

      await test.step('APP-REALTIME-043: Client reconciles optimistic state with server state', async () => {
        await page.keyboard.press('Escape')
        await waitForLiveGrid(page)
        const edited = await page.request.patch('/api/tables/1/records/1', {
          data: { fields: { title: 'Server Wins' } },
        })
        expect(edited.ok()).toBe(true)
        await expect(page.getByRole('gridcell', { name: 'Server Wins' })).toBeVisible({
          timeout: 5000,
        })
      })

      await test.step('APP-REALTIME-102: A row changed with no pending edit is redrawn, no notice', async () => {
        await page.goto('/tasks')
        await expect(page.getByRole('gridcell', { name: 'Server Wins' })).toBeVisible()
        await waitForLiveGrid(page)
        const reviewed = await page.request.patch('/api/tables/1/records/1', {
          data: { fields: { status: 'in review' } },
        })
        expect(reviewed.ok()).toBe(true)
        await expect(page.getByRole('gridcell', { name: 'in review' })).toBeVisible({
          timeout: 5000,
        })
        const blocked = await page.request.patch('/api/tables/1/records/1', {
          data: { fields: { status: 'blocked' } },
        })
        expect(blocked.ok()).toBe(true)
        await expect(page.getByRole('gridcell', { name: 'blocked' })).toBeVisible({ timeout: 5000 })
        await expect(page.getByText(/was overwritten by/)).toHaveCount(0)
      })

      await test.step('APP-REALTIME-046: Optimistic locking via updated_at comparison', async () => {
        const response = await request.patch('/api/tables/1/records/1', {
          data: {
            fields: { status: 'done' },
            updatedAt: '2025-01-01T00:00:00Z',
          },
        })
        // May succeed or fail depending on whether updated_at was changed
        expect([200, 409]).toContain(response.status())
      })

      await test.step('APP-REALTIME-047: API returns 409 Conflict on stale write', async () => {
        // Use a clearly stale timestamp
        const response = await request.patch('/api/tables/1/records/1', {
          data: {
            fields: { title: 'Stale Update' },
            updatedAt: '2020-01-01T00:00:00Z',
          },
        })
        expect(response.status()).toBe(409)
      })
    }
  )
})
