/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Data Table Display and Layout
 *
 * Source: src/domain/models/app/pages/components/data-table.ts
 *
 * Covers:
 * - the basic grid (APP-PAGES-DATATABLE-001..APP-PAGES-DATATABLE-005)
 * - column configuration (APP-PAGES-DATATABLE-006..APP-PAGES-DATATABLE-010)
 * - grouping and the summary row (APP-PAGES-DATATABLE-020..APP-PAGES-DATATABLE-022)
 * - the controls around a grid (APP-PAGES-DATATABLE-024..APP-PAGES-DATATABLE-027): the grid draws
 *   no toolbar, so 024 and 025 read the controls composed above it
 * - conditional cell styling (APP-PAGES-DATATABLE-028..APP-PAGES-DATATABLE-030)
 *
 * - frozen columns (APP-PAGES-DATATABLE-062..APP-PAGES-DATATABLE-063)
 * - one-level grouping correctness (APP-PAGES-DATATABLE-064..APP-PAGES-DATATABLE-066)
 */

// ============================================================================
// Frozen-column fixtures + geometry helpers
// (APP-PAGES-DATATABLE-062..APP-PAGES-DATATABLE-063)
//
// `frozen` is a LAYOUT guarantee, so it can only be asserted by measurement:
// scroll the grid sideways and read where the column landed. These helpers keep
// that measurement in one place and out of the test bodies.
// ============================================================================

/** A ledger grid whose FIRST column is frozen and whose remaining seven overflow. */
const frozenColumnApp = {
  name: 'frozen-column-app',
  tables: [
    {
      name: 'ledger',
      fields: [
        { name: 'account', type: 'single-line-text' },
        { name: 'memo1', type: 'single-line-text' },
        { name: 'memo2', type: 'single-line-text' },
        { name: 'memo3', type: 'single-line-text' },
        { name: 'memo4', type: 'single-line-text' },
        { name: 'memo5', type: 'single-line-text' },
        { name: 'memo6', type: 'single-line-text' },
        { name: 'memo7', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'ledger',
      path: '/ledger',
      meta: { lang: 'en-US', title: 'Ledger', description: 'Ledger' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'ledger' },
          columns: [
            // The pinned column. Everything after it must slide underneath.
            { field: 'account', label: 'Account', frozen: true },
            { field: 'memo1', label: 'Memo 1' },
            { field: 'memo2', label: 'Memo 2' },
            { field: 'memo3', label: 'Memo 3' },
            { field: 'memo4', label: 'Memo 4' },
            { field: 'memo5', label: 'Memo 5' },
            { field: 'memo6', label: 'Memo 6' },
            { field: 'memo7', label: 'Memo 7' },
          ],
        },
      ],
    },
  ],
} as const

/** Two rows of deliberately wide values, so eight columns overflow a 700px box. */
const FROZEN_LEDGER_ROWS = [
  `INSERT INTO ledger (account, memo1, memo2, memo3, memo4, memo5, memo6, memo7) VALUES ('4000 Revenue', 'January reconciliation entry', 'February reconciliation entry', 'March reconciliation entry', 'April reconciliation entry', 'May reconciliation entry', 'June reconciliation entry', 'July reconciliation entry')`,
  `INSERT INTO ledger (account, memo1, memo2, memo3, memo4, memo5, memo6, memo7) VALUES ('5000 Expenses', 'August reconciliation entry', 'September reconciliation entry', 'October reconciliation entry', 'November reconciliation entry', 'December reconciliation entry', 'Year-end reconciliation entry', 'Audit reconciliation entry')`,
]

/** Bounding box of a rendered element; throws rather than silently reading null. */
async function boxOf(locator: Locator): Promise<{ readonly x: number; readonly width: number }> {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('element has no bounding box — it is not rendered')
  }
  return { x: box.x, width: box.width }
}

/**
 * Measure the grid's nearest horizontally scrollable ancestor (the
 * `overflow-x-auto` box the table is drawn inside).
 */
async function gridScrollBox(
  page: Page
): Promise<{ readonly scrollWidth: number; readonly clientWidth: number }> {
  return page.evaluate(() => {
    let el: HTMLElement | null = document.querySelector('table')?.parentElement ?? null
    while (el !== null && el.scrollWidth <= el.clientWidth) {
      el = el.parentElement
    }
    return { scrollWidth: el?.scrollWidth ?? 0, clientWidth: el?.clientWidth ?? 0 }
  })
}

/**
 * Wait until the grid has hydrated and settled at a width that overflows its own
 * scroll box, then return that box.
 *
 * This is the CONTROL every frozen-column assertion rests on: with nothing to
 * scroll, "the column did not move" passes for free. Polling rather than reading
 * once also removes the race against island hydration — a header cell exists in
 * the SSR skeleton before the real grid mounts, so a single early read can
 * measure a 0px box and fail for the wrong reason.
 */
async function waitForOverflowingGrid(
  page: Page
): Promise<{ readonly scrollWidth: number; readonly clientWidth: number }> {
  await expect
    .poll(
      async () => {
        const box = await gridScrollBox(page)
        return box.scrollWidth - box.clientWidth
      },
      {
        message:
          'the grid never overflowed its scroll box — with nothing to scroll these assertions would be vacuous',
      }
    )
    .toBeGreaterThan(200)
  return gridScrollBox(page)
}

/** Scroll the grid's horizontal scroll box to an absolute offset. */
async function scrollGridTo(page: Page, left: number): Promise<void> {
  await page.evaluate((offset) => {
    let el: HTMLElement | null = document.querySelector('table')?.parentElement ?? null
    while (el !== null && el.scrollWidth <= el.clientWidth) {
      el = el.parentElement
    }
    if (el !== null) {
      el.scrollLeft = offset
    }
  }, left)
  // Let the scroll settle before any geometry is read.
  await page.waitForTimeout(100)
}

/**
 * The document-order sequence of pagers and grid inside one table host,
 * as `'pager'` / `'grid'` tokens.
 *
 * Placement cannot be asserted with a locator count: two pagers and one pager
 * rendered twice look identical to `toHaveCount`, and "above the grid" has no
 * attribute to read. `querySelectorAll` returns document order, so collapsing
 * the matches to tokens gives an assertion that names what went wrong —
 * `['grid', 'pager']` instead of `['pager', 'grid']` reads as "the pager is
 * below the grid", where a boolean would only say `false`.
 *
 * Throws rather than returning an empty list when the host is missing, so a
 * mistyped `data-testid` fails loudly instead of passing as "no pagers".
 */
async function paginationLayout(page: Page, hostTestId: string): Promise<readonly string[]> {
  return page.evaluate((testId) => {
    const host = document.querySelector(`[data-testid="${testId}"]`)
    if (!host) throw new Error(`No table host with data-testid="${testId}"`)
    return [...host.querySelectorAll('[data-pagination], table')].map((element) =>
      element.matches('[data-pagination]') ? 'pager' : 'grid'
    )
  }, hostTestId)
}

/**
 * The line geometry of the pager label matching `text` inside one grid host:
 * its box height and its computed line-height, whose ratio is the number of
 * lines it was laid out on. Height, not `getClientRects()`: the label is a
 * FLEX ITEM, which blockifies it, so a wrapped label still reports one client
 * rect and only grows taller. Throws when no such label exists, so a renamed
 * label fails loudly instead of passing as "nothing wrapped".
 */
async function pagerLabelGeometry(
  page: Page,
  hostTestId: string,
  text: RegExp
): Promise<{ readonly height: number; readonly lineHeight: number }> {
  return page.evaluate(
    ({ testId, source, flags }) => {
      const pattern = new RegExp(source, flags)
      const host = document.querySelector(`[data-testid="${testId}"]`)
      if (!host) throw new Error(`No table host with data-testid="${testId}"`)
      const label = [...host.querySelectorAll('[data-pagination] span')].find((span) =>
        pattern.test((span.textContent ?? '').replace(/\s+/g, ' ').trim())
      )
      if (!label) throw new Error(`No pager label matching ${pattern.toString()} in "${testId}"`)
      const style = window.getComputedStyle(label)
      const fontSize = Number.parseFloat(style.fontSize)
      const lineHeight =
        style.lineHeight === 'normal' ? fontSize * 1.2 : Number.parseFloat(style.lineHeight)
      return {
        height: label.getBoundingClientRect().height,
        lineHeight,
      }
    },
    { testId: hostTestId, source: text.source, flags: text.flags }
  )
}

/** Two grids over the same 30 rows, differing only in `pagination.position`. */
function twoPositionsApp(first: 'top' | 'both', second: 'top' | 'bottom') {
  return {
    name: 'test-app',
    tables: [
      {
        name: 'invoices',
        fields: [
          { name: 'reference', type: 'single-line-text' },
          { name: 'total', type: 'number' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        name: 'invoices',
        path: '/invoices',
        meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'subject-grid' },
            dataSource: { table: 'invoices' },
            pagination: { pageSize: 10, position: first },
          },
          {
            type: 'table',
            props: { 'data-testid': 'control-grid' },
            dataSource: { table: 'invoices' },
            pagination: { pageSize: 10, position: second },
          },
        ],
      },
    ],
  } as const
}

// Fill-the-container layout: APP-PAGES-DATATABLE-073..APP-PAGES-DATATABLE-076
//
// `layout` accepts `flow | fill`
// (`src/domain/models/app/pages/components/component-types/data/table/layout.ts`).
//
// What a grid that declares nothing does depends on what it is put INSIDE:
//
//  - on an ORDINARY page the grid takes its natural height, the rows extend
//    the document, and the page scrolls. Column heads and pager both leave the
//    screen, but every row is reachable.
//  - inside a BOUNDED flex column — a viewport-tall app shell — the grid host's own
//    `overflow-hidden` clips it, and nothing scrolls: `fill` is the layout written for that parent.
//
// So there are three pages here, not two: `/flow` is an ordinary page (the default's baseline),
// `/clipped` puts a grid declaring nothing into the bounded column (the control), and `/fill` puts
// a grid declaring `layout: 'fill'` into the same column.
//
// A LAYOUT guarantee can only be asserted by MEASUREMENT, and every one of
// these measurements has a null reading that a broken feature and an empty
// grid produce alike. Each spec therefore carries its own control on the SAME
// boot, so a reading is a difference between two live grids rather than a
// number compared against a hope.
//
// The bounded ancestor is an ordinary `container`, which is the point: `fill` is a contract about
// behaviour INSIDE such a parent and does not create the bound.
// ============================================================================

/**
 * Sixty invoices at `pageSize: 50`. Fifty rendered rows are taller than any
 * viewport this suite runs at — which is what makes every "does not scroll"
 * reading a claim about the layout rather than about an empty table — and
 * sixty rows over fifty warrants a pager.
 */
const FILL_SEED = Array.from(
  { length: 60 },
  (_unused, i) =>
    `INSERT INTO invoices (reference, total) VALUES ('INV-${String(i + 1).padStart(3, '0')}', ${String((i + 1) * 100)})`
)

/** The grid, alone, with nothing to bound it — the shape `flow` is written for. */
/** Thirty orders, Order 01..Order 30: three pages at 10, two at 25 (`-026`). */
const ORDERS_026_SEED = (table: string): string =>
  `INSERT INTO ${table} (name) SELECT 'Order ' || lpad(g::text, 2, '0') FROM generate_series(1, 30) AS g`

const gridComponent = (layout?: 'fill') => ({
  type: 'table',
  props: { 'data-testid': 'grid' },
  dataSource: { table: 'invoices' },
  pagination: { pageSize: 50 },
  ...(layout === undefined ? {} : { layout }),
})

/** An ordinary page: the grid flows, and the document is what scrolls. */
const plainGridPage = (name: string, path: string) => ({
  name,
  path,
  meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
  components: [gridComponent()],
})

/**
 * A viewport-tall app shell, reduced to its two load-bearing parts: a frame that hides its own
 * overflow, and one column inside it that scrolls. The grid goes in the column.
 */
const boundedGridPage = (name: string, path: string, layout?: 'fill') => ({
  name,
  path,
  meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
  components: [
    {
      type: 'container',
      element: 'div',
      props: {
        'data-testid': 'viewport',
        className: 'flex h-screen flex-col overflow-hidden',
      },
      children: [
        {
          type: 'container',
          element: 'div',
          props: {
            'data-testid': 'column',
            className: 'flex min-h-0 flex-1 flex-col overflow-y-auto',
          },
          children: [gridComponent(layout)],
        },
      ],
    },
  ],
})

/** Three pages over one table, differing only in their wrapper and their `layout` key. */
const layoutApp = {
  name: 'test-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'total', type: 'number' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    plainGridPage('flow-grid', '/flow'),
    boundedGridPage('clipped-grid', '/clipped'),
    boundedGridPage('fill-grid', '/fill', 'fill'),
  ],
}

// Over-subscribed fill: APP-PAGES-DATATABLE-081
//
// `fill` hands the grid its bounded parent's LEFTOVER height, by pairing a grow factor with a
// waived minimum — `TABLE_FILL_SCROLL` in `src/presentation/design/table-shell-default-classes.ts`:
// a flex item's automatic minimum is its content, so a grow factor alone resolves back to the row
// stack's height and the parent scrolls after all. That is right while there IS leftover height; a
// floor is needed when there is none.
//
// A filling grid's fixed siblings are ordinary content, so each of them KEEPS the automatic minimum
// the grid gave up. Once they sum past the column, the shortfall must not be taken out of the grid
// alone: a scroll box of `clientHeight: 0` still lays its rows out, so nothing would announce the
// loss — no scrollbar to drag, no empty state — and the row action would be out of reach of every
// gesture the page offers.
//
// Two pages here, differing ONLY in how tall the fixed siblings are:
//
//   /roomy   — they leave the grid room. The CONTROL, and it is load-bearing:
//              a hit test that can never resolve anything fails a collapsed
//              grid and a correct one alike, so the ruler is proved on a live
//              grid before it is pointed at the subject.
//   /crowded — they over-subscribe. The SUBJECT.
//
// `shrink-0` on the siblings is not a thumb on the scale. It is the cheapest
// deterministic stand-in for the automatic minimum real chrome already has: a
// KPI strip of stacked cards cannot shrink below its cards, while an empty test
// div can. The asymmetry this spec is about is precisely that the grid alone
// waived that protection.
// ============================================================================

/** Thirty receipts — more rows than any viewport this suite runs at. */
const CROWDED_SEED = Array.from(
  { length: 30 },
  (_unused, i) =>
    `INSERT INTO receipts (reference, status) VALUES ('RCT-${String(i + 1).padStart(3, '0')}', 'due')`
)

/**
 * The filling grid, carrying a row ACTION — the control whose reachability is
 * the reader-facing half of this criterion. Its own firing is
 * APP-PAGES-DATATABLE-077's claim and is deliberately not asserted here; what
 * is asserted is that a pointer aimed at it lands on it.
 */
const crowdedGridComponent = {
  type: 'table',
  props: { 'data-testid': 'grid' },
  dataSource: { table: 'receipts' },
  layout: 'fill',
  pagination: { pageSize: 50 },
  columns: [
    { field: 'reference', label: 'Reference' },
    { field: 'status', label: 'Status' },
    {
      type: 'actions',
      label: 'Actions',
      actions: [
        {
          label: 'Mark paid',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'receipts',
            data: { status: 'paid' },
          },
        },
      ],
    },
  ],
}

/** One fixed sibling: a block of chrome that cannot shrink below its declared height. */
const fixedSibling = (testId: string, heightClass: string, label: string) => ({
  type: 'container',
  element: 'div',
  props: { 'data-testid': testId, className: `${heightClass} shrink-0 border` },
  children: [{ type: 'text', element: 'h2', content: label }],
})

/**
 * The same viewport-tall frame and scrolling column as `boundedGridPage` above, with fixed chrome
 * stacked above the grid inside the column.
 */
const crowdedGridPage = (
  name: string,
  path: string,
  heights: readonly [string, string, string]
) => ({
  name,
  path,
  meta: { lang: 'en-US', title: 'Receipts', description: 'Receipts' },
  components: [
    {
      type: 'container',
      element: 'div',
      props: {
        'data-testid': 'viewport',
        className: 'flex h-screen flex-col overflow-hidden',
      },
      children: [
        {
          type: 'container',
          element: 'div',
          props: {
            'data-testid': 'column',
            className: 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto',
          },
          children: [
            fixedSibling('kpis', heights[0], 'This month'),
            fixedSibling('filters', heights[1], 'Filters'),
            fixedSibling('note', heights[2], 'Note'),
            crowdedGridComponent,
          ],
        },
      ],
    },
  ],
})

