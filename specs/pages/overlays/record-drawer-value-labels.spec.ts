/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for a record sheet entry's `valueLabels`
 *
 * User Story: US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS
 * Source: src/domain/models/app/pages/components/component-types/overlays/record-drawer.ts
 *         → RecordDrawerFieldSchema.valueLabels (ValueLabelsSchema, shared with columns[].valueLabels)
 *
 * A shop's order list. The grid already says "Shipped" where an order's
 * fulfilment is stored as `done`; the sheet opened on the row must say the
 * same. Each order is opened by clicking its row, so the grid cell and the
 * sheet entry are read side by side. Every absence of a stored word is asserted
 * after a positive control proves the record has loaded into the sheet.
 */

/** The packing-stage option colours, authored in the config and read back as values. */
const STAGE_COLOUR = { packing: '#C9CED7', shipped: '#92AA58' } as const

const FULFILMENT_LABELS = { done: 'Shipped', picking: 'Being picked' } as const
const STAGE_LABELS = { packing: 'Being packed' } as const

const ordersTable = {
  id: 1,
  name: 'orders',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const },
    { id: 2, name: 'fulfilment', type: 'single-line-text' as const },
    {
      id: 3,
      name: 'stage',
      type: 'single-select' as const,
      options: [
        { value: 'packing', label: 'Packing', color: STAGE_COLOUR.packing },
        { value: 'shipped', label: 'Left the warehouse', color: STAGE_COLOUR.shipped },
      ],
    },
    { id: 4, name: 'note', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The order sheet's entries: the fulfilment and the stage renamed as the grid renames them. */
const orderFields = [
  { name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
  {
    name: 'fulfilment',
    type: 'single-line-text' as const,
    label: 'Fulfilment',
    valueLabels: FULFILMENT_LABELS,
  },
  { name: 'stage', type: 'single-select' as const, label: 'Stage', valueLabels: STAGE_LABELS },
  { name: 'note', type: 'long-text' as const, label: 'Note' },
]

const shopApp = {
  name: 'shop-orders',
  tables: [ordersTable],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Customer orders' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'orders' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'fulfilment', label: 'Fulfilment', valueLabels: FULFILMENT_LABELS },
            { field: 'stage', label: 'Stage', valueLabels: STAGE_LABELS },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'order' },
        },
        {
          type: 'sheet',
          id: 'order',
          role: 'region' as const,
          props: { title: 'Order' },
          canEdit: false,
          dataSource: { table: 'orders' },
          recordFields: orderFields,
        },
      ],
    },
    {
      name: 'order-desk',
      path: '/order-desk',
      meta: { lang: 'en-GB', title: 'Order desk', description: 'Correct an order' },
      components: [
        {
          type: 'sheet',
          id: 'order-edit',
          role: 'region' as const,
          props: { title: 'Edit order' },
          canEdit: true,
          dataSource: { table: 'orders' },
          recordFields: orderFields,
        },
      ],
    },
  ],
}

const ORDERS_SEED = [
  `INSERT INTO orders (id, reference, fulfilment, stage, note) VALUES (1, 'SO-1042', 'done', 'packing', 'Leave at the reception desk')`,
  `INSERT INTO orders (id, reference, fulfilment, stage, note) VALUES (2, 'SO-1043', 'on-hold', 'shipped', 'Customer asked to wait for payday')`,
]

/** The grid row of an order, found by its reference. */
const rowOf = (page: Page, reference: string): Locator =>
  page.locator('tbody tr[data-row-id]').filter({ hasText: reference })

/** Open an order's sheet by clicking its row; resolves once the record is in the sheet. */
async function openFromRow(page: Page, reference: string): Promise<Locator> {
  await rowOf(page, reference).getByText(reference, { exact: true }).click()
  const sheet = page.getByRole('region', { name: 'Order' })
  // Positive control: the record is in the sheet before anything is said absent.
  await expect(sheet).toContainText(reference)
  return sheet
}

/** The value a sheet entry prints, tagged by the field it shows. */
const entryValue = (sheet: Locator, field: string): Locator =>
  sheet.locator(`[data-field="${field}"]`)

/** The option chip (`data-component-type="badge"`) inside `scope` whose text is exactly `text`. */
const chipIn = (scope: Locator, text: string): Locator =>
  scope.locator('[data-component-type="badge"]').filter({ hasText: new RegExp(`^${text}$`) })

/** `#RRGGBB` as the browser serialises a computed colour. */
const cssRgb = (hex: string): string =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

async function readOrder(page: Page, id: number): Promise<Record<string, unknown>> {
  const response = await page.request.get(`/api/tables/orders/records/${id}`)
  expect(response.ok()).toBe(true)
  return ((await response.json()) as { fields: Record<string, unknown> }).fields
}

