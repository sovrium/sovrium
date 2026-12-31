/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdReads, serveWithoutPageData } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a grid read as two-line rows on a phone
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-TABLE-PHONE-ROWS
 * Source: src/domain/models/app/pages/components/component-types/data/table/schema.ts → phoneLayout
 *
 * The latest orders of a dashboard. At 390 px a `phoneLayout: rows` grid must
 * not scroll sideways: the page's scroll width is the oracle, together with
 * each row reading its first column as a title and the next two beneath it.
 */

const ORDERS_SEED = [
  "INSERT INTO orders (id, reference, client, total, status) VALUES (100, 'ORD-0412', 'Atelier Rousseau', 4120, 'Paid')",
  "INSERT INTO orders (id, reference, client, total, status) VALUES (101, 'ORD-0413', 'Maison Lefort', 980, 'Due')",
]

const ordersApp = (phoneLayout: 'rows' | 'scroll') => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Latest orders' },
          dataSource: { table: 'orders' },
          phoneLayout,
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'total', label: 'Total' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
  ],
})

/**
 * The same desk, its rows opening each order's own page (`-003`): the grid
 * declares where a row leads, and an order page answers there.
 */
const openableOrdersApp = () => ({
  ...ordersApp('rows'),
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Latest orders' },
          dataSource: { table: 'orders' },
          phoneLayout: 'rows' as const,
          onRowClick: { type: 'navigate' as const, path: '/orders/$record.id' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'total', label: 'Total' },
            { field: 'status', label: 'Status' },
          ],
        },
      ],
    },
    {
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
    },
  ],
})

/**
 * An empty order desk the reader may add to (`-004`), as the grid it opens
 * with before the first order: a declared empty message and the trailing
 * "+ New row" entry, which `rows` must keep on a phone as `scroll` does.
 */
const emptyOrdersApp = (phoneLayout: 'rows' | 'scroll') => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table' as const,
          caption: 'Orders',
          props: { 'aria-label': 'Latest orders' },
          dataSource: { table: 'orders' },
          phoneLayout,
          emptyMessage: 'No orders yet — the first one starts the week.',
          columns: [
            { field: 'reference', label: 'Reference', editable: true },
            { field: 'client', label: 'Client', editable: true },
          ],
        },
      ],
    },
  ],
})

/**
 * A training desk's documents (`-005`, `-006`): each format row holds its
 * files, its signed contract and its review stage. Each page leads with a
 * different column, so the phone item's title is a file list, a single file or
 * a labelled option in turn — the three values a plain `String()` cannot print.
 *
 * The files are stored as their storage keys, as the records API hands them to
 * the grid; the cell names each file after its key's last segment.
 */
const FORMATS_SEED = [
  `INSERT INTO formats (id, name, attachments, contract, stage) VALUES
     (100, 'Atelier vocal', '["formats/grille.pdf","formats/audio.mp3"]'::jsonb,
      'formats/contrat-2026.pdf', 'in-review')`,
]

const formatsPage = (
  name: string,
  path: string,
  first: 'attachments' | 'contract' | 'stage',
  phoneLayout: 'rows' | 'scroll' = 'rows'
) => ({
  name,
  path,
  meta: { lang: 'en-GB', title: 'Formats', description: 'Training formats' },
  components: [
    {
      type: 'table' as const,
      caption: 'Formats',
      readOnly: true,
      props: { 'aria-label': 'Formats' },
      dataSource: { table: 'formats' },
      phoneLayout,
      columns: [
        { field: first, label: 'Lead' },
        { field: 'name', label: 'Name' },
      ],
    },
  ],
})

