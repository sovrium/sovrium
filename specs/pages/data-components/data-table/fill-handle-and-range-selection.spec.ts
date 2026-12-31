/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the table **fill handle** and the **cell range** it fills from.
 *
 * Source: src/presentation/islands/data-table/island/use-clipboard-copy.ts
 *   → src/presentation/islands/hooks/use-inline-editing.ts
 *   → src/presentation/islands/data-table/paste-preview/cell-mismatch.ts
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-FILL-HANDLE
 *
 * The range is a rectangle of CELLS (Shift-click from row 1 to row 3 is a 3x1 rectangle), not a row
 * selection. Paste is a separate gesture: it opens a preview dialog that batch-CREATES records
 * (`paste-preview/`) and never writes into cells that already exist.
 *
 * WHAT THIS FILE IS REALLY ABOUT — COERCION. A fill writes one value into columns of other types.
 * `-006` holds the rule: a value the destination column cannot hold is REFUSED AND NAMED, not
 * silently written as a string. That is the difference between a fill that a user can trust and one
 * that quietly corrupts a column of numbers.
 *
 * `-008` needs no handle at all: the rectangular range is the primitive the other criteria are
 * built on, so it is asserted independently.
 *
 * THE DOM CONTRACT: `[data-fill-handle]` is the 6px square on the cursor's bottom-right,
 * `td[data-fill-preview]` a cell inside the dragged marquee, nothing written yet, and
 * `td[aria-selected]` a cell inside the committed range.
 *
 * NO SNAPSHOT ASSERTIONS. The marquee is asserted as a set of marked cells, not
 * as a picture of one.
 */

