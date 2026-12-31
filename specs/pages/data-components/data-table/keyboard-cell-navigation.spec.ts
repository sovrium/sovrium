/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectAtRest } from '@/specs/fixtures/in-flight'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for **keyboard cell navigation** in the table grid.
 *
 * Source: src/presentation/islands/data-table/data-row.tsx
 *   → src/presentation/islands/data-table/island/table-content.tsx
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV
 *
 * A cell CURSOR is a subject of its own, beside the editing, selection, configuration and nesting
 * that `interactions-and-configuration.spec.ts` covers.
 *
 * Enter / F2 opening the editor is NOT re-asserted here (`data-row.tsx`); neither is row SELECTION,
 * whose `aria-selected` sits on the `<tr>` and means something else than a cursor.
 *
 * THE CONTRACT:
 *
 *   K1  One cursor moves over the cells. Arrow / Home / End / PageUp / PageDown
 *       move it; the body scrolls only if the destination is out of view, and
 *       the PAGE never scrolls in response to a navigation key the grid handled.
 *   K2  The cursor stops at the edges. No wrap, no scroll trap.
 *   K3  Enter commits and moves DOWN one row. Escape cancels and KEEPS the
 *       cell as the cursor. Neither ever returns focus to `document.body`.
 *   K4  Tab and Shift-Tab commit and move one editable cell right / left, and
 *       are exact inverses. Tab at the row end wraps to the first editable cell
 *       of the NEXT row.
 *   K5  The grid is ONE tab stop: cells carry `tabindex="-1"` and only the
 *       cursor carries `tabindex="0"`.
 *   K6  `role="grid"`, `role="gridcell"` and `aria-selected` on the cursor are
 *       UNCONDITIONAL. They do not wait on an `aria-label` being configured.
 *
 * Every movement spec (`-001`..`-009`) opens with a CONTROL assertion that clicking a cell focuses
 * it, so the first line that can fail in each is the assertion after the keypress — the behaviour
 * the spec is named for — rather than a shared setup step. `-010` and `-011` assert static DOM
 * facts and need no cursor at all.
 *
 * NO SNAPSHOT ASSERTIONS. Position is read from `aria-selected` and from
 * `document.activeElement`, never from a pixel or an ARIA-tree baseline.
 */

/** Twelve rows: enough that PageDown has somewhere to land and an edge to stop at. */
const SEED_ROWS = [
  ['Pilot rollout', 'Acme Corp', '12000', 'prospect'],
  ['Annual renewal', 'Acme Studio', '48000', 'won'],
  ['Scanner fleet', 'Lorem Scan SARL', '7500', 'prospect'],
  ['Depot retrofit', 'Northwind', '31000', 'negotiation'],
  ['Kiosk pilot', 'Grace Industries', '9800', 'prospect'],
  ['Support uplift', 'Acme Corp', '4200', 'won'],
  ['Warehouse scan', 'Lorem Scan SARL', '15600', 'negotiation'],
  ['Fleet renewal', 'Northwind', '52000', 'prospect'],
  ['Onboarding pack', 'Grace Industries', '3100', 'won'],
  ['Extension phase 2', 'Acme Studio', '22400', 'negotiation'],
  ['Regional rollout', 'Northwind', '76000', 'prospect'],
  ['Audit retainer', 'Acme Corp', '18000', 'won'],
] as const

/**
 * A grid with four columns, two editable and two not — so a spec can tell
 * "the cursor crossed a read-only column" from "the cursor stopped".
 */
const dealsApp = {
  name: 'datatable-keyboard-nav',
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
          dataSource: { table: 'deals', pagination: { pageSize: 100 } },
          columns: [
            { field: 'name', label: 'Deal', editable: true },
            { field: 'company', label: 'Company' },
            { field: 'amount', label: 'Amount', editable: true },
            { field: 'stage', label: 'Stage' },
          ],
        },
      ],
    },
  ],
} as const

const seedDeals = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  const values = SEED_ROWS.map(
    ([name, company, amount, stage]) => `('${name}', '${company}', ${amount}, '${stage}')`
  ).join(', ')
  await executeQuery(`INSERT INTO deals (name, company, amount, stage) VALUES ${values}`)
}

/** The cursor, as the contract defines it: the one cell carrying `aria-selected="true"`. */
const cursor = (page: Page) => page.locator('td[aria-selected="true"]')

