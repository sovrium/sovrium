/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PDFDocument } from '@cantoo/pdf-lib'
import { test, expect } from '@/specs/fixtures'
import { A4, LETTER } from '@/specs/fixtures/pdf-tools'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Print Workflow (a view printed from its print document)
 *
 * Source: docs/user-stories/as-end-user/pages/data-components/csv-import-export.md
 * User Story: US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-003
 *
 * A page places `{ action: openPrint, table, view, … }` on a button. The button
 * is a link opening `GET /api/tables/:tableId/print` in a new tab: a document
 * the server draws from the reader's own export of the view (her rows, her
 * fields, her masks; at most 2,000 rows), laid out for paper, with a page
 * set-up form above it. The browser's print dialog is the preview and the
 * printer.
 *
 * How the paginated result is asserted without a snapshot: `page.pdf()` on
 * Chromium with `preferCSSPageSize: true` reads the document's own `@page`
 * size, and `@cantoo/pdf-lib` reads back the page count and the page size.
 * Both are stable across runs and machines: the seeded rows are fixed, three
 * short records always fit one page each, and the page size is exact. No text
 * is extracted from a PDF; what a page carries is asserted on the document,
 * in print media (`emulateMedia`), through computed styles and visibility.
 */

const ORDERS_ID = 1
const RESPONSES_ID = 2

/** A Visa test number: it passes the Luhn check, so the card rule masks it. */
const CARD = '4242 4242 4242 4242'
const MASKED_CARD = '•••• •••• •••• 4242'

/** A margin no other value of the seed contains, so its absence is meaningful. */
const MARGIN = '913.57'

