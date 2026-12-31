/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordAnswers } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the table grid's **live refresh**: a grid bound to a table
 * follows it for a signed-in reader over the page's ONE app connection, and
 * shows the state of that connection: in the DOM (`data-connection-status`) and,
 * when it is stuck reconnecting, as a status a reader can see.
 *
 * Source: src/presentation/render/scripts/app-connection-script.ts
 *   → src/presentation/islands/hooks/use-realtime-subscription.ts (`usePageConnectionStatus`)
 *   → src/presentation/islands/data-table/island/setup/use-refresh-wiring.ts
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH
 *
 * No key asks for any of this. A visitor who is not signed in holds no live
 * connection: her grid shows its table as it was when the page loaded (-003).
 * Editing in place is declared per column (`editable: true`), never switched
 * on by the grid's refresh (-006, -007).
 */

const dealsTable = {
  id: 1,
  name: 'deals',
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
  fields: [
    { name: 'name', type: 'single-line-text' },
    { name: 'amount', type: 'number' },
  ],
} as const

/**
 * Two grids over the same rows of `deals` on one page, for `-005`. Their data
 * sources, columns and paging are identical, so they ask the same question of
 * the records API; only the first lets the reader edit a cell. The page is a
 * visitor's, with no live connection, so a change reaching the second grid can
 * only come from the page's shared query cache, never from a live transport.
 */
const buildTwinGridsApp = () => ({
  name: 'datatable-live-refresh-twin-grids',
  tables: [dealsTable],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'amount', label: 'Amount', editable: true },
          ],
        },
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'amount', label: 'Amount' },
          ],
        },
      ],
    },
  ],
})

/**
 * The bound for the second twin grid to show an edit made through the first, once the save has
 * answered. No polling interval and no live transport is involved (the page is a visitor's): the
 * change travels through the page's shared query cache, so after the save the only work left is the
 * cache's one follow-up read of the records list and a re-render. Ten seconds covers one round trip
 * on a loaded CI runner with a wide margin, and is still a bound — a grid that never refreshes
 * fails here rather than at the test timeout.
 */
const TWIN_GRID_REFRESH_MS = 10_000

/**
 * Resolves with the response to the first grid's save of the amount. Armed BEFORE the edit, so a
 * save that the editor sends while typing (debounced) is caught as well as the one Enter sends.
 * Waiting on the save itself, never on a fixed time: such a bound would measure the runner's load,
 * not the product.
 */
const waitForAmountSave = (page: Page) =>
  page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      /\/api\/tables\/deals\/records\/1$/.test(new URL(res.url()).pathname),
    { timeout: 30_000 }
  )

const buildApp = () => ({
  name: 'datatable-live-refresh',
  tables: [dealsTable],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'amount', label: 'Amount' },
          ],
        },
      ],
    },
  ],
})

/** The same deal grid, on an app a person signs in to: her page holds the live connection. */
const buildSignedInApp = () => ({
  ...buildApp(),
  name: 'datatable-live-refresh-signed-in',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
})

/**
 * Keep the page's app connection from ever staying open: each attempt is
 * accepted and closed at once, so the page keeps reconnecting, the shape of
 * an expired session or a proxy dropping long-lived connections.
 */