test.describe('US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS: Record drawer value labels', () => {
  test(
    'APP-PAGES-DRAWER-VALUE-LABELS-001: should print the label for the stored value in a read-only entry, as the grid cell of the same row does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an order whose fulfilment is stored as `done`, which the grid
      // and the sheet both rename "Shipped"
      await startServerWithSchema(shopApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders')

      // Control: the grid cell of the row already reads "Shipped"
      await expect(rowOf(page, 'SO-1042')).toContainText('Shipped')

      // WHEN: the reader opens the order from its row
      const sheet = await openFromRow(page, 'SO-1042')

      // THEN: the sheet's fulfilment entry reads the same word
      await expect(entryValue(sheet, 'fulfilment')).toHaveText('Shipped')

      // AND: the stored value is printed nowhere in the sheet
      await expect(sheet.getByText('done', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DRAWER-VALUE-LABELS-002: should print a stored value the map leaves out as stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: an order on hold — a fulfilment the map does not name
      await startServerWithSchema(shopApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders')

      // WHEN: the reader opens it from its row
      const sheet = await openFromRow(page, 'SO-1043')

      // THEN: the entry prints the stored value rather than nothing
      await expect(entryValue(sheet, 'fulfilment')).toHaveText('on-hold')
      // AND: no label of another value stands in for it
      await expect(entryValue(sheet, 'fulfilment')).not.toContainText('Shipped')
    }
  )

  test(
    "APP-PAGES-DRAWER-VALUE-LABELS-003: should draw a renamed option value in the option's chip and colour, and keep the option's own label for a value the map leaves out",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a stage field with coloured options, `packing` renamed "Being
      // packed", `shipped` left to its option label "Left the warehouse"
      await startServerWithSchema(shopApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/orders')

      // Control: the grid draws the renamed value in the packing option's colour
      const gridChip = chipIn(rowOf(page, 'SO-1042'), 'Being packed')
      await expect(gridChip).toHaveCSS('background-color', cssRgb(STAGE_COLOUR.packing))

      // WHEN: the reader opens the packing order from its row
      const packing = await openFromRow(page, 'SO-1042')

      // THEN: the sheet draws the same chip: the label, in the option's colour
      const sheetChip = chipIn(entryValue(packing, 'stage'), 'Being packed')
      await expect(sheetChip).toBeVisible()
      await expect(sheetChip).toHaveCSS('background-color', cssRgb(STAGE_COLOUR.packing))
      await expect(entryValue(packing, 'stage')).not.toContainText('packing')

      // WHEN: the reader opens the shipped order
      await page.goto('/orders')
      const shipped = await openFromRow(page, 'SO-1043')

      // THEN: the unmapped value keeps its option's own label and colour
      const shippedChip = chipIn(entryValue(shipped, 'stage'), 'Left the warehouse')
      await expect(shippedChip).toBeVisible()
      await expect(shippedChip).toHaveCSS('background-color', cssRgb(STAGE_COLOUR.shipped))
      await expect(entryValue(shipped, 'stage')).not.toContainText('shipped')
    }
  )

  test(
    'APP-PAGES-DRAWER-VALUE-LABELS-004: should keep the stored value in an editable control, in what a save stores and in what the records API answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the order desk's editable sheet over the shipped order, whose
      // fulfilment entry carries the same "Shipped" map
      await startServerWithSchema(shopApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.goto('/order-desk?record=1')
      const sheet = page.getByRole('region', { name: 'Edit order' })
      await expect(sheet.getByLabel('Reference')).toHaveValue('SO-1042')

      // THEN: the fulfilment control holds the stored value it edits
      await expect(sheet.getByLabel('Fulfilment')).toHaveValue('done')

      // WHEN: the reader corrects the note and saves
      await sheet.getByLabel('Note').fill('Leave with the neighbour at number 12')
      await sheet.getByRole('button', { name: 'Save' }).click()
      await expect(sheet).toBeHidden()

      // THEN: the note is stored, and the fulfilment is still `done` — never the label
      const stored = await readOrder(page, 1)
      expect(stored['note']).toBe('Leave with the neighbour at number 12')
      expect(stored['fulfilment']).toBe('done')
      expect(stored['stage']).toBe('packing')
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one workflow over every criterion above
  // ==========================================================================
  test(
    'APP-PAGES-DRAWER-VALUE-LABELS-REGRESSION: a shop assistant reads "Shipped" in the sheet of a shipped order, then corrects its note and the order is still done',
    { tag: '@regression' },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the shop with a shipped order and an order on hold
      await startServerWithSchema(shopApp)
      for (const statement of ORDERS_SEED) await executeQuery(statement)

      await test.step('APP-PAGES-DRAWER-VALUE-LABELS-001: the sheet prints the label the row prints', async () => {
        await page.goto('/orders')
        await expect(rowOf(page, 'SO-1042')).toContainText('Shipped')
        const sheet = await openFromRow(page, 'SO-1042')
        await expect(entryValue(sheet, 'fulfilment')).toHaveText('Shipped')
        await expect(sheet.getByText('done', { exact: true })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DRAWER-VALUE-LABELS-003: a renamed option keeps its chip and colour', async () => {
        const sheet = page.getByRole('region', { name: 'Order' })
        const chip = chipIn(entryValue(sheet, 'stage'), 'Being packed')
        await expect(chip).toHaveCSS('background-color', cssRgb(STAGE_COLOUR.packing))
      })

      await test.step('APP-PAGES-DRAWER-VALUE-LABELS-002: an unmapped value prints as stored', async () => {
        await page.goto('/orders')
        const sheet = await openFromRow(page, 'SO-1043')
        await expect(entryValue(sheet, 'fulfilment')).toHaveText('on-hold')
        await expect(chipIn(entryValue(sheet, 'stage'), 'Left the warehouse')).toBeVisible()
      })

      await test.step('APP-PAGES-DRAWER-VALUE-LABELS-004: an edit and a save keep the stored value', async () => {
        await page.goto('/order-desk?record=1')
        const sheet = page.getByRole('region', { name: 'Edit order' })
        await expect(sheet.getByLabel('Fulfilment')).toHaveValue('done')
        await sheet.getByLabel('Note').fill('Leave with the neighbour at number 12')
        await sheet.getByRole('button', { name: 'Save' }).click()
        await expect(sheet).toBeHidden()
        const stored = await readOrder(page, 1)
        expect(stored['note']).toBe('Leave with the neighbour at number 12')
        expect(stored['fulfilment']).toBe('done')
      })
    }
  )
})