/** A bakery's orders and the answers to its customer survey, with a print button per page. */
const bakeryApp = (options: { readonly french?: boolean } = {}) =>
  ({
    name: 'fournil-du-canal',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [
        { name: 'manager', level: 50 },
        { name: 'driver', level: 30 },
        { name: 'courier', level: 10 },
      ],
    },
    ...(options.french === true
      ? {
          languages: {
            default: 'en',
            supported: [
              { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
              { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
            ],
          },
        }
      : {}),
    tables: [
      {
        id: ORDERS_ID,
        name: 'orders',
        fields: [
          { id: 1, name: 'customer', type: 'single-line-text', label: 'Customer' },
          {
            id: 2,
            name: 'total',
            type: 'currency',
            currency: 'EUR',
            precision: 2,
            label: 'Total',
          },
          { id: 3, name: 'due_on', type: 'date', label: 'Due on' },
          {
            id: 4,
            name: 'status',
            type: 'single-select',
            options: ['open', 'delivered'],
            label: 'Status',
          },
          { id: 5, name: 'margin', type: 'decimal', label: 'Margin' },
          { id: 6, name: 'card', type: 'single-line-text', label: 'Card' },
          { id: 7, name: 'notes', type: 'rich-text', label: 'Notes' },
        ],
        permissions: {
          read: ['manager', 'driver', 'admin'],
          create: ['manager', 'admin'],
          export: ['manager', 'admin'],
          fields: [{ field: 'margin', read: ['admin'] }],
        },
        dataProtection: [
          { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['admin'] },
        ],
        views: [
          {
            id: 'open_orders',
            name: 'Open orders',
            fields: ['customer', 'due_on', 'total', 'margin', 'card', 'notes'],
            filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
            sorts: [{ field: 'due_on', direction: 'asc' as const }],
            permissions: { read: 'authenticated' as const },
          },
        ],
      },
      {
        id: RESPONSES_ID,
        name: 'responses',
        fields: [
          { id: 1, name: 'respondent', type: 'single-line-text', label: 'Your name' },
          { id: 2, name: 'loaf', type: 'single-line-text', label: 'Favourite loaf' },
          { id: 3, name: 'comment', type: 'long-text', label: 'Anything else?' },
        ],
        permissions: {
          read: ['manager', 'admin'],
          create: ['manager', 'admin'],
          export: ['manager', 'admin'],
        },
        views: [
          {
            id: 'everyone',
            name: 'Every response',
            fields: ['respondent', 'loaf', 'comment'],
            sorts: [{ field: 'respondent', direction: 'asc' as const }],
            permissions: { read: 'authenticated' as const },
          },
        ],
      },
    ],
    pages: [
      {
        name: 'orders',
        path: '/orders',
        meta: { lang: 'en-US', title: 'Orders', description: 'The open orders' },
        components: [
          { type: 'text', element: 'h1', content: 'Orders' },
          {
            type: 'button',
            content: 'Print open orders',
            action: {
              action: 'openPrint',
              table: 'orders',
              view: 'open_orders',
              paper: 'letter',
              orientation: 'portrait',
            },
          },
        ],
      },
      {
        name: 'survey',
        path: '/survey',
        meta: { lang: 'en-US', title: 'Survey', description: 'The survey answers' },
        components: [
          {
            type: 'button',
            content: 'Print the responses',
            action: {
              action: 'openPrint',
              table: 'responses',
              view: 'everyone',
              layout: 'records',
              onePerPage: true,
            },
          },
        ],
      },
    ],
  }) as const

/** Three orders, two of them open, due in an order their insertion does not follow. */
const ORDERS_SEED = `INSERT INTO orders (customer, total, due_on, status, margin, card, notes) VALUES
  ('Boulangerie Rive', 120.50, '2026-12-05', 'open', ${MARGIN}, '${CARD}', '<p>Two <strong>rye</strong> loaves</p><script>window.__printedScript = 1</script>'),
  ('Café Méridien', 89.90, '2026-12-01', 'open', 41.20, NULL, NULL),
  ('Épicerie Nord', 64.00, '2026-11-28', 'delivered', 18.00, NULL, NULL)`

/** Three survey answers, inserted out of alphabetical order. */
const RESPONSES_SEED = `INSERT INTO responses (respondent, loaf, comment) VALUES
  ('Chloé Martin', 'Campagne', 'Keep the Sunday hours'),
  ('Amélie Roux', 'Seigle', 'More rye on Saturdays'),
  ('Bastien Lefort', 'Épeautre', 'Open earlier on weekdays')`

const MANAGER = {
  name: 'Margaux Manager',
  email: 'margaux@fournil.example',
  password: 'Margaux-2026!',
}
const DRIVER = {
  name: 'Dylan Driver',
  email: 'dylan@fournil.example',
  password: 'Dylan-Drive-2026!',
}
const COURIER = { name: 'Colin Courier', email: 'colin@fournil.example', password: 'Colin-2026!' }
const ADMIN = { name: 'Adèle Admin', email: 'adele@fournil.example', password: 'Adele-Admin-2026!' }

type Person = typeof MANAGER

interface SignInFixtures {
  readonly createAuthenticatedUser: (data: {
    email: string
    password: string
    name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: (data: { email: string; password: string }) => Promise<unknown>
}

/** Create `person` with `role` and sign her in on the page's context. */
const signInAs = async (fixtures: SignInFixtures, person: Person, role: string): Promise<void> => {
  const { user } = await fixtures.createAuthenticatedUser(person)
  await fixtures.executeQuery('UPDATE auth."user" SET role = $1 WHERE id = $2', [role, user.id])
  await fixtures.signIn({ email: person.email, password: person.password })
}

/** The print document's address for `table`, with its set-up as query parameters. */
const printPath = (table: string, query: Readonly<Record<string, string>> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `/api/tables/${table}/print${search === '' ? '' : `?${search}`}`
}

/** The PDF the browser makes of the document `page` shows, as pdf-lib reads it back. */
const pdfOf = async (page: Page): Promise<PDFDocument> =>
  PDFDocument.load(await page.pdf({ preferCSSPageSize: true }))

/** The width and height of the first page of `pdf`, rounded to a point. */
const firstPageSize = (pdf: PDFDocument) => {
  const { width, height } = pdf.getPage(0).getSize()
  return { width: Math.round(width), height: Math.round(height) }
}

/** A size `{ width, height }` rounded to a point, turned to landscape when asked. */
const sized = (paper: { readonly width: number; readonly height: number }, landscape = false) =>
  landscape
    ? { width: Math.round(paper.height), height: Math.round(paper.width) }
    : { width: Math.round(paper.width), height: Math.round(paper.height) }

/** The text of the header cells of the print document's table, in order. */
const headerTexts = (page: Page) => page.locator('[data-print-table] thead th').allInnerTexts()

// ---------------------------------------------------------------------------
// Criteria, each one shared by its @spec test and its regression step
// ---------------------------------------------------------------------------

/** APP-PRINT-VIEW-001: the print button is a named link that opens the document in a new tab. */
const expectPrintButtonOpensDocument = async (page: Page): Promise<void> => {
  await page.goto('/orders')
  const link = page.getByRole('link', { name: 'Print open orders (opens in a new tab)' })
  await expect(link).toBeVisible()
  await expect(link).toHaveAttribute('target', '_blank')
  expect(await link.getAttribute('rel')).toContain('noopener')

  // The reader reaches it with the Tab key: it is in the tab order.
  const reached = async (): Promise<boolean> => link.evaluate((el) => el === document.activeElement)
  const presses = async (left: number): Promise<boolean> => {
    if (left === 0) return reached()
    await page.keyboard.press('Tab')
    return (await reached()) || presses(left - 1)
  }
  expect(await presses(10)).toBe(true)

  const [printTab] = await Promise.all([
    page.context().waitForEvent('page'),
    page.keyboard.press('Enter'),
  ])
  await printTab.waitForLoadState()
  const opened = new URL(printTab.url())
  expect(opened.pathname).toBe('/api/tables/orders/print')
  expect(opened.searchParams.get('view')).toBe('open_orders')
  expect(opened.searchParams.get('paper')).toBe('letter')
  expect(opened.searchParams.get('orientation')).toBe('portrait')
  await expect(printTab.getByRole('heading', { level: 1, name: 'Open orders' })).toBeVisible()
  await printTab.close()
}

/** APP-PRINT-VIEW-002: every row of the view, in its order, under its fields' labels, formatted. */
const expectTableLayoutHoldsTheView = async (page: Page): Promise<void> => {
  const response = await page.goto(printPath('orders', { view: 'open_orders' }))
  expect(response?.status()).toBe(200)
  expect(response?.headers()['content-type']).toContain('text/html')

  await expect(page.getByRole('heading', { level: 1, name: 'Open orders' })).toBeVisible()
  await expect(page.getByText(/^Printed on .+ \d{4}$/)).toBeVisible()
  expect(await headerTexts(page)).toEqual([
    'Customer',
    'Due on',
    'Total',
    'Margin',
    'Card',
    'Notes',
  ])

  const rows = page.locator('[data-print-table] tbody tr')
  await expect(rows).toHaveCount(2)
  // Due first, as the view sorts; the delivered order is filtered out.
  await expect(rows.nth(0)).toContainText('Café Méridien')
  await expect(rows.nth(0)).toContainText('Dec 1, 2026')
  await expect(rows.nth(0)).toContainText('€89.90')
  await expect(rows.nth(1)).toContainText('Boulangerie Rive')
  await expect(rows.nth(1)).toContainText('€120.50')
  await expect(page.getByText('Épicerie Nord')).toHaveCount(0)
  // Not the stored values: the date and the amount read as a page reads them.
  expect(await page.locator('[data-print-table]').innerText()).not.toContain('2026-12-01')
}

/** APP-PRINT-VIEW-003: the header row repeats on every printed page and no row is split. */
const expectHeaderRepeatsAndRowsStayWhole = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // Sixty more open orders, enough for several pages of A4 landscape.
  await executeQuery(
    `INSERT INTO orders (customer, total, due_on, status)
     SELECT 'Tournée ' || n, 10 + n, DATE '2027-01-01' + n, 'open' FROM generate_series(1, 60) AS n`
  )
  await page.goto(printPath('orders', { view: 'open_orders' }))
  await page.emulateMedia({ media: 'print' })
  const table = page.locator('[data-print-table]')
  expect(await table.locator('thead').evaluate((el) => getComputedStyle(el).display)).toBe(
    'table-header-group'
  )
  expect(
    await table
      .locator('tbody tr')
      .first()
      .evaluate((el) => getComputedStyle(el).breakInside)
  ).toBe('avoid')
  await page.emulateMedia({ media: 'screen' })
  expect((await pdfOf(page)).getPageCount()).toBeGreaterThan(1)
  await executeQuery(`DELETE FROM orders WHERE customer LIKE 'Tournée %'`)
}

/** APP-PRINT-VIEW-004: the page set-up changes the printed paper; an unknown value is its default. */
const expectPageSetUpChangesThePaper = async (page: Page): Promise<void> => {
  await page.goto(
    printPath('orders', { view: 'open_orders', paper: 'letter', orientation: 'portrait' })
  )
  expect(firstPageSize(await pdfOf(page))).toEqual(sized(LETTER))

  const setUp = page.locator('form[data-print-setup]')
  await setUp.getByLabel('Paper size').selectOption('a4')
  await setUp.getByLabel('Orientation').selectOption('landscape')
  await setUp.getByRole('button', { name: 'Apply' }).click()
  await page.waitForURL(/paper=a4/)
  const applied = new URL(page.url())
  expect(applied.searchParams.get('orientation')).toBe('landscape')
  expect(applied.searchParams.get('view')).toBe('open_orders')
  await expect(page.locator('form[data-print-setup]').getByLabel('Paper size')).toHaveValue('a4')
  await expect(page.locator('form[data-print-setup]').getByLabel('Orientation')).toHaveValue(
    'landscape'
  )
  expect(firstPageSize(await pdfOf(page))).toEqual(sized(A4, true))

  // A value outside the closed list falls back to the default and is never written back.
  const planted = '</style><script>window.__plantedPaper = 1</script>'
  const response = await page.goto(printPath('orders', { view: 'open_orders', paper: planted }))
  expect(await response?.text()).not.toContain(planted)
  expect(await page.evaluate(() => (window as { __plantedPaper?: number }).__plantedPaper)).toBe(
    undefined
  )
  await expect(page.locator('form[data-print-setup]').getByLabel('Paper size')).toHaveValue('a4')
  expect(firstPageSize(await pdfOf(page))).toEqual(sized(A4, true))
}

/** APP-PRINT-VIEW-005: every response printed, one per page or one after another. */
const expectEveryResponsePrinted = async (page: Page): Promise<void> => {
  await page.goto(
    printPath('responses', { view: 'everyone', layout: 'records', onePerPage: 'true' })
  )
  const records = page.locator('[data-print-record]')
  await expect(records).toHaveCount(3)
  const first = records.nth(0)
  await expect(first.locator('dt')).toHaveText(['Your name', 'Favourite loaf', 'Anything else?'])
  await expect(first.locator('dd')).toHaveText(['Amélie Roux', 'Seigle', 'More rye on Saturdays'])
  await expect(records.nth(2)).toContainText('Chloé Martin')
  expect((await pdfOf(page)).getPageCount()).toBe(3)

  await page.goto(printPath('responses', { view: 'everyone', layout: 'records' }))
  await expect(page.locator('[data-print-record]')).toHaveCount(3)
  expect((await pdfOf(page)).getPageCount()).toBe(1)
}

/** APP-PRINT-VIEW-006: the Print button opens the dialog; the set-up is left off paper. */
const expectPrintButtonAndScreenOnlySetUp = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const calls = { count: 0 }
    Object.assign(window, { __printCalls: calls })
    window.print = () => {
      calls.count += 1
    }
  })
  await page.goto(printPath('orders', { view: 'open_orders' }))
  const print = page.getByRole('button', { name: 'Print', exact: true })
  await print.focus()
  await page.keyboard.press('Enter')
  expect(
    await page.evaluate(() => (window as { __printCalls?: { count: number } }).__printCalls?.count)
  ).toBe(1)

  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('form[data-print-setup]')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Apply' })).toBeHidden()
  await expect(page.locator('[data-print-table]')).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
}

