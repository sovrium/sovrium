/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the data table's sort control.
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-TABLE-SORT-CONTROL
 * Source: src/presentation/islands/data-table/column-header/header-label.tsx
 * Source: src/presentation/islands/data-table/column-header/header-cell.tsx
 * Source: src/presentation/islands/data-table/column-header/sort-glyph.tsx
 *
 * Related: APP-PAGES-DATATABLE-080 (a sortable column is sortable from the keyboard and keeps its
 * name) and APP-PAGES-DATATABLE-097 (the glyph reaches 4.5:1), both in display-and-layout.spec.ts.
 */

/** A rota grid whose three columns sort: each field holds a value that compares. */
const sortableShiftsApp = {
  name: 'data-table-sort-control-app',
  tables: [
    {
      name: 'shifts',
      permissions: { read: 'all' },
      fields: [
        { name: 'nurse', type: 'single-line-text' },
        { name: 'ward', type: 'single-line-text' },
        { name: 'hours', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      id: 'shifts',
      name: 'shifts',
      path: '/shifts',
      meta: { lang: 'en-US', title: 'Shifts', description: 'This week on the wards' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'shifts' },
          columns: [
            { field: 'nurse', label: 'Nurse' },
            { field: 'ward', label: 'Ward' },
            { field: 'hours', label: 'Hours' },
          ],
        },
      ],
    },
  ],
} as const

const TWO_SHIFTS =
  "INSERT INTO shifts (nurse, ward, hours) VALUES ('Jonas Weber', 'Maternity', 24), ('Amina Diallo', 'Cardiology', 36)"

/**
 * A rota beside a handover column the engine cannot order: a rich-text note,
 * a JSON payload and an untitled column. No config key asks for any of it; the
 * field types and the empty header decide (APP-PAGES-DATATABLE-SORT-CONTROL-004, -005).
 */
const handoverApp = {
  name: 'data-table-sort-by-type-app',
  tables: [
    {
      name: 'handovers',
      permissions: { read: 'all' },
      fields: [
        { name: 'nurse', type: 'single-line-text' },
        { name: 'hours', type: 'integer' },
        { name: 'notes', type: 'rich-text' },
        { name: 'vitals', type: 'json' },
        { name: 'flagged', type: 'checkbox' },
      ],
    },
  ],
  pages: [
    {
      id: 'handovers',
      name: 'handovers',
      path: '/handovers',
      meta: { lang: 'en-US', title: 'Handovers', description: 'End-of-shift handovers' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'handovers' },
          columns: [
            { field: 'flagged', label: '' },
            { field: 'nurse', label: 'Nurse' },
            { field: 'hours', label: 'Hours' },
            { field: 'notes', label: 'Notes' },
            { field: 'vitals', label: 'Vitals' },
          ],
        },
      ],
    },
  ],
} as const

const TWO_HANDOVERS = `INSERT INTO handovers (nurse, hours, notes, vitals, flagged) VALUES
  ('Jonas Weber', 12, '<p>Bed 4 needs a second pillow</p>', '{"bp":"120/80"}', true),
  ('Amina Diallo', 8, '<p>All quiet</p>', '{"bp":"118/76"}', false)`

/**
 * The team directory, read from the console's own users endpoint, one account
 * per page so the grid holds a page and asks the server to sort. The endpoint
 * names the keys it orders by (`sortKeys`); `roleLabel` is a label it computes
 * for display and is not among them (APP-PAGES-DATATABLE-SORT-CONTROL-006).
 */
const pagedTeamApp = {
  name: 'data-table-sort-keys-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      id: 'team',
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'Team', description: 'Everyone with an account' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Team' },
          dataSource: {
            system: {
              endpoint: '/api/admin/users',
              rowsKey: 'users',
              idKey: 'id',
              totalKey: 'total',
            },
          },
          pagination: { pageSize: 1 },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'name', label: 'Name' },
            { field: 'roleLabel', label: 'Role' },
          ],
        },
      ],
    },
  ],
} as const