/**
 * At 375x667 the column resolves to roughly 667px.
 *
 *   /roomy — 96 + 64 + 48 + three 16px gaps = 256px of chrome, leaving the grid about 411px.
 *   /crowded — 320 + 256 + 96 + the same gaps = 720px, which is 53px MORE than the column has.
 */
const crowdedFillApp = {
  name: 'test-app',
  tables: [
    {
      name: 'receipts',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    crowdedGridPage('roomy-grid', '/roomy', ['h-24', 'h-16', 'h-12']),
    crowdedGridPage('crowded-grid', '/crowded', ['h-80', 'h-64', 'h-24']),
  ],
}

/**
 * The geometry of the box the rows move inside, plus the two rhythm units the
 * floor is written in — the header's drawn height and a data row's.
 *
 * The scroller is found by walking UP from `<thead>` to the first ancestor
 * inside the grid host whose computed `overflow-y` scrolls. By computed style
 * rather than by class or `data-` hook, for the reason
 * `verticalScrollersInGrid` above gives: which element ends up owning the
 * scroll is an implementation decision, and a spec that named it would fail a
 * correct implementation that moved the overflow one level up or down.
 */
const fillScrollerGeometry = (
  page: Page
): Promise<{
  readonly client: number
  readonly header: number
  readonly row: number
}> =>
  page.evaluate(() => {
    const host = document.querySelector('[data-testid="grid"]')
    if (!host) throw new Error('No grid host with data-testid="grid"')
    const head = host.querySelector('thead')
    if (!head) throw new Error('the grid painted no header row')
    const row = host.querySelector('tbody tr[data-row-id]')
    if (!row) throw new Error('the grid painted no data row')
    const chain: Element[] = []
    for (let node: Element | null = head.parentElement; node && host.contains(node);) {
      chain.push(node)
      node = node.parentElement
    }
    const scroller = chain.find((element) => {
      const { overflowY } = getComputedStyle(element)
      return overflowY === 'auto' || overflowY === 'scroll'
    })
    if (!scroller) throw new Error('nothing between the header and the grid host owns a scroll')
    return {
      client: scroller.clientHeight,
      header: head.getBoundingClientRect().height,
      row: row.getBoundingClientRect().height,
    }
  })

/**
 * Does a real pointer aimed at `locator` land ON it?
 *
 * `elementFromPoint`, and not `toBeVisible()`: a control inside a scroll box of `clientHeight: 0`
 * is still laid out and still reports a full bounding rectangle, so Playwright calls it visible.
 * Only a hit test is answered against the clip.
 */
const hitTestResolves = async (locator: Locator): Promise<boolean> => {
  const box = await locator.boundingBox()
  if (!box) return false
  return locator.evaluate(
    (element, point) => {
      const hit = document.elementFromPoint(point.x, point.y)
      return hit !== null && (hit === element || element.contains(hit))
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  )
}

/** What the column's NON-grid children cost it, against what the column has. */
const columnBudget = (page: Page): Promise<{ readonly fixed: number; readonly column: number }> =>
  page.evaluate(() => {
    const column = document.querySelector('[data-testid="column"]')
    if (!column) throw new Error('No column with data-testid="column"')
    const host = column.querySelector('[data-testid="grid"]')
    const children = [...column.children]
    const gap = Number.parseFloat(getComputedStyle(column).rowGap) || 0
    const fixed = children
      .filter((child) => host === null || !(child === host || child.contains(host)))
      .reduce((total, child) => total + child.getBoundingClientRect().height, 0)
    return {
      fixed: fixed + gap * Math.max(children.length - 1, 0),
      column: column.clientHeight,
    }
  })

/** Exhaust the bounded column's own scroll — every gesture the page offers. */
const scrollColumnToEnd = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const column = document.querySelector('[data-testid="column"]')
    if (!column) throw new Error('No column with data-testid="column"')
    column.scrollTop = column.scrollHeight
  })

/** Does the DOCUMENT scroll? */
const documentScrolls = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const root = document.documentElement
    return root.scrollHeight > root.clientHeight + 1
  })

/** Does the element behind `testId` overflow its own box vertically right now? */
const scrollsVertically = (page: Page, testId: string): Promise<boolean> =>
  page.evaluate((id) => {
    const element = document.querySelector(`[data-testid="${id}"]`)
    if (!element) throw new Error(`No element with data-testid="${id}"`)
    return element.scrollHeight > element.clientHeight + 1
  }, testId)

/**
 * How many elements inside the grid host scroll VERTICALLY right now.
 *
 * Deliberately addressed by computed style and geometry rather than by a class
 * name or a `data-` hook: which element ends up owning the scroll is an
 * implementation decision, and a spec that named it would fail a correct
 * implementation that put the overflow one level up or down.
 */
const verticalScrollersInGrid = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const host = document.querySelector('[data-testid="grid"]')
    if (!host) throw new Error('No grid host with data-testid="grid"')
    return [host, ...host.querySelectorAll('*')].filter((element) => {
      const { overflowY } = getComputedStyle(element)
      return (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight + 1
      )
    }).length
  })

/** Scroll the grid's own vertical scroller, and report how far it actually moved. */
const scrollGridBy = (page: Page, delta: number): Promise<number> =>
  page.evaluate((amount) => {
    const host = document.querySelector('[data-testid="grid"]')
    if (!host) throw new Error('No grid host with data-testid="grid"')
    const scroller = [host, ...host.querySelectorAll('*')].find((element) => {
      const { overflowY } = getComputedStyle(element)
      return (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight + 1
      )
    })
    if (!scroller) return 0
    scroller.scrollTop = amount
    return scroller.scrollTop
  }, delta)

/** The top edge of an element, in viewport coordinates. */
const topOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no layout box')
  return box.y
}

/** The bottom edge of an element, in viewport coordinates. */
const bottomOf = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no layout box')
  return box.y + box.height
}

const viewportHeight = (page: Page): Promise<number> => page.evaluate(() => window.innerHeight)

/**
 * The grid's DATA rows are painted — measured after this, never before.
 *
 * `[data-row-id]` is what makes this a gate, and it is the same qualifier APP-PAGES-DATATABLE-002
 * already addresses a row by. A bare `tbody tr` also matches the island's five LOADING
 * placeholders, which mount on hydration and are replaced a few milliseconds later when the records
 * land — so every measurement behind such a gate could be taken against a grid of five inert bars:
 * a short skeleton neither overflows its own box nor extends the document, so `fill` and `flow`
 * alike read as "nothing scrolls", and the feature and its absence are indistinguishable.
 */
const gridRows = (page: Page): Locator => page.getByTestId('grid').locator('tbody tr[data-row-id]')

/** APP-PAGES-DATATABLE-084 — an invoice grid whose amount column is right-aligned. */
const alignedAmountApp = {
  name: 'aligned-columns-app',
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'invoices' },
          columns: [
            { field: 'client', label: 'Client' },
            { field: 'amount', label: 'Amount', align: 'right' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * APP-PAGES-DATATABLE-086 — a pipeline of euro deals drawn three ways: rounded
 * to whole euros, kept to the cent, and rounded with grouping explicitly
 * switched off. The same grid is mounted on an English page and a French one,
 * so the page language is the only thing that differs between the two.
 */
const dealAmountColumns = [
  { field: 'name', label: 'Deal' },
  { field: 'amount_rounded', label: 'Rounded', format: 'currency' },
  { field: 'amount_exact', label: 'Exact', format: 'currency' },
  { field: 'amount_ungrouped', label: 'Ungrouped', format: 'currency' },
] as const

const euroDealsApp = {
  name: 'euro-deals-app',
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'amount_rounded', type: 'currency', currency: 'EUR', precision: 0 },
        { name: 'amount_exact', type: 'currency', currency: 'EUR', precision: 2 },
        {
          name: 'amount_ungrouped',
          type: 'currency',
          currency: 'EUR',
          precision: 0,
          thousandsSeparator: 'none',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'Open deals' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'grid' },
          dataSource: { table: 'deals' },
          columns: dealAmountColumns,
        },
      ],
    },
    {
      name: 'pipeline-fr',
      path: '/fr/pipeline',
      meta: { lang: 'fr-FR', title: 'Affaires', description: 'Affaires en cours' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'grid' },
          dataSource: { table: 'deals' },
          columns: dealAmountColumns,
        },
      ],
    },
  ],
} as const

const NORTHWIND_DEAL =
  "INSERT INTO deals (name, amount_rounded, amount_exact, amount_ungrouped) VALUES ('Northwind renewal', 48500, 48500, 48500)"

const TWO_INVOICES = [
  "INSERT INTO invoices (client, amount) VALUES ('Maison Verlaine', 1250.5)",
  "INSERT INTO invoices (client, amount) VALUES ('Reliure Moreau', 380)",
]