/** APP-PRINT-VIEW-007: a field she may not read is absent, a masked one prints its mask. */
const expectRestrictedFieldsLeftOut = async (page: Page): Promise<void> => {
  const response = await page.goto(printPath('orders', { view: 'open_orders' }))
  expect(response?.status()).toBe(200)
  const html = (await response?.text()) ?? ''
  expect(await headerTexts(page)).toEqual(['Customer', 'Due on', 'Total', 'Card', 'Notes'])
  expect(await page.locator('[data-print-table]').innerText()).not.toContain('Margin')
  expect(html).not.toContain(MARGIN)
  expect(html).not.toContain(CARD)
  await expect(page.locator('[data-print-table]').getByText(MASKED_CARD)).toBeVisible()
}

/** APP-PRINT-VIEW-008: a reader refused is answered as an unknown view; a visitor as the download; no button. */
const expectRefusalsAnswer404 = async (page: Page, fixtures: SignInFixtures): Promise<void> => {
  const unknown = await page.request.get(printPath('orders', { view: 'no_such_view' }))
  expect(unknown.status()).toBe(404)
  const unknownBody = await unknown.text()

  const refusedBodies = async (): Promise<readonly string[]> => {
    const asked = await page.request.get(printPath('orders', { view: 'open_orders' }))
    expect(asked.status()).toBe(404)
    return [await asked.text()]
  }

  // Dylan drives: he may read the orders but not take them out.
  await page.request.post('/api/auth/sign-out')
  await signInAs(fixtures, DRIVER, 'driver')
  const [driverBody] = await refusedBodies()
  expect(driverBody).toBe(unknownBody)
  await page.goto('/orders')
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Print open orders/ })).toHaveCount(0)

  // Colin may not read the orders at all.
  await page.request.post('/api/auth/sign-out')
  await signInAs(fixtures, COURIER, 'courier')
  expect((await refusedBodies())[0]).toBe(unknownBody)

  // A signed-out visitor is answered as the export download answers her: an
  // app with sign-in asks every table route for a session first.
  await page.request.post('/api/auth/sign-out')
  const visitorPrint = await page.request.get(printPath('orders', { view: 'open_orders' }))
  const visitorExport = await page.request.get('/api/tables/orders/export?format=csv')
  expect(visitorPrint.status()).toBe(visitorExport.status())
  expect(visitorPrint.status()).not.toBe(200)
  expect(await visitorPrint.text()).toBe(await visitorExport.text())
}

/** APP-PRINT-VIEW-009: past 2,000 rows the first 2,000 are printed and the document says so. */
const expectPrintBoundedAndTold = async (
  page: Page,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  await executeQuery(
    `INSERT INTO orders (customer, total, due_on, status)
     SELECT 'Abonnement ' || n, 5, DATE '2027-01-01' + (n % 300), 'open' FROM generate_series(1, 1999) AS n`
  )
  // Two open orders were seeded: 2,001 in the view.
  await page.goto(printPath('orders', { view: 'open_orders' }))
  const notice = 'The first 2,000 of 2,001 rows are printed. Narrow the view to print the rest.'
  await expect(page.getByText(notice)).toBeVisible()
  await expect(page.locator('[data-print-table] tbody tr')).toHaveCount(2000)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText(notice)).toBeVisible()
  await page.emulateMedia({ media: 'screen' })
  await executeQuery(`DELETE FROM orders WHERE customer LIKE 'Abonnement %'`)
}

/** APP-PRINT-VIEW-010: dark-on-white in dark mode, no sideways scroll at 375 px, every column on paper. */
const expectLightPaperAndNarrowScreen = async (page: Page): Promise<void> => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(printPath('orders', { view: 'open_orders' }))

  const colours = await page.evaluate(() => {
    const style = getComputedStyle(document.body)
    return { background: style.backgroundColor, text: style.color }
  })
  expect(colours.background).toBe('rgb(255, 255, 255)')
  const channels = (colours.text.match(/\d+/g) ?? []).slice(0, 3).map(Number)
  expect(channels).toHaveLength(3)
  expect(Math.max(...channels)).toBeLessThan(80)

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  )
  expect(overflow).toBeLessThanOrEqual(0)

  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  const headers = page.locator('[data-print-table] thead th')
  await expect(headers).toHaveCount(6)
  const shown = await headers.evaluateAll((cells) =>
    cells.every((cell) => {
      const box = cell.getBoundingClientRect()
      return getComputedStyle(cell).display !== 'none' && box.width > 0
    })
  )
  expect(shown).toBe(true)
  await page.emulateMedia({ media: 'screen', colorScheme: 'light' })
  await page.setViewportSize({ width: 1280, height: 720 })
}

/** APP-PRINT-VIEW-011: markup is text, a script is gone, French words, a strict nonced policy. */
const expectSafeFrenchDocument = async (page: Page): Promise<void> => {
  const response = await page.goto(printPath('orders', { view: 'open_orders', lang: 'fr' }))
  expect(response?.status()).toBe(200)

  const headers = response?.headers() ?? {}
  const policy = headers['content-security-policy'] ?? ''
  expect(policy).toContain("default-src 'none'")
  expect(policy).toMatch(/script-src 'nonce-[^']+'/)
  expect(policy).toMatch(/style-src 'nonce-[^']+'/)
  expect(policy).toContain("frame-ancestors 'none'")
  expect(headers['cache-control']).toBe('no-store')
  expect(headers['x-robots-tag']).toBe('noindex')
  expect(headers['referrer-policy']).toBe('no-referrer')

  // The customer named with markup prints the markup as text.
  const table = page.locator('[data-print-table]')
  await expect(table.getByText('<img src=x onerror=window.__printedImage=1>Moulin')).toBeVisible()
  await expect(table.locator('img')).toHaveCount(0)
  // The rich text keeps its emphasis and loses its script.
  await expect(table.locator('strong', { hasText: 'rye' })).toBeVisible()
  const ran = await page.evaluate(() => {
    const w = window as { __printedScript?: number; __printedImage?: number }
    return [w.__printedScript, w.__printedImage]
  })
  expect(ran).toEqual([undefined, undefined])

  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  await expect(page.getByRole('heading', { name: 'Mise en page' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Imprimer', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Appliquer' })).toBeVisible()
  await expect(page.locator('form[data-print-setup]').getByLabel('Format du papier')).toBeVisible()
  await expect(page.getByText(/^Imprimé le \d{1,2} \S+ \d{4}$/)).toBeVisible()
}