const breakPageConnection = (page: Page) =>
  page.routeWebSocket(/\/api\/realtime\/connection/, (ws) => ws.close({ code: 4000 }))

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH: Live refresh and realtime', () => {
  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-001 (control): a grid read by a signed-in reader announces the page connection in the DOM',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a deal grid on an app Inès signs in to
      await startServerWithSchema(buildSignedInApp())
      await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
      await createAuthenticatedUser({ email: 'ines@pipeline.example' })

      // WHEN: the grid page loads
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the island announces the page's connection as connected
      await expect(page.locator('[data-connection-status="connected"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-003 (control): a grid read by a visitor who is not signed in has no live connection, and a change made elsewhere does not arrive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the deal grid on an app nobody signs in to
      await startServerWithSchema(buildApp())
      await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.locator('td[data-field="amount"]').first()).toHaveText('12000')

      // GIVEN (control): no connection state is announced, so a stale read
      // below cannot be misread as "connected but slow"
      await expect(page.locator('[data-connection-status]')).toHaveCount(0)

      // WHEN: a change is made out of band
      const patchResponse = await page.request.patch('/api/tables/deals/records/1', {
        data: { amount: 13_500 },
      })
      // The write itself must succeed: a failed PATCH would make the
      // assertion pass for the wrong reason
      expect(patchResponse.ok(), `PATCH failed: ${patchResponse.status()}`).toBeTruthy()

      // THEN: it does not arrive: a visitor's page shows its tables as they
      // were when it loaded
      await page.waitForTimeout(5000)
      await expect(page.locator('td[data-field="amount"]').first()).toHaveText('12000')
    }
  )

  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-004: a connection stuck reconnecting is visible to the reader, not only to the DOM attribute',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the page's live connection never stays open
      await breakPageConnection(page)
      await startServerWithSchema(buildSignedInApp())
      await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
      await createAuthenticatedUser({ email: 'ines@pipeline.example' })

      // WHEN: the grid page loads against that broken connection
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): the connection really is stuck: the attribute the
      // island emits says `reconnecting`
      await expect(page.locator('[data-connection-status="reconnecting"]')).toHaveCount(1)

      // THEN: something a reader can SEE says so
      await expect(
        page.getByRole('status').filter({ hasText: /reconnect|live updates/i })
      ).toBeVisible({ timeout: 5000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-005: two grids on one page showing the same rows of the same table cost one records read between them, and a change made through one of them reaches both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: one page carrying two grids over the SAME rows of `deals` — same
      // data source, same columns, same paging — so both ask the same question.
      // The first grid lets the reader edit the amount; the page is a visitor's,
      // so no live transport can explain the second grid moving.
      await startServerWithSchema(buildTwinGridsApp())
      await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")

      // Count every answer of the records list the page receives from here on,
      // by any door: an entry of the page's data block (read by the server as
      // the reader), a browser read, or a batch entry.
      const listReads = recordAnswers(page, (path) => path === '/api/tables/deals/records')

      // WHEN: the page loads and both grids have mounted and drawn the row
      await page.goto('/deals')
      await expect(page.locator('[data-island="table"][data-island-ready]')).toHaveCount(2)
      const grids = page.locator('[data-island="table"]')
      await expect(grids.nth(0).locator('td[data-field="amount"]').first()).toHaveText('12000')
      await expect(grids.nth(1).locator('td[data-field="amount"]').first()).toHaveText('12000')

      // THEN: the two grids were answered by ONE read between them
      const answers = await listReads.answers()
      expect(
        answers.map((answer) => answer.door),
        `${answers.length} list reads for two identical grids`
      ).toHaveLength(1)

      // WHEN: the reader corrects the amount in the FIRST grid
      const amountCell = grids.nth(0).locator('td[data-field="amount"]').first()
      await amountCell.dblclick()
      const editor = amountCell.locator('input, textarea, [contenteditable="true"]')
      await expect(editor).toBeVisible()
      const saved = waitForAmountSave(page)
      await editor.fill('13500')
      await editor.press('Enter')

      // GIVEN (control): the write reached the database, so a stale second grid
      // below is a refresh gap and not a failed save
      expect((await saved).ok()).toBe(true)
      const record = await (await request.get('/api/tables/deals/records/1')).json()
      expect(record.fields.amount).toBe(13_500)

      // THEN: the SECOND grid shows the new amount without a reload
      await expect(grids.nth(1).locator('td[data-field="amount"]').first()).toHaveText('13500', {
        timeout: TWIN_GRID_REFRESH_MS,
      })
    }
  )

  // ==========================================================================
  // REGRESSION — a signed-in reader's grid announces the page connection, says
  // when it is stuck, a visitor's grid stays as it loaded, two identical grids
  // share one read, and editing in place is declared per column.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION: a signed-in grid announces its live connection, and a broken connection says so',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
      createAuthenticatedMember,
    }) => {
      await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-001: a signed-in grid announces the page connection in the DOM', async () => {
        await startServerWithSchema(buildSignedInApp())
        await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
        await createAuthenticatedUser({ email: 'ines@pipeline.example' })
        await page.goto('/deals')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.locator('[data-connection-status="connected"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-004: a broken connection is announced, not silent', async () => {
        await breakPageConnection(page)
        await page.goto('/deals')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.locator('[data-connection-status="reconnecting"]')).toHaveCount(1)
        await expect(
          page.getByRole('status').filter({ hasText: /reconnect|live updates/i })
        ).toBeVisible({ timeout: 5000 })
      })

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })
        await page.context().clearCookies()

        await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION-2: a grid read by a visitor does not receive an out-of-band change — APP-PAGES-DATATABLE-LIVEREFRESH-003: a page read by a visitor stays as it loaded', async () => {
          await startServerWithSchema(buildApp(), { freshDatabase: true })
          await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await expect(page.locator('td[data-field="amount"]').first()).toHaveText('12000')
          await expect(page.locator('[data-connection-status]')).toHaveCount(0)

          const patchResponse = await page.request.patch('/api/tables/deals/records/1', {
            data: { amount: 13_500 },
          })
          expect(patchResponse.ok(), `PATCH failed: ${patchResponse.status()}`).toBeTruthy()
          await page.waitForTimeout(5000)
          await expect(page.locator('td[data-field="amount"]').first()).toHaveText('12000')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION-3: two identical grids share one read, and an edit made through one refreshes both — APP-PAGES-DATATABLE-LIVEREFRESH-005: two identical grids cost one read and an edit in one reaches the other', async () => {
          await startServerWithSchema(buildTwinGridsApp(), { freshDatabase: true })
          await executeQuery("INSERT INTO deals (name, amount) VALUES ('Pilot rollout', 12000)")
          const listReads = recordAnswers(page, (path) => path === '/api/tables/deals/records')
          await page.goto('/deals')
          await expect(page.locator('[data-island="table"][data-island-ready]')).toHaveCount(2)
          const grids = page.locator('[data-island="table"]')
          await expect(grids.nth(1).locator('td[data-field="amount"]').first()).toHaveText('12000')
          expect(await listReads.answers()).toHaveLength(1)

          const amountCell = grids.nth(0).locator('td[data-field="amount"]').first()
          await amountCell.dblclick()
          const editor = amountCell.locator('input, textarea, [contenteditable="true"]')
          const saved = waitForAmountSave(page)
          await editor.fill('13500')
          await editor.press('Enter')
          expect((await saved).ok()).toBe(true)
          const record = await (await request.get('/api/tables/deals/records/1')).json()
          expect(record.fields.amount).toBe(13_500)
          await expect(grids.nth(1).locator('td[data-field="amount"]').first()).toHaveText(
            '13500',
            {
              timeout: TWIN_GRID_REFRESH_MS,
            }
          )
        })
      }

      {
        // A story starts on the page the test started on.
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-REGRESSION-4: a grid edits in place only the declared columns its reader may write', async () => {
          await startServerWithSchema(editableDealsApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
          )
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
        })

        await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-006: a grid whose columns are declared editable edits in place only the fields its reader may write', async () => {
          await page.goto('/deals')
          await waitForIslandReady(page, '[data-island="table"]')
          await page.getByRole('gridcell', { name: 'FIN-204' }).dblclick()
          await expect(page.getByRole('textbox')).toHaveCount(0)
          // (control for 007) the same double-click on a field he may write opens an editor here
          await page.getByRole('gridcell', { name: 'Alpha' }).dblclick()
          await expect(page.getByRole('textbox')).toHaveCount(1)
          await page.keyboard.press('Escape')
        })

        // Another config (no columns): a reboot step
        await test.step('APP-PAGES-DATATABLE-LIVEREFRESH-007: a grid with no columns edits nothing in place', async () => {
          await startServerWithSchema(plainDealsApp, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
          )
          await createAuthenticatedMember({ email: 'omar@pipeline.example' })
          await expectPlainGridEditsNothingInPlace(page)
        })
      }
    }
  )

  // ── Editable columns under field permissions (US-PAGES-DATA-COMPONENTS-DATA-TABLE-LIVE-REFRESH) ──
  //
  // A grid whose columns are declared `editable` edits them in place. The
  // records API refuses a write to a field its caller may not write, so the
  // grid must not offer one: a readable field she may not write stays a value.
  // The deal name, which she may write, is the control that the grid edits in
  // place at all.

  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-006: a grid whose columns are declared editable edits in place only the fields its reader may write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a deal grid declaring the name and the cost centre editable, the
      // Alpha deal, and Omar, a member, signed in
      await startServerWithSchema(editableDealsApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
      )
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // AND: the records API lets Omar read the cost centre
      const api = await page.request.get('/api/tables/deals/records')
      expect(api.status()).toBe(200)

      // WHEN: he opens the grid and double-clicks the deal name (control)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')
      await page.getByRole('gridcell', { name: 'Alpha' }).dblclick()

      // THEN: the name opens in place
      await expect(page.getByRole('textbox')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('textbox')).toHaveCount(0)

      // WHEN: he double-clicks the cost centre, which only an admin writes
      await page.getByRole('gridcell', { name: 'FIN-204' }).dblclick()

      // THEN: no editor opens — the cell keeps its value
      await expect(page.getByRole('textbox')).toHaveCount(0)
      await expect(page.getByRole('gridcell', { name: 'FIN-204' })).toBeVisible()
    }
  )

  // A grid that declares no `columns` is a reading grid: editing in place is
  // declared per column (`editable: true`). 006 is its control: the same
  // double-click opens an editor on a grid whose name column is editable.
  test(
    'APP-PAGES-DATATABLE-LIVEREFRESH-007: a grid with no columns opens no editor on a field its reader may write',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the deal grid with no `columns`, the Alpha
      // deal, and Omar, a member who may write a deal's name
      await startServerWithSchema(plainDealsApp)
      await executeQuery(
        "INSERT INTO deals (name, stage, cost_centre, margin_pct) VALUES ('Alpha', 'Won', 'FIN-204', 37)"
      )
      await createAuthenticatedMember({ email: 'omar@pipeline.example' })

      // WHEN: he double-clicks the deal name
      // THEN: no editor opens, while the records API still takes his change
      await expectPlainGridEditsNothingInPlace(page)
    }
  )
})

