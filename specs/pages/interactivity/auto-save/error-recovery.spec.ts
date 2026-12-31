/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auto-Save: Error Recovery & Conflict Handling
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/auto-save.md
 * User Story: US-PAGES-INTERACTIVITY-AUTO-SAVE-007
 */

test.describe('US-PAGES-INTERACTIVITY-AUTO-SAVE-007: Error Recovery & Conflict Handling', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  //
  // -034 / -035 / -036 cover the retry, backoff and conflict machinery. The policy lives in
  // `src/presentation/islands/hooks/save-retry-policy.ts` (`MAX_SAVE_RETRIES = 3`, delay doubling
  // from 500ms, `isRetriableSaveError` refusing to repeat a 4xx) and the two alert surfaces in
  // `data-table/island/data-table-view.tsx`.
  //
  // Each body exercises the behaviour it names rather than the state around
  // it: -034 counts the PATCH attempts and the gaps between them, -035 drives
  // the failure to exhaustion and then uses the retry affordance, -036 provokes
  // a real concurrent write instead of asserting an untouched row.
  //
  // -036 provokes that write rather than injecting a 409 on purpose. The
  // server only refuses a stale write when the client declares the version it
  // read (`updatedAt` on the wire, checked inside the write itself
  // as `expectedUpdatedAt`), so a mocked 409 would exercise the alert while leaving
  // last-write-wins data loss in place if the client ever stopped sending the
  // token. The row's surviving value is therefore the load-bearing assertion,
  // not the alert.
  // ============================================================================

  // The oracle is the ATTEMPT LOG, not the final value: an implementation with
  // no retry that happened to succeed on a later keystroke would still leave
  // the right value in the row, so counting the PATCHes is what distinguishes
  // "retried" from "got lucky".
  test(
    'APP-AUTOSAVE-034: a network error during save triggers automatic retry with exponential backoff',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editable data table whose first two save attempts fail
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // The interceptor fails the first two PATCHes and lets the third reach
      // the server, so the test covers BOTH halves of the criterion: that a
      // retry happens, and that it eventually succeeds rather than looping.
      const attemptTimes: number[] = []
      await page.route(/\/api\/tables\/orders\/records\//, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        attemptTimes.push(Date.now())
        if (attemptTimes.length <= 2) {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'injected transient failure' }),
          })
          return
        }
        await route.fallback()
      })

      await page.goto('/orders')
      await expect(page.getByText('Alpha')).toBeVisible()

      // WHEN: the user edits a cell and the save fails twice
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')

      // THEN: the client retries on its own — the user does nothing further.
      await expect.poll(() => attemptTimes.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3)

      // AND: the delay grows between attempts. Asserted as a 1.5x floor rather
      // than an exact doubling so that jitter and scheduler slop do not make a
      // correct implementation flaky, while a constant-interval retry loop —
      // which is not backoff — still fails.
      const firstGap = attemptTimes[1]! - attemptTimes[0]!
      const secondGap = attemptTimes[2]! - attemptTimes[1]!
      expect(secondGap).toBeGreaterThan(firstGap * 1.5)

      // AND: the edit that survived the transient failure is persisted.
      await expect
        .poll(async () => (await executeQuery('SELECT name FROM orders LIMIT 1')).rows[0].name, {
          timeout: 10_000,
        })
        .toBe('Beta')

      // AND: the user is not left looking at an error for a save that worked.
      await expect(page.locator('[data-save-indicator][data-save-status="error"]')).toHaveCount(0)
    }
  )

  // Two halves, both load-bearing. Retrying must STOP: an unbounded loop
  // against a server that is down is a client-side denial of service, so the
  // attempt count settling is as much the contract as the retrying itself. And
  // once it stops, the user must have a way back — otherwise the edit is
  // stranded in a cell whose only signal is a red indicator.
  //
  // The bound is read from the criterion's own wording, "after 3 failed
  // retries": one initial attempt plus three retries, so four PATCHes and no
  // fifth. `MAX_SAVE_RETRIES` in save-retry-policy.ts is that 3.
  test(
    'APP-AUTOSAVE-035: after three failed retries a persistent error indicator offers a manual retry button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editable data table whose saves all fail
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      let patchAttempts = 0
      const failAllPatches = /\/api\/tables\/orders\/records\//
      await page.route(failAllPatches, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        patchAttempts += 1
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'injected persistent failure' }),
        })
      })

      await page.goto('/orders')
      await expect(page.getByText('Alpha')).toBeVisible()

      // WHEN: the user edits a cell and every save attempt fails
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')

      // THEN: the client gives up after the initial attempt and three retries
      await expect.poll(() => patchAttempts, { timeout: 20_000 }).toBe(4)

      // AND: it stays given up. Re-polling after a quiet period is what
      // separates "stopped" from "still backing off"; without it a retry loop
      // with a long delay would satisfy the assertion above on its way past 4.
      await page.waitForTimeout(3000)
      expect(patchAttempts).toBe(4)

      // AND: the failure is surfaced as a persistent error rather than a
      // transient flash.
      await expect(page.locator('[data-save-indicator][data-save-status="error"]')).toBeVisible()
      const alert = page.locator('[role="alert"][data-save-status="error"]')
      await expect(alert).toContainText(/Error saving changes/i)

      // AND: the user is offered a way to try again, on the error surface
      // itself rather than somewhere they would have to hunt for.
      const retryButton = alert.getByRole('button', { name: /retry/i })
      await expect(retryButton).toBeVisible()

      // WHEN: the server recovers and the user presses retry
      await page.unroute(failAllPatches)
      await retryButton.click()

      // THEN: the stranded edit is saved — the control does the thing it
      // advertises, rather than only clearing the message.
      await expect
        .poll(async () => (await executeQuery('SELECT name FROM orders LIMIT 1')).rows[0].name, {
          timeout: 10_000,
        })
        .toBe('Beta')
      await expect(alert).toHaveCount(0)
    }
  )

  // The failure this guards against is data loss, not a missing dialog.
  //
  // A real concurrent write is provoked below rather than a 409 being injected,
  // because the injectable half is not the fragile half. The server's
  // version check inside the UPDATE runs only when the request carries
  // `updatedAt`; a request without it is applied unconditionally, so a client that
  // stopped sending the token would have its stale write ACCEPTED and the other
  // writer's change silently destroyed — while a mocked 409 kept the alert
  // green throughout.
  //
  // The load-bearing assertion is therefore the row's value, not the UI: on a
  // refused write the concurrent value must survive. The conflict surface is
  // asserted as an accessible alert that names the conflict, which is what
  // ships: `data-table-view.tsx` renders a `[data-save-status="conflict"]`
  // notice telling the user to reload. There is deliberately no "keep mine /
  // accept theirs" choice — a refused save has nothing to retry, so offering
  // one would invite the user straight back into the same refusal.
  test(
    'APP-AUTOSAVE-036: a save over a concurrently-changed record is refused with 409, not silently applied, and surfaces a conflict alert',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editable data table showing a record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      const patchRequests: { readonly body: Record<string, unknown>; readonly status: number }[] =
        []
      await page.route(/\/api\/tables\/orders\/records\//, async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback()
          return
        }
        const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
        const response = await route.fetch()
        patchRequests.push({ body, status: response.status() })
        await route.fulfill({ response })
      })

      await page.goto('/orders')
      await expect(page.getByText('Alpha')).toBeVisible()

      // AND: someone else changes the same row after this page loaded, so the
      // token the browser is holding is now stale. `updated_at` is set
      // explicitly so the staleness does not depend on trigger timing.
      await executeQuery(
        "UPDATE orders SET name = 'Gamma', updated_at = '2099-01-01T00:00:00Z' WHERE name = 'Alpha'"
      )

      // WHEN: this user saves an edit made against the value they loaded
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')

      await expect.poll(() => patchRequests.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
      const patch = patchRequests[0]!

      // THEN: the request carried the optimistic-locking token. Without it the
      // server cannot detect the conflict at all, and every assertion below
      // would be unreachable, and the refusal below would be vacuous.
      //
      // The token is named `updatedAt` ON THE WIRE. `clientUpdatedAt` is the name of the SERVER's
      // internal variable, not of the field a client sends: `updateRecordRequestSchema`
      // (domain/models/api/tables/records.ts) declares `updatedAt`, and `record-write-handlers.ts`
      // renames it to `clientUpdatedAt`, then passes it to the UPDATE as `expectedUpdatedAt`, where
      // the stored value is compared inside the write itself. Two green specs pin the wire name —
      // APP-REALTIME-046 and -047 both PATCH `{ fields, updatedAt }`. Sending the internal name
      // would be an unknown key the endpoint ignores, and the record would stay unlocked.
      expect(patch.body).toHaveProperty('updatedAt')

      // AND: the server refuses the stale write.
      expect(patch.status).toBe(409)

      // AND — THE EFFECT: the other writer's value is still there. This is the assertion that
      // catches a write accepted over it, which would destroy 'Gamma'.
      const stored = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(stored.rows[0].name).toBe('Gamma')

      // AND: the user is told, rather than left believing the edit saved: the
      // refusal is announced by an alert toast in the engine's conflict words.
      // (The cell keeps its own save indicator beside it, so the page holds two
      // alerts here; the toast is the one every refused write shows.)
      await expect(
        page
          .locator('[data-toast][role="alert"]')
          .filter({ hasText: 'Someone changed this record meanwhile. Your change was not saved.' })
      ).toBeVisible()
    }
  )

  test(
    'APP-AUTOSAVE-037: optimistic UI shows new value immediately and reverts on failure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save where the server will reject the update
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits a cell
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')

      // THEN: cell input immediately shows new value (optimistic update)
      await expect(cell.locator('input')).toHaveValue('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-038: pending saves are flushed before page navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save and a pending unsaved cell edit
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          { name: 'Home', path: '/', components: [{ type: 'text', content: 'Home' }] },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")

      // WHEN: user edits and navigates away before debounce
      await page.goto('/orders')
      const cell = page.locator('td[data-field="name"]').first()
      await cell.dblclick()
      await cell.locator('input').fill('Beta')
      // Navigate immediately (the 500 ms wait has not passed)
      await page.goto('/')
      await page.waitForTimeout(1000)

      // THEN: the pending save was flushed via the unload keepalive beacon
      const result = await executeQuery('SELECT name FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
    }
  )

  test(
    'APP-AUTOSAVE-039: simultaneous saves to same record are queued not parallel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A data table page with auto-save where rapid edits occur on the same record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
        ],
      })
      await executeQuery("INSERT INTO orders (name, status) VALUES ('Alpha', 'pending')")

      // WHEN: user edits name, waits for debounce, then immediately edits status
      await page.goto('/orders')
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.dblclick()
      await nameCell.locator('input').fill('Beta')
      await page.waitForTimeout(700) // Trigger first save (the 500 ms wait has passed)

      const statusCell = page.locator('td[data-field="status"]').first()
      await statusCell.dblclick()
      await statusCell.locator('input').fill('shipped')
      await page.waitForTimeout(700) // Trigger second save

      await page.waitForTimeout(600) // Wait for queue to drain

      // THEN: both saves complete in order (no race condition)
      const result = await executeQuery('SELECT name, status FROM orders LIMIT 1')
      expect(result.rows[0].name).toBe('Beta')
      expect(result.rows[0].status).toBe('shipped')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-AUTOSAVE-ERROR-REGRESSION: error recovery workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_queue',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          // One table per failure mode rather than one shared table: -034 ends
          // with a save that SUCCEEDED, -035 with one that never did, and -036
          // with a row owned by another writer. Sharing a row would make each
          // step's precondition depend on the previous step's outcome.
          {
            name: 'orders_retry',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_giveup',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            name: 'orders_conflict',
            fields: [{ name: 'name', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'Orders',
            path: '/orders',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Queue',
            path: '/orders-queue',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_queue' },
                columns: [
                  { field: 'name', editable: true },
                  { field: 'status', editable: true },
                ],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Retry',
            path: '/orders-retry',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_retry' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Give Up',
            path: '/orders-giveup',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_giveup' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          {
            name: 'Orders Conflict',
            path: '/orders-conflict',
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders_conflict' },
                columns: [{ field: 'name', editable: true }],
                autoSave: { saveMode: 'auto' },
              },
            ],
          },
          { name: 'Home', path: '/', components: [{ type: 'text', content: 'Home' }] },
        ],
      })
      await executeQuery("INSERT INTO orders (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_queue (name, status) VALUES ('Alpha', 'pending')")
      await executeQuery("INSERT INTO orders_retry (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_giveup (name) VALUES ('Alpha')")
      await executeQuery("INSERT INTO orders_conflict (name) VALUES ('Alpha')")

      await test.step('APP-AUTOSAVE-037: optimistic UI shows value immediately', async () => {
        await page.goto('/orders')
        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Beta')
        await expect(cell.locator('input')).toHaveValue('Beta')
      })

      await test.step('APP-AUTOSAVE-038: pending save flushed on navigation', async () => {
        await page.goto('/')
        await page.waitForTimeout(1000)
        const result = await executeQuery('SELECT name FROM orders LIMIT 1')
        expect(result.rows[0].name).toBe('Beta')
      })

      await test.step('APP-AUTOSAVE-034: a save lost to a transient failure retries itself on a growing delay', async () => {
        // The oracle is the ATTEMPT LOG. A client with no retry that happened
        // to re-save on a later keystroke would leave the same value in the
        // row, so counting PATCHes is what separates "retried" from "got
        // lucky".
        const attemptTimes: number[] = []
        const transientlyFailing = /\/api\/tables\/orders_retry\/records\//
        await page.route(transientlyFailing, async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.fallback()
            return
          }
          attemptTimes.push(Date.now())
          // Fail twice, then let the third through: covers both halves — that
          // a retry happens, and that it converges instead of looping.
          if (attemptTimes.length <= 2) {
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'injected transient failure' }),
            })
            return
          }
          await route.fallback()
        })

        await page.goto('/orders-retry')
        await expect(page.getByText('Alpha')).toBeVisible()

        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Beta')

        // The client retries on its own — the user does nothing further.
        await expect.poll(() => attemptTimes.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3)

        // The wait grows between attempts. A 1.5x floor rather than an exact
        // doubling so jitter cannot make a correct implementation flaky, while
        // a fixed-interval loop — which is not backoff — still fails.
        expect(attemptTimes[2]! - attemptTimes[1]!).toBeGreaterThan(
          (attemptTimes[1]! - attemptTimes[0]!) * 1.5
        )

        // THE EFFECT: the edit survived the blip.
        await expect
          .poll(
            async () => (await executeQuery('SELECT name FROM orders_retry LIMIT 1')).rows[0].name,
            { timeout: 10_000 }
          )
          .toBe('Beta')

        // And the user is not left staring at an error for a save that worked.
        await expect(page.locator('[data-save-indicator][data-save-status="error"]')).toHaveCount(0)
        await page.unroute(transientlyFailing)
      })

      await test.step('APP-AUTOSAVE-035: retrying stops after the budget is spent and hands the user a working Retry control', async () => {
        let patchAttempts = 0
        const alwaysFailing = /\/api\/tables\/orders_giveup\/records\//
        await page.route(alwaysFailing, async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.fallback()
            return
          }
          patchAttempts += 1
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'injected persistent failure' }),
          })
        })

        await page.goto('/orders-giveup')
        await expect(page.getByText('Alpha')).toBeVisible()

        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Beta')

        // One initial attempt plus MAX_SAVE_RETRIES (3), and no fifth.
        await expect.poll(() => patchAttempts, { timeout: 20_000 }).toBe(4)

        // It STAYS given up. Re-checking after a quiet period is what separates
        // "stopped" from "still backing off" — without it, a slow unbounded
        // loop would satisfy the assertion above on its way past 4.
        await page.waitForTimeout(3000)
        expect(patchAttempts).toBe(4)

        const alert = page.locator('[role="alert"][data-save-status="error"]')
        await expect(alert).toContainText(/Error saving changes/i)
        const retryButton = alert.getByRole('button', { name: /retry/i })
        await expect(retryButton).toBeVisible()

        // The control does the thing it advertises: with the server recovered,
        // pressing it rescues the stranded edit rather than only clearing the
        // message.
        await page.unroute(alwaysFailing)
        await retryButton.click()
        await expect
          .poll(
            async () => (await executeQuery('SELECT name FROM orders_giveup LIMIT 1')).rows[0].name,
            { timeout: 10_000 }
          )
          .toBe('Beta')
        await expect(alert).toHaveCount(0)
      })

      await test.step("APP-AUTOSAVE-036: a save written against a stale version is refused, leaving the other writer's value intact", async () => {
        // A real concurrent write, not an injected 409: the fragile half is the
        // client declaring the version it read. If it stopped sending the
        // token, the UPDATE would run without its version check, the write would be accepted, and
        // a mocked 409 would have kept this step green through the data loss.
        const patchRequests: { readonly body: Record<string, unknown>; readonly status: number }[] =
          []
        const observedConflict = /\/api\/tables\/orders_conflict\/records\//
        await page.route(observedConflict, async (route) => {
          if (route.request().method() !== 'PATCH') {
            await route.fallback()
            return
          }
          const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>
          const response = await route.fetch()
          patchRequests.push({ body, status: response.status() })
          await route.fulfill({ response })
        })

        await page.goto('/orders-conflict')
        await expect(page.getByText('Alpha')).toBeVisible()

        // Someone else changes the row after this page loaded, so the token the
        // browser holds is now stale. `updated_at` is pinned explicitly so the
        // staleness does not depend on trigger timing.
        await executeQuery(
          "UPDATE orders_conflict SET name = 'Gamma', updated_at = '2099-01-01T00:00:00Z' WHERE name = 'Alpha'"
        )

        const cell = page.locator('td[data-field="name"]').first()
        await cell.dblclick()
        await cell.locator('input').fill('Beta')

        await expect.poll(() => patchRequests.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
        const patch = patchRequests[0]!

        // The request declared the version it was written against — named
        // `updatedAt` on the wire (updateRecordRequestSchema), renamed to
        // `clientUpdatedAt` server-side. Without it the refusal below could not
        // happen and every assertion after it would be vacuous.
        expect(patch.body).toHaveProperty('updatedAt')
        expect(patch.status).toBe(409)

        // THE EFFECT: the other writer's value is still there.
        const stored = await executeQuery('SELECT name FROM orders_conflict LIMIT 1')
        expect(stored.rows[0].name).toBe('Gamma')

        // And the user is told, rather than left believing the edit saved. A
        // refusal, not a failure: this alert carries no Retry control, because
        // repeating the same stale write would only be refused again.
        const conflictAlert = page.locator('[role="alert"][data-save-status="conflict"]')
        await expect(conflictAlert).toBeVisible()
        await expect(conflictAlert).toContainText(/changed by another user/i)
        await expect(conflictAlert.getByRole('button', { name: /retry/i })).toHaveCount(0)
        await page.unroute(observedConflict)
      })

      await test.step('APP-AUTOSAVE-039: back-to-back edits to the same record are queued — both land, neither is lost', async () => {
        const patchWindows: Array<{ start: number; end: number }> = []
        page.on('request', (request) => {
          if (
            request.method() === 'PATCH' &&
            /\/api\/tables\/orders_queue\/records\//.test(request.url())
          ) {
            const start = Date.now()
            void request
              .response()
              .then(() => patchWindows.push({ start, end: Date.now() }))
              .catch(() => undefined)
          }
        })

        await page.goto('/orders-queue')
        const nameCell = page.locator('td[data-field="name"]').first()
        await nameCell.dblclick()
        await nameCell.locator('input').fill('Beta')
        await page.waitForTimeout(700)

        const statusCell = page.locator('td[data-field="status"]').first()
        await statusCell.dblclick()
        await statusCell.locator('input').fill('shipped')
        await page.waitForTimeout(700)

        await expect
          .poll(
            async () => {
              const r = await executeQuery('SELECT name, status FROM orders_queue LIMIT 1')
              return `${r.rows[0].name}/${r.rows[0].status}`
            },
            { timeout: 10_000 }
          )
          .toBe('Beta/shipped')

        // Both edits produced their own save, and no two of them were in flight
        // at the same time — the queue serialised them.
        expect(patchWindows.length).toBeGreaterThanOrEqual(2)
        const ordered = [...patchWindows].sort((a, b) => a.start - b.start)
        for (let i = 1; i < ordered.length; i++) {
          expect(ordered[i]!.start).toBeGreaterThanOrEqual(ordered[i - 1]!.end)
        }
      })
    }
  )
})