/** The order whose customer is written with markup, for APP-PRINT-VIEW-011. */
const MARKUP_ORDER = `INSERT INTO orders (customer, total, due_on, status) VALUES
  ('<img src=x onerror=window.__printedImage=1>Moulin', 33.00, '2026-12-03', 'open')`

// ---------------------------------------------------------------------------
// Views, titles, languages and bounds (APP-PRINT-VIEW-012 to -019): configs and criteria
// ---------------------------------------------------------------------------

type BakeryApp = ReturnType<typeof bakeryApp>
type BakeryTable = BakeryApp['tables'][number]
type BakeryPage = BakeryApp['pages'][number]

/** The bakery with more views on its orders and more pages, for one criterion. */
const bakeryWith = (
  extra: {
    readonly views?: readonly Record<string, unknown>[]
    readonly tables?: readonly Record<string, unknown>[]
    readonly pages?: readonly Record<string, unknown>[]
  },
  options: { readonly french?: boolean } = {}
) => {
  const base = bakeryApp(options)
  return {
    ...base,
    tables: [
      ...base.tables.map((table: BakeryTable) =>
        table.name === 'orders'
          ? { ...table, views: [...table.views, ...(extra.views ?? [])] }
          : table
      ),
      ...(extra.tables ?? []),
    ],
    pages: [...base.pages, ...((extra.pages ?? []) as readonly BakeryPage[])],
  } as never
}

/** A page at `path` drawing one print button `content` for `action`. */
const printPage = (
  path: string,
  content: string,
  action: Record<string, unknown>,
  lang = 'en-US'
) => ({
  name: path.slice(1),
  path,
  meta: { lang, title: content, description: 'A page with a print button' },
  components: [
    { type: 'text', element: 'h1', content: 'Printing' },
    { type: 'button', content, action: { action: 'openPrint', ...action } },
  ],
})

/** The 404 body the route answers for a view the table does not have. */
const unknownViewBody = async (page: Page): Promise<string> => {
  const unknown = await page.request.get(printPath('orders', { view: 'no_such_view' }))
  expect(unknown.status()).toBe(404)
  return unknown.text()
}

/** APP-PRINT-VIEW-012: no button for a view whose own grant leaves the reader out. */
const expectButtonFollowsViewGrant = async (
  page: Page,
  fixtures: SignInFixtures
): Promise<void> => {
  const link = page.getByRole('link', { name: /^Print the admin review/ })
  await page.goto('/review')
  await expect(page.getByRole('heading', { level: 1, name: 'Printing' })).toBeVisible()
  await expect(link).toHaveCount(0)
  const refused = await page.request.get(printPath('orders', { view: 'admin_review' }))
  expect(refused.status()).toBe(404)

  // CONTROL: Adèle, whom the view admits, has the button and the document.
  await page.request.post('/api/auth/sign-out')
  await signInAs(fixtures, ADMIN, 'admin')
  await page.goto('/review')
  await expect(link).toBeVisible()
  const admitted = await page.request.get((await link.getAttribute('href')) ?? '')
  expect(admitted.status()).toBe(200)
}

/** APP-PRINT-VIEW-013: the address names the view by its id; one it cannot name answers 404. */
const expectViewNamedOrRefused = async (page: Page): Promise<void> => {
  await page.goto('/summer')
  const link = page.getByRole('link', { name: /^Print the summer view/ })
  await expect(link).toBeVisible()
  const href = new URL((await link.getAttribute('href')) ?? '', page.url())
  expect(href.searchParams.get('view')).toBe('summer_open')

  await page.goto(href.toString())
  expect(await headerTexts(page)).toEqual(['Customer', 'Total'])
  await expect(page.locator('[data-print-table] tbody tr')).toHaveCount(2)

  const unknownBody = await unknownViewBody(page)
  for (const query of [
    `view=${'x'.repeat(500)}`,
    'view=open%00orders',
    'view%5B%5D=open_orders',
    'view=%3Cb%3Eopen_orders',
    'view=',
    'view=open_orders&view=open_orders',
    'views=open_orders',
  ]) {
    const answer = await page.request.get(`/api/tables/orders/print?${query}`)
    expect(answer.status(), query).toBe(404)
    expect(await answer.text(), query).toBe(unknownBody)
  }
}

/** APP-PRINT-VIEW-014: the document speaks the language the page is drawn in. */
const expectDocumentInPageLanguage = async (page: Page): Promise<void> => {
  await page.goto('/commandes')
  const link = page.getByRole('link', { name: /^Imprimer les commandes/ })
  await expect(link).toBeVisible()
  const href = new URL((await link.getAttribute('href')) ?? '', page.url())
  expect(href.searchParams.get('lang')).toBe('fr')
  await page.goto(href.toString())
  await expect(page.getByRole('heading', { name: 'Mise en page' })).toBeVisible()

  // A locale or a regional variant of a declared language reads as that language.
  for (const lang of ['fr-FR', 'fr-CA']) {
    await page.goto(printPath('orders', { view: 'open_orders', lang }))
    await expect(page.locator('html'), lang).toHaveAttribute('lang', 'fr')
    await expect(page.getByRole('button', { name: 'Imprimer', exact: true }), lang).toBeVisible()
  }
}

/** APP-PRINT-VIEW-015: a link to one record and a person print names, never ids. */
const expectLinksPrintNames = async (page: Page, executeQuery: ExecuteQueryFn): Promise<void> => {
  const ids = await executeQuery(`SELECT id FROM auth."user" WHERE email = $1`, [MANAGER.email])
  const managerId = String(ids.rows[0]?.id ?? '')
  expect(managerId).not.toBe('')
  await executeQuery(`INSERT INTO customers (company) VALUES ('Papeterie Morel')`)
  await executeQuery(
    `INSERT INTO deliveries (reference, customer, created_by) VALUES ('LIV-0042', 1, $1)`,
    [managerId]
  )
  const response = await page.goto(printPath('deliveries', {}))
  expect(response?.status()).toBe(200)
  const row = page.locator('[data-print-table] tbody tr').first()
  await expect(row).toContainText('LIV-0042')
  await expect(row).toContainText('Papeterie Morel')
  await expect(row).toContainText(MANAGER.name)
  expect(await page.locator('[data-print-table]').innerText()).not.toContain(managerId)
}

/** APP-PRINT-VIEW-016: a title the app does not declare is written nowhere. */
const expectUndeclaredTitleNowhere = async (page: Page): Promise<void> => {
  const planted = 'Undeclared heading 7319'
  const response = await page.goto(printPath('orders', { view: 'open_orders', title: planted }))
  expect(response?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1, name: 'Open orders' })).toBeVisible()
  await expect(page.locator('form[data-print-setup] input[name="title"]')).toHaveCount(0)
  expect(await response?.text()).not.toContain(planted)
}