const formatsApp = () => ({
  name: 'training-desk',
  tables: [
    {
      id: 1,
      name: 'formats',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'attachments', type: 'multiple-attachments' as const },
        { id: 3, name: 'contract', type: 'single-attachment' as const },
        {
          id: 4,
          name: 'stage',
          type: 'single-select' as const,
          options: [
            { value: 'draft', label: 'Draft' },
            { value: 'in-review', label: 'In review' },
          ],
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    formatsPage('files', '/files', 'attachments'),
    formatsPage('files-scroll', '/files-scroll', 'attachments', 'scroll'),
    formatsPage('contracts', '/contracts', 'contract'),
    formatsPage('stages', '/stages', 'stage'),
  ],
})

/** The one phone item's title on a formats page. */
const phoneTitle = (page: Page) =>
  page.locator('[data-table-phone-row]').first().locator('[data-table-phone-row-title]')

/**
 * The lead cell of the format's row, as a wide screen draws it. A read-only
 * grid is a plain table, so its cells are `cell`s, not `gridcell`s.
 */
const gridLeadCell = (page: Page) =>
  page.getByRole('table', { name: 'Formats' }).getByRole('row').nth(1).getByRole('cell').first()

/**
 * An empty review queue (`-008`): six columns that need more room than a 300 px screen gives them,
 * so the grid scrolls sideways, and an empty message long enough to wrap. The message must be as
 * wide as the visible area, not as the TABLE, or its end would run under the clipped edge.
 */
const EMPTY_PROPOSALS_MESSAGE =
  'Nothing to review for now. New proposals from the facilitators arrive here.'

const emptyProposalsApp = () => ({
  name: 'review-queue',
  tables: [
    {
      id: 1,
      name: 'proposals',
      fields: [
        { id: 1, name: 'session_date', type: 'date' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['proposed', 'approved', 'published'],
        },
        { id: 3, name: 'start_time', type: 'single-line-text' as const },
        { id: 4, name: 'lead_facilitator', type: 'single-line-text' as const },
        { id: 5, name: 'co_facilitator', type: 'single-line-text' as const },
        { id: 6, name: 'venue', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'proposals',
      path: '/proposals',
      meta: { lang: 'en-GB', title: 'Proposals', description: 'Proposals to review' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Proposals' },
          dataSource: { table: 'proposals' },
          emptyMessage: EMPTY_PROPOSALS_MESSAGE,
          columns: [
            { field: 'session_date', label: 'Date', format: 'long-date' as const },
            { field: 'status', label: 'Status' },
            { field: 'start_time', label: 'Start' },
            { field: 'lead_facilitator', label: 'Facilitation' },
            { field: 'co_facilitator', label: 'Co-facilitation' },
            { field: 'venue', label: 'Venue' },
          ],
        },
      ],
    },
  ],
})

/**
 * Where a piece of text ends against the visible right edge of the scroll box
 * around it: positive when the text runs past what the box shows. Also returns
 * whether the box actually scrolls sideways, so a reading taken where the
 * columns happen to fit cannot pass for one taken where they overflow.
 */
const textOverrunOfScrollBox = (page: Page, text: string) =>
  page.getByText(text, { exact: true }).evaluate((element) => {
    let box: HTMLElement | null = element.parentElement
    while (box && !['auto', 'scroll'].includes(getComputedStyle(box).overflowX)) {
      box = box.parentElement
    }
    if (!box) throw new Error('the text sits in no sideways scroll box')
    const range = document.createRange()
    range.selectNodeContents(element)
    const textRight = Math.max(...Array.from(range.getClientRects()).map((rect) => rect.right))
    const boxRect = box.getBoundingClientRect()
    return {
      overrun: textRight - (boxRect.left + box.clientWidth),
      scrolls: box.scrollWidth > box.clientWidth,
      scrolled: box.scrollLeft,
    }
  })

/**
 * The order desk read as items at every width (`-009` … `-012`): three orders,
 * their totals out of reference order so a sort is visible, a selection with
 * one bulk action, and rows that open each order's own page. Read at a laptop
 * width, where `rows` would draw the grid.
 */
const ITEM_ORDERS_SEED = [
  ...ORDERS_SEED,
  "INSERT INTO orders (id, reference, client, total, status) VALUES (102, 'ORD-0414', 'Fromagerie Vidal', 2350, 'Due')",
]

const itemOrdersApp = (viewOptions?: 'toolbar') => ({
  name: 'order-desk',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'status', type: 'single-line-text' as const },
        { id: 5, name: 'notes', type: 'rich-text' as const },
      ],
      permissions: { read: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Latest orders' },
          dataSource: { table: 'orders' },
          phoneLayout: 'rows-always' as const,
          ...(viewOptions === undefined ? {} : { viewOptions }),
          onRowClick: { type: 'navigate' as const, path: '/orders/$record.id' },
          selection: { mode: 'multiple' as const },
          bulkActions: [
            {
              label: 'Mark as paid',
              action: { type: 'crud' as const, operation: 'update' as const, table: 'orders' },
            },
          ],
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'total', label: 'Total' },
            { field: 'status', label: 'Status' },
            { field: 'notes', label: 'Notes' },
          ],
        },
      ],
    },
    {
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.reference' }],
    },
  ],
})

/**
 * The orders read as items (`rows` on a phone, `rows-always` everywhere), each
 * row carrying its actions in one menu: Mark as paid, Send reminder (only on an
 * order still due) and Delete, which asks first (APP-PAGES-DATA-TABLE-PHONE-ROWS-014).
 * With `display: 'inline'` the same actions are drawn as buttons on the row
 * (APP-PAGES-DATA-TABLE-PHONE-ROWS-018).
 */
const actionOrdersApp = (
  phoneLayout: 'rows' | 'rows-always',
  display: 'menu' | 'inline' = 'menu'
) => ({
  name: 'order-desk-actions',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'status', type: 'single-line-text' as const },
        { id: 5, name: 'notes', type: 'rich-text' as const },
      ],
      permissions: { read: 'all' as const, update: 'all' as const, delete: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Latest orders' },
          dataSource: { table: 'orders' },
          phoneLayout,
          onRowClick: { type: 'navigate' as const, path: '/orders/$record.id' },
          rowActions: { display },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions' as const,
              label: 'Actions',
              actions: [
                {
                  label: 'Mark as paid',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'orders',
                    data: { status: 'Paid' },
                  },
                },
                {
                  label: 'Send reminder',
                  visibleWhen: { field: 'status', eq: 'Due' },
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'orders',
                    data: { status: 'Reminded' },
                  },
                },
                {
                  label: 'Delete',
                  variant: 'destructive' as const,
                  action: {
                    type: 'crud' as const,
                    operation: 'delete' as const,
                    table: 'orders',
                    confirm: true,
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'order',
      path: '/orders/:id',
      meta: { lang: 'en-GB', title: 'Order', description: 'One order' },
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.reference' }],
    },
  ],
})

/** Thirty orders, ORD-1001 … ORD-1030: more items than a laptop screen holds. */
const MANY_ORDERS_SEED = [
  `INSERT INTO orders (reference, client, total, status) VALUES ${Array.from(
    { length: 30 },
    (_unused, index) => `('ORD-${String(1001 + index)}', 'Client ${String(index + 1)}', 100, 'Due')`
  ).join(', ')}`,
]

/**
 * The orders read as items inside a bounded column, the shape an app shell has: a viewport-tall
 * frame that hides its overflow and one column in it, the grid asking to fill that column
 * (APP-PAGES-DATA-TABLE-PHONE-ROWS-015).
 */