/** Which cell the browser considers focused, as `"<field>|<text>"`. */
const focusedCell = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el.tagName !== 'TD') return `NOT-A-CELL:${el?.tagName ?? 'null'}`
    return `${el.getAttribute('data-field') ?? '?'}|${(el.textContent ?? '').trim()}`
  })

/**
 * Wait until the cursor has settled on `cell`.
 *
 * The plain navigation keys need no wait: `useGridCursorHandlers`
 * (`src/presentation/islands/data-table/island/use-grid-cursor.ts`) focuses the
 * destination SYNCHRONOUSLY, inside the keypress. Every cursor move an EDITOR
 * gesture causes — Enter-commit, Tab, Shift-Tab, Escape — lands its focus in a
 * React effect instead: `useCursorFocus` asks for it through a state bump, so
 * the cell is focused a render later. Reading `document.activeElement` on the
 * next line therefore samples a window, not a settled state.
 */
const expectCursorOn = async (page: Page, cell: string): Promise<void> => {
  await expect.poll(() => focusedCell(page), { timeout: 10_000 }).toBe(cell)
}

/** The editor open on the cursor cell, if there is one. */
const openEditor = (page: Page) => page.locator('td[aria-selected="true"] input')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV: Keyboard cell navigation', () => {
  test(
    'APP-PAGES-DATATABLE-KEYNAV-001: ArrowDown moves the cursor one row without scrolling the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a twelve-row grid
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): clicking a cell focuses it, so a failure below is a missing key handler,
      // not a grid that never took focus at all.
      const first = page.locator('td[data-field="name"]').first()
      await first.click()
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // AND (control): the page is at the top, so a scroll below is caused by
      // the keypress and by nothing else.
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // WHEN: ArrowDown is pressed
      await page.keyboard.press('ArrowDown')

      // THEN: the cursor is on the next row in the same column.
      expect(await focusedCell(page)).toBe('name|Annual renewal')
      await expect(cursor(page)).toHaveCount(1)
      await expect(cursor(page)).toHaveAttribute('data-field', 'name')

      // AND: the grid consumed the key — the PAGE did not scroll. The browser's default scroll runs
      // unless the handler calls `preventDefault`, and a reader would see the arrow keys move the
      // whole page instead of the cell.
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // AND: ArrowUp is the exact inverse.
      await page.keyboard.press('ArrowUp')
      expect(await focusedCell(page)).toBe('name|Pilot rollout')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-002: ArrowRight and ArrowLeft cross read-only columns',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid whose second column (`company`) is NOT editable
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      const first = page.locator('td[data-field="name"]').first()
      await first.click()
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // WHEN: ArrowRight is pressed
      await page.keyboard.press('ArrowRight')

      // THEN: the cursor lands on the read-only column. The cursor is a
      // POSITION, not an edit affordance — skipping non-editable columns would
      // make the grid unreadable by keyboard, which is the whole point of K1.
      expect(await focusedCell(page)).toBe('company|Acme Corp')

      // AND: it continues to the next editable column rather than stopping.
      await page.keyboard.press('ArrowRight')
      expect(await focusedCell(page)).toBe('amount|12000')

      // AND: ArrowLeft retraces the same path, read-only column included.
      await page.keyboard.press('ArrowLeft')
      expect(await focusedCell(page)).toBe('company|Acme Corp')
      await page.keyboard.press('ArrowLeft')
      expect(await focusedCell(page)).toBe('name|Pilot rollout')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-003: Home and End jump to the first and last cell of the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a twelve-row grid
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the cursor sits mid-row, on row 2
      const midCell = page
        .locator('tbody tr[data-row-id]')
        .nth(1)
        .locator('td[data-field="company"]')
      await midCell.click()
      expect(await focusedCell(page)).toBe('company|Acme Studio')

      // WHEN: End is pressed
      await page.keyboard.press('End')

      // THEN: the cursor is on the LAST cell of the SAME row — the row must not
      // change, which is what separates End from "go to the end of the grid".
      expect(await focusedCell(page)).toBe('stage|won')

      // WHEN: Home is pressed
      await page.keyboard.press('Home')

      // THEN: the first cell of that same row
      expect(await focusedCell(page)).toBe('name|Annual renewal')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-004: PageDown and PageUp move a viewport of rows and land on a real row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a twelve-row grid
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      const first = page.locator('td[data-field="name"]').first()
      await first.click()
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // WHEN: PageDown is pressed
      await page.keyboard.press('PageDown')

      // THEN: the cursor moved DOWN by more than one row — the distinguishing
      // property of PageDown against ArrowDown — and stayed in its column.
      const afterPageDown = await focusedCell(page)
      expect(afterPageDown).not.toBe('name|Pilot rollout')
      expect(afterPageDown).not.toBe('name|Annual renewal')
      expect(afterPageDown.startsWith('name|')).toBe(true)

      // AND: it landed on a REAL row, never past the end. Asserted as the
      // cursor still existing in the body: a cursor that ran off the end would
      // leave no `aria-selected` cell at all.
      await expect(cursor(page)).toHaveCount(1)
      expect(SEED_ROWS.some(([name]) => afterPageDown === `name|${name}`)).toBe(true)

      // WHEN: PageDown is pressed repeatedly past the end
      await page.keyboard.press('PageDown')
      await page.keyboard.press('PageDown')
      await page.keyboard.press('PageDown')

      // THEN: it clamps on the last row rather than losing the cursor
      expect(await focusedCell(page)).toBe('name|Audit retainer')

      // WHEN: PageUp is pressed the same number of times plus one
      await page.keyboard.press('PageUp')
      await page.keyboard.press('PageUp')
      await page.keyboard.press('PageUp')
      await page.keyboard.press('PageUp')
      await page.keyboard.press('PageUp')

      // THEN: it clamps on the first row
      expect(await focusedCell(page)).toBe('name|Pilot rollout')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-005: the cursor stops at the grid edges and never wraps',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the cursor on the top-left cell
      const first = page.locator('td[data-field="name"]').first()
      await first.click()
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // WHEN: ArrowUp is pressed at the top row
      await page.keyboard.press('ArrowUp')

      // THEN: the cursor stays put. It does NOT wrap to the last row, and it
      // does not escape into the header — a wrap would make a long grid
      // impossible to leave by keyboard.
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // WHEN: ArrowLeft is pressed in the first column
      await page.keyboard.press('ArrowLeft')

      // THEN: still put — no wrap to the previous row's last column
      expect(await focusedCell(page)).toBe('name|Pilot rollout')

      // WHEN: the cursor is taken to the bottom-right corner
      const lastRow = page.locator('tbody tr[data-row-id]').last()
      await lastRow.locator('td[data-field="stage"]').click()
      expect(await focusedCell(page)).toBe('stage|won')

      // THEN: ArrowDown and ArrowRight both hold position
      await page.keyboard.press('ArrowDown')
      expect(await focusedCell(page)).toBe('stage|won')
      await page.keyboard.press('ArrowRight')
      expect(await focusedCell(page)).toBe('stage|won')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-006: Enter commits the edit and drops the cursor one row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the editor is open on row 1 of an editable column. Enter and F2 opening the editor
      // (`data-row.tsx`) are not what this spec is about.
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.click()
      await page.keyboard.press('Enter')
      const editor = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(editor).toBeVisible()

      // WHEN: a new value is typed and committed with Enter
      await editor.fill('Pilot rollout v2')
      await editor.press('Enter')

      // THEN: the write reached the DATABASE, read back through the API — a
      // repainted cell over an unwritten row is the exact "confident and wrong"
      // shape this suite exists to catch.
      await expect(async () => {
        const record = await (await request.get('/api/tables/1/records/1')).json()
        expect(record.fields.name).toBe('Pilot rollout v2')
      }).toPass({ timeout: 10_000 })

      // AND: the cursor DROPPED ONE ROW, ready for the next value in the same column, so typing a
      // column of twelve values needs no mouse click. Polled: a commit moves the cursor from a
      // React effect, a render after the keypress.
      await expectCursorOn(page, 'name|Annual renewal')

      // AND: focus is emphatically not on the body. Asserted separately from
      // the position so the failure says WHICH of the two went wrong.
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-007: Escape cancels the edit and keeps the cell as the cursor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a twelve-row grid
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.click()
      await page.keyboard.press('Enter')
      const editor = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(editor).toBeVisible()

      // WHEN: a draft is typed and then abandoned with Escape
      await editor.fill('this must never be written')
      await editor.press('Escape')

      // THEN: the editor closed and the draft was discarded — nothing written
      await expect(editor).toBeHidden()
      const record = await (await request.get('/api/tables/1/records/1')).json()
      expect(record.fields.name).toBe('Pilot rollout')

      // AND: the cursor is still on the cell that was being edited, so the next keypress continues
      // from where the reader was. Polled: Escape returns the cursor from a React effect, not
      // inline.
      await expectCursorOn(page, 'name|Pilot rollout')
      await expect(cursor(page)).toHaveCount(1)

      // AND (the discriminator): a following ArrowDown moves the cursor rather
      // than scrolling the document, which is only possible if focus was kept.
      await page.keyboard.press('ArrowDown')
      expect(await focusedCell(page)).toBe('name|Annual renewal')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-008: Shift-Tab is the exact inverse of Tab',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the editor is open on the FIRST editable column of row 1
      const nameCell = page.locator('td[data-field="name"]').first()
      await nameCell.click()
      await page.keyboard.press('Enter')
      const nameEditor = nameCell.locator('input, textarea, [contenteditable="true"]')
      await expect(nameEditor).toBeVisible()

      // WHEN: Tab commits and moves right (`use-inline-save-wiring.ts`), the CONTROL for the other
      // half.
      await nameEditor.press('Tab')
      const amountCell = page
        .locator('tbody tr[data-row-id]')
        .first()
        .locator('td[data-field="amount"]')
      const amountEditor = amountCell.locator('input, textarea, [contenteditable="true"]')
      await expect(amountEditor).toBeVisible()

      // WHEN: Shift-Tab is pressed from there
      await amountEditor.press('Shift+Tab')

      // THEN: the cursor returned to the cell Tab came from AND its editor is open — the exact
      // inverse, not the browser's own DOM tab order, which would land on the previous `<td>` with
      // no editor. A reader who overshoots by one cell gets back without the mouse.
      await expect(nameEditor).toBeVisible()
      await expect(amountEditor).toBeHidden()
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-009: Tab at the row end wraps to the next row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN: the editor is open on the LAST editable column of row 1
      const amountCell = page
        .locator('tbody tr[data-row-id]')
        .first()
        .locator('td[data-field="amount"]')
      await amountCell.click()
      await page.keyboard.press('Enter')
      const amountEditor = amountCell.locator('input, textarea, [contenteditable="true"]')
      await expect(amountEditor).toBeVisible()

      // WHEN: Tab is pressed with no editable column to the right
      await amountEditor.press('Tab')

      // THEN: it WRAPS to the first editable cell of the NEXT row, with its editor open — so a
      // whole record can be typed without the mouse.
      const nextRowName = page
        .locator('tbody tr[data-row-id]')
        .nth(1)
        .locator('td[data-field="name"]')
      await expect(nextRowName.locator('input, textarea, [contenteditable="true"]')).toBeVisible()
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY')
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-010: the grid is a single tab stop',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a twelve-row, four-column grid — 48 cells
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)

      // WHEN: the grid page loads
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // GIVEN (control): the grid really did render all twelve rows, so a low
      // tab-stop count below cannot be an empty grid passing vacuously.
      await expect(page.locator('tbody tr[data-row-id]')).toHaveCount(12)

      // THEN: exactly ONE cell is in the document tab order — the cursor. A reader tabbing past the
      // grid crosses it in one keystroke, not one per cell.
      await expect(page.locator('td[tabindex="0"]')).toHaveCount(1)

      // AND: every other cell is focusable only programmatically. Asserted as
      // "no cell is left with no tabindex at all", which is what distinguishes
      // a real roving tabindex from simply deleting the attribute.
      await expect(page.locator('td[tabindex="-1"]')).toHaveCount(47)

      // AND: the one tab stop is the cursor, not an arbitrary cell.
      await expect(page.locator('td[tabindex="0"][aria-selected="true"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-011: grid ARIA roles do not wait on an aria-label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid with NO `ariaLabel` configured — the default shape. The grid semantics must
      // not wait on an accessible name, or a screen reader would announce a plain table.
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the table is a grid regardless
      await expect(page.getByRole('grid')).toHaveCount(1)

      // AND: its cells are gridcells. Asserted with a count rather than a
      // presence check so a single stray `role="gridcell"` cannot satisfy it.
      await expect(page.locator('td[role="gridcell"]')).toHaveCount(48)

      // AND: position is announced. `aria-rowcount` must report the whole
      // result set, which is the only thing that makes a paged grid navigable.
      await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '13')

      // WHEN: a cell is clicked
      await page.locator('td[data-field="company"]').first().click()

      // THEN: exactly one cell carries the cursor marker. `aria-selected` on `<tr>` means row
      // SELECTION; this asserts the CELL level, which is a different axis.
      await expect(page.locator('td[aria-selected="true"]')).toHaveCount(1)
      await expect(page.locator('td[aria-selected="true"]')).toHaveAttribute(
        'data-field',
        'company'
      )
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-012: a slow write closes only the cell it was saving — the next cell keeps the editor and the keystrokes typed into it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve-row grid, with every record WRITE held open long
      // enough that the operator gets ahead of it. Enter commits without
      // waiting for the round trip (that is what makes `-006` possible), so
      // the next cell can be opened and typed into while the first write is
      // still in flight — the ordinary state of a fast typist on a slow link.
      //
      // The pattern matches the cell PATCH (`/api/tables/:id/records/:id`) and
      // nothing else: a single `*` stops at a path segment, so the grid's own
      // `GET /api/tables/1/records?…` list load is untouched and the page still
      // paints immediately.
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.route('**/api/tables/*/records/*', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.continue()
      })
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      // WHEN: the first cell is committed with Enter...
      const firstWrite = page.waitForResponse(
        (res) => res.request().method() === 'PATCH' && res.url().includes('/records/')
      )
      const firstCell = page.locator('td[data-field="name"]').first()
      await firstCell.click()
      await page.keyboard.press('Enter')
      const firstEditor = firstCell.locator('input')
      await expect(firstEditor).toBeVisible()
      await firstEditor.fill('Pilot rollout v2')
      await firstEditor.press('Enter')

      // ...and the operator, without waiting, opens the cell Enter just moved
      // to and types into it.
      await page.keyboard.press('Enter')
      const secondEditor = page.locator('td[aria-selected="true"] input')
      await expect(secondEditor).toBeVisible()
      await secondEditor.fill('Annual renewal v2')

      // WHEN: the held write finally returns, while the second editor is open.
      const written = await firstWrite
      expect(written.ok()).toBe(true)
      // React flushes the completion on the next tick; without this settle the assertions below
      // would read the DOM before a wrong close could run and pass for the wrong reason.
      await page.waitForTimeout(500)

      // THEN: the second editor is STILL open and still holds every keystroke. The returning write
      // closes its OWN cell, never whichever editor happens to be open.
      await expect(secondEditor).toBeVisible()
      await expect(secondEditor).toHaveValue('Annual renewal v2')

      // AND (control): the first write did land, so the assertion above cannot be satisfied by a
      // save that simply never happened. `request` is a separate context, so the route delay does
      // not apply to this read.
      const first = await (await request.get('/api/tables/1/records/1')).json()
      expect(first.fields.name).toBe('Pilot rollout v2')

      // AND: committing the second cell writes it too — the editor that
      // survived is a live one, not an orphaned input.
      await secondEditor.press('Enter')
      await expect(async () => {
        const second = await (await request.get('/api/tables/1/records/2')).json()
        expect(second.fields.name).toBe('Annual renewal v2')
      }).toPass({ timeout: 10_000 })
    }
  )

  // ==========================================================================
  // REGRESSION — the workflow the eleven specs above exist to make possible:
  // an operator repricing a column of deals without ever reaching for the mouse.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-KEYNAV-REGRESSION: an operator retypes a column of deals using only the keyboard',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the twelve-row grid, reached once with the mouse and never again
      await startServerWithSchema(dealsApp)
      await seedDeals(executeQuery)
      await page.goto('/deals')
      await waitForIslandReady(page, '[data-island="table"]')

      await test.step('APP-PAGES-DATATABLE-KEYNAV-011: the grid announces itself as a grid', async () => {
        await expect(page.getByRole('grid')).toHaveCount(1)
        await expect(page.locator('td[role="gridcell"]')).toHaveCount(48)
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-010: the whole grid is one tab stop', async () => {
        await expect(page.locator('td[tabindex="0"]')).toHaveCount(1)
        await expect(page.locator('td[tabindex="-1"]')).toHaveCount(47)
      })

      await page.locator('td[data-field="name"]').first().click()

      await test.step('APP-PAGES-DATATABLE-KEYNAV-002: cross to the Amount column, over a read-only one', async () => {
        await page.keyboard.press('ArrowRight')
        expect(await focusedCell(page)).toBe('company|Acme Corp')
        await page.keyboard.press('ArrowRight')
        expect(await focusedCell(page)).toBe('amount|12000')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-005: the cursor holds at the top edge', async () => {
        await page.keyboard.press('ArrowUp')
        expect(await focusedCell(page)).toBe('amount|12000')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-006: reprice three rows, Enter walking down the column', async () => {
        const repriced = ['13000', '49000', '8000']
        for (const value of repriced) {
          // Enter opens the editor only when it reaches the CELL. After the
          // previous commit the grid is briefly still in edit mode, and an Enter
          // arriving then would be answered by the dying input instead — so the
          // next `td[aria-selected="true"] input` resolved below could be the
          // OLD editor, and the value would be typed into the wrong cell.
          await expect(page.locator('td input')).toHaveCount(0)
          await page.keyboard.press('Enter')
          const editor = openEditor(page)
          await expect(editor).toBeVisible()
          await editor.fill(value)
          await editor.press('Enter')
        }
        // The cursor walked from row 1 to row 4 without a single click.
        await expectCursorOn(page, 'amount|31000')

        await expect(async () => {
          for (const [index, value] of repriced.entries()) {
            const record = await (await request.get(`/api/tables/1/records/${index + 1}`)).json()
            expect(String(record.fields.amount)).toBe(value)
          }
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-007: an abandoned edit leaves the cursor where it was', async () => {
        await page.keyboard.press('Enter')
        const editor = page.locator('td[aria-selected="true"] input')
        // Wait for the editor the way `-006` and `-008` do. `fill()` auto-waits,
        // but it resolves the locator against whichever cell is selected at that
        // instant, so a slow mount would report as an Escape failure here.
        await expect(editor).toBeVisible()
        await editor.fill('999999')
        await editor.press('Escape')
        await expectCursorOn(page, 'amount|31000')
        const record = await (await request.get('/api/tables/1/records/4')).json()
        expect(String(record.fields.amount)).toBe('31000')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-003: Home and End reach both ends of the row', async () => {
        await page.keyboard.press('End')
        expect(await focusedCell(page)).toBe('stage|negotiation')
        await page.keyboard.press('Home')
        expect(await focusedCell(page)).toBe('name|Depot retrofit')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-008: Tab and Shift-Tab are inverses', async () => {
        await page.keyboard.press('Enter')
        const nameEditor = openEditor(page)
        await expect(nameEditor).toBeVisible()
        await nameEditor.press('Tab')
        await expect.poll(() => focusedCell(page), { timeout: 10_000 }).toContain('amount|')
        await openEditor(page).press('Shift+Tab')
        await expect.poll(() => focusedCell(page), { timeout: 10_000 }).toContain('name|')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-009: Tab off the row end starts the next record', async () => {
        await openEditor(page).press('Tab')
        await openEditor(page).press('Tab')
        await expectCursorOn(page, 'name|Kiosk pilot')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-004: PageDown reaches the end of the grid', async () => {
        // `-009` deliberately leaves an editor OPEN: Tab-to-next moves the
        // cursor AND opens the editor on the cell it lands on, and that input
        // focuses ITSELF from a mount effect (`useTextEditorState`). `-009`
        // asserts the CELL holds focus, which is true in the window before that
        // effect runs — so the editor may not have taken focus yet here.
        //
        // A bare `keyboard.press('Escape')` into that window lands on the `<td>`, which has no
        // Escape handler and so cancels nothing; the editor then mounts, takes focus, and every
        // PageDown after it is DROPPED, because `useGridCursorHandlers` returns unless the event
        // target is the cell itself. Cancel from the editor, which `press` focuses first, then wait
        // for the grid to be out of edit mode with the cursor back on a cell.
        await expect(openEditor(page)).toBeVisible()
        await openEditor(page).press('Escape')
        await expect(page.locator('td input')).toHaveCount(0)
        await expectCursorOn(page, 'name|Kiosk pilot')

        await page.keyboard.press('PageDown')
        await page.keyboard.press('PageDown')
        await page.keyboard.press('PageDown')
        expect(await focusedCell(page)).toBe('name|Audit retainer')
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-001: the page never scrolled under the operator', async () => {
        // Every movement above was consumed by the grid. A page that scrolled would mean the arrows
        // moved the whole document.
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-012: the operator outruns a slow write and keeps every keystroke', async () => {
        // A fresh session on the same grid. The steps above deliberately leave
        // the grid mid-gesture — `-009` walks off a row end with an editor still
        // open — and this step is about which editor a returning write closes,
        // so it must start from exactly one open editor and no other.
        await page.reload()
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.locator('td input')).toHaveCount(0)
        await page.locator('td[data-field="name"]').first().click()
        expect(await focusedCell(page)).toBe('name|Pilot rollout')

        // Hold the cell PATCH open so the operator gets ahead of it. The single
        // `*` stops at a segment, so the grid's list load is untouched.
        await page.route('**/api/tables/*/records/*', async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1500))
          await route.continue()
        })
        const firstWrite = page.waitForResponse(
          (res) => res.request().method() === 'PATCH' && res.url().includes('/records/')
        )

        await page.keyboard.press('Enter')
        const firstEditor = page.locator('td[aria-selected="true"] input')
        await expect(firstEditor).toBeVisible()
        await firstEditor.fill('Pilot rollout v2')
        await firstEditor.press('Enter')

        await page.keyboard.press('Enter')
        const secondEditor = page.locator('td[aria-selected="true"] input')
        await expect(secondEditor).toBeVisible()
        await secondEditor.fill('Annual renewal v2')

        expect((await firstWrite).ok()).toBe(true)
        await page.waitForTimeout(500)

        // The returning write closed its OWN cell and left this one alone.
        await expect(secondEditor).toBeVisible()
        await expect(secondEditor).toHaveValue('Annual renewal v2')
        await secondEditor.press('Enter')
        await page.unroute('**/api/tables/*/records/*')

        await expect(async () => {
          const first = await (await request.get('/api/tables/1/records/1')).json()
          expect(first.fields.name).toBe('Pilot rollout v2')
          const second = await (await request.get('/api/tables/1/records/2')).json()
          expect(second.fields.name).toBe('Annual renewal v2')
        }).toPass({ timeout: 10_000 })
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-013: a row action pressed from the keyboard keeps the focus on its button', async () => {
        await startServerWithSchema(shippingDeskApp, { freshDatabase: true })
        await executeQuery(SHIPPING_ROWS)
        await page.goto('/shipping')
        await waitForIslandReady(page)
        const row = page.locator('tbody tr[data-row-id]', { hasText: 'ORD-102' })
        const ship = shipButtonOf(page, 'ORD-102')
        await ship.focus()
        await page.keyboard.press('Enter')
        await expect(row.getByRole('cell', { name: 'shipped', exact: true })).toBeVisible()
        await expectAtRest(ship, 'Mark Shipped')
        await expect(ship).toBeFocused()
      })

      await test.step('APP-PAGES-DATATABLE-KEYNAV-014: when the row no longer offers the action, the focus stays in the row', async () => {
        await startServerWithSchema(pendingOnlyShippingApp, { freshDatabase: true })
        await executeQuery(SHIPPING_ROWS)
        await page.goto('/shipping')
        await waitForIslandReady(page)
        const row = page.locator('tbody tr[data-row-id]', { hasText: 'ORD-101' })
        await row.getByRole('button', { name: 'Mark Shipped' }).focus()
        await page.keyboard.press('Enter')
        await expect(row.getByRole('button', { name: 'Mark Shipped' })).toHaveCount(0)
        await expect.poll(() => focusedRowId(page)).toBe('101')
      })
    }
  )
})