/** APP-PRINT-VIEW-018: the rows stop before 8 MiB, and the notice counts what is printed. */
const expectByteBoundAndTold = async (page: Page, executeQuery: ExecuteQueryFn): Promise<void> => {
  // Thirty more open orders of about 500 KB of notes each: about 15 MB of rows.
  await executeQuery(
    `INSERT INTO orders (customer, total, due_on, status, notes)
     SELECT 'Livre de recettes ' || n, 12, DATE '2027-02-01' + n, 'open',
            '<p>' || repeat('blé ', 100000) || '</p>'
     FROM generate_series(1, 30) AS n`
  )
  // The bytes are read over the API: a browser drops a large body from its cache.
  const answered = await page.request.get(printPath('orders', { view: 'open_orders' }))
  expect(answered.status()).toBe(200)
  const bytes = (await answered.body()).byteLength
  expect(bytes).toBeGreaterThan(0)
  expect(bytes).toBeLessThanOrEqual(8 * 1024 * 1024 + 256 * 1024)
  await page.goto(printPath('orders', { view: 'open_orders' }))

  const notice = page.getByText(
    /^The first \d+ of 32 rows are printed\. Narrow the view to print the rest\.$/
  )
  await expect(notice).toBeVisible()
  const shown = Number(((await notice.innerText()).match(/first (\d+)/) ?? [])[1])
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(32)
  await expect(page.locator('[data-print-table] tbody tr')).toHaveCount(shown)
  await executeQuery(`DELETE FROM orders WHERE customer LIKE 'Livre de recettes %'`)
}

/** The bakery with one page drawing `component`, for APP-PRINT-VIEW-017. */
const menusPageWith = (component: Record<string, unknown>) =>
  bakeryWith({
    pages: [
      {
        name: 'menus',
        path: '/menus',
        meta: { lang: 'en-US', title: 'Menus', description: 'Menus holding a print row' },
        components: [component],
      },
    ],
  })

/** A shop window with no sign-in at all: every visitor is a guest, and the loaves are open to all. */
const openShopApp = {
  name: 'fournil-vitrine',
  tables: [
    {
      id: 1,
      name: 'loaves',
      fields: [
        { id: 1, name: 'loaf', type: 'single-line-text', label: 'Loaf' },
        { id: 2, name: 'price', type: 'currency', currency: 'EUR', precision: 2, label: 'Price' },
      ],
      permissions: { read: 'all', export: 'all' },
      views: [{ id: 'all_loaves', name: 'Our loaves', fields: ['loaf', 'price'] }],
    },
  ],
  pages: [printPage('/loaves', 'Print our loaves', { table: 'loaves', view: 'all_loaves' })],
} as never

/** A review of the orders only admins may read, and its page, for APP-PRINT-VIEW-012. */
const ADMIN_REVIEW_VIEW = {
  id: 'admin_review',
  name: 'Admin review',
  fields: ['customer', 'margin'],
  permissions: { read: ['admin'] },
}
const REVIEW_PAGE = printPage('/review', 'Print the admin review', {
  table: 'orders',
  view: 'admin_review',
})

/** A view named in French with brackets, and its page, for APP-PRINT-VIEW-013. */
const SUMMER_VIEW = {
  id: 'summer_open',
  name: 'Vue été (ouvertes)',
  fields: ['customer', 'total'],
  filters: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
  permissions: { read: 'authenticated' },
}
const SUMMER_PAGE = printPage('/summer', 'Print the summer view', {
  table: 'orders',
  view: 'Vue été (ouvertes)',
})

/** A page drawn in French, for APP-PRINT-VIEW-014. */
const FRENCH_ORDERS_PAGE = printPage(
  '/commandes',
  'Imprimer les commandes',
  { table: 'orders', view: 'open_orders' },
  'fr-FR'
)

/** Customers and the deliveries linked to them, stamped with who created each, for APP-PRINT-VIEW-015. */
const DELIVERY_TABLES = [
  {
    id: 3,
    name: 'customers',
    fields: [{ id: 1, name: 'company', type: 'single-line-text', label: 'Company' }],
    permissions: { read: ['manager', 'admin'], export: ['manager', 'admin'] },
  },
  {
    id: 4,
    name: 'deliveries',
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text', label: 'Delivery' },
      {
        id: 2,
        name: 'customer',
        type: 'relationship',
        relatedTable: 'customers',
        relationType: 'many-to-one',
        displayField: 'company',
        label: 'Customer',
      },
      { id: 3, name: 'created_by', type: 'created-by', label: 'Created by' },
    ],
    permissions: { read: ['manager', 'admin'], export: ['manager', 'admin'] },
  },
]

/** APP-PRINT-VIEW-017: a print row in a sub-menu or a menubar stops the server. */
const expectPrintRowsInMenusRefused = async (
  startServerWithSchema: (app: never) => Promise<unknown>
): Promise<void> => {
  const print = { action: 'openPrint', table: 'orders', view: 'open_orders' }
  await expect(
    startServerWithSchema(
      menusPageWith({
        type: 'dropdown-menu',
        triggerLabel: 'More',
        menuItems: [{ label: 'Export', children: [{ label: 'Print orders', action: print }] }],
      })
    )
  ).rejects.toThrow(/openPrint/)
  await expect(
    startServerWithSchema(
      menusPageWith({
        type: 'menubar',
        props: {
          id: 'bakery-menubar',
          menus: [{ label: 'File', items: [{ label: 'Print orders', action: print }] }],
        },
      })
    )
  ).rejects.toThrow(/openPrint/)
}

/** The loaves of the shop window, for APP-PRINT-VIEW-019. */
const LOAVES_SEED = `INSERT INTO loaves (loaf, price) VALUES ('Seigle', 4.20), ('Campagne', 3.80)`

/** APP-PRINT-VIEW-019: a visitor of an app with no sign-in has the button and the document. */
const expectVisitorPrints = async (page: Page): Promise<void> => {
  await page.goto('/loaves')
  const link = page.getByRole('link', { name: /^Print our loaves/ })
  await expect(link).toBeVisible()
  await page.goto((await link.getAttribute('href')) ?? '')
  await expect(page.locator('[data-print-table] tbody tr')).toHaveCount(2)
  await expect(page.locator('[data-print-table]')).toContainText('Seigle')
}

// ---------------------------------------------------------------------------
// Export defaults, sub-menus and oversized rows (APP-PRINT-VIEW-020 to -025)
// ---------------------------------------------------------------------------

/** A shop window with no sign-in whose loaves leave `export` unset: every reader may take them out. */
const openShopNoExportKeyApp = {
  name: 'fournil-vitrine-sans-export',
  tables: [
    {
      id: 1,
      name: 'loaves',
      fields: [
        { id: 1, name: 'loaf', type: 'single-line-text', label: 'Loaf' },
        { id: 2, name: 'price', type: 'currency', currency: 'EUR', precision: 2, label: 'Price' },
      ],
      permissions: { read: 'all' },
      views: [{ id: 'all_loaves', name: 'Our loaves', fields: ['loaf', 'price'] }],
    },
  ],
  pages: [printPage('/loaves', 'Print our loaves', { table: 'loaves', view: 'all_loaves' })],
} as never

/** The bakery with a shared dropdown, holding a print row in its sub-menu, placed on a page. */
const sharedPrintMenuApp = () => {
  const app = bakeryWith({
    pages: [
      {
        name: 'shared-menu',
        path: '/shared-menu',
        meta: { lang: 'en-US', title: 'Shared menu', description: 'A shared menu placed here' },
        components: [{ $ref: 'bakery-more-menu' }],
      },
    ],
  }) as unknown as Record<string, unknown>
  return {
    ...app,
    components: [
      {
        name: 'bakery-more-menu',
        type: 'dropdown-menu',
        triggerLabel: 'More',
        menuItems: [
          {
            label: 'Export',
            children: [
              {
                label: 'Print orders',
                action: { action: 'openPrint', table: 'orders', view: 'open_orders' },
              },
            ],
          },
        ],
      },
    ],
  } as never
}