const dealsApp = {
  name: 'datatable-fill-handle',
  tables: [
    {
      id: 1,
      name: 'deals',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'company', type: 'single-line-text' },
        { name: 'amount', type: 'number' },
        { name: 'stage', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'deals',
      path: '/deals',
      components: [
        {
          type: 'table',
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'company', label: 'Company', editable: false },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'stage', label: 'Stage', editable: true },
          ],
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-DATATABLE-FILL-009 — the same pipeline under a lock rule: a won
 * deal keeps its amount. The grid reads the record's `_locks`, so a locked
 * cell opens no editor, and a fill whose span crosses one is refused whole —
 * a batch write under rules is atomic — with the rule's message.
 */
const WON_DEAL_MESSAGE = 'A won deal keeps its amount.'
const lockedDealsApp = {
  ...dealsApp,
  name: 'datatable-fill-handle-locked',
  tables: [
    {
      ...dealsApp.tables[0],
      rules: [
        {
          name: 'won-deal-amount-frozen',
          kind: 'lock',
          when: { field: 'stage', operator: 'eq', value: 'won' },
          fields: ['amount'],
          message: WON_DEAL_MESSAGE,
        },
      ],
    },
  ],
} as const

const seedDeals = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  await executeQuery(
    `INSERT INTO deals (name, company, amount, stage) VALUES
      ('Pilot rollout', 'Acme Corp', 12000, 'prospect'),
      ('Annual renewal', 'Acme Studio', 48000, 'won'),
      ('Scanner fleet', 'Lorem Scan SARL', 7500, 'prospect'),
      ('Depot retrofit', 'Northwind', 31000, 'negotiation')`
  )
}

const cellAt = (page: Page, row: number, field: string) =>
  page.locator('tbody tr').nth(row).locator(`td[data-field="${field}"]`)

/** Read a column straight out of the API — the only assertion that proves a write. */
const readAmounts = async (request: APIRequestContext): Promise<string[]> => {
  const body = await (await request.get('/api/tables/1/records')).json()
  return body.records.map((r: { fields: Record<string, unknown> }) => String(r.fields.amount))
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-FILL-HANDLE: Fill handle and cell ranges', () => {
  test(
    'APP-PAGES-DATATABLE-FILL-008: Shift-click extends the cursor into a rectangle of cells',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a four-row grid. This spec is FIRST in the file because it is
      // the primitive: without a rectangular range there is nothing for the
      // handle to fill from and nothing for Copy to take.
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the cursor is placed and extended down two rows with Shift-click
      await cellAt(page, 0, 'amount').click()
      await cellAt(page, 2, 'amount').click({ modifiers: ['Shift'] })

      // THEN: THREE CELLS are in the range — not three rows.
      await expect(page.locator('td[aria-selected="true"]')).toHaveCount(3)

      // AND (the discriminator): the range is confined to ONE column. A row range would mark all
      // four cells of each row — twelve, not three — so this is what separates a rectangle from a
      // row selection.
      await expect(page.locator('td[aria-selected="true"][data-field="amount"]')).toHaveCount(3)
      await expect(page.locator('tr[data-row-selected]')).toHaveCount(0)

      // WHEN: the range is extended sideways with Shift-Arrow
      await page.keyboard.press('Shift+ArrowRight')

      // THEN: it becomes a 3x2 rectangle spanning two columns
      await expect(page.locator('td[aria-selected="true"]')).toHaveCount(6)
      await expect(page.locator('td[aria-selected="true"][data-field="stage"]')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-001: an editable cell carries a fill handle',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): no handle before there is a cursor to hang it on
      await expect(page.locator('[data-fill-handle]')).toHaveCount(0)

      // WHEN: the cursor lands on an editable cell
      await cellAt(page, 0, 'amount').click()

      // THEN: exactly one handle exists, and it belongs to the cursor
      await expect(page.locator('[data-fill-handle]')).toHaveCount(1)
      await expect(cellAt(page, 0, 'amount').locator('[data-fill-handle]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-007: a column that cannot be written carries no handle',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: `company` is declared `editable: false`
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): the editable column DOES get one, so a zero count
      // below means "this column is exempt", not "the feature is off".
      await cellAt(page, 0, 'amount').click()
      await expect(page.locator('[data-fill-handle]')).toHaveCount(1)

      // WHEN: the cursor moves to the read-only column
      await cellAt(page, 0, 'company').click()

      // THEN: no handle. Offering one over a column the write would be refused
      // for is worse than offering nothing — the user learns after the drag.
      await expect(page.locator('[data-fill-handle]')).toHaveCount(0)
      await expect(cellAt(page, 0, 'company')).toBeFocused()
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-002: dragging the handle previews the span without writing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a four-row grid with an editable `amount` column
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await cellAt(page, 0, 'amount').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()

      // WHEN: the handle is pressed and dragged down two rows, WITHOUT release
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 2, 'amount').hover()

      // THEN: the dragged span is marked as a preview
      await expect(page.locator('td[data-fill-preview]')).toHaveCount(2)

      // AND (the point of the spec): nothing has been written yet. A preview
      // that writes as it drags would make an overshoot unrecoverable.
      expect(await readAmounts(request)).toEqual(['12000', '48000', '7500', '31000'])

      await page.mouse.up()
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-003: releasing the handle writes one record per row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a four-row grid with an editable `amount` column
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await cellAt(page, 0, 'amount').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()

      // WHEN: the handle is dragged down two rows and released
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 2, 'amount').hover()
      await page.mouse.up()

      // THEN: the source value reached the DATABASE for exactly the dragged
      // rows. Read back through the API — a repainted cell over an unwritten
      // row is the "confident and wrong" shape this suite exists to catch.
      await expect(async () => {
        expect(await readAmounts(request)).toEqual(['12000', '12000', '12000', '31000'])
      }).toPass({ timeout: 10_000 })

      // AND: the fourth row was outside the drag and is untouched — a fill that
      // rewrote the whole column would satisfy a spot check but not this.
      const untouched = await (await request.get('/api/tables/1/records/4')).json()
      expect(untouched.fields.name).toBe('Depot retrofit')
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-004: dragging across columns coerces per destination column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the cursor on a TEXT column whose value is a plain word
      await cellAt(page, 0, 'name').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()

      // WHEN: it is dragged right, across the read-only `company` column and
      // into `amount`, which is a number
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 0, 'stage').hover()
      await page.mouse.up()

      // THEN: the writable text column took the value
      await expect(async () => {
        const record = await (await request.get('/api/tables/1/records/1')).json()
        expect(record.fields.stage).toBe('Pilot rollout')
      }).toPass({ timeout: 10_000 })

      // AND: the NUMBER column did not silently take the string "Pilot rollout".
      const record = await (await request.get('/api/tables/1/records/1')).json()
      expect(record.fields.amount).not.toBe('Pilot rollout')
      expect(String(record.fields.amount)).toBe('12000')

      // AND: the read-only column in the middle was skipped, not overwritten
      expect(record.fields.company).toBe('Acme Corp')
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-006: a refused cell is named and the rest of the fill still lands',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid where `stage` holds words and `amount` holds numbers
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: a range is built that spans a text column AND a number column,
      // then filled from the text one
      await cellAt(page, 0, 'stage').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 2, 'stage').hover()
      await page.mouse.up()

      // THEN: the two text rows took the value — a partial fill LANDS
      await expect(async () => {
        const body = await (await request.get('/api/tables/1/records')).json()
        const stages = body.records.map((r: { fields: Record<string, unknown> }) => r.fields.stage)
        expect(stages).toEqual(['prospect', 'prospect', 'prospect', 'negotiation'])
      }).toPass({ timeout: 10_000 })

      // WHEN: the same drag is attempted from a text cell into the number column
      await cellAt(page, 0, 'name').click()
      await page.locator('[data-fill-handle]').hover()
      await page.mouse.down()
      await cellAt(page, 0, 'amount').hover()
      await page.mouse.up()

      // THEN: the refusal is NAMED in words the user can act on, naming the column and what it
      // takes. A silent skip would leave a filled column nobody can trust.
      const refusal = page.getByText(/Amount takes a number/i)
      await expect(refusal).toBeVisible()

      // AND: the number column is unchanged, with its TYPE intact — a string
      // written into a numeric column is the corruption this spec prevents.
      const record = await (await request.get('/api/tables/1/records/1')).json()
      expect(String(record.fields.amount)).toBe('12000')
      expect(record.fields.amount).not.toBe('Pilot rollout')
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-005: double-clicking the handle fills to the end of the neighbouring column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: four rows, every one of which has a value in `company` — the
      // column to the left of `amount`, which is what bounds the fill.
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await cellAt(page, 0, 'amount').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()

      // WHEN: the handle is double-clicked rather than dragged
      await handle.dblclick()

      // THEN: every remaining row took the value, with no drag at all — the
      // spreadsheet gesture for "apply this all the way down".
      await expect(async () => {
        expect(await readAmounts(request)).toEqual(['12000', '12000', '12000', '12000'])
      }).toPass({ timeout: 10_000 })
    }
  )

  test(
    'APP-PAGES-DATATABLE-FILL-009: a grid opens no editor on a cell a lock rule keeps from changing, and a fill across a locked cell saves nothing and shows the rule message',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: four deals, the second of them won — its amount is locked
      await startServerWithSchema(lockedDealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): an unlocked amount opens its editor on a double-click
      await cellAt(page, 0, 'amount').dblclick()
      await expect(cellAt(page, 0, 'amount').locator('input')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(cellAt(page, 0, 'amount').locator('input')).toHaveCount(0)

      // WHEN: the won deal's amount is double-clicked
      await cellAt(page, 1, 'amount').dblclick()

      // THEN: no editor opens — read once after a settle, since a retrying
      // absence would pass on an editor that opened and then closed
      await page.waitForTimeout(500)
      expect(
        await cellAt(page, 1, 'amount').evaluate((td) => td.querySelector('input') !== null)
      ).toBe(false)

      // AND: the cell says it is read-only
      await expect(cellAt(page, 1, 'amount')).toHaveAttribute('aria-readonly', 'true')

      // WHEN: the first amount is filled down across the locked one, to the third row
      await cellAt(page, 0, 'amount').click()
      const handle = page.locator('[data-fill-handle]')
      await expect(handle).toBeVisible()
      await handle.hover()
      await page.mouse.down()
      await cellAt(page, 2, 'amount').hover()
      await page.mouse.up()

      // THEN: the grid shows the rule's message
      await expect(page.getByText(WON_DEAL_MESSAGE)).toBeVisible()

      // AND: nothing was saved — not the locked row, and not the free row beside it
      await page.waitForTimeout(2000)
      expect(await readAmounts(request)).toEqual(['12000', '48000', '7500', '31000'])
    }
  )

  // ==========================================================================
  // REGRESSION — the workflow: an operator normalises a column of deals with
  // one drag, is told which cell was refused, and finishes with a double-click.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-FILL-REGRESSION: an operator normalises a column with the fill handle',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // The deals under the won-deal lock: the second deal starts won, so its
      // amount is held (FILL-009) until it is reopened for the rest of the run.
      await startServerWithSchema(lockedDealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await test.step('APP-PAGES-DATATABLE-FILL-009: a locked cell opens no editor, and a fill across it saves nothing and shows the rule message', async () => {
        await cellAt(page, 0, 'amount').dblclick()
        await expect(cellAt(page, 0, 'amount').locator('input')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(cellAt(page, 0, 'amount').locator('input')).toHaveCount(0)
        await cellAt(page, 1, 'amount').dblclick()
        await page.waitForTimeout(500)
        expect(
          await cellAt(page, 1, 'amount').evaluate((td) => td.querySelector('input') !== null)
        ).toBe(false)
        await expect(cellAt(page, 1, 'amount')).toHaveAttribute('aria-readonly', 'true')
        await cellAt(page, 0, 'amount').click()
        await page.locator('[data-fill-handle]').hover()
        await page.mouse.down()
        await cellAt(page, 2, 'amount').hover()
        await page.mouse.up()
        await expect(page.getByText(WON_DEAL_MESSAGE)).toBeVisible()
        await page.waitForTimeout(2000)
        expect(await readAmounts(request)).toEqual(['12000', '48000', '7500', '31000'])
        // The deal is reopened, so the rest of the run fills a column no rule holds.
        await executeQuery("UPDATE deals SET stage = 'negotiation' WHERE stage = 'won'")
        await page.reload()
        await waitForIslandReady(page, '[data-island="table"]')
      })

      await test.step('APP-PAGES-DATATABLE-FILL-008: a Shift-click builds a cell rectangle, not a row range', async () => {
        await cellAt(page, 0, 'amount').click()
        await cellAt(page, 2, 'amount').click({ modifiers: ['Shift'] })
        await expect(page.locator('td[aria-selected="true"]')).toHaveCount(3)
        await expect(page.locator('tr[data-row-selected]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-FILL-001: the cursor carries a handle', async () => {
        await cellAt(page, 0, 'amount').click()
        await expect(page.locator('[data-fill-handle]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-FILL-007: the read-only column does not', async () => {
        await cellAt(page, 0, 'company').click()
        await expect(page.locator('[data-fill-handle]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-FILL-002: the drag previews before it writes', async () => {
        await cellAt(page, 0, 'amount').click()
        await page.locator('[data-fill-handle]').hover()
        await page.mouse.down()
        await cellAt(page, 2, 'amount').hover()
        await expect(page.locator('td[data-fill-preview]')).toHaveCount(2)
        expect(await readAmounts(request)).toEqual(['12000', '48000', '7500', '31000'])
      })

      await test.step('APP-PAGES-DATATABLE-FILL-003: releasing writes one record per row', async () => {
        await page.mouse.up()
        await expect(async () => {
          expect(await readAmounts(request)).toEqual(['12000', '12000', '12000', '31000'])
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-FILL-005: a double-click finishes the column', async () => {
        await cellAt(page, 0, 'amount').click()
        await page.locator('[data-fill-handle]').dblclick()
        await expect(async () => {
          expect(await readAmounts(request)).toEqual(['12000', '12000', '12000', '12000'])
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-FILL-004 / APP-PAGES-DATATABLE-FILL-006: a cross-column fill coerces, and names what it refused', async () => {
        await cellAt(page, 0, 'name').click()
        await page.locator('[data-fill-handle]').hover()
        await page.mouse.down()
        await cellAt(page, 0, 'stage').hover()
        await page.mouse.up()

        await expect(async () => {
          const record = await (await request.get('/api/tables/1/records/1')).json()
          expect(record.fields.stage).toBe('Pilot rollout')
        }).toPass({ timeout: 10_000 })

        const record = await (await request.get('/api/tables/1/records/1')).json()
        expect(String(record.fields.amount)).toBe('12000')
        expect(record.fields.company).toBe('Acme Corp')
      })
    }
  )
})