const filledItemsApp = () => ({
  name: 'order-desk-filled',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'container' as const,
          props: { 'data-testid': 'frame', className: 'flex h-screen flex-col overflow-hidden' },
          children: [
            {
              type: 'container' as const,
              props: {
                'data-testid': 'column',
                className: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
              },
              children: [
                {
                  type: 'table' as const,
                  props: { 'aria-label': 'Latest orders', 'data-testid': 'grid' },
                  dataSource: { table: 'orders' },
                  phoneLayout: 'rows-always' as const,
                  layout: 'fill' as const,
                  pagination: { pageSize: 25 },
                  columns: [
                    { field: 'reference', label: 'Reference' },
                    { field: 'client', label: 'Client' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

/**
 * The orders read as items on a laptop, each item opening the order's sheet,
 * which steps through the list that opened it and says where the order stands
 * (APP-PAGES-DATA-TABLE-PHONE-ROWS-016).
 */
const sheetItemOrdersApp = () => ({
  name: 'order-desk-sheet',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, update: 'all' as const },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'Latest orders' },
      components: [
        {
          type: 'table' as const,
          props: { 'aria-label': 'Latest orders' },
          dataSource: {
            table: 'orders',
            sort: [{ field: 'reference', direction: 'asc' as const }],
          },
          phoneLayout: 'rows-always' as const,
          onRowClick: { action: 'openSheet' as const, component: 'order-sheet' },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
            { field: 'total', label: 'Total' },
          ],
        },
        {
          type: 'sheet' as const,
          id: 'order-sheet',
          role: 'region' as const,
          props: { title: 'Order' },
          dataSource: { table: 'orders' },
          recordFields: [
            { name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
            { name: 'client', type: 'single-line-text' as const, label: 'Client' },
          ],
          navigation: { siblings: true },
        },
      ],
    },
  ],
})

/** The `/orders` page of `pages`, moved to `path`. */
const ordersPageAt = <P extends { readonly path: string }>(path: string, pages: readonly P[]) =>
  pages
    .filter((desk) => desk.path === '/orders')
    .map((desk) => ({ ...desk, name: path.slice(1), path }))

/**
 * The desks of `-009` to `-014` and `-016` on one app, so the regression boots
 * it once: the items desk at `/orders`, its toolbar variant, the sheet desk and
 * the two actions desks each at a path of their own, all reading one `orders`
 * table that every one of them may read, update and delete.
 */
const orderDeskApp = () => ({
  ...itemOrdersApp(),
  tables: actionOrdersApp('rows-always').tables,
  pages: [
    ...itemOrdersApp().pages,
    ...ordersPageAt('/orders-toolbar', itemOrdersApp('toolbar').pages),
    ...ordersPageAt('/orders-sheet', sheetItemOrdersApp().pages),
    ...ordersPageAt('/orders-actions', actionOrdersApp('rows-always').pages),
    ...ordersPageAt('/orders-actions-phone', actionOrdersApp('rows').pages),
  ],
})

/** An order's item, by the reference it is titled with. */
const orderItem = (page: Page, reference: string) =>
  page
    .locator('[data-table-phone-row]')
    .filter({ has: page.locator('[data-table-phone-row-title]', { hasText: reference }) })

/** Every phone item's title, in the order the items are drawn. */
const itemTitles = (page: Page) =>
  page.locator('[data-table-phone-row] [data-table-phone-row-title]').allTextContents()

/** The grid's bottom bar, where Group by and the pager sit. */
const bottomBar = (page: Page) => page.locator('nav[data-slot="data-table-pagination"]')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-PHONE-ROWS: Phone rows', () => {
  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-001: should turn each row into a two-line item with no sideways scroll on a phone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two orders in a grid with phone rows, read at 390 px
      await startServerWithSchema(ordersApp('rows'))
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the page loads
      await page.goto('/orders')

      // THEN: each order is an item whose title is its reference, with client and total beneath
      const item = page.locator('[data-table-phone-row]').first()
      await expect(item.locator('[data-table-phone-row-title]')).toHaveText('ORD-0412')
      await expect(item).toContainText('Atelier Rousseau')

      // AND: nothing overflows the viewport
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow).toBeLessThanOrEqual(0)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-002: should keep the grid on a wide screen and by default on a phone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the phone-rows grid read on a desktop
      await startServerWithSchema(ordersApp('rows'))
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')

      // THEN: it is a grid with four column headers
      await expect(
        page.getByRole('grid', { name: 'Latest orders' }).getByRole('columnheader')
      ).toHaveCount(4)
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(0)

      // WHEN: a scroll grid is read on a phone
      // A second boot inside one test keeps the database: the two orders are still there.
      await startServerWithSchema(ordersApp('scroll'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')

      // THEN: it stays a grid
      await expect(page.getByRole('grid', { name: 'Latest orders' })).toBeVisible()
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-003: should open what a row opens when its phone item is tapped or chosen from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two orders in a phone-rows grid whose rows open the order's own
      // page, read at 390 px
      await startServerWithSchema(openableOrdersApp())
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')
      const items = page.locator('[data-table-phone-row]')
      await expect(items).toHaveCount(2)

      // WHEN: the manager taps the second order's item
      await items.nth(1).click()

      // THEN: that order's page opens, as clicking its row does on a desk
      await expect(page).toHaveURL(/\/orders\/101$/)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('ORD-0413')

      // WHEN: back on the list, the first item is reached with the keyboard
      // alone and chosen with Enter
      await page.goBack()
      await expect(items).toHaveCount(2)
      const first = items.first()
      let reached = false
      for (let presses = 0; presses < 20 && !reached; presses += 1) {
        await page.keyboard.press('Tab')
        reached = await first.evaluate(
          (item) => item === document.activeElement || item.contains(document.activeElement)
        )
      }
      expect(reached, 'the first phone item takes the keyboard focus').toBe(true)
      await page.keyboard.press('Enter')

      // THEN: the first order's page opens
      await expect(page).toHaveURL(/\/orders\/100$/)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('ORD-0412')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-004: should keep the empty message and the New row entry on a phone, as the scroll layout and a wide screen do',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an empty order desk with phone rows, which anyone may add to,
      // read at 390 px
      await startServerWithSchema(emptyOrdersApp('rows'))
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the page loads
      await page.goto('/orders')

      // THEN: the empty message says there are no orders yet
      await expect(page.getByText('No orders yet — the first one starts the week.')).toBeVisible()

      // AND: the New row entry is offered, so the first order can be added from the phone: rows
      // changes how each row reads, and must not take away what an empty grid offers.
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()

      // AND (control): the same desk read on a wide screen offers both
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.reload()
      await expect(page.getByText('No orders yet — the first one starts the week.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()

      // AND (control): a scroll desk on the phone offers both
      await startServerWithSchema(emptyOrdersApp('scroll'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')
      await expect(page.getByText('No orders yet — the first one starts the week.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-005: should title a phone item led by a file list with one link per file, named after the file',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a training format holding two files, in a phone-rows grid whose
      // first column is the files, read at 375 px
      await startServerWithSchema(formatsApp())
      await executeQuery(FORMATS_SEED)
      await page.setViewportSize({ width: 375, height: 800 })

      // WHEN: the page loads
      await page.goto('/files')
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(1)

      // THEN: the item's title links each file by its name, in stored order, never "[object
      // Object],[object Object]".
      const title = phoneTitle(page)
      await expect(title.getByRole('link')).toHaveText(['grille.pdf', 'audio.mp3'])
      await expect(title).not.toContainText('[object Object]')

      // AND (control): the scroll layout on the same phone links the same two files
      await page.goto('/files-scroll')
      await expect(
        page.getByRole('table', { name: 'Formats' }).getByRole('link', { name: 'grille.pdf' })
      ).toBeVisible()
      await expect(
        page.getByRole('table', { name: 'Formats' }).getByRole('link', { name: 'audio.mp3' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-006: should title a phone item led by a single file or a labelled option with what the column cell shows on a wide screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the same format, its signed contract and its review stage, each
      // leading a phone-rows grid of its own
      await startServerWithSchema(formatsApp())
      await executeQuery(FORMATS_SEED)

      // WHEN: the contracts page is read on a phone
      await page.setViewportSize({ width: 375, height: 800 })
      await page.goto('/contracts')

      // THEN: the title links the contract by its file name, as its cell does
      // on a desk — never "[object Object]"
      const contract = phoneTitle(page).getByRole('link', { name: 'contrat-2026.pdf' })
      await expect(contract).toBeVisible()
      await expect(phoneTitle(page)).not.toContainText('[object Object]')

      // WHEN: the stages page is read on a desk, then on a phone
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/stages')
      await expect(gridLeadCell(page)).toHaveText('In review')
      await page.setViewportSize({ width: 375, height: 800 })
      await page.reload()

      // THEN: the title reads the option's label, the words the cell shows,
      // and not the stored value
      await expect(phoneTitle(page)).toHaveText('In review')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-007: should keep the New row entry on a phone once the grid holds rows, as the scroll layout and a wide screen do',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the order desk anyone may add to, now holding its first order,
      // in a phone-rows grid read at 390 px
      await startServerWithSchema(emptyOrdersApp('rows'))
      await executeQuery(
        "INSERT INTO orders (id, reference, client) VALUES (100, 'ORD-0412', 'Atelier Rousseau')"
      )
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the page loads
      await page.goto('/orders')

      // THEN: the order reads as a phone item
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(1)
      await expect(
        page.locator('[data-table-phone-row]').first().locator('[data-table-phone-row-title]')
      ).toHaveText('ORD-0412')

      // AND: the New row entry is still offered, so the second order can be
      // added from the phone: rows changes how each row reads, never what the
      // grid offers.
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()

      // AND (control): the same desk on a wide screen offers it
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.reload()
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()

      // AND (control): a scroll desk on the phone, same order kept, offers it
      await startServerWithSchema(emptyOrdersApp('scroll'))
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')
      await expect(page.getByRole('grid', { name: 'Latest orders' })).toContainText('ORD-0412')
      await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-008: should keep a scroll grid empty message readable without scrolling sideways when its columns overflow a narrow screen',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an empty review queue whose six columns do not fit a 300 px
      // screen, read with the default scroll layout
      await startServerWithSchema(emptyProposalsApp())
      await page.setViewportSize({ width: 300, height: 700 })

      // WHEN: the reviewer opens the queue
      await page.goto('/proposals')
      await expect(page.getByText(EMPTY_PROPOSALS_MESSAGE, { exact: true })).toBeVisible()

      // THEN: the grid does scroll sideways (the columns overflow)...
      const reading = await textOverrunOfScrollBox(page, EMPTY_PROPOSALS_MESSAGE)
      expect(reading.scrolls, 'the six columns overflow the 300 px screen').toBe(true)
      expect(reading.scrolled).toBe(0)

      // ...and yet the whole message ends inside the visible area, wrapped to
      // its width: nothing of it hides under the clipped right edge
      expect(reading.overrun, 'the message runs past the visible edge').toBeLessThanOrEqual(1)

      // AND (control): on a wide screen the message reads in full
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.reload()
      await expect(page.getByText(EMPTY_PROPOSALS_MESSAGE, { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-009: should draw a rows-always grid as items titled by the first column at a laptop width, with no table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: three orders in a grid read as items at every width, on a laptop
      await startServerWithSchema(itemOrdersApp())
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })

      // WHEN: the page loads
      await page.goto('/orders')

      // THEN: each order is an item titled by its reference, its client beneath
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(3)
      expect(await itemTitles(page)).toEqual(['ORD-0412', 'ORD-0413', 'ORD-0414'])
      await expect(page.locator('[data-table-phone-row]').first()).toContainText('Atelier Rousseau')

      // AND: no table or grid of column headers is drawn
      await expect(page.getByRole('grid', { name: 'Latest orders' })).toHaveCount(0)
      await expect(page.getByRole('columnheader')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-010: should reach a sortable column from Sort by beside Group by when the rows read as items, and re-order the items by it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the three orders read as items on a laptop, in reference order
      await startServerWithSchema(itemOrdersApp())
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      await expect.poll(() => itemTitles(page)).toEqual(['ORD-0412', 'ORD-0413', 'ORD-0414'])

      // WHEN: the manager opens Sort by, beside Group by
      await bottomBar(page).getByRole('button', { name: 'Sort by', exact: true }).click()
      const menu = page.getByRole('menu', { name: 'Sort by', exact: true })

      // THEN: it offers the sortable columns only, the rich-text Notes left out
      await expect(menu.getByRole('menuitemradio', { name: 'Total', exact: true })).toBeVisible()
      await expect(
        menu.getByRole('menuitemradio', { name: 'Reference', exact: true })
      ).toBeVisible()
      await expect(menu.getByRole('menuitemradio', { name: 'Notes', exact: true })).toHaveCount(0)

      // WHEN: she sorts by Total
      await menu.getByRole('menuitemradio', { name: 'Total', exact: true }).click()

      // THEN: the items read from the smallest total to the largest
      await expect.poll(() => itemTitles(page)).toEqual(['ORD-0413', 'ORD-0414', 'ORD-0412'])

      // WHEN: she reverses the order from the same menu
      await bottomBar(page).getByRole('button', { name: 'Sort by', exact: true }).click()
      await menu.getByRole('menuitemradio', { name: 'Descending', exact: true }).click()

      // THEN: the largest total comes first
      await expect.poll(() => itemTitles(page)).toEqual(['ORD-0412', 'ORD-0414', 'ORD-0413'])
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-013: should offer Sort by from the toolbar’s View menu when a rows-always grid keeps its view options in the toolbar, even when its items fit on one page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the three orders read as items on a laptop, the view options in
      // the toolbar, all three on one page
      await startServerWithSchema(itemOrdersApp('toolbar'))
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      await expect.poll(() => itemTitles(page)).toEqual(['ORD-0412', 'ORD-0413', 'ORD-0414'])

      // WHEN: the manager opens the toolbar's View menu
      await page.getByRole('button', { name: 'View', exact: true }).click()

      // THEN: it offers Sort by, since the items carry no header to sort from
      await expect(page.getByRole('menu', { name: 'View', exact: true })).toContainText('Sort by')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-014: should give each item of a grid read as items, whose row actions are a menu, one Actions button at its end holding that row’s actions, which asks first before a destructive one and is reached from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two orders read as items at every width, on a laptop, one paid
      // and one still due, each row's actions gathered in one menu
      await startServerWithSchema(actionOrdersApp('rows-always'))
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(2)

      // THEN: each item carries one button showing « Actions », named for its row
      const due = orderItem(page, 'ORD-0413')
      const actions = due.getByRole('button', { name: 'Actions for ORD-0413', exact: true })
      await expect(actions).toHaveCount(1)
      await expect(actions).toHaveText('Actions')
      await expect(
        orderItem(page, 'ORD-0412').getByRole('button', { name: 'Actions for ORD-0412' })
      ).toHaveCount(1)

      // AND: it sits at the item's end, after its title
      const [button, title] = [
        await actions.boundingBox(),
        await due.locator('[data-table-phone-row-title]').boundingBox(),
      ]
      expect((button?.x ?? 0) > (title?.x ?? 0) + (title?.width ?? 0) - 1).toBe(true)

      // WHEN: the manager presses it
      await actions.click()

      // THEN: its menu holds the row's actions, in the declared order, Send
      // reminder only because the order is still due — and the order did not open
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Mark as paid',
        'Send reminder',
        'Delete',
      ])
      await expect(page).toHaveURL(/\/orders$/)
      await page.keyboard.press('Escape')

      // AND: the paid order's menu leaves Send reminder out
      await orderItem(page, 'ORD-0412')
        .getByRole('button', { name: 'Actions for ORD-0412', exact: true })
        .click()
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Mark as paid',
        'Delete',
      ])

      // WHEN: she chooses Delete
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()

      // THEN: she is asked first, and cancelling deletes nothing
      const question = page.getByRole('alertdialog')
      await expect(question).toBeVisible()
      await question.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(2)

      // WHEN: she reaches the due order from the keyboard: its open target,
      // then Tab
      await due.locator('[data-table-phone-row-open]').focus()
      await page.keyboard.press('Tab')

      // THEN: the Actions button has the focus, Enter opens its menu, and
      // Escape closes it and gives the focus back to the button
      await expect(actions).toBeFocused()
      await page.keyboard.press('Enter')
      // Named: the paid order's menu may still be playing its closing animation
      await expect(page.getByRole('menu', { name: 'Actions for ORD-0413' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menu')).toHaveCount(0)
      await expect(actions).toBeFocused()

      // WHEN: the same grid reads as items on a phone only (`rows`), at 390px
      await startServerWithSchema(actionOrdersApp('rows'), { freshDatabase: true })
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')

      // THEN: the items carry the same button, which opens the same menu
      const phoneActions = orderItem(page, 'ORD-0413').getByRole('button', {
        name: 'Actions for ORD-0413',
        exact: true,
      })
      await expect(phoneActions).toBeVisible()
      await phoneActions.click()
      await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
        'Mark as paid',
        'Send reminder',
        'Delete',
      ])
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-015: should scroll a rows-always grid’s items inside its own box under layout fill, its pager on screen, as a filled table scrolls its rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: thirty orders read as items, filling a bounded column, on a laptop
      await startServerWithSchema(filledItemsApp())
      for (const statement of MANY_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 720 })

      // WHEN: the reader opens the orders
      await page.goto('/orders')
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(25)

      // THEN: something inside the grid scrolls, so the items past the fold are
      // reachable, and the column around it does not
      const scrollers = await page.evaluate(() => {
        const host = document.querySelector('[data-testid="grid"]')
        if (!host) throw new Error('no grid host')
        return [host, ...host.querySelectorAll('*')].filter((element) => {
          const { overflowY } = getComputedStyle(element)
          return (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            element.scrollHeight > element.clientHeight + 1
          )
        }).length
      })
      expect(scrollers, 'nothing inside the grid scrolls').toBeGreaterThan(0)
      const columnScrolls = await page
        .getByTestId('column')
        .evaluate((element) => element.scrollHeight > element.clientHeight + 1)
      expect(columnScrolls).toBe(false)

      // AND: the pager is on screen without scrolling
      const pager = page.locator('nav[data-slot="data-table-pagination"]')
      await expect(pager).toBeInViewport()

      // AND: the last item of the page can be scrolled into view and chosen
      await page.locator('[data-table-phone-row]').last().scrollIntoViewIfNeeded()
      await expect(page.locator('[data-table-phone-row]').last()).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-016: should hand the sheet an item opens the items around it, in their order, so the sheet says where the record stands and steps through them as from a row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the three orders read as items on a laptop, each item opening
      // the order's sheet, which steps through the list that opened it
      await startServerWithSchema(sheetItemOrdersApp())
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(3)

      // WHEN: the manager opens the second order from its item
      await orderItem(page, 'ORD-0413').locator('[data-table-phone-row-open]').click()

      // THEN: the sheet holds that order and says where it stands in the list
      const sheet = page.getByRole('region', { name: 'Order' })
      const client = sheet.locator('[name="client"]')
      await expect(client).toHaveValue('Maison Lefort')
      await expect(sheet.locator('[data-slot="sheet-description"]')).toHaveText('2 of 3')

      // WHEN: she steps to the next order
      const navigation = sheet.getByRole('navigation', { name: 'Record navigation' })
      await navigation.getByRole('button', { name: 'Next' }).click()

      // THEN: the third item's order is shown, the address following, and
      // Next stops at the end of the list
      await expect(client).toHaveValue('Fromagerie Vidal')
      await expect(page).toHaveURL(/[?&]record=102(&|$)/)
      await expect(sheet.locator('[data-slot="sheet-description"]')).toHaveText('3 of 3')
      await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()

      // AND: Previous goes back through the items
      await navigation.getByRole('button', { name: 'Previous' }).click()
      await expect(client).toHaveValue('Maison Lefort')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-011: should put a checkbox at the start of each item of a selectable grid read as items, ticking two opening the selection bar with its bulk actions',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the three orders read as items on a laptop, the grid selectable
      await startServerWithSchema(itemOrdersApp())
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      const items = page.locator('[data-table-phone-row]')
      await expect(items).toHaveCount(3)

      // THEN: each item carries one checkbox, before its title
      for (const index of [0, 1, 2]) {
        const item = items.nth(index)
        const checkbox = item.getByRole('checkbox')
        await expect(checkbox).toHaveCount(1)
        const [box, title] = [
          await checkbox.boundingBox(),
          await item.locator('[data-table-phone-row-title]').boundingBox(),
        ]
        expect(box!.x, 'the checkbox sits at the start of the item').toBeLessThan(title!.x)
      }

      // WHEN: the manager ticks the first two orders
      await items.nth(0).getByRole('checkbox').check()
      await items.nth(1).getByRole('checkbox').check()

      // THEN: the selection bar counts them and offers the grid's bulk action
      const selection = page.locator('[data-slot="data-table-bulk-actions"]')
      await expect(selection).toContainText('2 selected')
      await expect(selection.getByRole('button', { name: 'Mark as paid' })).toBeVisible()

      // AND: ticking a box did not open the order
      await expect(page).toHaveURL(/\/orders$/)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-012: should open what a row opens when an item of a rows-always grid is chosen at a laptop width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the three orders read as items on a laptop, each row opening its order
      await startServerWithSchema(itemOrdersApp())
      for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto('/orders')
      const items = page.locator('[data-table-phone-row]')
      await expect(items).toHaveCount(3)

      // WHEN: the manager clicks the second order's item
      await items.nth(1).click()

      // THEN: that order's page opens, as its row does
      await expect(page).toHaveURL(/\/orders\/101$/)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('ORD-0413')
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-017: while its records load, a grid read as items on a phone marks its list busy, announces the load and draws placeholder items, all gone once the rows arrive',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two orders in a grid with phone rows, read at 390 px. The grid's
      // records normally arrive with the page, in its data block, so it never
      // loads in front of its reader; it loads only when its answer is missing
      // from the page and it reads after load. The page is served without its
      // block, and that read is held in flight.
      await startServerWithSchema(ordersApp('rows'))
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 390, height: 844 })
      await serveWithoutPageData(page, '/orders')
      const release = await holdReads(page, '/api/tables/orders/records')

      // WHEN: the page loads
      await page.goto('/orders')
      const list = page.getByRole('list', { name: 'Latest orders' })

      // THEN: the list of items is marked busy, and a status names the load
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByRole('status').filter({ hasText: /loading/i })).toHaveCount(1)

      // AND: placeholder items stand where the items will be, and no item
      // claims a record yet
      await expect(list.locator('[data-skeleton-row]').first()).toBeVisible()
      await expect(list.locator('[data-table-phone-row-title]')).toHaveCount(0)

      // WHEN: the read lands
      release()

      // THEN: the orders are drawn, the list is no longer busy, and the
      // placeholders are gone
      await expect(list.locator('[data-table-phone-row-title]').first()).toHaveText('ORD-0412')
      await expect(list).not.toHaveAttribute('aria-busy', 'true')
      await expect(list.locator('[data-skeleton-row]')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-018: should keep the row actions of a grid whose actions are inline on each of its phone items, as the same buttons, so pressing one acts on that row without opening it and a destructive one asks first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: two orders read as items on a phone, one paid and one still due,
      // whose row actions are drawn inline, as buttons on the row
      await startServerWithSchema(actionOrdersApp('rows', 'inline'))
      for (const statement of ORDERS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/orders')
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(2)

      // THEN: the due order's item holds the row's buttons, Send reminder
      // included because the order is still due, and no Actions menu
      const due = orderItem(page, 'ORD-0413')
      for (const label of ['Mark as paid', 'Send reminder', 'Delete']) {
        await expect(due.getByRole('button', { name: label, exact: true })).toBeVisible()
      }
      await expect(due.getByRole('button', { name: /^Actions for/ })).toHaveCount(0)

      // AND: the paid order's item leaves Send reminder out, as its row does
      const paid = orderItem(page, 'ORD-0412')
      await expect(paid.getByRole('button', { name: 'Mark as paid', exact: true })).toBeVisible()
      await expect(paid.getByRole('button', { name: 'Send reminder', exact: true })).toHaveCount(0)

      // WHEN: the manager presses Delete on the due order
      await due.getByRole('button', { name: 'Delete', exact: true }).click()

      // THEN: she is asked first, the order did not open, and cancelling
      // deletes nothing
      const question = page.getByRole('alertdialog')
      await expect(question).toBeVisible()
      await expect(page).toHaveURL(/\/orders$/)
      await question.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(page.locator('[data-table-phone-row]')).toHaveCount(2)

      // WHEN: she presses Mark as paid on the due order
      await due.getByRole('button', { name: 'Mark as paid', exact: true }).click()

      // THEN: that order is paid, and the page is still the list
      await expect
        .poll(async () =>
          (
            (await executeQuery("SELECT status FROM orders WHERE reference = 'ORD-0413'")) as {
              rows: ReadonlyArray<{ status: string }>
            }
          ).rows.map((row) => row.status)
        )
        .toEqual(['Paid'])
      await expect(page).toHaveURL(/\/orders$/)
    }
  )

  test(
    'APP-PAGES-DATA-TABLE-PHONE-ROWS-REGRESSION: a manager scans the latest orders on her phone and her desk',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // One boot serves -001 to -003: the openable desk draws the same items
      // and grid, and its rows lead to each order's page.
      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-001: two-line items on a phone', async () => {
        await startServerWithSchema(openableOrdersApp())
        for (const statement of ORDERS_SEED) await executeQuery(statement)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/orders')
        await expect(page.locator('[data-table-phone-row]')).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-002: the grid on a desk', async () => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.reload()
        await expect(page.getByRole('grid', { name: 'Latest orders' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-003: a tapped item opens its row', async () => {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/orders')
        await page.locator('[data-table-phone-row]').nth(1).click()
        await expect(page).toHaveURL(/\/orders\/101$/)
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-017: while its records load, the items list is busy, announced and holds placeholders', async () => {
        await serveWithoutPageData(page, '/orders')
        const release = await holdReads(page, '/api/tables/orders/records')
        await page.goto('/orders')
        const list = page.getByRole('list', { name: 'Latest orders' })
        await expect(list).toHaveAttribute('aria-busy', 'true')
        await expect(page.getByRole('status').filter({ hasText: /loading/i })).toHaveCount(1)
        await expect(list.locator('[data-skeleton-row]').first()).toBeVisible()
        await expect(list.locator('[data-table-phone-row-title]')).toHaveCount(0)
        release()
        await expect(list.locator('[data-table-phone-row-title]').first()).toHaveText('ORD-0412')
        await expect(list).not.toHaveAttribute('aria-busy', 'true')
        await expect(list.locator('[data-skeleton-row]')).toHaveCount(0)
        await release.stop()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-004: an empty desk keeps its message and New row on a phone', async () => {
        await startServerWithSchema(emptyOrdersApp('rows'), { freshDatabase: true })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/orders')
        await expect(page.getByText('No orders yet — the first one starts the week.')).toBeVisible()
        await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-007: the New row entry stays once the desk holds its first order', async () => {
        await executeQuery(
          "INSERT INTO orders (id, reference, client) VALUES (100, 'ORD-0412', 'Atelier Rousseau')"
        )
        await page.reload()
        await expect(page.locator('[data-table-phone-row]')).toHaveCount(1)
        await expect(page.getByRole('button', { name: 'New row' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-005: a phone item led by a file list links each file by its name', async () => {
        await startServerWithSchema(formatsApp(), { freshDatabase: true })
        await executeQuery(FORMATS_SEED)
        await page.setViewportSize({ width: 375, height: 800 })
        await page.goto('/files')
        await expect(phoneTitle(page).getByRole('link')).toHaveText(['grille.pdf', 'audio.mp3'])
        await expect(phoneTitle(page)).not.toContainText('[object Object]')
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-006: a phone item led by a single file or a labelled option reads as its cell', async () => {
        await page.goto('/contracts')
        await expect(phoneTitle(page).getByRole('link', { name: 'contrat-2026.pdf' })).toBeVisible()
        await page.goto('/stages')
        await expect(phoneTitle(page)).toHaveText('In review')
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-008: an empty scroll grid keeps its message inside the visible width', async () => {
        await startServerWithSchema(emptyProposalsApp(), { freshDatabase: true })
        await page.setViewportSize({ width: 300, height: 700 })
        await page.goto('/proposals')
        await expect(page.getByText(EMPTY_PROPOSALS_MESSAGE, { exact: true })).toBeVisible()
        const reading = await textOverrunOfScrollBox(page, EMPTY_PROPOSALS_MESSAGE)
        expect(reading.scrolls).toBe(true)
        expect(reading.overrun).toBeLessThanOrEqual(1)
      })

      // One boot serves -009 to -014 and -016: every orders desk is a page of
      // one app, on one seeded table of three orders.
      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-009: a rows-always grid reads as items on a laptop', async () => {
        await startServerWithSchema(orderDeskApp(), { freshDatabase: true })
        for (const statement of ITEM_ORDERS_SEED) await executeQuery(statement)
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/orders')
        await expect(page.locator('[data-table-phone-row]')).toHaveCount(3)
        await expect(page.getByRole('columnheader')).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-010: Sort by beside Group by re-orders the items', async () => {
        await bottomBar(page).getByRole('button', { name: 'Sort by', exact: true }).click()
        const menu = page.getByRole('menu', { name: 'Sort by', exact: true })
        await expect(menu.getByRole('menuitemradio', { name: 'Notes', exact: true })).toHaveCount(0)
        await menu.getByRole('menuitemradio', { name: 'Total', exact: true }).click()
        await expect.poll(() => itemTitles(page)).toEqual(['ORD-0413', 'ORD-0414', 'ORD-0412'])
        await bottomBar(page).getByRole('button', { name: 'Sort by', exact: true }).click()
        await menu.getByRole('menuitemradio', { name: 'Descending', exact: true }).click()
        await expect.poll(() => itemTitles(page)).toEqual(['ORD-0412', 'ORD-0414', 'ORD-0413'])
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-011: each item leads with a checkbox and ticking opens the selection bar', async () => {
        const items = page.locator('[data-table-phone-row]')
        await items.nth(0).getByRole('checkbox').check()
        await items.nth(1).getByRole('checkbox').check()
        const selection = page.locator('[data-slot="data-table-bulk-actions"]')
        await expect(selection).toContainText('2 selected')
        await expect(page).toHaveURL(/\/orders$/)
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-012: an item opens what its row opens', async () => {
        await page.goto('/orders')
        await page.locator('[data-table-phone-row]').nth(1).click()
        await expect(page).toHaveURL(/\/orders\/101$/)
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-013: items that fit on one page keep Sort by in the toolbar’s View menu', async () => {
        await page.goto('/orders-toolbar')
        await expect.poll(() => itemTitles(page)).toEqual(['ORD-0412', 'ORD-0413', 'ORD-0414'])
        await page.getByRole('button', { name: 'View', exact: true }).click()
        await expect(page.getByRole('menu', { name: 'View', exact: true })).toContainText('Sort by')
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-014: each item ends with its row’s Actions menu, which asks before Delete and opens nothing', async () => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/orders-actions')
        const actions = orderItem(page, 'ORD-0413').getByRole('button', {
          name: 'Actions for ORD-0413',
          exact: true,
        })
        await expect(actions).toHaveText('Actions')
        await actions.click()
        await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
          'Mark as paid',
          'Send reminder',
          'Delete',
        ])
        await expect(page).toHaveURL(/\/orders-actions$/)
        await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
        const question = page.getByRole('alertdialog')
        await question.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(page.locator('[data-table-phone-row]')).toHaveCount(3)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/orders-actions-phone')
        await expect(
          orderItem(page, 'ORD-0413').getByRole('button', { name: 'Actions for ORD-0413' })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-016: the sheet an item opens says where its record stands and steps through the items', async () => {
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.goto('/orders-sheet')
        await orderItem(page, 'ORD-0413').locator('[data-table-phone-row-open]').click()
        const sheet = page.getByRole('region', { name: 'Order' })
        await expect(sheet.locator('[name="client"]')).toHaveValue('Maison Lefort')
        await expect(sheet.locator('[data-slot="sheet-description"]')).toHaveText('2 of 3')
        const navigation = sheet.getByRole('navigation', { name: 'Record navigation' })
        await navigation.getByRole('button', { name: 'Next' }).click()
        await expect(sheet.locator('[name="client"]')).toHaveValue('Fromagerie Vidal')
        await expect(sheet.locator('[data-slot="sheet-description"]')).toHaveText('3 of 3')
        await expect(navigation.getByRole('button', { name: 'Next' })).toBeDisabled()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-015: a filled list of items scrolls in its own box, its pager on screen', async () => {
        await startServerWithSchema(filledItemsApp(), { freshDatabase: true })
        for (const statement of MANY_ORDERS_SEED) await executeQuery(statement)
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.goto('/orders')
        await expect(page.locator('[data-table-phone-row]')).toHaveCount(25)
        await expect(page.locator('nav[data-slot="data-table-pagination"]')).toBeInViewport()
        await page.locator('[data-table-phone-row]').last().scrollIntoViewIfNeeded()
        await expect(page.locator('[data-table-phone-row]').last()).toBeInViewport()
      })

      await test.step('APP-PAGES-DATA-TABLE-PHONE-ROWS-018: an item keeps its row’s inline actions, which act without opening it and ask before Delete', async () => {
        // Re-boot: the order desk whose row actions are drawn inline
        await startServerWithSchema(actionOrdersApp('rows', 'inline'), { freshDatabase: true })
        for (const statement of ORDERS_SEED) await executeQuery(statement)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.goto('/orders')
        const due = orderItem(page, 'ORD-0413')
        for (const label of ['Mark as paid', 'Send reminder', 'Delete']) {
          await expect(due.getByRole('button', { name: label, exact: true })).toBeVisible()
        }
        await expect(due.getByRole('button', { name: /^Actions for/ })).toHaveCount(0)
        await expect(
          orderItem(page, 'ORD-0412').getByRole('button', { name: 'Send reminder', exact: true })
        ).toHaveCount(0)
        await due.getByRole('button', { name: 'Delete', exact: true }).click()
        const question = page.getByRole('alertdialog')
        await expect(question).toBeVisible()
        await question.getByRole('button', { name: 'Cancel', exact: true }).click()
        await due.getByRole('button', { name: 'Mark as paid', exact: true }).click()
        await expect
          .poll(async () =>
            (
              (await executeQuery("SELECT status FROM orders WHERE reference = 'ORD-0413'")) as {
                rows: ReadonlyArray<{ status: string }>
              }
            ).rows.map((row) => row.status)
          )
          .toEqual(['Paid'])
        await expect(page).toHaveURL(/\/orders$/)
      })
    }
  )
})