/** The largest document the byte bound admits, with room for the chrome and the set-up. */
const PRINT_DOCUMENT_CEILING = 8 * 1024 * 1024 + 256 * 1024

/** The bytes of the print document at `path`, read over the API (a browser drops a large body). */
const documentBytes = async (page: Page, path: string): Promise<number> => {
  const answered = await page.request.get(path)
  expect(answered.status()).toBe(200)
  return (await answered.body()).byteLength
}

/** APP-PRINT-VIEW-022: the bound counts escaped bytes, so markup-heavy answers stay within it. */
const expectEscapedBytesBound = async (page: Page, executeQuery: ExecuteQueryFn): Promise<void> => {
  // Twelve answers of 900 KB of `<"`, each about 4.5 MB once escaped for HTML.
  await executeQuery(
    `INSERT INTO responses (respondent, loaf, comment)
     SELECT 'Zoé ' || lpad(n::text, 2, '0'), 'Seigle', repeat('<"', 450000)
     FROM generate_series(1, 12) AS n`
  )
  const path = printPath('responses', { view: 'everyone', layout: 'records' })
  expect(await documentBytes(page, path)).toBeLessThanOrEqual(PRINT_DOCUMENT_CEILING)
  await page.goto(path)
  await expect(
    page.getByText(/^The first \d+ of 15 rows are printed\. Narrow the view to print the rest\.$/)
  ).toBeVisible()
  await executeQuery(`DELETE FROM responses WHERE respondent LIKE 'Zoé %'`)
}