// ============================================================================
// The sort control is a named button, and its glyph shows where it means
// something (APP-PAGES-DATATABLE-SORT-CONTROL-001 … -003, US-PAGES-DATA-COMPONENTS-DATA-TABLE-SORT-CONTROL)
//
// Reference: shadcn/ui Data Table — a sortable header is a ghost `Button` wrapping the column's
// title and its arrow. A focusable `columnheader` is not announced as something to press, so the
// control is a button in the accessibility tree and the tab order. The glyph is drawn only where it
// means something, not on every column of every grid.
//
// A `columnheader` takes its name from
// its contents, so the button inside it is named EXACTLY the column label — the
// header keeps its name, and `aria-sort` on the `<th>` announces the state.
// A button named after the action ("Sort by Nurse") would rename every column.
// ============================================================================

/** True when the element is painted: displayed, visible, not transparent, with a box. */
const isPainted = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => {
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0
      ) {
        return false
      }
      if (node.tagName === 'TH') break
    }
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  })

/** The sort glyph of a header: the hidden-from-AT mark inside its sort button. */
const sortGlyphOf = (header: Locator): Locator =>
  header.getByRole('button').locator('[aria-hidden="true"]').first()

/** Whether any glyph inside the header is painted (false when it has none). */
const headerShowsGlyph = async (header: Locator): Promise<boolean> => {
  const glyph = sortGlyphOf(header)
  return (await glyph.count()) === 0 ? false : isPainted(glyph)
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-SORT-CONTROL: Sort control', () => {
  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-001: each sortable header holds one focusable button named exactly the column label, that sorts on Enter, while the header keeps its name and its aria-sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a rota grid whose three columns sort, with two shifts
      await startServerWithSchema(sortableShiftsApp)
      await executeQuery([TWO_SHIFTS])
      await page.goto('/shifts')
      await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()

      for (const label of ['Nurse', 'Ward', 'Hours']) {
        const header = page.getByRole('columnheader', { name: label, exact: true })

        // THEN: the header is still named exactly after its column, and says
        // it can be sorted
        await expect(header).toHaveCount(1)
        await expect(header).toHaveAttribute('aria-sort', 'none')

        // AND: it holds ONE button, in the accessibility tree and the tab
        // order, named exactly the column label
        const sort = header.getByRole('button')
        await expect(sort).toHaveCount(1)
        await expect(sort).toHaveAccessibleName(label)
        await expect(sort).not.toHaveAttribute('aria-hidden', 'true')
        await expect(sort).not.toHaveAttribute('tabindex', '-1')
      }

      // WHEN: the ward manager tabs to the Nurse button and presses Enter
      const nurse = page.getByRole('columnheader', { name: 'Nurse', exact: true })
      const nurseButton = nurse.getByRole('button', { name: 'Nurse', exact: true })
      let reached = false
      for (let stop = 0; stop < 20 && !reached; stop += 1) {
        await page.keyboard.press('Tab')
        reached = await nurseButton.evaluate((element) => document.activeElement === element)
      }
      expect(reached, 'no Tab stop lands on the Nurse sort button').toBe(true)
      await page.keyboard.press('Enter')

      // THEN: the column sorts, and the header announces it
      await expect(nurse).toHaveAttribute('aria-sort', /ascending|descending/)
      await expect(page.locator('tbody tr[data-row-id]').first()).toContainText(
        /Amina Diallo|Jonas Weber/
      )

      // AND: the header is ONE tab stop — the header cell itself is not a second stop around its
      // button
      expect(await nurse.getAttribute('tabindex')).toBeNull()
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-002: the sort glyph is drawn on the sorted column, and on another sortable column only while its header is pointed at or its button has focus',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the rota grid with two shifts, nothing sorted yet
      await startServerWithSchema(sortableShiftsApp)
      await executeQuery([TWO_SHIFTS])
      await page.goto('/shifts')
      await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
      const nurse = page.getByRole('columnheader', { name: 'Nurse', exact: true })
      const ward = page.getByRole('columnheader', { name: 'Ward', exact: true })
      const hours = page.getByRole('columnheader', { name: 'Hours', exact: true })

      // THEN: at rest no header draws a glyph
      for (const header of [nurse, ward, hours]) {
        expect(await headerShowsGlyph(header)).toBe(false)
      }

      // WHEN: the ward manager sorts by Nurse
      await nurse.getByRole('button', { name: 'Nurse', exact: true }).click()
      await expect(nurse).toHaveAttribute('aria-sort', /ascending|descending/)
      await page.mouse.move(0, 0)

      // THEN: the sorted column draws its glyph, the others still do not
      await expect.poll(() => headerShowsGlyph(nurse)).toBe(true)
      expect(await headerShowsGlyph(ward)).toBe(false)

      // WHEN: the pointer rests on the Ward header
      await ward.hover()

      // THEN: Ward offers its glyph while pointed at …
      await expect.poll(() => headerShowsGlyph(ward)).toBe(true)

      // … and hides it again once the pointer leaves
      await page.mouse.move(0, 0)
      await expect.poll(() => headerShowsGlyph(ward)).toBe(false)

      // WHEN: the Hours button takes focus from the keyboard
      await hours.getByRole('button', { name: 'Hours', exact: true }).focus()

      // THEN: Hours offers its glyph while focused
      await expect.poll(() => headerShowsGlyph(hours)).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-003: a sortable grid with no rows offers no sort control and draws no sort glyph',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the rota grid before any shift is booked
      await startServerWithSchema(sortableShiftsApp)

      // WHEN: the ward manager opens it
      await page.goto('/shifts')
      const nurse = page.getByRole('columnheader', { name: 'Nurse', exact: true })
      await expect(nurse).toBeVisible()

      // THEN: there is nothing to order, so no header offers to order it
      for (const label of ['Nurse', 'Ward', 'Hours']) {
        const header = page.getByRole('columnheader', { name: label, exact: true })
        await expect(header.getByRole('button')).toHaveCount(0)
        expect(await headerShowsGlyph(header)).toBe(false)
      }

      // AND — THE CONTROL: once a shift is booked the same grid offers it
      await executeQuery([
        "INSERT INTO shifts (nurse, ward, hours) VALUES ('Amina Diallo', 'Cardiology', 36)",
      ])
      await page.goto('/shifts')
      await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
      await expect(nurse.getByRole('button', { name: 'Nurse', exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-004: a column offers a sort by its field type, and a rich-text or JSON column offers none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two handovers, in a grid whose config says nothing about sorting
      await startServerWithSchema(handoverApp)
      await executeQuery([TWO_HANDOVERS])

      // WHEN: the ward manager opens the grid
      await page.goto('/handovers')
      await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()

      // THEN: the text and the number columns each offer a named sort button
      for (const label of ['Nurse', 'Hours']) {
        const header = page.getByRole('columnheader', { name: label, exact: true })
        await expect(header.getByRole('button', { name: label, exact: true })).toHaveCount(1)
        await expect(header).toHaveAttribute('aria-sort', 'none')
      }

      // AND: the rich-text and the JSON columns hold nothing to compare, so
      // their headers are plain labels with no sort to announce
      for (const label of ['Notes', 'Vitals']) {
        const header = page.getByRole('columnheader', { name: label, exact: true })
        await expect(header).toBeVisible()
        await expect(header.getByRole('button')).toHaveCount(0)
        await expect(header).not.toHaveAttribute('aria-sort', /.+/)
      }

      // AND: sorting by Hours orders the rows by it
      await page
        .getByRole('columnheader', { name: 'Hours', exact: true })
        .getByRole('button', { name: 'Hours', exact: true })
        .click()
      await expect(page.getByRole('columnheader', { name: 'Hours', exact: true })).toHaveAttribute(
        'aria-sort',
        'ascending'
      )
      await expect(page.getByRole('row').nth(1)).toContainText('Amina Diallo')
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-005: a column whose header has no text offers no sort',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the handovers grid, led by an untitled flag column
      await startServerWithSchema(handoverApp)
      await executeQuery([TWO_HANDOVERS])

      // WHEN: the ward manager opens it
      await page.goto('/handovers')
      await expect(page.getByRole('row').filter({ hasText: 'Jonas Weber' })).toBeVisible()

      // THEN: the first header has no text, so nothing could name a sort
      // button there, and none is drawn
      const untitled = page.getByRole('columnheader').first()
      await expect(untitled).toHaveText('')
      await expect(untitled.getByRole('button')).toHaveCount(0)
      await expect(untitled).not.toHaveAttribute('aria-sort', /.+/)

      // AND — THE CONTROL: a titled column of the same grid still sorts
      await expect(
        page
          .getByRole('columnheader', { name: 'Nurse', exact: true })
          .getByRole('button', { name: 'Nurse', exact: true })
      ).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-006: a grid paging through a system endpoint offers a sort on the keys the endpoint names, and none on a label it computes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, createAuthenticatedAdmin }) => {
      // GIVEN: two accounts, read one per page from the users endpoint
      await startServerWithSchema(pagedTeamApp)
      await signUp({ email: 'amina@example.com', password: 'SecurePass123!', name: 'Amina Diallo' })
      await createAuthenticatedAdmin({ email: 'jonas@example.com', name: 'Jonas Weber' })

      // WHEN: the admin opens the team page
      await page.goto('/team')
      const grid = page.getByRole('table', { name: 'Team' })
      await expect(grid.getByRole('row')).toHaveCount(2)

      // THEN: Email and Name, which the endpoint orders by, each offer a sort
      for (const label of ['Email', 'Name']) {
        const header = grid.getByRole('columnheader', { name: label, exact: true })
        await expect(header.getByRole('button', { name: label, exact: true })).toHaveCount(1)
      }

      // AND: Role reads a label the endpoint computes for display and cannot
      // order by, so it offers none, rather than a button the server refuses
      const role = grid.getByRole('columnheader', { name: 'Role', exact: true })
      await expect(role).toBeVisible()
      await expect(role.getByRole('button')).toHaveCount(0)

      // AND: sorting by Email asks the server and shows its first account
      await grid
        .getByRole('columnheader', { name: 'Email', exact: true })
        .getByRole('button', { name: 'Email', exact: true })
        .click()
      await expect(grid.getByRole('row').nth(1)).toContainText('amina@example.com')
    }
  )

  test(
    'APP-PAGES-DATATABLE-SORT-CONTROL-REGRESSION: a ward manager finds and presses a named sort on every column, and an empty rota offers none',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, createAuthenticatedAdmin }) => {
      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-003: an empty rota offers no sort control', async () => {
        await startServerWithSchema(sortableShiftsApp)
        await page.goto('/shifts')
        const nurse = page.getByRole('columnheader', { name: 'Nurse', exact: true })
        await expect(nurse).toBeVisible()
        await expect(page.getByRole('columnheader').getByRole('button')).toHaveCount(0)
        expect(await headerShowsGlyph(nurse)).toBe(false)
      })

      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-001: each sortable header holds one button named exactly its label', async () => {
        await executeQuery([TWO_SHIFTS])
        await page.goto('/shifts')
        await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
        for (const label of ['Nurse', 'Ward', 'Hours']) {
          const header = page.getByRole('columnheader', { name: label, exact: true })
          await expect(header.getByRole('button')).toHaveAccessibleName(label)
          await expect(header).toHaveAttribute('aria-sort', 'none')
        }
      })

      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-002: the glyph shows on the sorted column only, and on another while pointed at', async () => {
        const nurse = page.getByRole('columnheader', { name: 'Nurse', exact: true })
        const ward = page.getByRole('columnheader', { name: 'Ward', exact: true })
        await nurse.getByRole('button', { name: 'Nurse', exact: true }).click()
        await expect(nurse).toHaveAttribute('aria-sort', /ascending|descending/)
        await page.mouse.move(0, 0)
        await expect.poll(() => headerShowsGlyph(nurse)).toBe(true)
        expect(await headerShowsGlyph(ward)).toBe(false)
        await ward.hover()
        await expect.poll(() => headerShowsGlyph(ward)).toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-004: a column offers a sort by its field type, and a rich-text or JSON column offers none', async () => {
        await startServerWithSchema(handoverApp, { freshDatabase: true })
        await executeQuery([TWO_HANDOVERS])
        await page.goto('/handovers')
        await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
        for (const label of ['Nurse', 'Hours']) {
          const header = page.getByRole('columnheader', { name: label, exact: true })
          await expect(header.getByRole('button', { name: label, exact: true })).toHaveCount(1)
          await expect(header).toHaveAttribute('aria-sort', 'none')
        }
        for (const label of ['Notes', 'Vitals']) {
          const header = page.getByRole('columnheader', { name: label, exact: true })
          await expect(header).toBeVisible()
          await expect(header.getByRole('button')).toHaveCount(0)
          await expect(header).not.toHaveAttribute('aria-sort', /.+/)
        }
        await page
          .getByRole('columnheader', { name: 'Hours', exact: true })
          .getByRole('button', { name: 'Hours', exact: true })
          .click()
        await expect(
          page.getByRole('columnheader', { name: 'Hours', exact: true })
        ).toHaveAttribute('aria-sort', 'ascending')
        await expect(page.getByRole('row').nth(1)).toContainText('Amina Diallo')
      })

      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-005: a column whose header has no text offers no sort', async () => {
        await page.goto('/handovers')
        await expect(page.getByRole('row').filter({ hasText: 'Jonas Weber' })).toBeVisible()
        const untitled = page.getByRole('columnheader').first()
        await expect(untitled).toHaveText('')
        await expect(untitled.getByRole('button')).toHaveCount(0)
        await expect(untitled).not.toHaveAttribute('aria-sort', /.+/)
        await expect(
          page
            .getByRole('columnheader', { name: 'Nurse', exact: true })
            .getByRole('button', { name: 'Nurse', exact: true })
        ).toHaveCount(1)
      })

      await test.step('APP-PAGES-DATATABLE-SORT-CONTROL-006: a grid paging through a system endpoint offers a sort on the keys the endpoint names, and none on a label it computes', async () => {
        await startServerWithSchema(pagedTeamApp, { freshDatabase: true })
        await signUp({
          email: 'amina@example.com',
          password: 'SecurePass123!',
          name: 'Amina Diallo',
        })
        await createAuthenticatedAdmin({ email: 'jonas@example.com', name: 'Jonas Weber' })
        await page.goto('/team')
        const grid = page.getByRole('table', { name: 'Team' })
        await expect(grid.getByRole('row')).toHaveCount(2)
        for (const label of ['Email', 'Name']) {
          const header = grid.getByRole('columnheader', { name: label, exact: true })
          await expect(header.getByRole('button', { name: label, exact: true })).toHaveCount(1)
        }
        const role = grid.getByRole('columnheader', { name: 'Role', exact: true })
        await expect(role).toBeVisible()
        await expect(role.getByRole('button')).toHaveCount(0)
        await grid
          .getByRole('columnheader', { name: 'Email', exact: true })
          .getByRole('button', { name: 'Email', exact: true })
          .click()
        await expect(grid.getByRole('row').nth(1)).toContainText('amina@example.com')
      })
    }
  )
})