/** An orders grid whose rows carry a Mark Shipped action. */
const shippingDeskApp = {
  name: 'shipping-desk',
  tables: [
    {
      name: 'orders',
      fields: [
        { name: 'order_number', type: 'single-line-text' },
        { name: 'customer', type: 'single-line-text' },
        { name: 'status', type: 'single-select', options: ['pending', 'shipped'] },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'shipping',
      path: '/shipping',
      meta: { lang: 'en-GB', title: 'Shipping desk', description: 'Ship the open orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders', sort: [{ field: 'order_number', direction: 'asc' }] },
          columns: [
            { field: 'order_number', label: 'Order #' },
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Mark Shipped',
                  icon: 'truck',
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'orders',
                    data: { status: 'shipped' },
                    onSuccess: { toast: { message: 'Order shipped', variant: 'success' } },
                    onError: { toast: { message: 'Could not ship the order', variant: 'error' } },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

const SHIPPING_ROWS = [
  "INSERT INTO orders (id, order_number, customer, status) VALUES (101, 'ORD-101', 'Atelier Dupont', 'pending')",
  "INSERT INTO orders (id, order_number, customer, status) VALUES (102, 'ORD-102', 'Boulangerie Martin', 'pending')",
]

/** The Mark Shipped button of the row for `orderNumber`, whatever it currently reads. */
const shipButtonOf = (page: Page, orderNumber: string) =>
  page
    .locator('tbody tr[data-row-id]', { hasText: orderNumber })
    .getByRole('button', { name: /Mark Shipped|Saving/ })

// ============================================================================
// A row action keeps the reader's place (APP-PAGES-DATATABLE-KEYNAV-013, -014)
//
// A successful row action re-reads the grid, and the re-read draws the row's buttons again as new
// elements. The focus must stay on the pressed one rather than fall to <body>, which would throw a
// keyboard reader back to the top of the page. A refused press keeps it too
// (APP-PAGES-DATATABLE-107).
// ============================================================================

/** The shipping desk with Mark Shipped offered only on orders still pending. */
const pendingOnlyShippingApp = {
  ...shippingDeskApp,
  name: 'shipping-desk-pending-only',
  pages: [
    {
      ...shippingDeskApp.pages[0],
      components: [
        {
          ...shippingDeskApp.pages[0].components[0],
          columns: [
            { field: 'order_number', label: 'Order #' },
            { field: 'customer', label: 'Customer' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Mark Shipped',
                  visibleWhen: { field: 'status', eq: 'pending' },
                  action: {
                    type: 'crud',
                    operation: 'update',
                    table: 'orders',
                    data: { status: 'shipped' },
                    onSuccess: { toast: { message: 'Order shipped', variant: 'success' } },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** The record id of the row the focus sits in, or `null` outside every row. */
const focusedRowId = (page: Page) =>
  page.evaluate(
    () => document.activeElement?.closest('tr[data-row-id]')?.getAttribute('data-row-id') ?? null
  )

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-KEYBOARD-NAV: a row action keeps the reader’s place', () => {
  test(
    'APP-PAGES-DATATABLE-KEYNAV-013: a row action pressed from the keyboard keeps the focus on that row’s button once the saved grid is read again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: two pending orders on the shipping desk, a keyboard reader on
      // ORD-102's Mark Shipped
      await startServerWithSchema(shippingDeskApp)
      await executeQuery(SHIPPING_ROWS)
      await page.goto('/shipping')
      await waitForIslandReady(page)
      const row = page.locator('tbody tr[data-row-id]', { hasText: 'ORD-102' })
      const shipSecond = shipButtonOf(page, 'ORD-102')
      await shipSecond.focus()
      // CONTROL: the focus is where the reader put it before the press
      await expect(shipSecond).toBeFocused()

      // WHEN: they press Enter and the update is saved
      await page.keyboard.press('Enter')

      // THEN: the grid has been read again — the row now says shipped …
      await expect(row.getByRole('cell', { name: 'shipped', exact: true })).toBeVisible()
      await expect(page.locator('[data-toast]', { hasText: 'Order shipped' })).toBeVisible()
      // … and the focus is on that row's Mark Shipped, not on the page body
      await expectAtRest(shipSecond, 'Mark Shipped')
      await expect(shipSecond).toBeFocused()
      expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)

      // AND: a second Enter presses the same row's button again, no Tab needed
      const again = page.waitForRequest(
        (request) =>
          request.url().includes('/api/tables/orders/records/102') && request.method() === 'PATCH'
      )
      await page.keyboard.press('Enter')
      await again
    }
  )

  test(
    'APP-PAGES-DATATABLE-KEYNAV-014: when the saved row no longer offers the action, the focus stays in that row rather than falling to the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: Mark Shipped offered only on pending orders, a keyboard reader on
      // ORD-101's button
      await startServerWithSchema(pendingOnlyShippingApp)
      await executeQuery(SHIPPING_ROWS)
      await page.goto('/shipping')
      await waitForIslandReady(page)
      const row = page.locator('tbody tr[data-row-id]', { hasText: 'ORD-101' })
      const shipFirst = row.getByRole('button', { name: 'Mark Shipped' })
      await shipFirst.focus()
      await expect(shipFirst).toBeFocused()

      // WHEN: they press Enter and the update is saved
      await page.keyboard.press('Enter')

      // THEN: the re-read row is shipped and offers the action no more …
      await expect(row.getByRole('cell', { name: 'shipped', exact: true })).toBeVisible()
      await expect(row.getByRole('button', { name: 'Mark Shipped' })).toHaveCount(0)
      // CONTROL: the other row still offers it, so the button's absence is the
      // condition and not a grid that drew no actions at all
      await expect(shipButtonOf(page, 'ORD-102')).toBeVisible()

      // … and the focus is inside ORD-101's row, not on <body>
      await expect.poll(() => focusedRowId(page)).toBe('101')
    }
  )
})