/** APP-PRINT-VIEW-023: a row larger than the bound is printed with its cell cut, never an empty document. */
const expectOversizedRowCut = async (page: Page, executeQuery: ExecuteQueryFn): Promise<void> => {
  // An order due first, whose notes are about 10.5 MB of rich text.
  await executeQuery(
    `INSERT INTO orders (customer, total, due_on, status, notes) VALUES
     ('Grande Minoterie', 980, '2026-11-01', 'open', '<p>' || repeat('seigle ', 1500000) || '</p>')`
  )
  const path = printPath('orders', { view: 'open_orders' })
  expect(await documentBytes(page, path)).toBeLessThanOrEqual(PRINT_DOCUMENT_CEILING)
  await page.goto(path)
  const rows = page.locator('[data-print-table] tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('Grande Minoterie')
  await expect(rows.first()).toContainText('(the rest is not printed)')
  await expect(page.getByText('No rows to print.')).toHaveCount(0)
  await expect(page.getByText(/^The first 0 of/)).toHaveCount(0)
  await executeQuery(`DELETE FROM orders WHERE customer = 'Grande Minoterie'`)
}

/** Two views where one's name is the other's id, and a button naming that key, for APP-PRINT-VIEW-024. */
const CLASHING_VIEWS = [
  {
    id: 'drafts',
    name: 'archive',
    fields: ['customer'],
    permissions: { read: 'authenticated' },
  },
  {
    id: 'archive',
    name: 'Archive list',
    fields: ['customer', 'total'],
    permissions: { read: 'authenticated' },
  },
]
const ARCHIVE_PAGE = printPage('/archive', 'Print the archive', {
  table: 'orders',
  view: 'archive',
})

/** APP-PRINT-VIEW-024: the button and the route pick the same view for one key. */
const expectOneViewResolver = async (page: Page): Promise<void> => {
  await page.goto('/archive')
  const link = page.getByRole('link', { name: /^Print the archive/ })
  await expect(link).toBeVisible()
  const href = new URL((await link.getAttribute('href')) ?? '', page.url())
  // By id first, as the route reads it: the view whose id is `archive`.
  expect(href.searchParams.get('view')).toBe('archive')
  await page.goto(href.toString())
  await expect(page.getByRole('heading', { level: 1, name: 'Archive list' })).toBeVisible()
  expect(await headerTexts(page)).toEqual(['Customer', 'Total'])
}

/** APP-PRINT-VIEW-025: a tagged link opens, its tracking keys ignored and never written back. */
const expectTrackingKeysIgnored = async (page: Page): Promise<void> => {
  const tagged = printPath('orders', {
    view: 'open_orders',
    utm_source: 'newsletter-novembre',
    utm_medium: 'email',
    utm_campaign: 'tournee-hiver',
    fbclid: 'IwAR0fournil',
    gclid: 'Cj0fournil',
  })
  const answered = await page.request.get(tagged)
  expect(answered.status()).toBe(200)
  const html = await answered.text()
  for (const value of ['newsletter-novembre', 'tournee-hiver', 'IwAR0fournil', 'Cj0fournil']) {
    expect(html, value).not.toContain(value)
  }
  // A key outside the named list is still unknown.
  const unknownBody = await unknownViewBody(page)
  const untracked = await page.request.get(
    printPath('orders', { view: 'open_orders', utm_banner: 'winter' })
  )
  expect(untracked.status()).toBe(404)
  expect(await untracked.text()).toBe(unknownBody)
}

/** The bakery with every view, page and table the criteria above print, for the regression. */
const auditedBakery = () =>
  bakeryWith(
    {
      views: [ADMIN_REVIEW_VIEW, SUMMER_VIEW, ...CLASHING_VIEWS],
      tables: DELIVERY_TABLES,
      pages: [REVIEW_PAGE, SUMMER_PAGE, FRENCH_ORDERS_PAGE, ARCHIVE_PAGE],
    },
    { french: true }
  )

test.describe('US-PAGES-DATA-COMPONENTS-CSV-IMPORT-EXPORT-003: Print Workflow', () => {
  test(
    "APP-PRINT-VIEW-001: a print button is a link named after its text and the new-tab words, reached by keyboard, that opens the view's print document in a new tab",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the orders page with its print button, and Margaux, a manager who may take the orders out
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she tabs to the button and presses Enter
      // THEN: a named link opens the print document of the view in a new tab, with the button's set-up
      await expectPrintButtonOpensDocument(page)
    }
  )

  test(
    "APP-PRINT-VIEW-002: the table layout holds every row the view admits, in its order, under one header row of the fields' labels, the values read as a page reads them, under the title and the date of printing",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: two open orders and a delivered one, and Adèle, an admin who reads every field
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, ADMIN, 'admin')

      // WHEN: she opens the print document of the open orders
      // THEN: the two open orders print by due date, under the view's fields, formatted
      await expectTableLayoutHoldsTheView(page)
    }
  )

  test(
    'APP-PRINT-VIEW-003: in the table layout the header row repeats at the top of every printed page and no row is split across two pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: enough open orders for several pages, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: the print document is printed
      // THEN: its header row is a repeated table header and each row is kept whole, over more than one page
      await expectHeaderRepeatsAndRowsStayWhole(page, executeQuery)
    }
  )

  test(
    "APP-PRINT-VIEW-004: the page set-up changes the printed paper from the button's Letter portrait to A4 landscape, shows the choices, and an unknown value falls back to its default without being written into the document",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the open orders printed on the button's Letter paper in portrait, for Margaux
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she chooses A4 and landscape and applies, then an address carries a planted paper size
      // THEN: the pages are A4 landscape, the set-up shows her choices, and the planted value is nowhere
      await expectPageSetUpChangesThePaper(page)
    }
  )

  test(
    'APP-PRINT-VIEW-005: three form responses print in the records layout as their questions and answers, one per page when asked (three pages), one after another otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: three answers to the customer survey, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(RESPONSES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: every response is printed, one per page, then one after another
      // THEN: each prints its questions and answers, on three pages, then on one
      await expectEveryResponsePrinted(page)
    }
  )

  test(
    "APP-PRINT-VIEW-006: the Print button, pressed by keyboard, opens the browser's print dialog, and on paper the page set-up form and both buttons are left out",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the print document of the open orders, for Margaux
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she presses Print with the keyboard, then the document is printed
      // THEN: the print dialog is asked for once, and paper shows the rows without the set-up
      await expectPrintButtonAndScreenOnlySetUp(page)
    }
  )

  test(
    'APP-PRINT-VIEW-007: a reader whose role may not read the margin prints no margin column and none of its values, and the card number she sees masked prints as its mask',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: an open order with a margin only admins read and a card masked for every other role
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux, a manager, prints the open orders
      // THEN: no margin is in the document, and the card prints as its mask
      await expectRestrictedFieldsLeftOut(page)
    }
  )

  test(
    'APP-PRINT-VIEW-008: a reader outside the export audience and a reader who may not read the table get the same 404 as an unknown view, a signed-out visitor the same answer as the export download, and the print button is not drawn for the first',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the orders, and Margaux, a manager, for whom an unknown view answers 404
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      const fixtures = { createAuthenticatedUser, executeQuery, signIn }
      await signInAs(fixtures, MANAGER, 'manager')

      // WHEN: a driver, a courier and a visitor ask for the print document
      // THEN: the readers get the unknown view's 404 body, the visitor the download's answer, and the driver sees no print button
      await expectRefusalsAnswer404(page, fixtures)

      // CONTROL: Margaux herself is answered the document
      await signIn({ email: MANAGER.email, password: MANAGER.password })
      const admitted = await page.request.get(printPath('orders', { view: 'open_orders' }))
      expect(admitted.status()).toBe(200)
    }
  )

  test(
    'APP-PRINT-VIEW-009: a view of 2,001 rows prints its first 2,000 and says on screen and on paper that the first 2,000 of 2,001 rows are printed and the view must be narrowed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: 2,001 open orders, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she opens and prints the open orders
      // THEN: 2,000 rows are printed and the notice says so, on screen and on paper
      await expectPrintBoundedAndTold(page, executeQuery)
    }
  )

  test(
    'APP-PRINT-VIEW-010: in dark mode on a 375 px screen the document is dark text on white, has no sideways page scroll, and prints every column of the view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: Adèle, an admin who reads all six fields of the view, on a phone in dark mode
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, ADMIN, 'admin')

      // WHEN: she opens and prints the open orders
      // THEN: the paper is white with dark text, the screen does not scroll sideways, every column prints
      await expectLightPaperAndNarrowScreen(page)
    }
  )

  test(
    'APP-PRINT-VIEW-011: printed in French, a value written with markup prints as text, a rich-text script is gone, the words are French, and the answer allows only its own nonced style and script',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the bakery in English and French, an order named with markup and notes holding a script
      await startServerWithSchema(bakeryApp({ french: true }))
      await executeQuery(ORDERS_SEED)
      await executeQuery(MARKUP_ORDER)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, ADMIN, 'admin')

      // WHEN: she opens the print document in French
      // THEN: nothing written in a value runs, the words are French, the policy is strict
      await expectSafeFrenchDocument(page)
    }
  )

  test(
    "APP-PRINT-VIEW-012: a reader whom a view's own read grant leaves out is shown no print button for it, while a reader it admits has the button and the document",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a review of the orders only admins may read, printed from its own page
      await startServerWithSchema(bakeryWith({ views: [ADMIN_REVIEW_VIEW], pages: [REVIEW_PAGE] }))
      await executeQuery(ORDERS_SEED)
      const fixtures = { createAuthenticatedUser, executeQuery, signIn }
      await signInAs(fixtures, MANAGER, 'manager')

      // WHEN: Margaux, a manager the view leaves out, opens the page, then Adèle, an admin
      // THEN: Margaux sees no button and is refused the document; Adèle has both
      await expectButtonFollowsViewGrant(page, fixtures)
    }
  )

  test(
    "APP-PRINT-VIEW-013: the print button names its view by id, so a view named with accents and brackets prints that view, and a view value the address cannot name (too long, a control character, a list, markup, empty, repeated or an unknown key) answers the unknown view's 404",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a view of two columns of the open orders, named in French with brackets
      await startServerWithSchema(bakeryWith({ views: [SUMMER_VIEW], pages: [SUMMER_PAGE] }))
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux follows the button, then addresses the document with malformed views
      // THEN: the button prints the view's two columns and two rows; every malformed view answers 404
      await expectViewNamedOrRefused(page)
    }
  )

  test(
    'APP-PRINT-VIEW-014: a print button on a page drawn in French opens the document in French, and a locale or a regional variant of a declared language reads as that language',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the bakery in English and French, with a French page of the orders
      await startServerWithSchema(bakeryWith({ pages: [FRENCH_ORDERS_PAGE] }, { french: true }))
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux prints from the French page, then asks for fr-FR and fr-CA
      // THEN: the button carries the declared code, and every document is in French
      await expectDocumentInPageLanguage(page)
    }
  )

  test(
    "APP-PRINT-VIEW-015: a link to one record prints the linked record's name and a created-by field the person's name, never an id",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: deliveries, each linked to one customer and stamped with who created it
      await startServerWithSchema(bakeryWith({ tables: DELIVERY_TABLES }))
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux prints the deliveries
      // THEN: the customer and the creator print by name
      await expectLinksPrintNames(page, executeQuery)
    }
  )

  test(
    'APP-PRINT-VIEW-016: a title the address names but no print button of the app declares is written nowhere in the document, its set-up form included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the bakery, whose print buttons declare no title, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: an address names a title of its own
      // THEN: the view's name is the heading, and the title is nowhere, not even in a hidden input
      await expectUndeclaredTitleNowhere(page)
    }
  )

  test(
    "APP-PRINT-VIEW-017: a print row inside a dropdown menu's sub-menu or a menubar's menu, where it would be drawn as nothing, is refused when the config loads",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a dropdown menu whose sub-menu holds a print row, then a menubar whose File menu holds one
      // WHEN: the server starts
      // THEN: it refuses each config, naming openPrint
      await expectPrintRowsInMenusRefused(startServerWithSchema as never)
    }
  )

  test(
    'APP-PRINT-VIEW-018: rows whose drawn content would pass 8 MiB are left out, the document stays within 8 MiB, and the notice counts the rows printed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: 32 open orders, thirty of them carrying about 500 KB of notes, and Adèle, an admin
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, ADMIN, 'admin')

      // WHEN: she prints the open orders
      // THEN: fewer than 32 rows print, within 8 MiB, and the notice says how many
      await expectByteBoundAndTold(page, executeQuery)
    }
  )

  test(
    'APP-PRINT-VIEW-019: on an app with no sign-in, a visitor is shown the print button and answered the document, as the route answers her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a shop window with no sign-in, listing its loaves
      await startServerWithSchema(openShopApp)
      await executeQuery(LOAVES_SEED)

      // WHEN: a visitor opens the loaves page and follows the button
      // THEN: the button is there and the document holds both loaves
      await expectVisitorPrints(page)
    }
  )

  test(
    'APP-PRINT-VIEW-020: on an app with no sign-in, a table that leaves export unset draws the print button for a visitor, as the route answers her the document',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a shop window with no sign-in whose loaves are read by all and leave export unset
      await startServerWithSchema(openShopNoExportKeyApp)
      await executeQuery(LOAVES_SEED)

      // WHEN: a visitor opens the loaves page and follows the button
      // THEN: the button is drawn and the document holds both loaves
      await expectVisitorPrints(page)
    }
  )

  test(
    'APP-PRINT-VIEW-021: a print row in the sub-menu of a shared dropdown placed on a page with $ref is refused when the config loads, naming the print action',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a shared dropdown whose sub-menu holds a print row, placed on a page
      // WHEN: the server starts
      // THEN: it refuses the config, naming openPrint
      await expect(startServerWithSchema(sharedPrintMenuApp())).rejects.toThrow(/openPrint/)
    }
  )

  test(
    'APP-PRINT-VIEW-022: answers full of markup characters are counted once escaped, so the document stays within 8 MiB and the notice counts the rows printed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: three short answers and twelve of about 4.5 MB once escaped, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(RESPONSES_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she prints every response
      // THEN: the document stays within the bound and says how many rows are printed
      await expectEscapedBytesBound(page, executeQuery)
    }
  )

  test(
    'APP-PRINT-VIEW-023: a first row larger than the bound is printed with its cell cut and the words saying so, the rows after it still print, and the document never says none were printed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: an order due first whose notes are about 10.5 MB, two open orders after it, and Adèle, an admin
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, ADMIN, 'admin')

      // WHEN: she prints the open orders
      // THEN: three rows print, the big notes cut and marked, within the bound
      await expectOversizedRowCut(page, executeQuery)
    }
  )

  test(
    "APP-PRINT-VIEW-024: when one view's name is another view's id, the print button and the document pick the same view, the one whose id it is",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: a view named archive and another whose id is archive, and a button naming archive
      await startServerWithSchema(bakeryWith({ views: CLASHING_VIEWS, pages: [ARCHIVE_PAGE] }))
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: Margaux follows the button
      // THEN: its address names the view whose id is archive, and that view prints
      await expectOneViewResolver(page)
    }
  )

  test(
    'APP-PRINT-VIEW-025: a print link tagged by a mail client or a social site (utm_*, fbclid, gclid) still opens, the tags written nowhere, while any other unknown key answers 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      // GIVEN: the open orders, and Margaux, a manager
      await startServerWithSchema(bakeryApp())
      await executeQuery(ORDERS_SEED)
      await signInAs({ createAuthenticatedUser, executeQuery, signIn }, MANAGER, 'manager')

      // WHEN: she opens a print link carrying tracking keys, then one carrying another key
      // THEN: the first opens without echoing them; the second answers the unknown view's 404
      await expectTrackingKeysIgnored(page)
    }
  )

  test(
    'APP-PRINT-VIEW-REGRESSION: a reader prints a view as a table and as one response per page, with a page set-up, and a reader outside the export audience prints nothing',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signIn }) => {
      const fixtures = { createAuthenticatedUser, executeQuery, signIn }

      // GIVEN: one boot of the bakery, both languages declared, serving every step below
      // but the last ones, which boot two shop windows and three configs the server refuses
      await startServerWithSchema(auditedBakery())
      await executeQuery(ORDERS_SEED)
      await executeQuery(RESPONSES_SEED)
      await signInAs(fixtures, MANAGER, 'manager')

      await test.step('APP-PRINT-VIEW-001: the print button opens the document in a new tab', async () => {
        await expectPrintButtonOpensDocument(page)
      })

      await test.step('APP-PRINT-VIEW-003: the header row repeats and rows stay whole', async () => {
        await expectHeaderRepeatsAndRowsStayWhole(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-004: the page set-up changes the paper', async () => {
        await expectPageSetUpChangesThePaper(page)
      })

      await test.step('APP-PRINT-VIEW-005: every response printed, one per page', async () => {
        await expectEveryResponsePrinted(page)
      })

      await test.step('APP-PRINT-VIEW-006: the Print button and the screen-only set-up', async () => {
        await expectPrintButtonAndScreenOnlySetUp(page)
      })

      await test.step('APP-PRINT-VIEW-007: a field the manager may not read is left out', async () => {
        await expectRestrictedFieldsLeftOut(page)
      })

      await test.step('APP-PRINT-VIEW-009: past 2,000 rows the print is bounded and says so', async () => {
        await expectPrintBoundedAndTold(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-013: the button names its view by id; a malformed view is 404', async () => {
        await expectViewNamedOrRefused(page)
      })

      await test.step('APP-PRINT-VIEW-014: the document speaks the page language', async () => {
        await expectDocumentInPageLanguage(page)
      })

      await test.step('APP-PRINT-VIEW-015: links and people print names', async () => {
        await expectLinksPrintNames(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-016: an undeclared title is written nowhere', async () => {
        await expectUndeclaredTitleNowhere(page)
      })

      await test.step('APP-PRINT-VIEW-022: the byte bound counts escaped bytes', async () => {
        await expectEscapedBytesBound(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-024: the button and the document pick the same view', async () => {
        await expectOneViewResolver(page)
      })

      await test.step('APP-PRINT-VIEW-025: tracking keys are ignored, any other unknown key is 404', async () => {
        await expectTrackingKeysIgnored(page)
      })

      await test.step("APP-PRINT-VIEW-008: every refusal answers the unknown view's 404", async () => {
        await expectRefusalsAnswer404(page, fixtures)
      })

      // Margaux again, then Adèle, an admin, who reads every field for the steps below.
      await signIn({ email: MANAGER.email, password: MANAGER.password })

      await test.step("APP-PRINT-VIEW-012: the button follows the view's own grant", async () => {
        await expectButtonFollowsViewGrant(page, fixtures)
      })

      await test.step('APP-PRINT-VIEW-002: the table layout holds the view', async () => {
        await expectTableLayoutHoldsTheView(page)
      })

      await test.step('APP-PRINT-VIEW-010: light paper and no sideways scroll at 375 px', async () => {
        await expectLightPaperAndNarrowScreen(page)
      })

      await test.step('APP-PRINT-VIEW-018: the rows stop before 8 MiB and say so', async () => {
        await expectByteBoundAndTold(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-023: an oversized first row prints with its cell cut', async () => {
        await expectOversizedRowCut(page, executeQuery)
      })

      await test.step('APP-PRINT-VIEW-011: a safe document, in French', async () => {
        await executeQuery(MARKUP_ORDER)
        await expectSafeFrenchDocument(page)
      })

      await test.step('APP-PRINT-VIEW-019: a visitor of an app with no sign-in prints', async () => {
        await startServerWithSchema(openShopApp, { freshDatabase: true })
        await executeQuery(LOAVES_SEED)
        await expectVisitorPrints(page)
      })

      await test.step('APP-PRINT-VIEW-020: a table leaving export unset prints for a visitor', async () => {
        await startServerWithSchema(openShopNoExportKeyApp, { freshDatabase: true })
        await executeQuery(LOAVES_SEED)
        await expectVisitorPrints(page)
      })

      await test.step('APP-PRINT-VIEW-017: a print row in a sub-menu or a menubar is refused', async () => {
        await expectPrintRowsInMenusRefused(startServerWithSchema as never)
      })

      await test.step('APP-PRINT-VIEW-021: a print row in a shared sub-menu is refused', async () => {
        await expect(startServerWithSchema(sharedPrintMenuApp())).rejects.toThrow(/openPrint/)
      })
    }
  )
})