/** Every row height of the served table, and the table's own height. */
const tableMetrics = async (page: Page) => {
  const table = page.getByTestId('bookings')
  await expect(table).toContainText('Inès Fabre')
  const rows = await table
    .locator('tr')
    .evaluateAll((trs) => trs.map((tr) => tr.getBoundingClientRect().height))
  return { rows, table: (await table.boundingBox())?.height ?? 0.5 }
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-001: Display and Layout', () => {
  // ── The basic grid: APP-PAGES-DATATABLE-001..APP-PAGES-DATATABLE-005 ──

  test(
    'APP-PAGES-DATATABLE-001: type table is a valid component type in page sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with a table section bound to an orders table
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                emptyMessage: 'No orders found',
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: a table or grid element should be rendered
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-002: dataSource table binds the grid to a table',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table section with dataSource pointing to an orders table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'amount', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [{ type: 'table', dataSource: { table: 'orders' } }],
          },
        ],
      })

      // Insert test rows to verify table binding
      await executeQuery([
        "INSERT INTO orders (name, amount) VALUES ('Order Alpha', 500)",
        "INSERT INTO orders (name, amount) VALUES ('Order Beta', 1200)",
      ])

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: the data table should be visible and bound to the orders table
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
      // Rows should be rendered from the orders table data
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-003: columns are auto-generated from table fields when omitted',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table without explicit columns config, table has 2 fields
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [{ type: 'table', dataSource: { table: 'orders' } }],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: column headers should be auto-generated from table field names
      await expect(page.locator('th, [role="columnheader"]')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-004: emptyMessage is displayed when no records match',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table with emptyMessage configured and no records in the table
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                emptyMessage: 'No orders found',
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page (empty table)
      await page.goto('/orders')

      // THEN: the empty message should be displayed
      await expect(page.getByText('No orders found')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-005: rowHeight striped bordered control visual appearance',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table with rowHeight medium and striped true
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                rowHeight: 'medium',
                striped: true,
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: visual appearance props should be reflected in the rendered table
      const table = page.locator('table, [role="grid"]')
      await expect(table).toBeVisible()
      // striped: true should apply alternating row styles
      await expect(table).toHaveAttribute('data-striped', 'true')
      // rowHeight: medium should be reflected
      await expect(table).toHaveAttribute('data-row-height', 'medium')
    }
  )

  // ── Column configuration: APP-PAGES-DATATABLE-006..APP-PAGES-DATATABLE-010 ──

  test(
    'APP-PAGES-DATATABLE-006: columns field references a table field for display',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with explicit columns referencing name and amount fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'amount', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name' }, { field: 'amount' }],
              },
            ],
          },
        ],
      })

      // Insert test rows to verify column data display
      await executeQuery([
        "INSERT INTO orders (name, amount) VALUES ('Order Alpha', 500)",
        "INSERT INTO orders (name, amount) VALUES ('Order Beta', 1200)",
      ])

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: columns should display data from the specified fields
      const headers = page.locator('th, [role="columnheader"]')
      await expect(headers).toHaveCount(2)
      await expect(headers.first()).toContainText(/name/i)
      await expect(headers.nth(1)).toContainText(/amount/i)
    }
  )

  test(
    'APP-PAGES-DATATABLE-007: label overrides the column header text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table column with a custom label 'Customer Name'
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', label: 'Customer Name' }],
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: the custom label should be displayed as the column header
      await expect(page.getByText('Customer Name')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-008: width minWidth align frozen control column layout',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table column with width, minWidth, and frozen attributes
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name', width: 200, minWidth: 100, frozen: true }],
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: column should have width and frozen attributes applied
      const nameCol = page.locator('th, [role="columnheader"]').first()
      await expect(nameCol).toBeVisible()
      // Frozen column should have a sticky or frozen indicator
      await expect(nameCol).toHaveAttribute('data-frozen', 'true')
    }
  )

  // ==========================================================================
  // APP-PAGES-DATATABLE-082 — an authored `width` is the column's drawn width
  //
  // `APP-PAGES-DATATABLE-008` above names `width` in its title and asserts only `data-frozen`; this
  // criterion measures the width. `mapColumnsToColumnDefs` sets `size: col.width` on the column
  // def, and `HeaderCell` must draw it before the READER has dragged any handle.
  //
  // Measured, not asserted structurally: a width is a layout guarantee, and the
  // only thing that distinguishes an honoured width from an ignored one is the
  // number of pixels the header occupies. The unauthored column is the CONTROL —
  // without it, "the header is 300px wide" could pass on a grid that happened to
  // size every column alike.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-082: an authored column width is the width that column is drawn at',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid whose first column declares a width and whose last does not
      await startServerWithSchema({
        name: 'column-width-app',
        tables: [
          {
            name: 'contracts',
            fields: [
              { name: 'reference', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
              { name: 'notes', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'contracts',
            path: '/contracts',
            meta: { lang: 'en-US', title: 'Contracts', description: 'Contracts' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'contracts' },
                columns: [
                  { field: 'reference', label: 'Reference', width: 300 },
                  { field: 'status', label: 'Status', width: 130 },
                  // No width — the control. Its drawn width is whatever the
                  // table's own layout gives it, and must stay that way.
                  { field: 'notes', label: 'Notes' },
                ],
              },
            ],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO contracts (reference, status, notes) VALUES ('C-1001', 'signed', 'Renewal due in March')`
      )

      // WHEN: the grid hydrates
      await page.goto('/contracts')
      const reference = page.getByRole('columnheader', { name: 'Reference' })
      const status = page.getByRole('columnheader', { name: 'Status' })
      const notes = page.getByRole('columnheader', { name: 'Notes' })
      await expect(reference).toBeVisible()

      // THEN: each authored column is drawn at the width it declared. Rounded to
      // the pixel because a sub-pixel layout remainder is not a broken width.
      expect(Math.round((await boxOf(reference)).width)).toBe(300)
      expect(Math.round((await boxOf(status)).width)).toBe(130)

      // AND: the column that declared nothing is untouched — it neither inherits
      // a neighbour's width nor collapses. This is what makes the two assertions
      // above discriminating rather than a coincidence of a uniform grid.
      const notesWidth = (await boxOf(notes)).width
      expect(notesWidth).toBeGreaterThan(0)
      expect(Math.round(notesWidth)).not.toBe(300)
    }
  )

  test(
    'APP-PAGES-DATATABLE-009: format applies display formatting currency relative-date',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with columns using currency and relative-date formats
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'amount', type: 'integer' },
              { name: 'created_at', type: 'date' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  { field: 'amount', format: 'currency' },
                  { field: 'created_at', format: 'relative-date' },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with amount and date values for formatting
      await executeQuery([
        'INSERT INTO orders (amount, "created_at") VALUES (2500, \'2025-01-15\')',
        'INSERT INTO orders (amount, "created_at") VALUES (750, \'2025-03-01\')',
      ])

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: formatted columns should display values with their format applied
      const table = page.locator('table, [role="grid"]')
      await expect(table).toBeVisible()
      // Currency-formatted cell should contain currency symbol or formatted number
      const amountCell = page.locator('td[data-field="amount"]').first()
      await expect(amountCell).toBeVisible()
      await expect(amountCell).toContainText(/[$€£]?\s*2[,.]?500/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-010: a text column sorts by its field type with no flag, and a visible false column is left out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a table with a text name column and a hidden internal column
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'internal', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'name' }, { field: 'internal', visible: false }],
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the orders page
      await page.goto('/orders')

      // THEN: visible: false column should not be rendered
      const headers = page.locator('th, [role="columnheader"]')
      // Only the "name" column should be visible, "internal" should be hidden
      await expect(headers).toHaveCount(1)
      await expect(headers.first()).toContainText(/name/i)
      // A text column sorts by its field type: its header announces a sort
      await expect(headers.first()).toHaveAttribute('aria-sort', /.+/)
    }
  )

  // ==========================================================================
  // A SORTABLE COLUMN IS SORTED FROM THE KEYBOARD
  //
  // Every `aria-sort` header has a control a POINTER can reach (`ADMIN-DESIGN-SYSTEM-221`). A
  // `<th>` is not focusable by itself and takes no Enter, so the keyboard path is a criterion of
  // its own: this one.
  //
  // ─── THE CONSTRAINT THE KEYBOARD PATH HOLDS ───────────────────────────────
  //
  // A `columnheader`'s accessible name is computed from its CONTENTS, so any name a control inside
  // it carries leaks upward and becomes part of the column's name: every column would be named
  // after the action (`Customer Sort ascending`), or a second `Ship` button would appear in a
  // `Ship` column. An anchored lookup catches that where a substring lookup does not.
  //
  // So the third clause below is not decoration: the header keeps its own name, the keyboard
  // reaches the sort some other way — a focusable `<th>` with a key handler — and `aria-sort`
  // announces the result either way.
  // ==========================================================================

  test(
    'APP-PAGES-DATATABLE-080: a sortable column can be sorted from the keyboard, and sorting it does not rename it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A grid with one sortable column and three rows in a known order
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [{ field: 'customer', label: 'Customer' }],
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO orders (customer) VALUES ('Beatrice')",
        "INSERT INTO orders (customer) VALUES ('Alan')",
        "INSERT INTO orders (customer) VALUES ('Caroline')",
      ])
      await page.goto('/orders')

      const header = page.locator('th[aria-sort], [role="columnheader"][aria-sort]').first()
      const rows = page.locator('tbody tr[data-row-id]')
      await expect(header).toBeVisible()
      await expect(rows).toHaveCount(3)
      const atRest = await rows.allInnerTexts()

      // THEN — THE POSITIVE CONTROL. The column IS sortable by pointer. Without this the keyboard
      // clause below would report an accessibility gap on a grid that cannot sort at all.
      await header.click()
      await expect
        .poll(() => rows.allInnerTexts(), {
          message: 'the column does not sort by pointer either, so this is not a keyboard gap',
        })
        .not.toEqual(atRest)
      await expect(header).toHaveAttribute('aria-sort', /ascending|descending/)

      // WHEN: The page is read from the keyboard alone, from the top
      await page.reload()
      await expect(rows).toHaveCount(3)
      await expect(header).toHaveAttribute('aria-sort', 'none')

      // THEN: Tabbing forward reaches the header — or a control inside it — so a
      // reader who never touches a pointer can get to the affordance the column
      // announces. Twenty stops is generous for a one-column grid and bounded so
      // a failure reports "never reached" rather than hanging.
      let reached = false
      for (let stop = 0; stop < 20 && !reached; stop += 1) {
        await page.keyboard.press('Tab')
        reached = await header.evaluate(
          (el) => document.activeElement === el || el.contains(document.activeElement)
        )
      }
      expect(
        reached,
        'no Tab stop reaches a column the grid announces as sortable, so the sort is pointer-only'
      ).toBe(true)

      // AND: Enter sorts it — the announcement changes and the rows move with it
      await page.keyboard.press('Enter')
      await expect(header).toHaveAttribute('aria-sort', /ascending|descending/)
      await expect
        .poll(() => rows.allInnerTexts(), {
          message: 'the keyboard reached the header but pressing Enter sorted nothing',
        })
        .not.toEqual(atRest)

      // AND — THE CONSTRAINT. The column is still named after the FIELD, not after the action.
      // Anchored, because a substring match passes on `Customer Sort ascending`.
      await expect(
        page.getByRole('columnheader', { name: /^Customer$/ }),
        'sorting from the keyboard renamed the column after the action'
      ).toHaveCount(1)
    }
  )

  // ── Grouping and the summary row: APP-PAGES-DATATABLE-020..APP-PAGES-DATATABLE-022 ──

  test(
    'APP-PAGES-DATATABLE-020: groupBy field groups rows by the specified field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table grouped by status field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'orders_by_status',
                name: 'orders_by_status',
                groupBy: { field: 'status', direction: 'asc' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders', view: 'orders_by_status' },
              },
            ],
          },
        ],
      })

      // Insert test rows with different statuses for grouping
      await executeQuery([
        "INSERT INTO orders (name, status) VALUES ('Order Alpha', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Beta', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Gamma', 'shipped')",
        "INSERT INTO orders (name, status) VALUES ('Order Delta', 'shipped')",
      ])

      // WHEN: navigating to the grouped table
      await page.goto('/orders')

      // THEN: group header rows should be visible with the grouping field value
      const groupHeaders = page.locator(
        '[data-group-header], tr[data-group], [role="row"][data-group]'
      )

      // Wait for group headers to be visible
      await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

      const groupCount = await groupHeaders.count()
      expect(groupCount).toBeGreaterThan(0)
      await expect(groupHeaders.first()).toBeVisible()
      // Group headers should contain status values like 'pending' or 'shipped'
      await expect(groupHeaders.first()).toContainText(/pending|shipped/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-021: collapsed true starts groups in collapsed state',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with groups starting collapsed
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
            ],
            views: [
              {
                id: 'orders_by_status_2',
                name: 'orders_by_status_2',
                groupBy: { field: 'status', collapsed: true },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders', view: 'orders_by_status_2' },
              },
            ],
          },
        ],
      })

      // Insert test rows with different statuses
      await executeQuery([
        "INSERT INTO orders (name, status) VALUES ('Order Alpha', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Beta', 'shipped')",
        "INSERT INTO orders (name, status) VALUES ('Order Gamma', 'pending')",
        "INSERT INTO orders (name, status) VALUES ('Order Delta', 'shipped')",
      ])

      // WHEN: navigating to the grouped table
      await page.goto('/orders')

      // THEN: group headers should be visible but child rows should be hidden
      const groupHeaders = page.locator(
        '[data-group-header], tr[data-group], [role="row"][data-group]'
      )
      await expect(groupHeaders.first()).toBeVisible()
      // Child rows within groups should be collapsed (not visible)
      const dataRows = page.locator('tbody tr:not([data-group-header]):not([data-group])')
      await expect(dataRows).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-022: summary renders aggregate row with count sum avg min max',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with summary configuration
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'amount', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                summary: [
                  { field: 'name', function: 'count', label: 'Total Orders' },
                  { field: 'amount', function: 'sum', label: 'Revenue' },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with amounts for summary computation
      await executeQuery([
        "INSERT INTO orders (name, amount) VALUES ('Order Alpha', 500)",
        "INSERT INTO orders (name, amount) VALUES ('Order Beta', 1500)",
        "INSERT INTO orders (name, amount) VALUES ('Order Gamma', 750)",
      ])

      // WHEN: navigating to the table with summary
      await page.goto('/orders')

      // THEN: summary row should display aggregate labels and computed values
      const summaryRow = page.locator('[data-summary], tfoot, [role="row"][data-summary]')
      await expect(summaryRow).toBeVisible()
      await expect(summaryRow).toContainText('Total Orders')
      await expect(summaryRow).toContainText('Revenue')
    }
  )

  // ── The controls around a grid: APP-PAGES-DATATABLE-024..APP-PAGES-DATATABLE-027 ──

  test(
    'APP-PAGES-DATATABLE-024: a grid draws no toolbar of its own, and an Export button composed beside it is offered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a data table with an Export button composed above it on the page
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'button',
                content: 'Export CSV',
                action: {
                  type: 'fetch',
                  mode: 'download',
                  url: '/api/tables/orders/export?format=csv',
                  filename: 'orders.csv',
                },
              },
              { type: 'table', dataSource: { table: 'orders' } },
            ],
          },
        ],
      })

      // WHEN: navigating to the page
      await page.goto('/orders')

      // THEN: the grid renders with no toolbar and no refresh button of its own
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
      await expect(page.locator('[data-toolbar]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: /refresh/i })).toHaveCount(0)
      // AND: the composed Export button is offered beside it
      await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-025: search config provides global search with debounce',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table subscribed to a search box composed above it, which
      // publishes its query (debounced) on the `orders` channel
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'search-input',
                placeholder: 'Search orders...',
                publishes: { bindTo: 'orders', param: 'q' },
              },
              {
                type: 'table',
                dataSource: { table: 'orders', bindTo: 'orders', sharedFilter: {} },
              },
            ],
          },
        ],
      })

      // Insert test rows to search through
      await executeQuery([
        "INSERT INTO orders (name) VALUES ('Alpha Widget')",
        "INSERT INTO orders (name) VALUES ('Beta Gadget')",
        "INSERT INTO orders (name) VALUES ('Alpha Gadget')",
      ])

      // WHEN: navigating to the table
      await page.goto('/orders')

      // THEN: search input should be visible with the configured placeholder
      const searchInput = page.locator('input[placeholder="Search orders..."]')
      await expect(searchInput).toBeVisible()
      // Typing should filter results (after debounce)
      await searchInput.fill('Alpha')
      await page.waitForTimeout(400)
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-026: pagination provides page navigation with size options',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with pagination configuration, holding 30 orders:
      // more than its smallest page size (10), so it has pages to navigate. A
      // grid whose rows fit on one page draws no pager at all
      // (APP-PAGES-DATATABLE-PAGESIZE-011)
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                pagination: { pageSize: 25, position: 'bottom' },
              },
            ],
          },
        ],
      })

      await executeQuery(ORDERS_026_SEED('orders'))

      // WHEN: navigating to the paginated table
      await page.goto('/orders')

      // THEN: pagination controls should be visible at the bottom
      const paginationNav = page.locator(
        '[data-pagination], nav[aria-label*="pagination"], nav[aria-label*="page"]'
      )
      await expect(paginationNav).toBeVisible()
      await expect(paginationNav).toContainText('1–25 of 30')
      await expect(page.getByRole('button', { name: 'Next page' })).toBeEnabled()
      // Page size selector should offer the configured options
      const pageSizeSelect = page.locator('select[data-page-size], [data-page-size-select]')
      await expect(pageSizeSelect).toBeVisible()
    }
  )

  test(
    'APP-PAGES-DATATABLE-027: the row height is the one the grid declares, and readers are offered no density control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a data table declaring tall rows. Row height is configuration (`rowHeight`), not a
      // reader preference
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
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                rowHeight: 'tall',
              },
            ],
          },
        ],
      })

      // WHEN: navigating to the table
      await page.goto('/orders')

      // THEN: the grid wears the declared row height
      const table = page.locator('table, [role="grid"]')
      await expect(table).toHaveAttribute('data-row-height', 'tall')

      // AND: no density control is offered to change it
      await expect(page.getByRole('button', { name: /density/i })).toHaveCount(0)
    }
  )

  // ── Conditional cell styling: APP-PAGES-DATATABLE-028..APP-PAGES-DATATABLE-030 ──

  test(
    'APP-PAGES-DATATABLE-028: cellStyle when matches cell value against operator condition',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with cellStyle conditions on status field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'status', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  {
                    field: 'status',
                    cellStyle: [
                      { when: { eq: 'shipped' }, className: 'bg-green-50 text-green-700' },
                      {
                        when: { eq: 'cancelled' },
                        className: 'bg-red-50 text-red-400 line-through',
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with status values that match cellStyle conditions
      await executeQuery([
        "INSERT INTO orders (status) VALUES ('shipped')",
        "INSERT INTO orders (status) VALUES ('cancelled')",
        "INSERT INTO orders (status) VALUES ('pending')",
      ])

      // WHEN: navigating to the table with conditional styling
      await page.goto('/orders')

      // THEN: cells matching conditions carry the author's classes (the className
      // passthrough is the customisation contract, so the class list is read)
      const shippedCell = page.locator('td[data-field="status"]').filter({ hasText: 'shipped' })
      await expect(shippedCell.first()).toHaveClass(/bg-green-50/)
      const cancelledCell = page.locator('td[data-field="status"]').filter({ hasText: 'cancelled' })
      await expect(cancelledCell.first()).toHaveClass(/bg-red-50/)
      await expect(cancelledCell.first()).toHaveClass(/line-through/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-029: cellStyle className applies Tailwind classes when condition met',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with cellStyle on numeric amount field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'amount', type: 'integer' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  {
                    field: 'amount',
                    cellStyle: [{ when: { gt: 1000 }, className: 'font-bold text-green-600' }],
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with amounts above and below the threshold
      await executeQuery([
        'INSERT INTO orders (amount) VALUES (1500)',
        'INSERT INTO orders (amount) VALUES (500)',
      ])

      // WHEN: navigating to the table
      await page.goto('/orders')

      // THEN: cells with amount > 1000 should have bold green styling
      const highAmountCell = page.locator('td[data-field="amount"]').filter({ hasText: '1500' })
      await expect(highAmountCell).toBeVisible()
      await expect(highAmountCell).toContainText('1500')
      // Check that conditional class is applied when value matches
      await expect(highAmountCell).toHaveClass(/font-bold|text-green-600/)
    }
  )

  test(
    'APP-PAGES-DATATABLE-030: multiple conditions are evaluated in order first match wins',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a data table with multiple cellStyle conditions in priority order
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [{ name: 'status', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'orders' },
                columns: [
                  {
                    field: 'status',
                    cellStyle: [
                      { when: { eq: 'shipped' }, className: 'bg-green-50' },
                      { when: { eq: 'pending' }, className: 'bg-yellow-50' },
                      { when: { eq: 'cancelled' }, className: 'bg-red-50' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      })

      // Insert test rows with all three status values
      await executeQuery([
        "INSERT INTO orders (status) VALUES ('shipped')",
        "INSERT INTO orders (status) VALUES ('pending')",
        "INSERT INTO orders (status) VALUES ('cancelled')",
      ])

      // WHEN: navigating to the table
      await page.goto('/orders')

      // THEN: each status value should have its first matching condition's class applied
      const pendingCell = page.locator('td[data-field="status"]').filter({ hasText: 'pending' })
      await expect(pendingCell.first()).toHaveClass(/bg-yellow-50/)
      // Pending should NOT have green or red classes (first match wins)
      await expect(pendingCell.first()).not.toHaveClass(/bg-green-50/)
      await expect(pendingCell.first()).not.toHaveClass(/bg-red-50/)
    }
  )

  // ── frozen columns: APP-PAGES-DATATABLE-062..APP-PAGES-DATATABLE-063 ──
  //
  // APP-PAGES-DATATABLE-008 asserts the `data-frozen` ATTRIBUTE of `columns[].frozen`. The two
  // below assert the EFFECT — the column stays put while the grid scrolls sideways — and each
  // carries a positive control (a NON-frozen column that MUST move) so neither can pass vacuously
  // on a grid that never actually scrolled.

  test(
    'APP-PAGES-DATATABLE-062: a frozen column header stays anchored while the grid scrolls horizontally',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid whose first column is frozen, drawn narrow enough that the
      // remaining columns overflow its horizontal scroll box
      await startServerWithSchema(frozenColumnApp)
      await executeQuery(FROZEN_LEDGER_ROWS)
      await page.setViewportSize({ width: 700, height: 800 })
      await page.goto('/ledger')
      await expect(page.locator('td[data-field="account"]').first()).toBeVisible()

      // Control: the grid's scroll box really does overflow. Without this the
      // scroll below is a no-op and every position assertion passes for free.
      await waitForOverflowingGrid(page)

      const frozenHeader = page.getByRole('columnheader', { name: 'Account' })
      const looseHeader = page.getByRole('columnheader', { name: 'Memo 7' })
      const frozenBefore = await boxOf(frozenHeader)
      const looseBefore = await boxOf(looseHeader)

      // WHEN: the grid is scrolled to the right
      await scrollGridTo(page, 400)

      const frozenAfter = await boxOf(frozenHeader)
      const looseAfter = await boxOf(looseHeader)

      // Control: the NON-frozen header travelled left with the scroll. This is
      // what proves the scroll landed and the geometry read is real.
      expect(
        looseAfter.x,
        'the non-frozen header must move with the scroll (control)'
      ).toBeLessThan(looseBefore.x - 200)

      // THEN: the frozen header did NOT move — it stays pinned to the left edge
      // of the scroll box while the rest of the grid slides underneath it.
      expect(
        Math.abs(frozenAfter.x - frozenBefore.x),
        `frozen header moved from x=${String(frozenBefore.x)} to x=${String(frozenAfter.x)} — a frozen column must stay put under horizontal scroll`
      ).toBeLessThanOrEqual(1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-063: frozen body cells stay anchored with their header while the grid scrolls horizontally',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the same frozen-first-column grid, with rows to read
      await startServerWithSchema(frozenColumnApp)
      await executeQuery(FROZEN_LEDGER_ROWS)
      await page.setViewportSize({ width: 700, height: 800 })
      await page.goto('/ledger')
      await expect(page.locator('td[data-field="account"]').first()).toBeVisible()

      // Control: the grid's scroll box really does overflow.
      await waitForOverflowingGrid(page)

      const frozenCell = page.locator('td[data-field="account"]').first()
      const looseCell = page.locator('td[data-field="memo7"]').first()
      const frozenBefore = await boxOf(frozenCell)
      const looseBefore = await boxOf(looseCell)

      // WHEN: the grid is scrolled to the right
      await scrollGridTo(page, 400)

      const frozenAfter = await boxOf(frozenCell)
      const looseAfter = await boxOf(looseCell)

      // Control: the non-frozen body cell travelled left with the scroll.
      expect(looseAfter.x, 'the non-frozen body cell must move (control)').toBeLessThan(
        looseBefore.x - 200
      )

      // THEN: the frozen body cell did NOT move — freezing a column pins the whole column, not just
      // its header.
      expect(
        Math.abs(frozenAfter.x - frozenBefore.x),
        `frozen body cell moved from x=${String(frozenBefore.x)} to x=${String(frozenAfter.x)} — the frozen column's values must stay put too`
      ).toBeLessThanOrEqual(1)

      // AND: the pinned cell stays aligned under its own pinned header, so the
      // frozen column still reads as one column after scrolling.
      const headerAfter = await boxOf(page.getByRole('columnheader', { name: 'Account' }))
      expect(Math.abs(frozenAfter.x - headerAfter.x)).toBeLessThanOrEqual(1)
    }
  )

  // ── one-level grouping correctness: APP-PAGES-DATATABLE-064..APP-PAGES-DATATABLE-065 ──
  //
  // Both assert the RENDERED GROUP HEADER TEXT, never a `data-*` attribute. A grouped grid emits
  // `data-group` / `data-group-value` whether or not either of these features works, so an
  // attribute assertion here would pass vacuously. The header string is what a reader actually
  // sees, so it is the only channel that can distinguish "implemented" from "declared".

  test(
    'APP-PAGES-DATATABLE-064: groupBy direction desc orders the group headers from last to first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid grouped by status with the headers ordered DESCENDING.
      // The three statuses sort unambiguously (archived < pending < shipped),
      // so `desc` has exactly one correct rendering: shipped, pending, archived.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
              { name: 'seq', type: 'integer' },
            ],
            views: [
              {
                id: 'orders_by_status_3',
                name: 'orders_by_status_3',
                groupBy: { field: 'status', direction: 'desc' },
                sorts: [{ field: 'seq', direction: 'asc' }],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                // Pin the row order so the ENCOUNTER order of the groups is
                // deterministic — and deliberately ASCENDING, the exact reverse
                // of what `desc` must produce. Without this the assertion could
                // pass by accident on whatever order the database returned.
                dataSource: { table: 'orders', view: 'orders_by_status_3' },
              },
            ],
          },
        ],
      })

      // Rows arrive archived → pending → shipped. Any implementation that
      // ignores `direction` renders the headers in that same ascending order.
      await executeQuery([
        "INSERT INTO orders (name, status, seq) VALUES ('Order Alpha', 'archived', 1)",
        "INSERT INTO orders (name, status, seq) VALUES ('Order Bravo', 'archived', 2)",
        "INSERT INTO orders (name, status, seq) VALUES ('Order Charlie', 'pending', 3)",
        "INSERT INTO orders (name, status, seq) VALUES ('Order Delta', 'pending', 4)",
        "INSERT INTO orders (name, status, seq) VALUES ('Order Echo', 'shipped', 5)",
        "INSERT INTO orders (name, status, seq) VALUES ('Order Foxtrot', 'shipped', 6)",
      ])

      // WHEN: the reader opens the grouped grid
      await page.goto('/orders')

      const groupHeaders = page.getByTestId('group-header')
      await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

      // THEN: the headers read top-to-bottom in DESCENDING order. The whole ordered sequence is
      // asserted, not "the first one is shipped".
      const headerLabels = await groupHeaders.evaluateAll((rows) =>
        rows.map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim())
      )
      expect(
        headerLabels.map((label) => label.replace(/^[▶▼]\s*/, '').replace(/\s*\(\d+\)$/, ''))
      ).toEqual(['shipped', 'pending', 'archived'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-065: a group header counts every matching record in the view not just the loaded page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grouped grid whose largest group is BIGGER THAN ONE PAGE. `pending` holds 30 rows
      // against the default page size of 25, so a count taken from the loaded rows and a count
      // taken from the view cannot agree.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'name', type: 'single-line-text' },
              { name: 'status', type: 'single-line-text' },
              { name: 'seq', type: 'integer' },
            ],
            views: [
              {
                id: 'orders_by_status_4',
                name: 'orders_by_status_4',
                groupBy: { field: 'status' },
                sorts: [{ field: 'seq', direction: 'asc' }],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'orders',
            path: '/orders',
            meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
            components: [
              {
                type: 'table',
                // Ordering by `seq` fixes exactly which rows land on page 1:
                // the 3 shipped rows, then 22 of the 30 pending ones.
                dataSource: { table: 'orders', view: 'orders_by_status_4' },
              },
            ],
          },
        ],
      })

      // seq 1..3 → shipped (fits entirely on page 1)
      // seq 4..33 → pending (30 rows; only 22 fit on page 1)
      await executeQuery([
        ...Array.from(
          { length: 3 },
          (_unused, i) =>
            `INSERT INTO orders (name, status, seq) VALUES ('Shipped ${String(i + 1)}', 'shipped', ${String(i + 1)})`
        ),
        ...Array.from(
          { length: 30 },
          (_unused, i) =>
            `INSERT INTO orders (name, status, seq) VALUES ('Pending ${String(i + 1)}', 'pending', ${String(i + 4)})`
        ),
      ])

      // WHEN: the reader opens page 1 of the grouped grid
      await page.goto('/orders')

      const groupHeaders = page.getByTestId('group-header')
      await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

      // Sanity: page 1 really is a partial view of `pending`, so the two counts
      // genuinely differ. Without this the spec could quietly stop crossing a
      // page boundary (e.g. if the default page size grew) and start passing
      // for the wrong reason.
      const pendingRowsOnPage = page.locator('tbody tr:not([data-group-header]) td', {
        hasText: /^Pending \d+$/,
      })
      expect(await pendingRowsOnPage.count()).toBeLessThan(30)

      // THEN: the header reports the WHOLE-VIEW count (30), not the number of pending rows drawn on
      // this page (22). The `shipped` group is the control: it fits on one page, so its count is
      // right either way — proving the assertion tracks the view rather than simply rejecting
      // whatever number is rendered.
      await expect(groupHeaders.filter({ hasText: 'pending' })).toContainText('pending (30)')
      await expect(groupHeaders.filter({ hasText: 'shipped' })).toContainText('shipped (3)')
    }
  )

  test(
    'APP-PAGES-DATATABLE-066: grouping by a select field orders headers by the declared option order not alphabetically',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid grouped by a single-select whose options are declared in a
      // MEANINGFUL, non-alphabetical order — a sales pipeline.
      //
      // This is what `direction: asc` has to mean for a select field: a status field's options
      // carry a deliberate order (deals: Prospect→Lost, tasks: Todo→Doing→Done, orders:
      // Draft→…→Cancelled). Sorting those headers alphabetically would render a pipeline that opens
      // on "Lost" and an order board that opens on "Cancelled".
      //
      // Kanban resolves the same (`resolveKanbanGroupByOptions` orders its columns by the declared
      // options), so a grid and a board on the same field must not disagree about what order that
      // field has.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            name: 'deals',
            fields: [
              { name: 'name', type: 'single-line-text' },
              {
                name: 'stage',
                type: 'single-select',
                options: ['Prospect', 'Qualified', 'Negotiation', 'Won'],
              },
              { name: 'seq', type: 'integer' },
            ],
            views: [
              {
                id: 'deals_by_stage',
                name: 'deals_by_stage',
                groupBy: { field: 'stage', direction: 'asc' },
                sorts: [{ field: 'seq', direction: 'asc' }],
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            name: 'deals',
            path: '/deals',
            meta: { lang: 'en-US', title: 'Deals', description: 'Deals' },
            components: [
              {
                type: 'table',
                dataSource: { table: 'deals', view: 'deals_by_stage' },
              },
            ],
          },
        ],
      })

      // Rows arrive in an order that is NEITHER the declared option order NOR alphabetical, so the
      // three candidate behaviours stay distinguishable: encounter order gives Won, Prospect,
      // Negotiation, Qualified; alphabetical gives Negotiation, Prospect, Qualified, Won; the
      // declared order, the right one, gives Prospect, Qualified, Negotiation, Won.
      await executeQuery([
        "INSERT INTO deals (name, stage, seq) VALUES ('Deal Alpha', 'Won', 1)",
        "INSERT INTO deals (name, stage, seq) VALUES ('Deal Bravo', 'Prospect', 2)",
        "INSERT INTO deals (name, stage, seq) VALUES ('Deal Charlie', 'Negotiation', 3)",
        "INSERT INTO deals (name, stage, seq) VALUES ('Deal Delta', 'Qualified', 4)",
      ])

      // WHEN: the reader opens the grouped pipeline
      await page.goto('/deals')

      const groupHeaders = page.getByTestId('group-header')
      await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

      // THEN: the headers read in pipeline order, the order the author declared.
      const headerLabels = await groupHeaders.evaluateAll((rows) =>
        rows.map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim())
      )
      expect(
        headerLabels.map((label) => label.replace(/^[▶▼]\s*/, '').replace(/\s*\(\d+\)$/, ''))
      ).toEqual(['Prospect', 'Qualified', 'Negotiation', 'Won'])
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying all data table display and layout scenarios work together
  // Generated from 21 @spec tests - see individual @spec tests for exhaustive criteria
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] + pages[] schema (21 distinct orders_NNN tables and 21 distinct
  // /datatable-NNN page paths, one per @spec). Each test.step navigates to its
  // own page and inserts into its own table.
  // ============================================================================

  test(
    'APP-PAGES-DATATABLE-DISPLAY-REGRESSION: user can complete the full data table display and layout workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      test.setTimeout(240_000)
      // 240_000 ms: the unioned schema drives 21 test.steps doing real assertions behind one Setup
      // boot.

      await test.step('Setup: boot server with unioned tables+pages schema covering all 21 scenarios', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            // DATATABLE-001
            {
              name: 'orders_001',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-002
            {
              name: 'orders_002',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'amount', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-003
            {
              name: 'orders_003',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-004
            {
              name: 'orders_004',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-005
            {
              name: 'orders_005',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-006
            {
              name: 'orders_006',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'amount', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-007
            {
              name: 'orders_007',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-008
            {
              name: 'orders_008',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-009
            {
              name: 'orders_009',
              fields: [
                { name: 'amount', type: 'integer' },
                { name: 'created_at', type: 'date' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-010
            {
              name: 'orders_010',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'internal', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-020
            {
              name: 'orders_020',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'orders_020_by_status',
                  name: 'orders_020_by_status',
                  groupBy: { field: 'status', direction: 'asc' },
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-021
            {
              name: 'orders_021',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'orders_021_by_status',
                  name: 'orders_021_by_status',
                  groupBy: { field: 'status', collapsed: true },
                },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-022
            {
              name: 'orders_022',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'amount', type: 'integer' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-024
            {
              name: 'orders_024',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-025
            {
              name: 'orders_025',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-026
            {
              name: 'orders_026',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-027
            {
              name: 'orders_027',
              fields: [{ name: 'name', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-028
            {
              name: 'orders_028',
              fields: [{ name: 'status', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-029
            {
              name: 'orders_029',
              fields: [{ name: 'amount', type: 'integer' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            // DATATABLE-030
            {
              name: 'orders_030',
              fields: [{ name: 'status', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            // DATATABLE-001
            {
              name: 'datatable-001',
              path: '/datatable-001',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_001' },
                  emptyMessage: 'No orders found',
                },
              ],
            },
            // DATATABLE-002
            {
              name: 'datatable-002',
              path: '/datatable-002',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [{ type: 'table', dataSource: { table: 'orders_002' } }],
            },
            // DATATABLE-003
            {
              name: 'datatable-003',
              path: '/datatable-003',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [{ type: 'table', dataSource: { table: 'orders_003' } }],
            },
            // DATATABLE-004
            {
              name: 'datatable-004',
              path: '/datatable-004',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_004' },
                  emptyMessage: 'No orders found',
                },
              ],
            },
            // DATATABLE-005
            {
              name: 'datatable-005',
              path: '/datatable-005',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_005' },
                  rowHeight: 'medium',
                  striped: true,
                },
              ],
            },
            // DATATABLE-006
            {
              name: 'datatable-006',
              path: '/datatable-006',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_006' },
                  columns: [{ field: 'name' }, { field: 'amount' }],
                },
              ],
            },
            // DATATABLE-007
            {
              name: 'datatable-007',
              path: '/datatable-007',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_007' },
                  columns: [{ field: 'name', label: 'Customer Name' }],
                },
              ],
            },
            // DATATABLE-008
            {
              name: 'datatable-008',
              path: '/datatable-008',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_008' },
                  columns: [{ field: 'name', width: 200, minWidth: 100, frozen: true }],
                },
              ],
            },
            // DATATABLE-009
            {
              name: 'datatable-009',
              path: '/datatable-009',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_009' },
                  columns: [
                    { field: 'amount', format: 'currency' },
                    { field: 'created_at', format: 'relative-date' },
                  ],
                },
              ],
            },
            // DATATABLE-010
            {
              name: 'datatable-010',
              path: '/datatable-010',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_010' },
                  columns: [{ field: 'name' }, { field: 'internal', visible: false }],
                },
              ],
            },
            // DATATABLE-020
            {
              name: 'datatable-020',
              path: '/datatable-020',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_020', view: 'orders_020_by_status' },
                },
              ],
            },
            // DATATABLE-021
            {
              name: 'datatable-021',
              path: '/datatable-021',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_021', view: 'orders_021_by_status' },
                },
              ],
            },
            // DATATABLE-022
            {
              name: 'datatable-022',
              path: '/datatable-022',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_022' },
                  summary: [
                    { field: 'name', function: 'count', label: 'Total Orders' },
                    { field: 'amount', function: 'sum', label: 'Revenue' },
                  ],
                },
              ],
            },
            // DATATABLE-024
            {
              name: 'datatable-024',
              path: '/datatable-024',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'button',
                  content: 'Export CSV',
                  action: {
                    type: 'fetch',
                    mode: 'download',
                    url: '/api/tables/orders_024/export?format=csv',
                    filename: 'orders_024.csv',
                  },
                },
                { type: 'table', dataSource: { table: 'orders_024' } },
              ],
            },
            // DATATABLE-025
            {
              name: 'datatable-025',
              path: '/datatable-025',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'search-input',
                  placeholder: 'Search orders...',
                  publishes: { bindTo: 'orders-025', param: 'q' },
                },
                {
                  type: 'table',
                  dataSource: { table: 'orders_025', bindTo: 'orders-025', sharedFilter: {} },
                },
              ],
            },
            // DATATABLE-026
            {
              name: 'datatable-026',
              path: '/datatable-026',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_026' },
                  pagination: { pageSize: 25, position: 'bottom' },
                },
              ],
            },
            // DATATABLE-027
            {
              name: 'datatable-027',
              path: '/datatable-027',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_027' },
                  rowHeight: 'tall',
                },
              ],
            },
            // DATATABLE-028
            {
              name: 'datatable-028',
              path: '/datatable-028',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_028' },
                  columns: [
                    {
                      field: 'status',
                      cellStyle: [
                        { when: { eq: 'shipped' }, className: 'bg-green-50 text-green-700' },
                        {
                          when: { eq: 'cancelled' },
                          className: 'bg-red-50 text-red-400 line-through',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            // DATATABLE-029
            {
              name: 'datatable-029',
              path: '/datatable-029',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_029' },
                  columns: [
                    {
                      field: 'amount',
                      cellStyle: [{ when: { gt: 1000 }, className: 'font-bold text-green-600' }],
                    },
                  ],
                },
              ],
            },
            // DATATABLE-030
            {
              name: 'datatable-030',
              path: '/datatable-030',
              meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'orders_030' },
                  columns: [
                    {
                      field: 'status',
                      cellStyle: [
                        { when: { eq: 'shipped' }, className: 'bg-green-50' },
                        { when: { eq: 'pending' }, className: 'bg-yellow-50' },
                        { when: { eq: 'cancelled' }, className: 'bg-red-50' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-PAGES-DATATABLE-001: Type table is a valid component type in page sections', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-001')

        // THEN: a table or grid element should be rendered
        await expect(page.locator('table, [role="grid"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-002: DataSource table binds the grid to a table', async () => {
        // Insert test rows to verify table binding
        await executeQuery([
          "INSERT INTO orders_002 (name, amount) VALUES ('Order Alpha', 500)",
          "INSERT INTO orders_002 (name, amount) VALUES ('Order Beta', 1200)",
        ])

        // WHEN: navigating to the orders page
        await page.goto('/datatable-002')

        // THEN: the data table should be visible and bound to the orders table
        await expect(page.locator('table, [role="grid"]')).toBeVisible()
        // Rows should be rendered from the orders table data
        const rows = page.locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-003: Columns are auto-generated from table fields when omitted', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-003')

        // THEN: column headers should be auto-generated from table field names
        await expect(page.locator('th, [role="columnheader"]')).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-004: EmptyMessage is displayed when no records match', async () => {
        // WHEN: navigating to the orders page (empty table)
        await page.goto('/datatable-004')

        // THEN: the empty message should be displayed
        await expect(page.getByText('No orders found')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-005: RowHeight striped bordered control visual appearance', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-005')

        // THEN: visual appearance props should be reflected in the rendered table
        const table = page.locator('table, [role="grid"]')
        await expect(table).toBeVisible()
        // striped: true should apply alternating row styles
        await expect(table).toHaveAttribute('data-striped', 'true')
        // rowHeight: medium should be reflected
        await expect(table).toHaveAttribute('data-row-height', 'medium')
      })

      await test.step('APP-PAGES-DATATABLE-006: Columns field references a table field for display', async () => {
        // Insert test rows to verify column data display
        await executeQuery([
          "INSERT INTO orders_006 (name, amount) VALUES ('Order Alpha', 500)",
          "INSERT INTO orders_006 (name, amount) VALUES ('Order Beta', 1200)",
        ])

        // WHEN: navigating to the orders page
        await page.goto('/datatable-006')

        // THEN: columns should display data from the specified fields
        const headers = page.locator('th, [role="columnheader"]')
        await expect(headers).toHaveCount(2)
        await expect(headers.first()).toContainText(/name/i)
        await expect(headers.nth(1)).toContainText(/amount/i)
      })

      await test.step('APP-PAGES-DATATABLE-007: Label overrides the column header text', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-007')

        // THEN: the custom label should be displayed as the column header
        await expect(page.getByText('Customer Name')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-008: Width minWidth align frozen control column layout', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-008')

        // THEN: column should have width and frozen attributes applied
        const nameCol = page.locator('th, [role="columnheader"]').first()
        await expect(nameCol).toBeVisible()
        // Frozen column should have a sticky or frozen indicator
        await expect(nameCol).toHaveAttribute('data-frozen', 'true')
      })

      await test.step('APP-PAGES-DATATABLE-009: Format applies display formatting currency relative-date', async () => {
        // Insert test rows with amount and date values for formatting
        await executeQuery([
          'INSERT INTO orders_009 (amount, "created_at") VALUES (2500, \'2025-01-15\')',
          'INSERT INTO orders_009 (amount, "created_at") VALUES (750, \'2025-03-01\')',
        ])

        // WHEN: navigating to the orders page
        await page.goto('/datatable-009')

        // THEN: formatted columns should display values with their format applied
        const table = page.locator('table, [role="grid"]')
        await expect(table).toBeVisible()
        // Currency-formatted cell should contain currency symbol or formatted number
        const amountCell = page.locator('td[data-field="amount"]').first()
        await expect(amountCell).toBeVisible()
        await expect(amountCell).toContainText(/[$€£]?\s*2[,.]?500/)
      })

      await test.step('APP-PAGES-DATATABLE-010: a text column sorts by its field type with no flag, and a visible false column is left out', async () => {
        // WHEN: navigating to the orders page
        await page.goto('/datatable-010')

        // THEN: visible: false column should not be rendered
        const headers = page.locator('th, [role="columnheader"]')
        // Only the "name" column should be visible, "internal" should be hidden
        await expect(headers).toHaveCount(1)
        await expect(headers.first()).toContainText(/name/i)
        // A text column sorts by its field type: its header announces a sort
        await expect(headers.first()).toHaveAttribute('aria-sort', /.+/)
      })

      await test.step('APP-PAGES-DATATABLE-020: GroupBy field groups rows by the specified field', async () => {
        // Insert test rows with different statuses for grouping
        await executeQuery([
          "INSERT INTO orders_020 (name, status) VALUES ('Order Alpha', 'pending')",
          "INSERT INTO orders_020 (name, status) VALUES ('Order Beta', 'pending')",
          "INSERT INTO orders_020 (name, status) VALUES ('Order Gamma', 'shipped')",
          "INSERT INTO orders_020 (name, status) VALUES ('Order Delta', 'shipped')",
        ])

        // WHEN: navigating to the grouped table
        await page.goto('/datatable-020')

        // THEN: group header rows should be visible with the grouping field value
        const groupHeaders = page.locator(
          '[data-group-header], tr[data-group], [role="row"][data-group]'
        )

        // Wait for group headers to be visible
        await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

        const groupCount = await groupHeaders.count()
        expect(groupCount).toBeGreaterThan(0)
        await expect(groupHeaders.first()).toBeVisible()
        // Group headers should contain status values like 'pending' or 'shipped'
        await expect(groupHeaders.first()).toContainText(/pending|shipped/)
      })

      await test.step('APP-PAGES-DATATABLE-021: Collapsed true starts groups in collapsed state', async () => {
        // Insert test rows with different statuses
        await executeQuery([
          "INSERT INTO orders_021 (name, status) VALUES ('Order Alpha', 'pending')",
          "INSERT INTO orders_021 (name, status) VALUES ('Order Beta', 'shipped')",
          "INSERT INTO orders_021 (name, status) VALUES ('Order Gamma', 'pending')",
          "INSERT INTO orders_021 (name, status) VALUES ('Order Delta', 'shipped')",
        ])

        // WHEN: navigating to the grouped table
        await page.goto('/datatable-021')

        // THEN: group headers should be visible but child rows should be hidden
        const groupHeaders = page.locator(
          '[data-group-header], tr[data-group], [role="row"][data-group]'
        )
        await expect(groupHeaders.first()).toBeVisible()
        // Child rows within groups should be collapsed (not visible)
        const dataRows = page.locator('tbody tr:not([data-group-header]):not([data-group])')
        await expect(dataRows).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-022: Summary renders aggregate row with count sum avg min max', async () => {
        // Insert test rows with amounts for summary computation
        await executeQuery([
          "INSERT INTO orders_022 (name, amount) VALUES ('Order Alpha', 500)",
          "INSERT INTO orders_022 (name, amount) VALUES ('Order Beta', 1500)",
          "INSERT INTO orders_022 (name, amount) VALUES ('Order Gamma', 750)",
        ])

        // WHEN: navigating to the table with summary
        await page.goto('/datatable-022')

        // THEN: summary row should display aggregate labels and computed values
        const summaryRow = page.locator('[data-summary], tfoot, [role="row"][data-summary]')
        await expect(summaryRow).toBeVisible()
        await expect(summaryRow).toContainText('Total Orders')
        await expect(summaryRow).toContainText('Revenue')
      })

      await test.step('APP-PAGES-DATATABLE-024: A grid draws no toolbar of its own; the composed Export is offered', async () => {
        // WHEN: navigating to the page
        await page.goto('/datatable-024')

        // THEN: no toolbar and no refresh of the grid's own; the Export button is there
        await expect(page.locator('table, [role="grid"]')).toBeVisible()
        await expect(page.locator('[data-toolbar]')).toHaveCount(0)
        await expect(page.getByRole('button', { name: /refresh/i })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-025: Search config provides global search with debounce', async () => {
        // Insert test rows to search through
        await executeQuery([
          "INSERT INTO orders_025 (name) VALUES ('Alpha Widget')",
          "INSERT INTO orders_025 (name) VALUES ('Beta Gadget')",
          "INSERT INTO orders_025 (name) VALUES ('Alpha Gadget')",
        ])

        // WHEN: navigating to the table
        await page.goto('/datatable-025')

        // THEN: search input should be visible with the configured placeholder
        const searchInput = page.locator('input[placeholder="Search orders..."]')
        await expect(searchInput).toBeVisible()
        // Typing should filter results (after debounce)
        await searchInput.fill('Alpha')
        await page.waitForTimeout(400)
        await expect(page.locator('table, [role="grid"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-026: Pagination provides page navigation with size options', async () => {
        // GIVEN: more orders than the smallest page size, so there are pages
        await executeQuery(ORDERS_026_SEED('orders_026'))

        // WHEN: navigating to the paginated table
        await page.goto('/datatable-026')

        // THEN: pagination controls should be visible at the bottom
        const paginationNav = page.locator(
          '[data-pagination], nav[aria-label*="pagination"], nav[aria-label*="page"]'
        )
        await expect(paginationNav).toBeVisible()
        await expect(paginationNav).toContainText('1–25 of 30')
        // Page size selector should offer the configured options
        const pageSizeSelect = page.locator('select[data-page-size], [data-page-size-select]')
        await expect(pageSizeSelect).toBeVisible()
      })

      await test.step('APP-PAGES-DATATABLE-027: The declared row height applies and no density control is offered', async () => {
        await page.goto('/datatable-027')
        const table = page.locator('table, [role="grid"]')
        await expect(table).toHaveAttribute('data-row-height', 'tall')
        await expect(page.getByRole('button', { name: /density/i })).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-028: CellStyle when matches cell value against operator condition', async () => {
        // Insert test rows with status values that match cellStyle conditions
        await executeQuery([
          "INSERT INTO orders_028 (status) VALUES ('shipped')",
          "INSERT INTO orders_028 (status) VALUES ('cancelled')",
          "INSERT INTO orders_028 (status) VALUES ('pending')",
        ])

        // WHEN: navigating to the table with conditional styling
        await page.goto('/datatable-028')

        // THEN: cells matching conditions carry the author's classes (the className
        // passthrough is the customisation contract, so the class list is read)
        const shippedCell = page.locator('td[data-field="status"]').filter({ hasText: 'shipped' })
        await expect(shippedCell.first()).toHaveClass(/bg-green-50/)
        const cancelledCell = page
          .locator('td[data-field="status"]')
          .filter({ hasText: 'cancelled' })
        await expect(cancelledCell.first()).toHaveClass(/bg-red-50/)
        await expect(cancelledCell.first()).toHaveClass(/line-through/)
      })

      await test.step('APP-PAGES-DATATABLE-029: CellStyle className applies Tailwind classes when condition', async () => {
        // Insert test rows with amounts above and below the threshold
        await executeQuery([
          'INSERT INTO orders_029 (amount) VALUES (1500)',
          'INSERT INTO orders_029 (amount) VALUES (500)',
        ])

        // WHEN: navigating to the table
        await page.goto('/datatable-029')

        // THEN: cells with amount > 1000 should have bold green styling
        const highAmountCell = page.locator('td[data-field="amount"]').filter({ hasText: '1500' })
        await expect(highAmountCell).toBeVisible()
        await expect(highAmountCell).toContainText('1500')
        // Check that conditional class is applied when value matches
        await expect(highAmountCell).toHaveClass(/font-bold|text-green-600/)
      })

      await test.step('APP-PAGES-DATATABLE-030: Multiple conditions are evaluated in order first match wins', async () => {
        // Insert test rows with all three status values
        await executeQuery([
          "INSERT INTO orders_030 (status) VALUES ('shipped')",
          "INSERT INTO orders_030 (status) VALUES ('pending')",
          "INSERT INTO orders_030 (status) VALUES ('cancelled')",
        ])

        // WHEN: navigating to the table
        await page.goto('/datatable-030')

        // THEN: each status value should have its first matching condition's class applied
        const pendingCell = page.locator('td[data-field="status"]').filter({ hasText: 'pending' })
        await expect(pendingCell.first()).toHaveClass(/bg-yellow-50/)
        // Pending should NOT have green or red classes (first match wins)
        await expect(pendingCell.first()).not.toHaveClass(/bg-green-50/)
        await expect(pendingCell.first()).not.toHaveClass(/bg-red-50/)
      })

      // LAST, and the only step that re-boots: the unioned schema every step
      // above shares declares no column widths, and giving one of its tables a
      // width would change what those steps measure.
      await test.step('APP-PAGES-DATATABLE-082: an authored column width is the width it is drawn at', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'column-width-app',
          tables: [
            {
              // Explicit, and load-bearing: table identity is POSITIONAL
              // when ids are auto-generated, so a lone table in this
              // re-boot would take id 1 and be read as a rename of
              // `orders_001` — the schema diff then drops its `name`
              // column and refuses as a destructive change.
              id: 82,
              name: 'contracts_082',
              fields: [
                { name: 'reference', type: 'single-line-text' },
                { name: 'status', type: 'single-line-text' },
                { name: 'notes', type: 'single-line-text' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'contracts082',
              path: '/contracts-082',
              meta: { lang: 'en-US', title: 'Contracts', description: 'Contracts' },
              components: [
                {
                  type: 'table',
                  dataSource: { table: 'contracts_082' },
                  columns: [
                    { field: 'reference', label: 'Reference', width: 300 },
                    { field: 'status', label: 'Status', width: 130 },
                    // No width — the CONTROL.
                    { field: 'notes', label: 'Notes' },
                  ],
                },
              ],
            },
          ],
        })
        await executeQuery(
          `INSERT INTO contracts_082 (reference, status, notes) VALUES ('C-1001', 'signed', 'Renewal due in March')`
        )

        await page.goto('/contracts-082')
        const reference = page.getByRole('columnheader', { name: 'Reference' })
        const status = page.getByRole('columnheader', { name: 'Status' })
        const notes = page.getByRole('columnheader', { name: 'Notes' })
        await expect(reference).toBeVisible()

        // Measured, not asserted structurally: a width is a layout guarantee,
        // and pixels are the only thing that tells an honoured width from an
        // ignored one. Rounded, because a sub-pixel remainder is not a defect.
        expect(Math.round((await boxOf(reference)).width)).toBe(300)
        expect(Math.round((await boxOf(status)).width)).toBe(130)

        // The unauthored column is what makes the two above discriminating
        // rather than a coincidence of a uniform grid.
        const notesWidth = (await boxOf(notes)).width
        expect(notesWidth).toBeGreaterThan(0)
        expect(Math.round(notesWidth)).not.toBe(300)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { before, after } =
          await test.step('APP-PAGES-DATATABLE-FROZEN-REGRESSION: a frozen column keeps its header and its values pinned while the rest of the grid scrolls away', async () => {
            await startServerWithSchema(frozenColumnApp, { freshDatabase: true })
            await executeQuery(FROZEN_LEDGER_ROWS)
            await page.setViewportSize({ width: 700, height: 800 })
            await page.goto('/ledger')
            await expect(page.locator('td[data-field="account"]').first()).toBeVisible()

            await waitForOverflowingGrid(page)

            const frozenHeader = page.getByRole('columnheader', { name: 'Account' })
            const looseHeader = page.getByRole('columnheader', { name: 'Memo 7' })
            const frozenCell = page.locator('td[data-field="account"]').first()
            const looseCell = page.locator('td[data-field="memo7"]').first()

            const before = {
              frozenHeader: await boxOf(frozenHeader),
              looseHeader: await boxOf(looseHeader),
              frozenCell: await boxOf(frozenCell),
              looseCell: await boxOf(looseCell),
            }

            await scrollGridTo(page, 400)

            const after = {
              frozenHeader: await boxOf(frozenHeader),
              looseHeader: await boxOf(looseHeader),
              frozenCell: await boxOf(frozenCell),
              looseCell: await boxOf(looseCell),
            }

            return { before, after }
          })

        await test.step('control: the non-frozen column moved with the scroll', async () => {
          expect(after.looseHeader.x).toBeLessThan(before.looseHeader.x - 200)
          expect(after.looseCell.x).toBeLessThan(before.looseCell.x - 200)
        })

        await test.step('APP-PAGES-DATATABLE-062: the frozen header stayed anchored', async () => {
          expect(Math.abs(after.frozenHeader.x - before.frozenHeader.x)).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-DATATABLE-063: the frozen body cells stayed anchored under their header', async () => {
          expect(Math.abs(after.frozenCell.x - before.frozenCell.x)).toBeLessThanOrEqual(1)
          expect(Math.abs(after.frozenCell.x - after.frozenHeader.x)).toBeLessThanOrEqual(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-GROUPING-REGRESSION: grouped headers read in the declared order and count the whole view', async () => {
          // One boot serves both scenarios: a small three-status grid for the header
          // ORDER, and a page-crossing grid for the header COUNT.
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  name: 'orders_064',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'status', type: 'single-line-text' },
                    { name: 'seq', type: 'integer' },
                  ],
                  views: [
                    {
                      id: 'orders_064_by_status',
                      name: 'orders_064_by_status',
                      groupBy: { field: 'status', direction: 'desc' },
                      sorts: [{ field: 'seq', direction: 'asc' }],
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  name: 'orders_065',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'status', type: 'single-line-text' },
                    { name: 'seq', type: 'integer' },
                  ],
                  views: [
                    {
                      id: 'orders_065_by_status',
                      name: 'orders_065_by_status',
                      groupBy: { field: 'status' },
                      sorts: [{ field: 'seq', direction: 'asc' }],
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  name: 'deals_066',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    {
                      name: 'stage',
                      type: 'single-select',
                      options: ['Prospect', 'Qualified', 'Negotiation', 'Won'],
                    },
                    { name: 'seq', type: 'integer' },
                  ],
                  views: [
                    {
                      id: 'deals_066_by_stage',
                      name: 'deals_066_by_stage',
                      groupBy: { field: 'stage', direction: 'asc' },
                      sorts: [{ field: 'seq', direction: 'asc' }],
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'datatable-064',
                  path: '/datatable-064',
                  meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
                  components: [
                    {
                      type: 'table',
                      dataSource: {
                        table: 'orders_064',
                        view: 'orders_064_by_status',
                      },
                    },
                  ],
                },
                {
                  name: 'datatable-065',
                  path: '/datatable-065',
                  meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
                  components: [
                    {
                      type: 'table',
                      dataSource: {
                        table: 'orders_065',
                        view: 'orders_065_by_status',
                      },
                    },
                  ],
                },
                {
                  name: 'datatable-066',
                  path: '/datatable-066',
                  meta: { lang: 'en-US', title: 'Deals', description: 'Deals' },
                  components: [
                    {
                      type: 'table',
                      dataSource: {
                        table: 'deals_066',
                        view: 'deals_066_by_stage',
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-PAGES-DATATABLE-064: direction desc orders the group headers last to first', async () => {
          await executeQuery([
            "INSERT INTO orders_064 (name, status, seq) VALUES ('Order Alpha', 'archived', 1)",
            "INSERT INTO orders_064 (name, status, seq) VALUES ('Order Bravo', 'pending', 2)",
            "INSERT INTO orders_064 (name, status, seq) VALUES ('Order Charlie', 'shipped', 3)",
          ])

          await page.goto('/datatable-064')
          const groupHeaders = page.getByTestId('group-header')
          await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

          const headerLabels = await groupHeaders.evaluateAll((rows) =>
            rows.map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim())
          )
          expect(
            headerLabels.map((label) => label.replace(/^[▶▼]\s*/, '').replace(/\s*\(\d+\)$/, ''))
          ).toEqual(['shipped', 'pending', 'archived'])
        })

        await test.step('APP-PAGES-DATATABLE-065: a group header counts the whole view, not the loaded page', async () => {
          await executeQuery([
            ...Array.from(
              { length: 3 },
              (_unused, i) =>
                `INSERT INTO orders_065 (name, status, seq) VALUES ('Shipped ${String(i + 1)}', 'shipped', ${String(i + 1)})`
            ),
            ...Array.from(
              { length: 30 },
              (_unused, i) =>
                `INSERT INTO orders_065 (name, status, seq) VALUES ('Pending ${String(i + 1)}', 'pending', ${String(i + 4)})`
            ),
          ])

          await page.goto('/datatable-065')
          const groupHeaders = page.getByTestId('group-header')
          await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

          // `shipped` fits on page 1 and is the control; `pending` does not.
          await expect(groupHeaders.filter({ hasText: 'pending' })).toContainText('pending (30)')
          await expect(groupHeaders.filter({ hasText: 'shipped' })).toContainText('shipped (3)')
        })

        await test.step('APP-PAGES-DATATABLE-066: a select field groups in its declared option order', async () => {
          await executeQuery([
            "INSERT INTO deals_066 (name, stage, seq) VALUES ('Deal Alpha', 'Won', 1)",
            "INSERT INTO deals_066 (name, stage, seq) VALUES ('Deal Bravo', 'Prospect', 2)",
            "INSERT INTO deals_066 (name, stage, seq) VALUES ('Deal Charlie', 'Negotiation', 3)",
            "INSERT INTO deals_066 (name, stage, seq) VALUES ('Deal Delta', 'Qualified', 4)",
          ])

          await page.goto('/datatable-066')
          const groupHeaders = page.getByTestId('group-header')
          await groupHeaders.first().waitFor({ state: 'visible', timeout: 5000 })

          const headerLabels = await groupHeaders.evaluateAll((rows) =>
            rows.map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim())
          )
          expect(
            headerLabels.map((label) => label.replace(/^[▶▼]\s*/, '').replace(/\s*\(\d+\)$/, ''))
          ).toEqual(['Prospect', 'Qualified', 'Negotiation', 'Won'])
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-PAGER-REGRESSION: a grid places its pagers where pagination.position asks', async () => {
          // GIVEN: one page carrying a `both` grid, a `top` grid and a `bottom` control
          await startServerWithSchema(
            {
              name: 'test-app',
              tables: [
                {
                  name: 'invoices',
                  fields: [
                    { name: 'reference', type: 'single-line-text' },
                    { name: 'total', type: 'number' },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'invoices',
                  path: '/invoices',
                  meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
                  components: [
                    {
                      type: 'table',
                      props: { 'data-testid': 'both-grid' },
                      dataSource: { table: 'invoices' },
                      pagination: { pageSize: 10, position: 'both' },
                    },
                    {
                      type: 'table',
                      props: { 'data-testid': 'top-grid' },
                      dataSource: { table: 'invoices' },
                      pagination: { pageSize: 10, position: 'top' },
                    },
                    {
                      type: 'table',
                      props: { 'data-testid': 'control-grid' },
                      dataSource: { table: 'invoices' },
                      pagination: {
                        pageSize: 10,
                        position: 'bottom',
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery([...INVOICE_SEED])

          await page.goto('/invoices')
          for (const id of ['both-grid', 'top-grid', 'control-grid']) {
            await expect(page.locator(`[data-testid="${id}"] table`)).toBeVisible()
          }
        })

        await test.step('APP-PAGES-DATATABLE-070: pagination position both renders a pager above and below the grid', async () => {
          expect(await paginationLayout(page, 'control-grid')).toEqual(['grid', 'pager'])
          expect(await paginationLayout(page, 'both-grid')).toEqual(['pager', 'grid', 'pager'])
        })

        await test.step('APP-PAGES-DATATABLE-071: pagination position top renders the single pager above the grid', async () => {
          expect(await paginationLayout(page, 'control-grid')).toEqual(['grid', 'pager'])
          expect(await paginationLayout(page, 'top-grid')).toEqual(['pager', 'grid'])
        })

        await test.step('APP-PAGES-DATATABLE-085: the pager page readout stays on one line on a phone-width screen, and still says Page 1 of 3 to assistive technology', async () => {
          await page.setViewportSize({ width: 375, height: 812 })
          await page.reload()
          const pager = page.locator('[data-testid="control-grid"] [data-pagination]')
          await expect(pager.getByText('1/3', { exact: true })).toBeVisible()
          const label = await pagerLabelGeometry(page, 'control-grid', /^1\/3$/)
          expect(label.lineHeight).toBeGreaterThan(0)
          expect(label.height).toBeCloseTo(label.lineHeight, 0)
          await expect(pager).toContainText('Page 1 of 3')
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-ROW-COLOUR-REGRESSION: a grid fills its rows from the declared option colours and leaves an undeclared value alone', async () => {
          await startServerWithSchema(
            {
              name: 'row-colour-declared-app',
              tables: [
                {
                  name: 'tasks',
                  fields: [
                    { name: 'title', type: 'single-line-text' },
                    {
                      name: 'priority',
                      type: 'single-select',
                      // `{ value, label?, color? }` — NOT `{ name }`, and NOT the bare
                      // string form, which cannot carry a colour at all.
                      options: [
                        { value: 'High', color: '#b42318' },
                        { value: 'Medium', color: '#b54708' },
                        { value: 'Low' },
                      ],
                    },
                    { name: 'due', type: 'datetime' },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'board',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Board', description: 'Board' },
                  components: [
                    {
                      type: 'table',
                      props: { 'data-testid': 'grid' },
                      dataSource: { table: 'tasks' },
                      rowColorField: 'priority',
                      columns: [
                        { field: 'title', label: 'Title' },
                        { field: 'priority', label: 'Priority' },
                      ],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )

          const today = new Date().toISOString().split('T')[0]
          for (const [title, priority] of [
            ['Ship it', 'High'],
            ['Review it', 'Medium'],
            ['File it', 'Low'],
          ] as const) {
            await executeQuery(
              `INSERT INTO tasks (title, priority, due) VALUES ('${title}', '${priority}', '${today} 09:00:00')`
            )
          }
        })

        await test.step('APP-PAGES-DATATABLE-072: the declared option colours fill their rows and the undeclared value stays unfilled', async () => {
          await page.goto('/')

          /** How many DISTINCT non-transparent backgrounds a set of elements paints. */
          const distinctFills = (selector: string): Promise<number> =>
            page.evaluate((sel) => {
              const seen = new Set<string>()
              for (const el of document.querySelectorAll(sel)) {
                const bg = getComputedStyle(el).backgroundColor
                if (bg && bg !== 'transparent' && !bg.startsWith('rgba(0, 0, 0, 0')) seen.add(bg)
              }
              return seen.size
            }, selector)

          // The positive control: an empty tbody yields zero fills for exactly the
          // same reason a broken feature does.
          await expect(gridRows(page)).toHaveCount(3)

          // POLLED, not awaited-then-measured: `page.evaluate` is one-shot and the
          // SSR skeleton already renders `tbody tr`, so measuring after a
          // visibility wait reads the unhydrated grid and counts zero every time.
          //
          // The selector is scoped to `tr[data-row-id]`, which is load-bearing:
          // the trailing add-row lives in the same tbody and carries its own
          // opaque background, so a bare `tbody tr` would satisfy the floor below
          // on that row alone even with the feature dead.
          await expect
            .poll(() => distinctFills('[data-testid="grid"] tbody tr[data-row-id]'), {
              message:
                'the grid never drew two distinct row fills from the declared option colours',
            })
            .toBeGreaterThan(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { rowAction } =
          await test.step('APP-PAGES-DATATABLE-FILL-FLOOR-REGRESSION: an over-subscribed filling grid keeps a usable minimum and its row actions stay reachable', async () => {
            await page.setViewportSize({ width: 375, height: 667 })
            await startServerWithSchema(crowdedFillApp, { freshDatabase: true })
            await executeQuery([...CROWDED_SEED])

            const rowAction = page
              .getByTestId('grid')
              .getByRole('button', { name: 'Mark paid', exact: true })
              .first()

            return { rowAction }
          })

        await test.step('APP-PAGES-DATATABLE-081: an over-subscribed filling grid keeps its header and three rows, and the excess goes to the column', async () => {
          // The control page first, and it is load-bearing: a hit test that can
          // never resolve anything fails a collapsed grid and a correct one alike,
          // so both rulers are proved on a live grid before being pointed at the
          // subject.
          await page.goto('/roomy')
          await expect(gridRows(page).first()).toBeVisible()
          const roomy = await fillScrollerGeometry(page)
          expect(roomy.client).toBeGreaterThan(roomy.header + 3 * roomy.row)
          expect(await hitTestResolves(rowAction), 'the ruler never resolved a row action').toBe(
            true
          )

          await page.goto('/crowded')
          await expect(gridRows(page).first()).toBeVisible()

          // Without this the floor below would be satisfied by a page that simply
          // had room all along.
          const budget = await columnBudget(page)
          expect(
            budget.fixed,
            'the fixed siblings never over-subscribed the column'
          ).toBeGreaterThan(budget.column)

          // The floor is written in the grid's own rhythm rather than in pixels,
          // so it travels with `rowHeight` and an authored `design.density`.
          const crowded = await fillScrollerGeometry(page)
          expect(crowded.client).toBeGreaterThanOrEqual(crowded.header + 3 * crowded.row)

          // The excess went to the COLUMN and the grid still owns its own row
          // scroll — two halves a fix could otherwise satisfy one at a time.
          expect(await scrollsVertically(page, 'column')).toBe(true)
          expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)

          // And so the action is reachable, after every gesture the page offers.
          await scrollColumnToEnd(page)
          expect(await hitTestResolves(rowAction), 'the row action is unreachable').toBe(true)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-ALIGN-REGRESSION: a grid aligns the columns it is told to align', async () => {
          await startServerWithSchema(alignedAmountApp, { freshDatabase: true })
          await executeQuery([...TWO_INVOICES])
        })

        await test.step('APP-PAGES-DATATABLE-084: an authored column align is the alignment of that column header and cells', async () => {
          await page.goto('/invoices')
          await expect(page.getByRole('cell', { name: '1250.5' })).toHaveCSS(
            'text-align',
            /right|end/
          )
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-CURRENCY-REGRESSION: a whole-number currency column is grouped in the page language', async () => {
          await startServerWithSchema(euroDealsApp, { freshDatabase: true })
          await executeQuery(NORTHWIND_DEAL)
        })

        await test.step('APP-PAGES-DATATABLE-086: a whole-number currency column groups thousands in the page language unless its field declares no grouping', async () => {
          await page.goto('/pipeline')
          const row = gridRows(page).filter({ hasText: 'Northwind renewal' })
          await expect(row.locator('[data-field="amount_ungrouped"]')).toHaveText('€48500')
          await expect(row.locator('[data-field="amount_rounded"]')).toHaveText('€48,500')

          await page.goto('/fr/pipeline')
          const expected = await page.evaluate(() =>
            new Intl.NumberFormat('fr-FR', {
              style: 'currency',
              currency: 'EUR',
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }).format(48_500)
          )
          await expect(
            gridRows(page)
              .filter({ hasText: 'Northwind renewal' })
              .locator('[data-field="amount_rounded"]')
          ).toHaveText(expected)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-METRICS-REGRESSION: a grid is drawn on whole pixels', async () => {
          await startServerWithSchema(portfolioGridApp as never, { freshDatabase: true })
          await executeQuery(
            "INSERT INTO portfolio (name, budget) VALUES ('Quarry warehouse stock', 58000), ('Ledger finance migration', 120000), ('Atlas replatform', 240000)"
          )
          await page.goto('/portfolio')
        })

        await test.step('APP-PAGES-DATATABLE-094: header row and grid on whole pixels', async () => {
          const grid = page.getByTestId('portfolio-grid')
          await expect(grid).toContainText('Atlas replatform')
          expect(
            Number.isInteger((await grid.locator('thead tr').boundingBox())?.height ?? 0.5)
          ).toBe(true)
          expect(Number.isInteger((await grid.boundingBox())?.height ?? 0.5)).toBe(true)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-METRICS-REGRESSION-2: a table the server writes row by row is drawn on whole pixels', async () => {
          await startServerWithSchema(bookingsTableApp as never, { freshDatabase: true })
          await page.setViewportSize({ width: 388, height: 844 })
          await page.goto('/bookings')
        })

        await test.step('APP-PAGES-DATATABLE-096: every row and the table on whole pixels', async () => {
          const { rows, table } = await tableMetrics(page)
          expect(
            rows.every((height) => Number.isInteger(height)),
            rows.join(', ')
          ).toBe(true)
          expect(Number.isInteger(table)).toBe(true)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-CONTRAST-REGRESSION: a ward manager reads which columns sort, in either scheme', async () => {
          await startServerWithSchema(sortableShiftsApp, { freshDatabase: true })
          await executeQuery([
            "INSERT INTO shifts (nurse, ward, hours) VALUES ('Amina Diallo', 'Cardiology', 36)",
          ])
        })

        await test.step('APP-PAGES-DATATABLE-097: the sort glyphs reach 4.5:1', async () => {
          for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme })
            await page.goto('/shifts')
            await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
            const ratios = (await sortGlyphContrasts(page)).map((glyph) => glyph.ratio)
            expect(Math.min(...ratios), scheme).toBeGreaterThanOrEqual(4.5)
          }
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        await test.step('APP-PAGES-DATATABLE-LAYOUT-REGRESSION: a grid asked to fill its container owns the scroll and keeps its header and pager on screen', async () => {
          // GIVEN: one app carrying an ordinary grid, a clipped one and a filling
          // one over the same sixty invoices
          await startServerWithSchema(layoutApp, { freshDatabase: true })
          await executeQuery([...FILL_SEED])
        })

        await test.step('APP-PAGES-DATATABLE-076: omitting layout keeps the natural height and the page scrolling', async () => {
          await page.goto('/flow')
          await expect(gridRows(page).first()).toBeVisible()
          expect(await documentScrolls(page)).toBe(true)
          expect(await verticalScrollersInGrid(page)).toBe(0)
        })

        await test.step('APP-PAGES-DATATABLE-075: the flowing pager starts below the fold', async () => {
          expect(
            await topOf(page.getByTestId('grid').locator('[data-pagination]'))
          ).toBeGreaterThan(await viewportHeight(page))
        })

        await test.step('APP-PAGES-DATATABLE-073: layout fill gives the grid the scroll its column had', async () => {
          await page.goto('/fill')
          await expect(gridRows(page).first()).toBeVisible()
          expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)
          expect(await scrollsVertically(page, 'column')).toBe(false)
        })

        await test.step('APP-PAGES-DATATABLE-074: the header stays put while the rows scroll', async () => {
          const header = page.getByTestId('grid').locator('thead').first()
          const headerBefore = await topOf(header)
          const rowBefore = await topOf(gridRows(page).first())
          expect(await scrollGridBy(page, 400)).toBeGreaterThan(0)
          expect(await topOf(gridRows(page).first())).toBeLessThan(rowBefore)
          expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)
        })

        await test.step('APP-PAGES-DATATABLE-075: the filling pager stays on screen', async () => {
          expect(
            await bottomOf(page.getByTestId('grid').locator('[data-pagination]'))
          ).toBeLessThanOrEqual((await viewportHeight(page)) + 1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })

        const { header, rows } =
          await test.step('APP-PAGES-DATATABLE-SORT-REGRESSION: a reader who never touches a pointer sorts a grid and finds the columns still named after their fields', async () => {
            // GIVEN: Consolidated configuration from APP-PAGES-DATATABLE-080
            await startServerWithSchema(
              {
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'orders',
                    fields: [{ id: 1, name: 'customer', type: 'single-line-text' as const }],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
                pages: [
                  {
                    name: 'orders',
                    path: '/orders',
                    meta: { lang: 'en-US', title: 'Orders', description: 'Orders' },
                    components: [
                      {
                        type: 'table',
                        dataSource: { table: 'orders' },
                        columns: [{ field: 'customer', label: 'Customer' }],
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )
            await executeQuery([
              "INSERT INTO orders (customer) VALUES ('Beatrice')",
              "INSERT INTO orders (customer) VALUES ('Alan')",
              "INSERT INTO orders (customer) VALUES ('Caroline')",
            ])

            const header = page.locator('th[aria-sort], [role="columnheader"][aria-sort]').first()
            const rows = page.locator('tbody tr[data-row-id]')

            return { header, rows }
          })

        await test.step('APP-PAGES-DATATABLE-080: the keyboard reaches the sort a sortable column announces', async () => {
          await page.goto('/orders')
          await expect(rows).toHaveCount(3)
          const atRest = await rows.allInnerTexts()
          await expect(header).toHaveAttribute('aria-sort', 'none')

          let reached = false
          for (let stop = 0; stop < 20 && !reached; stop += 1) {
            await page.keyboard.press('Tab')
            reached = await header.evaluate(
              (el) => document.activeElement === el || el.contains(document.activeElement)
            )
          }
          expect(reached, 'no Tab stop reaches the sortable column').toBe(true)

          await page.keyboard.press('Enter')
          await expect(header).toHaveAttribute('aria-sort', /ascending|descending/)
          await expect.poll(() => rows.allInnerTexts()).not.toEqual(atRest)
        })

        await test.step('APP-PAGES-DATATABLE-080: the column is still named after its field', async () => {
          await expect(page.getByRole('columnheader', { name: /^Customer$/ })).toHaveCount(1)
        })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — frozen columns
  //
  // A SECOND regression sibling rather than new steps inside DISPLAY-REGRESSION above. Regression
  // step-coverage is COLLECTIVE across a file's @regression tests, so the two together cover every
  // @spec ID.
  // ============================================================================

  // ============================================================================
  // REGRESSION TEST (@regression) — one-level grouping
  //
  // A THIRD regression sibling, beside the frozen one: `direction` and the whole-view group count
  // (`islands/data-table/group-order.ts`). Regression step-coverage is COLLECTIVE across a file's
  // @regression tests, so the three together cover every @spec ID.
  // ============================================================================

  // ============================================================================
  // Pagination placement: APP-PAGES-DATATABLE-070..APP-PAGES-DATATABLE-071
  //
  // `DataTablePaginationSchema.position` accepts `top | bottom | both`
  // (`src/domain/models/app/pages/components/pagination.ts`).
  //
  // APP-PAGES-DATATABLE-026 asserts that a pager EXISTS; a single bottom pager satisfies it under
  // every value of `position`. These two specs assert PLACEMENT instead, which is only observable
  // as document order — hence `paginationLayout` below rather than a visibility check.
  // ============================================================================

  /** Thirty invoices — three pages at `pageSize: 10`, so a pager is warranted. */
  const INVOICE_SEED = Array.from(
    { length: 30 },
    (_unused, i) =>
      `INSERT INTO invoices (reference, total) VALUES ('INV-${String(i + 1).padStart(3, '0')}', ${String((i + 1) * 100)})`
  )

  test(
    'APP-PAGES-DATATABLE-070: pagination position both renders a pager above and below the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two grids over the same 30 invoices — the subject asks for `both`,
      // the control asks for `bottom`. The control is what makes the subject's
      // count assertion meaningful: it proves one pager per grid is what the
      // engine draws by default, so `2` is a real difference and not an artefact
      // of the locator matching the page twice.
      await startServerWithSchema(twoPositionsApp('both', 'bottom'))
      await executeQuery([...INVOICE_SEED])

      // WHEN: the reader opens the page and both grids have rendered their rows
      await page.goto('/invoices')
      await expect(page.locator('[data-testid="control-grid"] table')).toBeVisible()
      await expect(page.locator('[data-testid="subject-grid"] table')).toBeVisible()

      // THEN (control): `bottom` draws exactly one pager, and it follows the grid
      expect(await paginationLayout(page, 'control-grid')).toEqual(['grid', 'pager'])

      // THEN: `both` draws two pagers — one before the grid and one after it
      expect(await paginationLayout(page, 'subject-grid')).toEqual(['pager', 'grid', 'pager'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-071: pagination position top renders the single pager above the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two grids over the same 30 invoices — the subject asks for `top`,
      // the control asks for `bottom`, so the pair differs in placement only.
      await startServerWithSchema(twoPositionsApp('top', 'bottom'))
      await executeQuery([...INVOICE_SEED])

      // WHEN: the reader opens the page and both grids have rendered their rows
      await page.goto('/invoices')
      await expect(page.locator('[data-testid="control-grid"] table')).toBeVisible()
      await expect(page.locator('[data-testid="subject-grid"] table')).toBeVisible()

      // THEN (control): `bottom` puts its one pager after the grid
      expect(await paginationLayout(page, 'control-grid')).toEqual(['grid', 'pager'])

      // THEN: `top` puts its one pager before the grid — same count, other side
      expect(await paginationLayout(page, 'subject-grid')).toEqual(['pager', 'grid'])
    }
  )

  test(
    'APP-PAGES-DATATABLE-085: the pager page readout stays on one line on a phone-width screen, and still says Page 1 of 3 to assistive technology',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid over thirty invoices at `pageSize: 10` offering 10, 25
      // or 100 rows a page — three pages, so the pager draws its range summary,
      // its page-size select (as wide as its widest option, "100"), its step
      // buttons and the page readout
      await startServerWithSchema({
        ...twoPositionsApp('top', 'bottom'),
        pages: [
          {
            name: 'invoices',
            path: '/invoices',
            meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
            components: [
              {
                type: 'table',
                props: { 'data-testid': 'control-grid' },
                dataSource: { table: 'invoices' },
                pagination: { pageSize: 10 },
              },
            ],
          },
        ],
      })
      await executeQuery([...INVOICE_SEED])

      // WHEN: a reader opens the page on a 375px-wide phone screen
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/invoices')
      await expect(page.locator('[data-testid="control-grid"] table')).toBeVisible()
      // The readout reads "1/1" until the records land; wait for the real count. Under the phone
      // breakpoint the pager draws the compact readout `1/3` between its chevrons, so the bottom
      // bar keeps one line (DEC-783).
      const pager = page.locator('[data-testid="control-grid"] [data-pagination]')
      await expect(pager.getByText('1/3', { exact: true })).toBeVisible()

      // THEN: the readout is laid out on ONE line: its box is exactly as tall as its own
      // line-height. A label squeezed onto two reads as a broken counter rather than a narrow
      // screen.
      const label = await pagerLabelGeometry(page, 'control-grid', /^1\/3$/)
      expect(label.lineHeight).toBeGreaterThan(0)
      expect(label.height).toBeCloseTo(label.lineHeight, 0)

      // AND: the pager still says the whole sentence to assistive technology.
      // "1/3" alone is a fraction to a screen reader, so the sentence rides in
      // visually hidden text beside it — text, not an aria-label on a span,
      // which ARIA prohibits on a generic element and screen readers drop.
      await expect(pager).toContainText('Page 1 of 3')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — pagination placement
  //
  // Its own regression, beside FROZEN-REGRESSION and GROUPING-REGRESSION above.
  // ============================================================================

  /**
   * `rowColorField` fills from a DECLARED option colour and from nothing else.
   *
   * A calendar DERIVES a colour for a value whose option declares none, hashing it onto a fixed
   * fallback palette; `calendar.colorField` says so. A grid passes an EMPTY palette
   * (`row-color.ts`): under ADR-024 A7 the fill is an opt-in, and an option declaring no `color` is
   * drawn unfilled, as `rowColorField` says. The split is that rule applied per surface, not an
   * oversight.
   *
   * The behaviour is asserted in both directions on ONE surface so it cannot pass on a grid that
   * paints everything or nothing: a declared option colour fills its rows, an undeclared value does
   * not, and the two are distinguishable in the same table.
   */
  test(
    'APP-PAGES-DATATABLE-072: should fill rows from the declared option colours and leave an undeclared value unfilled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one table of three rows carrying three distinct priorities, drawn
      // keyed on `rowColorField`, over a select whose options declare a colour
      // for two of the three values.
      //
      // The third option deliberately declares NONE. That is what makes the
      // single assertion below two-sided: a grid reading declared colours paints
      // two rows and leaves one, so the distinct-fill count exceeds one only if
      // both halves of the rule hold.
      await startServerWithSchema({
        name: 'row-colour-declared-app',
        tables: [
          {
            name: 'tasks',
            fields: [
              { name: 'title', type: 'single-line-text' },
              {
                name: 'priority',
                type: 'single-select',
                // `{ value, label?, color? }` — NOT `{ name }`, which the
                // option struct refuses. The bare-string form the other
                // fixtures in this file use cannot carry a colour.
                options: [
                  { value: 'High', color: '#b42318' },
                  { value: 'Medium', color: '#b54708' },
                  { value: 'Low' },
                ],
              },
              { name: 'due', type: 'datetime' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        pages: [
          {
            id: '1',
            name: 'board',
            path: '/',
            meta: { lang: 'en-US', title: 'Board', description: 'Board' },
            components: [
              {
                type: 'table',
                props: { 'data-testid': 'grid' },
                dataSource: { table: 'tasks' },
                rowColorField: 'priority',
                columns: [
                  { field: 'title', label: 'Title' },
                  { field: 'priority', label: 'Priority' },
                ],
              },
            ],
          },
        ],
      })

      const today = new Date().toISOString().split('T')[0]
      for (const [title, priority] of [
        ['Ship it', 'High'],
        ['Review it', 'Medium'],
        ['File it', 'Low'],
      ] as const) {
        await executeQuery(
          `INSERT INTO tasks (title, priority, due) VALUES ('${title}', '${priority}', '${today} 09:00:00')`
        )
      }
      // WHEN: the grid is rendered over those three rows
      await page.goto('/')

      /** How many DISTINCT non-transparent backgrounds a set of elements paints. */
      const distinctFills = (selector: string): Promise<number> =>
        page.evaluate((sel) => {
          const seen = new Set<string>()
          for (const el of document.querySelectorAll(sel)) {
            const bg = getComputedStyle(el).backgroundColor
            if (bg && bg !== 'transparent' && !bg.startsWith('rgba(0, 0, 0, 0')) seen.add(bg)
          }
          return seen.size
        }, selector)

      // THE POSITIVE CONTROL FIRST: the three seeded rows reached the grid.
      //
      // Without it the measurement below is unfalsifiable in the wrong
      // direction — `distinctFills` counts backgrounds among the data rows, and
      // an empty tbody yields zero fills for exactly the same reason a broken
      // feature does. The SSR skeleton renders the rows before hydration, so
      // this resolves without waiting on the island and claims only what it
      // says: the fixture arrived.
      await expect(gridRows(page)).toHaveCount(3)

      // THEN: the grid paints the rows whose value declares a colour.
      //
      // POLLED, not awaited-then-measured. `distinctFills` ends in
      // `page.evaluate`, which is one-shot, and the SSR skeleton already
      // renders `tbody tr` — so waiting for a row to be visible and then
      // measuring reads the unhydrated grid and counts zero fills every time,
      // whatever the implementation does. Waiting on some other element would
      // only move the guess; polling the measurement itself removes it.
      //
      // TWO DIRECTIONS, ON ONE SURFACE. A grid that painted every row the same
      // and a grid that painted none are both satisfied by a single-sided
      // assertion, and they are the two ways this feature fails. So: more than
      // one distinct fill among the rows, which can only happen if a declared
      // colour was read AND an undeclared value was left alone.
      //
      // BOTH SELECTORS ARE SCOPED TO `tr[data-row-id]`, and that is load-bearing. The grid ships a
      // trailing add-row (`tr[data-add-row]`, `islands/data-table/add-row.tsx`) inside the same
      // tbody, and that row carries its own opaque `bg-[var(--background)]`, which would land in
      // the set as a phantom fill: unscoped, `toBeGreaterThan(1)` could pass with the feature dead.
      // Do not widen either selector.
      await expect
        .poll(() => distinctFills('[data-testid="grid"] tbody tr[data-row-id]'), {
          message: 'the grid never drew two distinct row fills from the declared option colours',
        })
        .toBeGreaterThan(1)
    }
  )

  // ============================================================================

  test(
    'APP-PAGES-DATATABLE-073: layout fill sizes the grid to its bounded parent and gives it the scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: sixty invoices behind three pages
      await startServerWithSchema(layoutApp)
      await executeQuery([...FILL_SEED])

      // WHEN: the reader opens the bounded page whose grid declares nothing
      await page.goto('/clipped')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN (control): the grid's content is taller than the box it was given, and yet NOTHING
      // scrolls — not the grid, not the column around it. That is what a grid declaring nothing
      // does here, and it proves the seed overflows, without which the subject's "the column does
      // not scroll" would be satisfied by an empty table.
      expect(await scrollsVertically(page, 'grid'), 'the seed never overflowed').toBe(true)
      expect(await verticalScrollersInGrid(page)).toBe(0)
      expect(await scrollsVertically(page, 'column')).toBe(false)

      // WHEN: the reader opens the page whose grid declares `layout: fill`
      await page.goto('/fill')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN: the grid now owns a scroller of its own, so the rows past the
      // fold are reachable, and the column around it still does not scroll —
      // the grid was sized to the height its parent left it
      expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)
      expect(await scrollsVertically(page, 'column')).toBe(false)
    }
  )

  test(
    'APP-PAGES-DATATABLE-074: under layout fill the header row stays in place while the rows scroll',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the filling grid over sixty invoices
      await startServerWithSchema(layoutApp)
      await executeQuery([...FILL_SEED])
      await page.goto('/fill')
      const header = page.getByTestId('grid').locator('thead').first()
      await expect(gridRows(page).first()).toBeVisible()
      const headerBefore = await topOf(header)
      const rowBefore = await topOf(gridRows(page).first())

      // WHEN: the reader scrolls the grid down by four hundred pixels
      const scrolled = await scrollGridBy(page, 400)

      // THEN: the grid really scrolled. Asserted before anything else, because a
      // header that never moved because NOTHING moved is the null reading this
      // whole test would otherwise mistake for the feature.
      expect(scrolled, 'the grid owns no vertical scroller, so nothing moved').toBeGreaterThan(0)

      // THEN: the rows travelled up, and the header did not follow them
      expect(await topOf(gridRows(page).first())).toBeLessThan(rowBefore)
      expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)

      // THEN (control): the same ruler, on the ordinary page, DOES see the
      // header move when the document scrolls — so the constant reading above is
      // the feature and not a measurement that cannot detect movement at all.
      await page.goto('/flow')
      await expect(gridRows(page).first()).toBeVisible()
      const flowHeaderBefore = await topOf(header)
      await page.evaluate(() => {
        window.scrollBy(0, 400)
      })
      expect(await topOf(header)).toBeLessThan(flowHeaderBefore)
    }
  )

  test(
    'APP-PAGES-DATATABLE-075: under layout fill the pager stays on screen at the grid bottom edge',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: sixty invoices at a page size of fifty, so a pager is warranted
      await startServerWithSchema(layoutApp)
      await executeQuery([...FILL_SEED])
      const pager = page.getByTestId('grid').locator('[data-pagination]')

      // WHEN: the reader opens the ordinary page — the control
      await page.goto('/flow')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN (control): the pager follows fifty rows in document order, so it
      // starts BELOW the fold. Without this the subject's reading would also be
      // satisfied by a grid too short to push its pager anywhere.
      expect(await topOf(pager), 'the flowing pager was already on screen').toBeGreaterThan(
        await viewportHeight(page)
      )

      // WHEN: the reader opens the filling page instead
      await page.goto('/fill')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN: the pager is on screen without anyone scrolling, and there are
      // still rows below the fold for it to page through
      expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)
      expect(await bottomOf(pager)).toBeLessThanOrEqual((await viewportHeight(page)) + 1)
    }
  )

  test(
    'APP-PAGES-DATATABLE-076: omitting layout keeps the grid at its natural height and the page scrolling',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a grid on an ordinary page that declares no `layout` key — the control for the whole
      // feature: a change that simply made every grid fill would satisfy the other three and break
      // this one.
      await startServerWithSchema(layoutApp)
      await executeQuery([...FILL_SEED])
      const header = page.getByTestId('grid').locator('thead').first()

      // WHEN: the reader opens that page and its fifty rows have painted
      await page.goto('/flow')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN: the grid takes its natural height and the document scrolls
      expect(await documentScrolls(page)).toBe(true)

      // THEN: nothing inside the grid scrolls vertically — the rows are not
      // boxed, they simply extend the page
      expect(await verticalScrollersInGrid(page)).toBe(0)

      // THEN: the header is not pinned; it leaves with the page
      const headerBefore = await topOf(header)
      await page.evaluate(() => {
        window.scrollBy(0, 400)
      })
      expect(await topOf(header)).toBeLessThan(headerBefore)
    }
  )

  /**
   * APP-PAGES-DATATABLE-081 — the floor of `fill`.
   *
   * ## What the criterion is
   *
   * When the fixed siblings of a filling grid exceed the column they share, the
   * grid keeps a USABLE MINIMUM — its header row plus three data rows — and the
   * column absorbs the excess by scrolling. It does not resolve to zero.
   *
   * ## Why the floor is written in ROWS, and why three
   *
   * A pixel floor would be three rows at one density and one and a half at another: `rowHeight`
   * resolves to `h-9` / `h-11` / `h-14` (36 / 44 / 56px, `table-body-default-classes.ts`) and an
   * authored `design.density` moves the header's own padding through `--sv-density-row-y`. A floor
   * stated in the grid's own rhythm travels with both; a constant silently stops meaning what it
   * was chosen to mean the first time an author picks `tall`.
   *
   * THREE rows rather than one, because the header is drawn INSIDE this scroll
   * box and pinned to it: it permanently spends part of the box, so a floor of
   * "one row" buys a reader chrome and a sliver. Three is the smallest stack
   * that leaves a row above and below the one being acted on — which is what
   * makes a row's click target unambiguous and the scrollbar long enough to
   * grab — and it is a stack the design system already draws at every one of
   * its three densities without the grid changing shape.
   *
   * ## Where the excess goes
   *
   * Not to the PAGE. The whole point of `fill` is that the grid owns the row scroll and the bounded
   * ancestor owns whatever is left over (APP-PAGES-DATATABLE-073 … -075). The excess belongs to the
   * column — the one box in the chain that was given an overflow to spend it on — and the grid's
   * own scroller is still the box the rows move inside.
   *
   * Nor to the grid's SIBLINGS: they are ordinary content whose automatic minimum is their own, and
   * taking it from them moves the clipping rather than ending it.
   *
   * `scrollsVertically('column')` and `verticalScrollersInGrid()` both also hold on a grid
   * collapsed to nothing, so neither is discriminating alone, which is why they sit beside the
   * floor rather than in place of it.
   */
  test(
    'APP-PAGES-DATATABLE-081: a filling grid whose fixed siblings over-subscribe the column keeps a usable minimum instead of collapsing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a phone-sized viewport and thirty receipts behind two pages that
      // differ only in how tall the grid's fixed siblings are
      await page.setViewportSize({ width: 375, height: 667 })
      await startServerWithSchema(crowdedFillApp)
      await executeQuery([...CROWDED_SEED])

      const rowAction = page
        .getByTestId('grid')
        .getByRole('button', { name: 'Mark paid', exact: true })
        .first()

      // WHEN: the reader opens the page whose chrome leaves the grid room
      await page.goto('/roomy')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN (control): the grid clears the floor with room to spare, and a
      // pointer aimed at a row action lands on it. Both rulers are proved HERE,
      // on a live grid, so that the subject's readings are a difference between
      // two pages rather than a number compared against a hope — and so that a
      // hit test which could never resolve anything, which would fail a
      // collapsed grid and a correct one alike, is caught as the measurement
      // failure it would be.
      const roomy = await fillScrollerGeometry(page)
      expect(roomy.client).toBeGreaterThan(roomy.header + 3 * roomy.row)
      expect(await hitTestResolves(rowAction), 'the ruler never resolved a row action').toBe(true)

      // WHEN: the reader opens the page whose chrome over-subscribes instead
      await page.goto('/crowded')
      await expect(gridRows(page).first()).toBeVisible()

      // THEN: the arithmetic really is over-subscribed. Without this the floor
      // below would be satisfied by a page that simply had room all along.
      const budget = await columnBudget(page)
      expect(budget.fixed, 'the fixed siblings never over-subscribed the column').toBeGreaterThan(
        budget.column
      )

      // THEN: the grid keeps its header and three rows
      const crowded = await fillScrollerGeometry(page)
      expect(crowded.client).toBeGreaterThanOrEqual(crowded.header + 3 * crowded.row)

      // THEN: the excess went to the COLUMN, and the grid still owns the scroll
      // its rows move inside — the two halves of "the column scrolls rather
      // than the table collapsing", which a fix could satisfy one at a time
      expect(await scrollsVertically(page, 'column')).toBe(true)
      expect(await verticalScrollersInGrid(page)).toBeGreaterThan(0)

      // THEN: and so the row action is reachable, after the reader exhausts the
      // column's own scroll — every gesture this page offers them
      await scrollColumnToEnd(page)
      expect(await hitTestResolves(rowAction), 'the row action is unreachable').toBe(true)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — fill-the-container layout
  //
  // Its own regression, beside FROZEN-REGRESSION, GROUPING-REGRESSION and PAGER-REGRESSION.
  // ============================================================================

  // ==========================================================================
  // APP-PAGES-DATATABLE-084 — an authored `align` is the column's alignment
  //
  // Like `width` (082), `align` is named in -008's title and measured here. The unaligned `client`
  // column is the control.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-084: an authored column align is the alignment of that column header and cells',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an invoice grid whose amount column declares `align: right`
      await startServerWithSchema(alignedAmountApp)
      await executeQuery([...TWO_INVOICES])

      // WHEN: the operator opens the grid
      await page.goto('/invoices')
      const amountCell = page.getByRole('cell', { name: '1250.5' })
      await expect(amountCell).toBeVisible()

      // THEN (control): the unaligned column starts at the left
      await expect(page.getByRole('cell', { name: 'Maison Verlaine' })).not.toHaveCSS(
        'text-align',
        /right|end/
      )

      // THEN: the amount cells and their header are right-aligned
      await expect(amountCell).toHaveCSS('text-align', /right|end/)
      await expect(page.getByRole('columnheader', { name: /Amount/ })).toHaveCSS(
        'text-align',
        /right|end/
      )
    }
  )

  // ==========================================================================
  // APP-PAGES-DATATABLE-086 — a whole-euro amount is grouped, in the page's own convention
  //
  // A `currency` field declaring `precision: 0` is grouped like any amount, in the page language:
  // `€48,500` in English, `48 500 €` in French. The kanban footer, the grid cell and the summary
  // row all go through one formatter, `formatCurrencyValue`.
  //
  // Three columns over ONE record, so each assertion has its control beside it: the cent-precision
  // column groups by default (`comma`), and the column declaring `thousandsSeparator: none` must
  // stay ungrouped — without it, "always group" would satisfy the rounded column.
  //
  // The French expectation is taken from the same browser's `Intl`, as
  // APP-PAGES-KANBAN-019 does for dates, so the narrow no-break space French
  // typography uses cannot fail the comparison on a technicality.
  // ==========================================================================
  test(
    'APP-PAGES-DATATABLE-086: a whole-number currency column groups thousands in the page language unless its field declares no grouping',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal worth 48,500 euros, drawn rounded, to the cent, and
      // rounded with grouping switched off
      await startServerWithSchema(euroDealsApp)
      await executeQuery(NORTHWIND_DEAL)

      // WHEN: the reader opens the English pipeline
      await page.goto('/pipeline')
      const row = gridRows(page).filter({ hasText: 'Northwind renewal' })
      await expect(row).toHaveCount(1)

      // THEN (control): the cent-precision amount is grouped
      await expect(row.locator('[data-field="amount_exact"]')).toHaveText('€48,500.00')
      // THEN (control): an author who switched grouping off keeps it off
      await expect(row.locator('[data-field="amount_ungrouped"]')).toHaveText('€48500')
      // THEN: the whole-euro amount is grouped too
      await expect(row.locator('[data-field="amount_rounded"]')).toHaveText('€48,500')

      // WHEN: the reader opens the same grid on the French page
      await page.goto('/fr/pipeline')
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr-FR')
      const frenchRow = gridRows(page).filter({ hasText: 'Northwind renewal' })
      await expect(frenchRow).toHaveCount(1)

      // THEN: the whole-euro amount reads in French convention
      const expected = await page.evaluate(() =>
        new Intl.NumberFormat('fr-FR', {
          style: 'currency',
          currency: 'EUR',
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(48_500)
      )
      await expect(frenchRow.locator('[data-field="amount_rounded"]')).toHaveText(expected)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // The header row is drawn on a whole pixel (094)
  //
  // An island's parts are drawn on whole pixels (DEC-244). A collapsed table shares each border
  // between the two rows it separates, so a header row padded around a 16 px line would otherwise
  // end on HALF of its 1 px bottom border.
  // ───────────────────────────────────────────────────────────────────────────

  const portfolioGridApp = {
    name: 'portfolio-grid-app',
    tables: [
      {
        id: 1,
        name: 'portfolio',
        permissions: { read: 'all' },
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'budget', type: 'integer' },
        ],
      },
    ],
    pages: [
      {
        name: 'portfolio',
        path: '/portfolio',
        meta: { lang: 'en-US', title: 'Portfolio', description: 'Projects and their budget' },
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'portfolio-grid' },
            dataSource: { table: 'portfolio' },
            columns: [
              { field: 'name', label: 'Project' },
              { field: 'budget', label: 'Budget' },
            ],
          },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-DATATABLE-094: the header row and the grid are drawn on whole pixels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: a portfolio of three projects with sortable columns
      await startServerWithSchema(portfolioGridApp as never)
      await executeQuery(
        "INSERT INTO portfolio (name, budget) VALUES ('Quarry warehouse stock', 58000), ('Ledger finance migration', 120000), ('Atlas replatform', 240000)"
      )

      // WHEN: the reader opens the portfolio
      await page.goto('/portfolio')
      const grid = page.getByTestId('portfolio-grid')
      await expect(grid).toContainText('Atlas replatform')

      // THEN: the header row is a whole number of pixels tall …
      const header = (await grid.locator('thead tr').boundingBox())?.height ?? 0.5
      expect(Number.isInteger(header), `header row height ${header}`).toBe(true)

      // … and so is the grid that holds it
      const whole = (await grid.boundingBox())?.height ?? 0.5
      expect(Number.isInteger(whole), `grid height ${whole}`).toBe(true)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // A table written row by row sits on whole pixels too (096)
  //
  // A table the server draws is on whole pixels as well (DEC-251): a written comparison table
  // (`tableHeaders` + `tableRows`, no data source) carries the same collapsed 1 px border between
  // its rows.
  // ───────────────────────────────────────────────────────────────────────────

  const bookingsTableApp = {
    name: 'bookings-table-app',
    pages: [
      {
        name: 'bookings',
        path: '/bookings',
        meta: { lang: 'en-US', title: 'Bookings', description: 'Tonight at the restaurant' },
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'bookings' },
            caption: 'Tonight',
            tableHeaders: ['Time', 'Guest', 'Covers'],
            tableRows: [
              ['19:00', 'Camille Roux', '2'],
              ['19:30', 'Hugo Martin', '6'],
              ['20:00', 'Inès Fabre', '4'],
            ],
          },
        ],
      },
    ],
  }

  test(
    'APP-PAGES-DATATABLE-096: a table written row by row draws every row and the table on whole pixels',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: tonight's three bookings, written as a header row and three rows
      await startServerWithSchema(bookingsTableApp as never)

      // WHEN: the reader opens the page on a phone
      await page.setViewportSize({ width: 388, height: 844 })
      await page.goto('/bookings')
      const { rows, table } = await tableMetrics(page)

      // THEN (control): the header row and the three booking rows are drawn
      expect(rows).toHaveLength(4)

      // THEN: every row is a whole number of pixels tall …
      for (const height of rows) {
        expect(Number.isInteger(height), `row heights ${rows.join(', ')}`).toBe(true)
      }

      // … and so is the table
      expect(Number.isInteger(table), `table height ${table}`).toBe(true)
    }
  )
})

// ============================================================================
// The sort glyph is legible on its header (APP-PAGES-DATATABLE-097)
//
// Each sortable header draws an `aria-hidden` `↕` at 11 px. Every glyph the engine paints reaches
// 4.5:1 on its own background, 3:1 from 24 px (DEC-254).
// ============================================================================

const sortableShiftsApp = {
  name: 'data-table-sort-glyph-app',
  design: { colorScheme: 'system' },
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

/**
 * The WCAG contrast of every header's sort glyph against the first opaque
 * background behind it, with the glyph's font size — computed in the page.
 */
async function sortGlyphContrasts(
  page: Page
): Promise<readonly { readonly ratio: number; readonly size: number }[]> {
  return page.locator('thead [data-sort-control] [aria-hidden="true"]').evaluateAll((glyphs) => {
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const channels = (css: string): readonly number[] => {
      const canvas = document.createElement('canvas').getContext('2d')
      if (canvas === null) return [0, 0, 0, 0]
      canvas.fillStyle = '#7f7f7f'
      canvas.fillStyle = css
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data]
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const luminance = (rgb: readonly number[]): number => {
      // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
      const linear = (raw: number): number => {
        const c = raw / 255
        return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return (
        0.2126 * linear(rgb[0] ?? 0) + 0.7152 * linear(rgb[1] ?? 0) + 0.0722 * linear(rgb[2] ?? 0)
      )
    }
    const groundOf = (element: Element): readonly number[] => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const ground = channels(getComputedStyle(node).backgroundColor)
        if ((ground[3] ?? 0) > 0) return ground
      }
      return [255, 255, 255, 255]
    }
    return glyphs.map((glyph) => {
      const ink = luminance(channels(getComputedStyle(glyph).color))
      const ground = luminance(groundOf(glyph))
      return {
        ratio: (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05),
        size: Number.parseFloat(getComputedStyle(glyph).fontSize),
      }
    })
  })
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-001: Display and Layout — legible chrome', () => {
  test(
    'APP-PAGES-DATATABLE-097: the sort glyph of a sortable header reaches 4.5:1 on the header in the light and the dark scheme',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a rota grid whose three columns sort, following the system scheme
      await startServerWithSchema(sortableShiftsApp)
      await executeQuery([
        "INSERT INTO shifts (nurse, ward, hours) VALUES ('Amina Diallo', 'Cardiology', 36), ('Jonas Weber', 'Maternity', 24)",
      ])

      for (const scheme of ['light', 'dark'] as const) {
        // WHEN: the grid is read in the scheme
        await page.emulateMedia({ colorScheme: scheme })
        await page.goto('/shifts')
        await expect(page.getByRole('row').filter({ hasText: 'Amina Diallo' })).toBeVisible()
        const glyphs = await sortGlyphContrasts(page)

        // THEN (control): each of the three headers draws its glyph
        expect(glyphs, scheme).toHaveLength(3)

        // THEN: each glyph meets 4.5:1, or 3:1 from 24 px
        for (const glyph of glyphs) {
          const floor = glyph.size >= 24 ? 3 : 4.5
          expect(
            glyph.ratio,
            `${scheme} sort glyph at ${String(glyph.size)} px`
          ).toBeGreaterThanOrEqual(floor)
        }
      }
    }
  )
})