/**
 * A pipeline under field permissions (APP-PAGES-DATATABLE-LIVEREFRESH-006): every signed-in person reads,
 * creates and edits deals, but only an admin writes the cost centre, and only
 * an admin reads or writes the margin. Its grid declares the name and the cost
 * centre editable in place.
 */
const editableDealsApp = {
  name: 'deal-field-permissions',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-select', options: ['Prospect', 'Won'] },
        { name: 'cost_centre', type: 'single-line-text' },
        { name: 'margin_pct', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [
          { field: 'margin_pct', read: ['admin'], write: ['admin'] },
          { field: 'cost_centre', write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'stage', label: 'Stage' },
            { field: 'cost_centre', label: 'Cost centre', editable: true },
          ],
        },
      ],
    },
  ],
} as const

/** The same pipeline, its grid declaring no `columns` (APP-PAGES-DATATABLE-LIVEREFRESH-007). */
const plainDealsApp = {
  ...editableDealsApp,
  name: 'deal-reading-grid',
  pages: [
    {
      name: 'deals',
      path: '/deals',
      meta: { lang: 'en-US', title: 'Deals', description: 'Deal pipeline' },
      components: [{ type: 'table', dataSource: { table: 'deals' } }],
    },
  ],
} as const

/** APP-PAGES-DATATABLE-LIVEREFRESH-007 */
async function expectPlainGridEditsNothingInPlace(page: Page): Promise<void> {
  await page.goto('/deals')
  await waitForIslandReady(page, '[data-island="table"]')
  const name = page.getByRole('cell', { name: 'Alpha' })
  await expect(name).toBeVisible()

  // WHEN: he double-clicks the deal name, a field he may write
  await name.dblclick()

  // THEN: no editor opens: the cell keeps its value
  await expect(page.getByRole('textbox')).toHaveCount(0)
  await expect(name).toBeVisible()

  // AND (control): the field is his to write: the records API takes his change
  const patched = await page.request.patch('/api/tables/deals/records/1', {
    data: { fields: { name: 'Alpha Renewed' } },
  })
  expect(patched.status()).toBe(200)
}
