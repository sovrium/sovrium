/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for every read of a table agreeing with its list
 *
 * User story: docs/user-stories/as-developer/records-api/crud-operations.md
 *   (US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT)
 *
 * The list API is the reference read: it lists a reader the rows a grant
 * admits on a scope table, and answers a table she may read no field of as a
 * table that does not exist. A list drawn on the server inside a page, and the
 * list and aggregate routes whatever query they are sent, answer her the same.
 */

/**
 * A workshop's quotes, listed in `auth.scopeTables`: the viewer role reads no
 * field of a quote by the built-in defaults, so a viewer reads only the quotes
 * a grant admits, under the role the grant gives him. The quote board lists
 * the quotes one per page, each drawn by its number and its reference.
 */
const quoteBoardApp = {
  name: 'atelier-nord-quote-board',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
  ],
  pages: [
    {
      name: 'quote-board',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes', description: 'The workshop quotes' },
      components: [
        {
          type: 'list' as const,
          dataSource: { table: 'quotes', pagination: { pageSize: 1 } },
          children: [{ type: 'text' as const, content: 'Quote no. $record.id: $record.reference' }],
        },
      ],
    },
    {
      name: 'quote-sheet',
      path: '/quotes/:id',
      meta: { lang: 'en-US', title: 'Quote', description: 'One workshop quote' },
      dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Quote $record.reference' },
      ],
    },
    {
      name: 'quote-file',
      path: '/quote-files/:id',
      meta: { lang: 'en-US', title: 'Quote file', description: 'One workshop quote file' },
      collection: { table: 'quotes', slugField: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Quote $record.reference' },
      ],
    },
    {
      name: 'quote-grid',
      path: '/quote-grid',
      meta: { lang: 'en-US', title: 'Quote grid', description: 'The workshop quotes, as a grid' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'quotes' },
          columns: [{ field: 'reference' }, { field: 'amount' }],
        },
      ],
    },
  ],
} as const

/**
 * The workshop's incident log: a reporter's name that is write-only — written,
 * then read by nobody — and the day the report came in, a date the built-in
 * defaults keep from a viewer. No field rule, no scope: a viewer reads no
 * field of a report. The page lists the reports one per page, by number.
 */
const incidentLogApp = {
  name: 'atelier-nord-incident-log',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'incident_reports',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, writeOnly: true },
        { id: 2, name: 'received_on', type: 'date' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  pages: [
    {
      name: 'incident-log',
      path: '/incidents',
      meta: { lang: 'en-US', title: 'Incidents', description: 'The workshop incident reports' },
      components: [
        {
          type: 'list' as const,
          dataSource: { table: 'incident_reports', pagination: { pageSize: 1 } },
          children: [{ type: 'text' as const, content: 'Incident report no. $record.id' }],
        },
      ],
    },
    {
      name: 'incident-report',
      path: '/incidents/:id',
      meta: { lang: 'en-US', title: 'Incident', description: 'One workshop incident report' },
      dataSource: { table: 'incident_reports', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'text' as const,
          element: 'h1' as const,
          content: 'Incident report no. $record.id',
        },
      ],
    },
  ],
} as const

/**
 * The workshop's suppliers, a table every role may open whose every field only
 * admins and members read, beside a payroll only admins may open: for a
 * viewer, both are tables that do not exist.
 */
const refusedTablesApp = {
  name: 'atelier-nord-refused-tables',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'iban', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'name', read: ['admin', 'member'] },
          { field: 'iban', read: ['admin', 'member'] },
        ],
      },
    },
    {
      id: 2,
      name: 'payroll',
      fields: [{ id: 1, name: 'employee', type: 'single-line-text' as const, required: true }],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
  ],
  pages: [
    {
      name: 'supplier-sheet',
      path: '/suppliers/:id',
      meta: { lang: 'en-US', title: 'Supplier', description: 'One workshop supplier' },
      dataSource: { table: 'suppliers', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Supplier no. $record.id' },
      ],
    },
    {
      name: 'supplier-grid',
      path: '/supplier-grid',
      meta: { lang: 'en-US', title: 'Suppliers', description: 'The workshop suppliers, as a grid' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'suppliers' },
          columns: [{ field: 'name' }, { field: 'iban' }],
        },
      ],
    },
    {
      name: 'payroll-grid',
      path: '/payroll-grid',
      meta: { lang: 'en-US', title: 'Payroll', description: 'The workshop payroll, as a grid' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'payroll' },
          columns: [{ field: 'employee' }],
        },
      ],
    },
  ],
} as const

/** Lucas Roux, who holds the app's viewer role. */
const LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/** The admin who keeps the workshop's records. */
const CAMILLE = {
  email: 'camille@atelier-nord.example',
  password: 'CamilleNord1234!',
  name: 'Camille Laurent',
} as const

/**
 * The three quotes, created by the signed-in admin, with Lucas granted
 * DV-2026-0142 alone, for invoicing.
 */
const seedQuotesGrantedTo = async (request: APIRequestContext, lucasId: string): Promise<void> => {
  const ids: string[] = []
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: lucasId,
        table_slug: 'quotes',
        record_ids: [ids[0]],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
}

/** The two incident reports, created by the signed-in admin. */
const seedIncidentReports = async (request: APIRequestContext): Promise<void> => {
  for (const [name, receivedOn] of [
    ['Nadia Benali', '2026-10-14'],
    ['Karim Haddad', '2026-10-16'],
  ] as const) {
    const created = await request.post('/api/tables/incident_reports/records', {
      data: { fields: { name, received_on: receivedOn } },
    })
    expect(created.status(), await created.text()).toBe(201)
  }
}

/** Each quote's id, by its reference, as the signed-in admin lists them. */
const quoteIdsByReference = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, string>>> => {
  const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
    records: { id: string | number; fields: { reference: string } }[]
  }
  return Object.fromEntries(
    listed.records.map((quote) => [quote.fields.reference, String(quote.id)])
  )
}

/**
 * One supplier and one payroll line, created by the signed-in admin; the
 * supplier's id.
 */
const seedSupplierAndPayroll = async (request: APIRequestContext): Promise<string> => {
  const supplier = await request.post('/api/tables/suppliers/records', {
    data: { fields: { name: 'Fonderie Rhône', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
  })
  expect(supplier.status(), await supplier.text()).toBe(201)
  const payroll = await request.post('/api/tables/payroll/records', {
    data: { fields: { employee: 'Inès Martin' } },
  })
  expect(payroll.status(), await payroll.text()).toBe(201)
  return String(((await supplier.json()) as { readonly id: string | number }).id)
}

/**
 * A page's list drawn from `children`: its own rows (the pager's items are
 * list items too, so the rows are read inside the list's region alone), its
 * pager (a `nav` named « Pagination », drawn only when there is a second
 * page), the page links it numbers and the one marked as the page shown.
 */
const listOf = (page: Page) => {
  const pager = page.getByRole('navigation', { name: 'Pagination' })
  return {
    region: page.locator('[data-list-window]'),
    rows: page.locator('[data-list-window] > ul').first().getByRole('listitem'),
    pager,
    pages: pager.getByRole('link', { name: /^\d+$/ }),
    current: pager.locator('[aria-current="page"]'),
  }
}

/** The list pages through `count` records one per page, and shows the first. */
const expectPagedThrough = async (list: ReturnType<typeof listOf>, count: number) => {
  await expect(list.rows).toHaveCount(1)
  await expect(list.pages).toHaveCount(count)
  await expect(list.current).toHaveText('1')
  await expect(list.pager.getByRole('link', { name: 'Next' })).toBeVisible()
}

/** The list holds one page: its region is drawn on page 1, with no pager at all. */
const expectSinglePage = async (list: ReturnType<typeof listOf>) => {
  await expect(list.region).toHaveAttribute('data-list-window-page', '1')
  await expect(list.pager).toHaveCount(0)
}

/** The reads of one table each refusal is compared on, a malformed query included. */
const READS = [
  '/records',
  '/records?order=sideways',
  '/records?format=pretty',
  '/aggregate',
  '/aggregate?interval=fortnight',
] as const

/**
 * A workshop's projects and tasks, both open to every member: no scope table,
 * so each table numbers its records from 1.
 */
const projectBoardApp = {
  name: 'atelier-nord-project-board',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: (['projects', 'tasks'] as const).map((name, index) => ({
    id: index + 1,
    name,
    fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
    permissions: {
      read: ['admin', 'member'],
      create: ['admin', 'member'],
      update: ['admin', 'member'],
      delete: ['admin'],
    },
  })),
}

/** The `[table, record id]` pairs a per-user list names, sorted. */
const listedTableEntries = async (
  request: APIRequestContext,
  list: string
): Promise<(string | null)[][]> => {
  const listed = await request.get(list)
  expect(listed.status(), list).toBe(200)
  return ((await listed.json()) as { tableId: string | null; entityId: string }[])
    .map((entry) => [entry.tableId, entry.entityId])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
}

test.describe('US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT: Every read of a table agrees with the list', () => {
  test(
    'API-TABLES-RECORDS-GET-048: on a scope table, a server-drawn list agrees with the list API — it draws the rows a grant admits, with the fields the grant reads, and its pager counts those rows alone',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes on the quote board, and Lucas, an app viewer
      // granted DV-2026-0142 alone
      await startServerWithSchema(quoteBoardApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedQuotesGrantedTo(request, lucas.user.id)
      const board = listOf(page)

      // CONTROL: the admin's board pages through the three quotes, one per page
      await page.goto('/quotes')
      await expectPagedThrough(board, 3)

      // WHEN: Lucas lists the quotes, then opens the board
      await signIn(LUCAS)
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { fields: { reference?: unknown } }[]
      }
      await page.goto('/quotes')

      // CONTROL: the list API answers him the one quote his grant admits
      expect(listed.records.map((record) => record.fields.reference)).toEqual(['DV-2026-0142'])

      // THEN: the board draws that quote, by the reference his grant reads ...
      await expect(board.rows).toHaveCount(1)
      await expect(board.rows).toHaveText(/: DV-2026-0142$/)
      // ... and offers no second page, as there is no second quote he may read:
      // one page, and no pager
      await expectSinglePage(board)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-049: a server-drawn list of a table its reader may read no field of draws no row and counts none, as the list API answers it as a table that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the incident log of two reports, and Lucas, an app viewer
      await startServerWithSchema(incidentLogApp)
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedIncidentReports(request)
      const log = listOf(page)

      // CONTROL: the admin's log pages through the two reports, one per page
      await page.goto('/incidents')
      await expectPagedThrough(log, 2)

      // WHEN: Lucas lists the reports, then opens the log
      await signIn(LUCAS)
      const listed = await request.get('/api/tables/incident_reports/records')
      await page.goto('/incidents')

      // CONTROL: the list API answers him as for a table that does not exist
      expect(listed.status()).toBe(404)

      // THEN: the log draws no report ...
      await expect(page.getByRole('main')).toBeVisible()
      await expect(log.rows).toHaveCount(0)
      // ... and its pager counts none either: no pager is drawn
      await expect(log.pager).toHaveCount(0)
      await expect(log.pages).toHaveCount(0)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-050: a table its reader may not read answers its list and its aggregate exactly as a table that does not exist, whatever the query asks — a malformed query included',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedViewer }) => {
      // GIVEN: the suppliers, whose every field is ruled to admins and members,
      // the payroll, which only admins read, and Lucas, an app viewer
      await startServerWithSchema(refusedTablesApp)
      await createAuthenticatedViewer(LUCAS)

      for (const read of READS) {
        // WHEN: Lucas reads each refused table, and a table that does not exist
        const unknown = await request.get(`/api/tables/warehouses${read}`)
        const suppliers = await request.get(`/api/tables/suppliers${read}`)
        const payroll = await request.get(`/api/tables/payroll${read}`)

        // THEN: every answer is the unknown table's 404, body for body
        expect(unknown.status(), read).toBe(404)
        const body = await unknown.text()
        expect(suppliers.status(), read).toBe(404)
        expect(await suppliers.text(), read).toBe(body)
        expect(payroll.status(), read).toBe(404)
        expect(await payroll.text(), read).toBe(body)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-051: on a scope table, a record page shows a record only when the list admits it, with the fields the grant reads, and answers a record the list does not admit exactly as a missing one',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: three quotes, each with a quote sheet (a page bound to the quote
      // its route names) and a quote file (a collection page), and Lucas, an
      // app viewer granted DV-2026-0142 alone
      await startServerWithSchema(quoteBoardApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedQuotesGrantedTo(request, lucas.user.id)
      const ids = await quoteIdsByReference(request)
      const granted = ids['DV-2026-0142']
      const kept = ids['DV-2026-0072']

      // CONTROL: the admin's sheet and file of DV-2026-0072 both show the quote
      for (const path of [`/quotes/${kept}`, `/quote-files/${kept}`]) {
        expect((await page.goto(path))?.status(), path).toBe(200)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quote DV-2026-0072')
      }

      // WHEN: Lucas reads both quotes from the records API
      await signIn(LUCAS)
      const grantedRead = await request.get(`/api/tables/quotes/records/${granted}`)
      const keptRead = await request.get(`/api/tables/quotes/records/${kept}`)

      // CONTROL: the API reads him the granted quote by its reference, and
      // answers the other as a record that does not exist
      expect(grantedRead.status()).toBe(200)
      expect(
        ((await grantedRead.json()) as { fields: { reference?: unknown } }).fields.reference
      ).toBe('DV-2026-0142')
      expect(keptRead.status()).toBe(404)

      for (const base of ['/quotes', '/quote-files']) {
        // WHEN: he opens the sheet, then the file, of each quote, and of a
        // quote that does not exist
        const missing = await page.goto(`${base}/999999`)
        expect(missing?.status(), base).toBe(404)
        const missingText = await page.getByRole('main').innerText()
        const grantedPage = await page.goto(`${base}/${granted}`)

        // THEN: the granted quote is shown by the reference his grant reads ...
        expect(grantedPage?.status(), base).toBe(200)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quote DV-2026-0142')

        // ... and the quote the list does not admit answers as the missing one
        const keptPage = await page.goto(`${base}/${kept}`)
        expect(keptPage?.status(), base).toBe(404)
        await expect(page.getByRole('main'), base).toHaveText(missingText, { useInnerText: true })
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-052: a record page of a table whose field rules leave its reader no field answers every record exactly as a missing one, as the records API does',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a supplier, whose name and IBAN only admins and members read,
      // and Lucas, an app viewer
      await startServerWithSchema(refusedTablesApp)
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const supplier = await seedSupplierAndPayroll(request)

      // CONTROL: the admin's supplier sheet shows the supplier
      expect((await page.goto(`/suppliers/${supplier}`))?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Supplier no. ${supplier}`)

      // WHEN: Lucas reads the supplier from the records API, then opens its
      // sheet and the sheet of a supplier that does not exist
      await signIn(LUCAS)
      const read = await request.get(`/api/tables/suppliers/records/${supplier}`)
      const missing = await page.goto('/suppliers/999999')
      const missingText = await page.getByRole('main').innerText()
      const sheet = await page.goto(`/suppliers/${supplier}`)

      // CONTROL: the API answers him as for a record that does not exist
      expect(read.status()).toBe(404)
      expect(missing?.status()).toBe(404)

      // THEN: the sheet answers as the missing supplier's, and names no supplier
      expect(sheet?.status()).toBe(404)
      await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      await expect(page.getByRole('heading', { name: `Supplier no. ${supplier}` })).toHaveCount(0)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-053: a record page of a table whose only field its reader could read is write-only answers every record exactly as a missing one, as the records API does',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: the incident log of two reports — the reporter's name is
      // write-only, the day received is kept from a viewer — and Lucas, an
      // app viewer
      await startServerWithSchema(incidentLogApp)
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedIncidentReports(request)
      const listed = (await (await request.get('/api/tables/incident_reports/records')).json()) as {
        records: { id: string | number }[]
      }
      const report = String(listed.records[0]?.id)

      // CONTROL: the admin's report page shows the report
      expect((await page.goto(`/incidents/${report}`))?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        `Incident report no. ${report}`
      )

      // WHEN: Lucas reads the report from the records API, then opens its page
      // and the page of a report that does not exist
      await signIn(LUCAS)
      const read = await request.get(`/api/tables/incident_reports/records/${report}`)
      const missing = await page.goto('/incidents/999999')
      const missingText = await page.getByRole('main').innerText()
      const opened = await page.goto(`/incidents/${report}`)

      // CONTROL: the API answers him as for a record that does not exist
      expect(read.status()).toBe(404)
      expect(missing?.status()).toBe(404)

      // THEN: the page answers as the missing report's, and names no report
      expect(opened?.status()).toBe(404)
      await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      await expect(
        page.getByRole('heading', { name: `Incident report no. ${report}` })
      ).toHaveCount(0)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-054: a grid over a table its reader may read no field of is drawn exactly as a grid over a table she may not read — no grid, no permission it marks — and the table permissions and views routes answer it as a table that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
    }) => {
      // GIVEN: a supplier grid and a payroll grid, the suppliers' every field
      // ruled to admins and members, the payroll read by admins alone, and
      // Lucas, an app viewer
      await startServerWithSchema(refusedTablesApp)
      await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedSupplierAndPayroll(request)
      const grid = page.locator('[data-island="table"]')

      // CONTROL: the admin's supplier grid is a live grid listing the supplier
      await page.goto('/supplier-grid')
      await expect(grid).toHaveCount(1)
      await expect(page.getByRole('cell', { name: 'Fonderie Rhône' })).toBeVisible()

      // WHEN: Lucas opens the payroll grid, then the supplier grid
      await signIn(LUCAS)
      await page.goto('/payroll-grid')
      const payrollMain = await page.getByRole('main').innerHTML()
      const supplierHtml = await (await request.get('/supplier-grid')).text()
      await page.goto('/supplier-grid')

      // CONTROL: the payroll grid, a table he may not read, is drawn as no grid
      expect(payrollMain).not.toContain('data-island="table"')
      expect((await request.get('/api/tables/suppliers/records')).status()).toBe(404)

      // THEN: the supplier grid is drawn as no grid either, and the page marks
      // the suppliers table neither readable nor anything else
      await expect(page.getByRole('main')).toBeVisible()
      await expect(grid).toHaveCount(0)
      expect(supplierHtml).not.toContain('tablePermissions')

      for (const route of ['/permissions', '/views']) {
        // WHEN: he asks the table API for the suppliers', the payroll's and
        // an unknown table's permissions and views
        const unknown = await request.get(`/api/tables/warehouses${route}`)
        const payroll = await request.get(`/api/tables/payroll${route}`)
        const suppliers = await request.get(`/api/tables/suppliers${route}`)

        // THEN: the suppliers answer as the unknown table does, body for body
        expect(unknown.status(), route).toBe(404)
        const body = await unknown.text()
        expect(payroll.status(), route).toBe(404)
        expect(suppliers.status(), route).toBe(404)
        expect(await suppliers.text(), route).toBe(body)
      }
    }
  )

  // ============================================================================
  // @regression test - one workflow covering every @spec above
  // ============================================================================

  test(
    'API-TABLES-RECORDS-READ-AGREEMENT-REGRESSION: a reader is answered by every read of a table what its list answers her',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
    }) => {
      const quoteIds =
        await test.step('API-TABLES-RECORDS-GET-048: a server-drawn list on a scope table draws the granted rows and counts them alone', async () => {
          await startServerWithSchema(quoteBoardApp)
          const lucas = await createAuthenticatedViewer(LUCAS)
          await createAuthenticatedAdmin(CAMILLE)
          await seedQuotesGrantedTo(request, lucas.user.id)
          const ids = await quoteIdsByReference(request)
          const board = listOf(page)
          await page.goto('/quotes')
          await expectPagedThrough(board, 3)

          await signIn(LUCAS)
          await page.goto('/quotes')
          await expect(board.rows).toHaveCount(1)
          await expect(board.rows).toHaveText(/: DV-2026-0142$/)
          await expectSinglePage(board)
          return ids
        })

      await test.step('API-TABLES-RECORDS-GET-051: a record page shows the granted quote by its reference, and answers a quote the list does not admit as a missing one', async () => {
        const granted = quoteIds['DV-2026-0142']
        const kept = quoteIds['DV-2026-0072']
        for (const base of ['/quotes', '/quote-files']) {
          expect((await page.goto(`${base}/999999`))?.status(), base).toBe(404)
          const missingText = await page.getByRole('main').innerText()
          expect((await page.goto(`${base}/${granted}`))?.status(), base).toBe(200)
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quote DV-2026-0142')
          expect((await page.goto(`${base}/${kept}`))?.status(), base).toBe(404)
          await expect(page.getByRole('main'), base).toHaveText(missingText, { useInnerText: true })
        }
      })

      const report =
        await test.step('API-TABLES-RECORDS-GET-049: a server-drawn list of a table with no readable field draws and counts nothing', async () => {
          // A different app: the incident log, booted on its own database
          await startServerWithSchema(incidentLogApp, { freshDatabase: true })
          await createAuthenticatedViewer(LUCAS)
          await createAuthenticatedAdmin(CAMILLE)
          await seedIncidentReports(request)
          const listed = (await (
            await request.get('/api/tables/incident_reports/records')
          ).json()) as {
            records: { id: string | number }[]
          }
          const log = listOf(page)

          await signIn(LUCAS)
          expect((await request.get('/api/tables/incident_reports/records')).status()).toBe(404)
          await page.goto('/incidents')
          await expect(page.getByRole('main')).toBeVisible()
          await expect(log.rows).toHaveCount(0)
          await expect(log.pager).toHaveCount(0)
          await expect(log.pages).toHaveCount(0)
          return String(listed.records[0]?.id)
        })

      await test.step('API-TABLES-RECORDS-GET-053: a record page of a table whose one readable field is write-only answers as a missing one', async () => {
        expect((await request.get(`/api/tables/incident_reports/records/${report}`)).status()).toBe(
          404
        )
        expect((await page.goto('/incidents/999999'))?.status()).toBe(404)
        const missingText = await page.getByRole('main').innerText()
        expect((await page.goto(`/incidents/${report}`))?.status()).toBe(404)
        await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      })

      await test.step('API-TABLES-RECORDS-GET-050: a refused table answers as an unknown one whatever the query', async () => {
        // A different app: the refused tables, booted on their own database
        await startServerWithSchema(refusedTablesApp, { freshDatabase: true })
        await createAuthenticatedViewer(LUCAS)
        for (const read of READS) {
          const unknown = await request.get(`/api/tables/warehouses${read}`)
          const body = await unknown.text()
          for (const table of ['suppliers', 'payroll']) {
            const refused = await request.get(`/api/tables/${table}${read}`)
            expect(refused.status(), `${table}${read}`).toBe(404)
            expect(await refused.text(), `${table}${read}`).toBe(body)
          }
        }
      })

      await test.step('API-TABLES-RECORDS-GET-052: a record page of a table whose field rules leave its reader no field answers as a missing one', async () => {
        await createAuthenticatedAdmin(CAMILLE)
        const id = await seedSupplierAndPayroll(request)
        await signIn(LUCAS)
        expect((await request.get(`/api/tables/suppliers/records/${id}`)).status()).toBe(404)
        expect((await page.goto('/suppliers/999999'))?.status()).toBe(404)
        const missingText = await page.getByRole('main').innerText()
        expect((await page.goto(`/suppliers/${id}`))?.status()).toBe(404)
        await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      })

      await test.step('API-TABLES-RECORDS-GET-054: a grid over a table with no readable field is no grid, and its permissions and views answer as an unknown table', async () => {
        await page.goto('/payroll-grid')
        expect(await page.getByRole('main').innerHTML()).not.toContain('data-island="table"')
        expect(await (await request.get('/supplier-grid')).text()).not.toContain('tablePermissions')
        await page.goto('/supplier-grid')
        await expect(page.getByRole('main')).toBeVisible()
        await expect(page.locator('[data-island="table"]')).toHaveCount(0)
        await expect(page.getByRole('cell', { name: 'Fonderie Rhône' })).toHaveCount(0)
        for (const route of ['/permissions', '/views']) {
          const unknown = await request.get(`/api/tables/warehouses${route}`)
          const body = await unknown.text()
          expect((await request.get(`/api/tables/payroll${route}`)).status(), route).toBe(404)
          const suppliers = await request.get(`/api/tables/suppliers${route}`)
          expect(suppliers.status(), route).toBe(404)
          expect(await suppliers.text(), route).toBe(body)
        }
      })

      await test.step('API-TABLES-RECORDS-GET-055: a table computed only from a table its reader may not read answers as a table that does not exist, and each record as a missing one', async () => {
        // A different app: the team costs, booted on their own database
        await startServerWithSchema(teamCostsApp, { freshDatabase: true })
        await createAuthenticatedMember(HUGO)
        await createAuthenticatedAdmin(CAMILLE)
        const team = await seedJoineryTeamCost(executeQuery)
        await signIn(HUGO)
        for (const read of TABLE_READS) {
          const unknown = await request.get(`/api/tables/warehouses${read}`)
          const costs = await request.get(`/api/tables/team_costs${read}`)
          expect(costs.status(), read).toBe(404)
          expect(await costs.text(), read).toBe(await unknown.text())
        }
        const missing = await request.get('/api/tables/team_costs/records/999999')
        const record = await request.get(`/api/tables/team_costs/records/${team}`)
        expect(record.status()).toBe(missing.status())
        expect(await record.text()).toBe(await missing.text())
        expect((await page.goto('/team-costs/999999'))?.status()).toBe(404)
        const missingText = await page.getByRole('main').innerText()
        expect((await page.goto(`/team-costs/${team}`))?.status()).toBe(404)
        await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      })

      const granted =
        await test.step('API-TABLES-RECORDS-READ-AGREEMENT-REGRESSION-2: Lefèvre and his three quotes, Hugo granted one of them and Nora none', async () => {
          // A different app: the counted quotes, booted on their own database
          await startServerWithSchema(countedQuotesApp, { freshDatabase: true })
          const hugo = await createAuthenticatedMember(HUGO)
          await createAuthenticatedMember(NORA)
          await createAuthenticatedAdmin(CAMILLE)
          const quote = await seedLefevreQuotes(request, hugo.user.id)
          const [asAdmin] = await readLefevre(request)
          expect(Number(asAdmin?.fields['quote_count'])).toBe(3)
          expect(await clientsCountingThreeQuotes(request)).toEqual(['Lefèvre, Julien'])
          return quote
        })

      await test.step('API-TABLES-RECORDS-GET-056: a count over a link counts only the linked rows its reader may list, on the record and on the list', async () => {
        await signIn(HUGO)
        for (const client of await readLefevre(request)) {
          expect((client.fields['quotes'] as readonly unknown[]).map(String)).toEqual([granted])
          expect(Number(client.fields['quote_count'])).toBe(1)
        }
        // A filter on the count never counts the quotes he may not list either.
        expect(await clientsCountingThreeQuotes(request)).toEqual([])
      })

      await test.step('API-TABLES-RECORDS-GET-057: a count over a link into a table whose list admits its reader no row is withheld from her', async () => {
        await signIn(NORA)
        expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
        for (const client of await readLefevre(request)) {
          expect(client.fields['name']).toBe('Lefèvre, Julien')
          expect(client.fields).not.toHaveProperty('quote_count')
        }
        // Her export leaves its column out too, even when she names it.
        const exported = await request.get('/api/tables/clients/export?fields=name,quote_count')
        expect(exported.status()).toBe(200)
        expect((await exported.text()).split('\n')[0]).toBe('name')
      })

      const desk =
        await test.step('API-TABLES-RECORDS-GET-063: restoring a removed quote her list does not admit answers as restoring a missing one, alone and in a batch', async () => {
          // A different app: the quote desk, booted on its own database
          await startServerWithSchema(quoteDeskApp, { freshDatabase: true })
          const hugo = await createAuthenticatedMember(HUGO)
          await createAuthenticatedAdmin(CAMILLE)
          const ids = await seedQuoteDesk(request, hugo.user.id)
          const granted = ids['DV-2026-0142']!
          const unlisted = ids['DV-2026-0072']!
          for (const id of [granted, unlisted]) {
            expect((await request.delete(`/api/tables/quotes/records/${id}`)).status()).toBe(204)
          }
          await signIn(HUGO)
          const restore = async (id: string) =>
            answerOf(await request.post(`/api/tables/quotes/records/${id}/restore`, { data: {} }))
          // The batch echoes the id it was sent; the echo is the caller's own input.
          const restoreBatch = async (id: string) =>
            echoMasked(
              id,
              await answerOf(
                await request.post('/api/tables/quotes/records/batch/restore', {
                  data: { ids: [id] },
                })
              )
            )
          expect(await restore(unlisted)).toEqual(await restore(twinOf(unlisted)))
          expect(await restoreBatch(unlisted)).toEqual(await restoreBatch(twinOf(unlisted)))
          expect((await restore(granted)).status).toBe(200)
          await signIn(CAMILLE)
          const trash = (await (await request.get('/api/tables/quotes/trash')).json()) as {
            records: { id: string | number }[]
          }
          expect(trash.records.map((record) => String(record.id))).toEqual([unlisted])
          return { ids, hugoId: hugo.user.id }
        })

      const noraId =
        await test.step('API-TABLES-RECORDS-GET-061: the list of tables leaves out the quotes for a reader they admit no row, and their definitions answer her as an unknown table', async () => {
          const nora = await createAuthenticatedMember(NORA)
          const tableNames = async () =>
            ((await (await request.get('/api/tables')).json()) as { name: string }[])
              .map((table) => table.name)
              .sort()
          await signIn(HUGO)
          expect(await tableNames()).toEqual(['clients', 'quotes'])
          expect((await request.get('/api/tables/quotes')).status()).toBe(200)
          expect((await request.get('/api/tables/quotes/views/large_quotes')).status()).toBe(200)
          await signIn(NORA)
          expect(await tableNames()).toEqual(['clients'])
          for (const read of ['', '/views/large_quotes']) {
            const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
            expect(unknown.status, read).toBe(404)
            expect(await answerOf(await request.get(`/api/tables/quotes${read}`)), read).toEqual(
              unknown
            )
          }
          return nora.user.id
        })

      await test.step('API-TABLES-RECORDS-GET-059: favorites and recent items list back only the quotes the reader’s list admits', async () => {
        const granted = desk.ids['DV-2026-0142']!
        const removed = desk.ids['DV-2026-0081']!
        const unlisted = desk.ids['DV-2026-0072']!
        await signIn(HUGO)
        for (const list of ENTITY_LISTS) {
          const keep = async (entityId: string) =>
            answerOf(
              await request.post(list, {
                data: { entityType: 'record', entityId, tableName: 'quotes' },
              })
            )
          expect((await keep(granted)).status, list).toBe(201)
          expect((await keep(removed)).status, list).toBe(201)
          expect(await keep(unlisted), list).toEqual(await keep(twinOf(unlisted)))
        }
        await signIn(CAMILLE)
        expect((await request.delete(`/api/tables/quotes/records/${removed}`)).status()).toBe(204)
        await signIn(HUGO)
        for (const list of ENTITY_LISTS) {
          expect(await listedEntityIds(request, list), list).toEqual([granted])
        }
      })

      await test.step('API-TABLES-RECORDS-GET-060: an entry naming an undeclared table, or a table admitting its reader no row, is refused as an unknown table and never listed back', async () => {
        const granted = desk.ids['DV-2026-0142']!
        await signIn(CAMILLE)
        const clients = (await (await request.get('/api/tables/clients/records')).json()) as {
          records: { id: string | number }[]
        }
        const client = String(clients.records[0]?.id)
        await executeQuery([
          'CREATE TABLE payroll_archive (id integer PRIMARY KEY, employee text)',
          "INSERT INTO payroll_archive (id, employee) VALUES (7, 'Inès Martin')",
        ])
        const keep = (list: string, tableName: string, entityId = '7') =>
          request.post(list, { data: { entityType: 'record', entityId, tableName } })
        for (const list of ENTITY_LISTS) {
          await signIn(HUGO)
          const unknown = await answerOf(await keep(list, 'warehouses'))
          expect(unknown.status, list).toBe(404)
          expect((await keep(list, 'clients', client)).status(), list).toBe(201)
          for (const tableName of ['payroll_archive', 'user', 'session', 'system.user_access']) {
            expect(await answerOf(await keep(list, tableName)), `${list} ${tableName}`).toEqual(
              unknown
            )
          }
          await signIn(NORA)
          expect(await answerOf(await keep(list, 'quotes', granted)), list).toEqual(unknown)
        }
        for (const store of ['system.user_favorites', 'system.user_recent_items']) {
          await executeQuery(
            `INSERT INTO ${store} (id, user_id, entity_type, entity_id, table_id) VALUES
             ('${store}-archive', '${desk.hugoId}', 'record', '7', 'payroll_archive'),
             ('${store}-quote', '${noraId}', 'record', '${granted}', 'quotes')`
          )
        }
        for (const list of ENTITY_LISTS) {
          expect(await listedEntityIds(request, list), list).toEqual([])
        }
        await signIn(HUGO)
        for (const list of ENTITY_LISTS) {
          expect((await listedEntityIds(request, list)).sort(), list).toEqual(
            [client, granted].sort()
          )
        }
      })

      await test.step('API-TABLES-RECORDS-GET-058: the trash lists a reader the removed quotes her list admits, and answers one it admits no row as an unknown table', async () => {
        // The same desk with a row rule, booted on its own database
        await startServerWithSchema(assignedQuoteDeskApp, { freshDatabase: true })
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedMember(NORA)
        await createAuthenticatedAdmin(CAMILLE)
        const ids = await seedQuoteDesk(request, hugo.user.id)
        for (const id of Object.values(ids)) {
          expect((await request.delete(`/api/tables/quotes/records/${id}`)).status()).toBe(204)
        }
        await signIn(NORA)
        for (const read of TRASH_READS) {
          const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
          expect(unknown.status, read).toBe(404)
          expect(await answerOf(await request.get(`/api/tables/quotes${read}`)), read).toEqual(
            unknown
          )
        }
        await signIn(HUGO)
        for (const read of TRASH_READS) {
          const trash = await request.get(`/api/tables/quotes${read}`)
          expect(trash.status(), read).toBe(200)
          const listed = (await trash.json()) as {
            records: { id: string | number }[]
            pagination?: { total?: number }
          }
          expect(listed.records.map((record) => String(record.id)).sort(), read).toEqual(
            [ids['DV-2026-0142'], ids['DV-2026-0081']].sort()
          )
          expect(listed.pagination?.total, read).toBe(2)
        }
      })

      await test.step('API-TABLES-RECORDS-GET-062: a view’s records and the export list a reader the quotes her list admits, and answer one it admits no row as an unknown table', async () => {
        // The same desk with a row rule, booted again on its own database
        await startServerWithSchema(assignedQuoteDeskApp, { freshDatabase: true })
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedMember(NORA)
        await createAuthenticatedAdmin(CAMILLE)
        await seedQuoteDesk(request, hugo.user.id)
        await signIn(HUGO)
        const view = await request.get('/api/tables/quotes/views/large_quotes/records')
        expect(view.status()).toBe(200)
        const viewed = (await view.json()) as { records: { fields: Record<string, unknown> }[] }
        expect(referencesOf(viewed.records)).toEqual(['DV-2026-0081', 'DV-2026-0142'])
        const exported = await request.get('/api/tables/quotes/export?format=json')
        expect(exported.status()).toBe(200)
        expect(await exported.text()).not.toContain('DV-2026-0072')
        await signIn(NORA)
        for (const read of ['/views/large_quotes/records', ...EXPORT_READS]) {
          const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
          expect(unknown.status, read).toBe(404)
          expect(await answerOf(await request.get(`/api/tables/quotes${read}`)), read).toEqual(
            unknown
          )
        }
      })

      await test.step('API-TABLES-RECORDS-GET-064: a favorite and a recent item are kept per table, and removing one leaves the other', async () => {
        await startServerWithSchema(projectBoardApp, { freshDatabase: true })
        await createAuthenticatedMember(HUGO)
        const ids: string[] = []
        for (const table of ['projects', 'tasks']) {
          const created = await request.post(`/api/tables/${table}/records`, {
            data: { fields: { title: `Lefort kitchen ${table}` } },
          })
          expect(created.status()).toBe(201)
          ids.push(String(((await created.json()) as { readonly id: string | number }).id))
        }
        const [id] = ids as [string, string]
        expect(ids[1]).toBe(id)
        const entry = (tableName: string) => ({ entityType: 'record', entityId: id, tableName })
        for (const list of ENTITY_LISTS) {
          for (const tableName of ['projects', 'tasks']) {
            expect((await request.post(list, { data: entry(tableName) })).status()).toBe(201)
          }
          expect(await listedTableEntries(request, list), list).toEqual([
            ['projects', id],
            ['tasks', id],
          ])
        }
        expect((await request.delete('/api/favorites', { data: entry('projects') })).status()).toBe(
          200
        )
        expect(await listedTableEntries(request, '/api/favorites')).toEqual([['tasks', id]])
      })
    }
  )
})

/**
 * The workshop's team costs: a summary table whose every field reads the
 * payslips — the link to them, how many there are, their gross total and its
 * yearly figure. The payslips only admins may read, so for a member every
 * field of a team cost is withheld, and the row holds nothing he may read.
 *
 * A table whose only fields are computed from a table its reader may not read
 * closes the row for her: it answers as a table that does not exist on the
 * list, the aggregate and the export, and each of its records as a record that
 * does not exist, on the records API and on a record page.
 */
const teamCostsApp = {
  name: 'atelier-nord-team-costs',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'payslips',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'gross', type: 'integer' as const },
        {
          id: 3,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'team_costs',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
    },
    {
      id: 2,
      name: 'team_costs',
      fields: [
        {
          id: 1,
          name: 'payslips',
          type: 'relationship' as const,
          relatedTable: 'payslips',
          relationType: 'one-to-many' as const,
          reciprocalField: 'team',
        },
        {
          id: 2,
          name: 'payslip_count',
          type: 'count' as const,
          relationshipField: 'payslips',
        },
        {
          id: 3,
          name: 'gross_total',
          type: 'rollup' as const,
          relationshipField: 'payslips',
          relatedField: 'gross',
          aggregation: 'SUM',
        },
        {
          id: 4,
          name: 'annual_gross',
          type: 'formula' as const,
          formula: 'gross_total * 12',
          resultType: 'decimal' as const,
        },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
  pages: [
    {
      name: 'team-cost-sheet',
      path: '/team-costs/:id',
      meta: { lang: 'en-US', title: 'Team cost', description: 'One team cost summary' },
      dataSource: { table: 'team_costs', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Team cost no. $record.id' },
      ],
    },
  ],
} as const

/** Hugo Martin, who holds the app's member role. */
const HUGO = {
  email: 'hugo@atelier-nord.example',
  password: 'HugoNord1234!',
  name: 'Hugo Martin',
} as const

/** The joinery team, costed from two payslips; its id. */
const seedJoineryTeamCost = async (executeQuery: ExecuteQueryFn): Promise<string> => {
  await executeQuery([
    'INSERT INTO team_costs (id) VALUES (7)',
    "INSERT INTO payslips (id, employee, gross, team) VALUES (1, 'Inès Martin', 3200, 7), (2, 'Karim Haddad', 2900, 7)",
  ])
  return '7'
}

/** The reads of the team costs, each compared with the same read of an unknown table. */
const TABLE_READS = ['/records', '/aggregate', '/export', '/export?format=json'] as const

test.describe('US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT: a table computed only from a table its reader may not read', () => {
  test(
    'API-TABLES-RECORDS-GET-055: a table whose only fields are computed from a table its reader may not read answers its list, aggregate and export as a table that does not exist, and each record, on the records API and on a record page, as a missing one',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the joinery team's costs, computed from two payslips only admins
      // may read, and Hugo, an app member
      await startServerWithSchema(teamCostsApp)
      await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      const team = await seedJoineryTeamCost(executeQuery)

      // CONTROL: the admin reads the team cost — two payslips, 6100 a month
      const asAdmin = await request.get(`/api/tables/team_costs/records/${team}`)
      expect(asAdmin.status()).toBe(200)
      const { fields } = (await asAdmin.json()) as { fields: Record<string, unknown> }
      expect(Number(fields['payslip_count'])).toBe(2)
      expect(Number(fields['gross_total'])).toBe(6100)
      expect((await page.goto(`/team-costs/${team}`))?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Team cost no. ${team}`)

      // WHEN: Hugo reads the payslips
      await signIn(HUGO)

      // CONTROL: the payslips are a table he may not read
      expect((await request.get('/api/tables/payslips/records')).status()).toBe(404)

      for (const read of TABLE_READS) {
        // WHEN: he reads the team costs, and a table that does not exist
        const unknown = await request.get(`/api/tables/warehouses${read}`)
        const costs = await request.get(`/api/tables/team_costs${read}`)

        // THEN: the team costs answer the unknown table's 404, body for body
        expect(unknown.status(), read).toBe(404)
        expect(costs.status(), read).toBe(404)
        expect(await costs.text(), read).toBe(await unknown.text())
      }

      // WHEN: he reads the team cost by its id, and a team cost that does not exist
      const missing = await request.get('/api/tables/team_costs/records/999999')
      const record = await request.get(`/api/tables/team_costs/records/${team}`)

      // THEN: the team cost answers as the missing one
      expect(record.status()).toBe(missing.status())
      expect(await record.text()).toBe(await missing.text())

      // WHEN: he opens the sheet of a team cost that does not exist, then the joinery's
      expect((await page.goto('/team-costs/999999'))?.status()).toBe(404)
      const missingText = await page.getByRole('main').innerText()
      const sheet = await page.goto(`/team-costs/${team}`)

      // THEN: the joinery's sheet answers as the missing one, and names no team cost
      expect(sheet?.status()).toBe(404)
      await expect(page.getByRole('main')).toHaveText(missingText, { useInnerText: true })
      await expect(page.getByRole('heading', { name: `Team cost no. ${team}` })).toHaveCount(0)
    }
  )
})

/**
 * A workshop's clients and their quotes. The quotes are a scope table whose
 * fields only the admin and the invoicing role read, so a member lists only
 * the quotes a grant gives him the invoicing role on, and none without one.
 * Each client links to its quotes and counts them.
 *
 * A count over a link agrees with the list: it counts only the linked rows the
 * reader's list of the related table admits, and is withheld from a reader
 * whom that list admits no row, as any value read from a table she may not
 * read is.
 */
const countedQuotesApp = {
  name: 'atelier-nord-counted-quotes',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'quotes',
          type: 'relationship' as const,
          relatedTable: 'quotes',
          relationType: 'one-to-many',
          reciprocalField: 'client',
          displayField: 'reference',
        },
        { id: 3, name: 'quote_count', type: 'count' as const, relationshipField: 'quotes' },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        { id: 3, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'client', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
    },
  ],
} as const

/** Nora Petit, who holds the app's member role and no grant. */
const NORA = {
  email: 'nora@atelier-nord.example',
  password: 'NoraNord1234!',
  name: 'Nora Petit',
} as const

/**
 * Lefèvre and his three quotes, created by the signed-in admin, with each of
 * `granteeIds` granted the invoicing role on DV-2026-0142 alone. Answers the
 * granted quote's id.
 */
const seedLefevreQuotes = async (
  request: APIRequestContext,
  ...granteeIds: readonly string[]
): Promise<string> => {
  const client = await request.post('/api/tables/clients/records', {
    data: { fields: { name: 'Lefèvre, Julien' } },
  })
  expect(client.status(), await client.text()).toBe(201)
  const { id: clientId } = (await client.json()) as { readonly id: string | number }
  const ids: string[] = []
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount, client: clientId } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids.push(String(((await quote.json()) as { readonly id: string | number }).id))
  }
  for (const userId of granteeIds) {
    const grant = await request.post('/api/tables/user_access/records', {
      data: {
        fields: {
          user_id: userId,
          table_slug: 'quotes',
          record_ids: [ids[0]],
          role: 'accounting-read',
        },
      },
    })
    expect(grant.status(), await grant.text()).toBe(201)
  }
  return ids[0]!
}

/** The names of the clients the signed-in reader lists by a filter on three counted quotes. */
const clientsCountingThreeQuotes = async (
  request: APIRequestContext
): Promise<readonly unknown[]> => {
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field: 'quote_count', operator: 'equals', value: 3 }] })
  )
  const list = await request.get(`/api/tables/clients/records?filter=${filter}`)
  expect(list.status(), await list.text()).toBe(200)
  return ((await list.json()) as { records: { fields: Record<string, unknown> }[] }).records.map(
    (client) => client.fields['name']
  )
}

/** Lefèvre as the signed-in reader lists him, then as she reads him by his id. */
const readLefevre = async (
  request: APIRequestContext
): Promise<readonly { readonly fields: Record<string, unknown> }[]> => {
  const list = await request.get('/api/tables/clients/records')
  expect(list.status()).toBe(200)
  const [listed] = (
    (await list.json()) as { records: { id: string | number; fields: Record<string, unknown> }[] }
  ).records
  const one = await request.get(`/api/tables/clients/records/${String(listed?.id)}`)
  expect(one.status()).toBe(200)
  return [listed!, (await one.json()) as { fields: Record<string, unknown> }]
}

test.describe('US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT: a count over a link agrees with the list', () => {
  test(
    'API-TABLES-RECORDS-GET-056: a count over a link to many records counts only the linked rows its reader may list, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Lefèvre and his three quotes, and Hugo, an app member granted
      // DV-2026-0142 alone, for invoicing
      await startServerWithSchema(countedQuotesApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      const granted = await seedLefevreQuotes(request, hugo.user.id)

      // CONTROL: the admin counts Lefèvre's three quotes
      const [asAdmin] = await readLefevre(request)
      expect(Number(asAdmin?.fields['quote_count'])).toBe(3)

      // WHEN: Hugo lists the quotes, then reads Lefèvre on the list and by his id
      await signIn(HUGO)
      const quotes = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }
      const reads = await readLefevre(request)

      // CONTROL: he lists the one quote his grant admits, and Lefèvre's link
      // to his quotes names that quote alone
      expect(quotes.records.map((quote) => String(quote.id))).toEqual([granted])
      for (const client of reads) {
        expect((client.fields['quotes'] as readonly unknown[]).map(String)).toEqual([granted])
      }

      // THEN: the count he reads is the count of the quotes he lists, on both reads
      for (const client of reads) expect(Number(client.fields['quote_count'])).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-GET-057: a count over a link to many records into a table whose list admits its reader no row is withheld from her, on the record and on the list',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Lefèvre and his three quotes, and Nora, an app member with no grant
      await startServerWithSchema(countedQuotesApp)
      await createAuthenticatedMember(NORA)
      await createAuthenticatedAdmin(CAMILLE)
      await seedLefevreQuotes(request)

      // CONTROL: the admin counts Lefèvre's three quotes
      const [asAdmin] = await readLefevre(request)
      expect(Number(asAdmin?.fields['quote_count'])).toBe(3)

      // WHEN: Nora lists the quotes, then reads Lefèvre on the list and by his id
      await signIn(NORA)
      const quotes = await request.get('/api/tables/quotes/records')
      const reads = await readLefevre(request)

      // CONTROL: her list of the quotes answers as a table that does not exist,
      // and Lefèvre is read with his name
      expect(quotes.status()).toBe(404)
      for (const client of reads) expect(client.fields['name']).toBe('Lefèvre, Julien')

      // THEN: neither read counts his quotes
      for (const client of reads) expect(client.fields).not.toHaveProperty('quote_count')
    }
  )
})

/**
 * A workshop's quote desk. The quotes are a scope table whose fields only the
 * admin and the invoicing role read, so a member lists only the quotes a grant
 * gives her the invoicing role on, and none without one. Members may also
 * remove and restore quotes. The large-quotes view keeps the quotes over
 * 10,000; the clients, which every role reads, stand beside them.
 *
 * Every read of the quotes answers a member what her list answers her: the
 * trash, the table's definition and its views, the records a view returns, the
 * export, her favorites and recent items, and a restore.
 */
const quoteDeskApp = {
  name: 'atelier-nord-quote-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [{ name: 'accounting-read', level: 15 }],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: 'all' as const,
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
        fields: [
          { field: 'reference', read: ['admin', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'accounting-read'] },
        ],
      },
      views: [
        {
          id: 'large_quotes',
          name: 'Large quotes',
          fields: ['reference', 'amount'],
          filters: { and: [{ field: 'amount', operator: 'greaterThan', value: 10_000 }] },
        },
      ],
    },
  ],
} as const

/**
 * The same desk with a row rule keeping each member to the quotes she is
 * assigned: a member with no grant is assigned none, and her row rule matches
 * no quote before her list is asked anything.
 */
const assignedQuoteDeskApp = {
  ...quoteDeskApp,
  name: 'atelier-nord-assigned-quote-desk',
  tables: [
    quoteDeskApp.tables[0],
    {
      ...quoteDeskApp.tables[1],
      rowLevelPermissions: {
        read: {
          when: { field: 'id', operator: 'in', value: '$currentUser.assignments.quotes' },
        },
      },
    },
  ],
} as const

/** The two desks every read is compared on: without a row rule, then with one. */
const QUOTE_DESKS = [quoteDeskApp, assignedQuoteDeskApp] as const

/**
 * The three quotes on the desk, created by the signed-in admin, with Hugo
 * granted DV-2026-0142 and DV-2026-0081, for invoicing — DV-2026-0072, the
 * largest, is granted to no one. Answers each quote's id by its reference.
 */
const seedQuoteDesk = async (
  request: APIRequestContext,
  hugoId: string
): Promise<Readonly<Record<string, string>>> => {
  const client = await request.post('/api/tables/clients/records', {
    data: { fields: { name: 'Lefèvre, Julien' } },
  })
  expect(client.status(), await client.text()).toBe(201)
  const ids: Record<string, string> = {}
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 24_000],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids[reference] = String(((await quote.json()) as { readonly id: string | number }).id)
  }
  const grant = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: hugoId,
        table_slug: 'quotes',
        record_ids: [ids['DV-2026-0142'], ids['DV-2026-0081']],
        role: 'accounting-read',
      },
    },
  })
  expect(grant.status(), await grant.text()).toBe(201)
  return ids
}

/** One answer, status and body, so two refusals compare body for body. */
const answerOf = async (
  response: Awaited<ReturnType<APIRequestContext['get']>>
): Promise<{ readonly status: number; readonly body: string }> => ({
  status: response.status(),
  body: await response.text(),
})

/** An answer with the id its request sent masked, so two ids' answers compare. */
const echoMasked = (
  id: string,
  answer: { readonly status: number; readonly body: string }
): { readonly status: number; readonly body: string } => ({
  ...answer,
  body: answer.body.replaceAll(id, '<sent id>'),
})

/** The references of the records a read lists, sorted. */
const referencesOf = (records: readonly { fields: Record<string, unknown> }[]): unknown[] =>
  records.map((record) => record.fields['reference']).sort()

/** The trash reads of a table, compared with the same reads of an unknown table. */
const TRASH_READS = ['/trash', '/records?deleted=true'] as const

/** The exports of a table, a filter on a withheld field and on an unknown one included. */
const EXPORT_READS = [
  '/export',
  '/export?format=json',
  '/export?filterField=reference&filterValue=DV-2026-0142',
  '/export?filterField=shoe_size&filterValue=42',
] as const

/**
 * A quote id no quote holds that shares every leading digit with `id`, so a
 * refusal echoing what it parsed of the id echoes the same for both.
 */
const twinOf = (id: string): string =>
  `${id.slice(0, -12)}${id.endsWith('000000000999') ? '000000000998' : '000000000999'}`

/** The two per-user lists of the records a reader has kept or opened. */
const ENTITY_LISTS = ['/api/favorites', '/api/recent'] as const

/** The record ids a per-user list names, in its order. */
const listedEntityIds = async (request: APIRequestContext, list: string): Promise<string[]> => {
  const listed = await request.get(list)
  expect(listed.status(), list).toBe(200)
  return ((await listed.json()) as { entityId: string }[]).map((entry) => entry.entityId)
}

test.describe('US-RECORDS-API-CRUD-OPERATIONS-READ-AGREEMENT: the reads around a table agree with its list', () => {
  test(
    'API-TABLES-RECORDS-GET-058: the trash of a table lists its reader only the removed rows her list admits, and answers a reader whom the list admits no row exactly as a table that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      for (const [index, desk] of QUOTE_DESKS.entries()) {
        // GIVEN: the three quotes on the desk — without a row rule, then with
        // one — all three removed by the admin; Hugo, an app member granted
        // DV-2026-0142 and DV-2026-0081, and Nora, an app member with no grant
        await startServerWithSchema(desk, index === 0 ? undefined : { freshDatabase: true })
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedMember(NORA)
        await createAuthenticatedAdmin(CAMILLE)
        const ids = await seedQuoteDesk(request, hugo.user.id)
        for (const id of Object.values(ids)) {
          const removed = await request.delete(`/api/tables/quotes/records/${id}`)
          expect(removed.status(), await removed.text()).toBe(204)
        }

        // CONTROL: the admin's trash holds the three quotes
        const asAdmin = (await (await request.get('/api/tables/quotes/trash')).json()) as {
          records: { id: string | number }[]
        }
        expect(asAdmin.records, desk.name).toHaveLength(3)

        // WHEN: Nora reads the trash of the quotes, by its route and by the
        // list's query, and the same of a table that does not exist
        await signIn(NORA)
        for (const read of TRASH_READS) {
          const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
          const quotes = await answerOf(await request.get(`/api/tables/quotes${read}`))

          // THEN: the quotes answer the unknown table's 404, body for body
          expect(unknown.status, `${desk.name} ${read}`).toBe(404)
          expect(quotes, `${desk.name} ${read}`).toEqual(unknown)
        }

        // WHEN: Hugo reads the trash, by its route and by the list's query
        await signIn(HUGO)
        for (const read of TRASH_READS) {
          const trash = await request.get(`/api/tables/quotes${read}`)

          // THEN: it lists the two removed quotes his grant admits, and counts
          // those two alone
          expect(trash.status(), `${desk.name} ${read}`).toBe(200)
          const listed = (await trash.json()) as {
            records: { id: string | number }[]
            pagination?: { total?: number }
          }
          expect(
            listed.records.map((record) => String(record.id)).sort(),
            `${desk.name} ${read}`
          ).toEqual([ids['DV-2026-0142'], ids['DV-2026-0081']].sort())
          expect(listed.pagination?.total, `${desk.name} ${read}`).toBe(2)
        }
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-059: a reader’s favorites and recent items list back only the records her list admits — an entry for a record her list does not admit, for a removed record, and for a missing one are all dropped alike',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the three quotes on the desk, and Hugo, an app member granted
      // DV-2026-0142 and DV-2026-0081
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      const ids = await seedQuoteDesk(request, hugo.user.id)
      const granted = ids['DV-2026-0142']!
      const removed = ids['DV-2026-0081']!
      const unlisted = ids['DV-2026-0072']!
      const missing = twinOf(unlisted)

      // WHEN: Hugo keeps, then opens, both his quotes, the quote no grant
      // admits him, and a quote that does not exist
      await signIn(HUGO)
      for (const list of ENTITY_LISTS) {
        const answers: Record<string, { readonly status: number; readonly body: string }> = {}
        for (const entityId of [granted, removed, unlisted, missing]) {
          answers[entityId] = await answerOf(
            await request.post(list, {
              data: { entityType: 'record', entityId, tableName: 'quotes' },
            })
          )
        }

        // THEN: keeping the quote he may not list answers as keeping a missing one
        expect(answers[granted]?.status, list).toBe(201)
        expect(answers[unlisted], list).toEqual(answers[missing])
      }

      // WHEN: the admin removes DV-2026-0081
      await signIn(CAMILLE)
      const removal = await request.delete(`/api/tables/quotes/records/${removed}`)
      expect(removal.status(), await removal.text()).toBe(204)

      // CONTROL: Hugo's list of the quotes now holds DV-2026-0142 alone
      await signIn(HUGO)
      const quotes = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }
      expect(quotes.records.map((quote) => String(quote.id))).toEqual([granted])

      // THEN: his favorites and his recent items name that quote alone
      for (const list of ENTITY_LISTS) {
        expect(await listedEntityIds(request, list), list).toEqual([granted])
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-060: keeping or opening a record of a table the app does not declare, or of a table whose list admits its reader no row, is refused exactly as for a table that does not exist, and such entries are never listed back',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the quote desk, an archive of payslips kept in the same database
      // but declared nowhere in the app, Hugo, an app member granted
      // DV-2026-0142 and DV-2026-0081, and Nora, an app member with no grant
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      const nora = await createAuthenticatedMember(NORA)
      await createAuthenticatedAdmin(CAMILLE)
      const ids = await seedQuoteDesk(request, hugo.user.id)
      const clients = (await (await request.get('/api/tables/clients/records')).json()) as {
        records: { id: string | number }[]
      }
      const client = String(clients.records[0]?.id)
      await executeQuery([
        'CREATE TABLE payroll_archive (id integer PRIMARY KEY, employee text)',
        "INSERT INTO payroll_archive (id, employee) VALUES (7, 'Inès Martin')",
      ])

      for (const list of ENTITY_LISTS) {
        // WHEN: Hugo keeps a client, a record of a table that does not exist,
        // and records of tables the app does not declare
        await signIn(HUGO)
        const keep = (tableName: string, entityId = '7') =>
          request.post(list, { data: { entityType: 'record', entityId, tableName } })
        const unknown = await answerOf(await keep('warehouses'))

        // CONTROL: a client is kept
        expect((await keep('clients', client)).status(), list).toBe(201)

        // THEN: a table that does not exist is refused 404, and every undeclared
        // table answers as it does, body for body
        expect(unknown.status, list).toBe(404)
        for (const tableName of ['payroll_archive', 'user', 'session', 'system.user_access']) {
          expect(await answerOf(await keep(tableName)), `${list} ${tableName}`).toEqual(unknown)
        }

        // WHEN: Nora keeps DV-2026-0142, a quote of a table her list refuses
        await signIn(NORA)
        const kept = await answerOf(await keep('quotes', ids['DV-2026-0142']))

        // THEN: the quotes answer her as the table that does not exist
        expect(kept, list).toEqual(unknown)
      }

      // GIVEN: entries already on file for the archived payslip (Hugo's) and
      // for DV-2026-0142 (Nora's)
      for (const store of ['system.user_favorites', 'system.user_recent_items']) {
        await executeQuery(
          `INSERT INTO ${store} (id, user_id, entity_type, entity_id, table_id) VALUES
           ('${store}-archive', '${hugo.user.id}', 'record', '7', 'payroll_archive'),
           ('${store}-quote', '${nora.user.id}', 'record', '${ids['DV-2026-0142']}', 'quotes')`
        )
      }

      // WHEN: each lists her favorites and recent items
      // THEN: Hugo's name his client alone, and Nora's nothing
      await signIn(HUGO)
      for (const list of ENTITY_LISTS) {
        expect(await listedEntityIds(request, list), list).toEqual([client])
      }
      await signIn(NORA)
      for (const list of ENTITY_LISTS) {
        expect(await listedEntityIds(request, list), list).toEqual([])
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-061: the list of tables leaves out a table whose list admits its reader no row, and that table’s definition and its view definitions answer exactly as a table that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the quote desk, Hugo, an app member granted DV-2026-0142 and
      // DV-2026-0081, and Nora, an app member with no grant
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedMember(NORA)
      await createAuthenticatedAdmin(CAMILLE)
      await seedQuoteDesk(request, hugo.user.id)
      const tableNames = async () =>
        ((await (await request.get('/api/tables')).json()) as { name: string }[])
          .map((table) => table.name)
          .sort()

      // CONTROL: Hugo is named both tables, and reads the quotes' definition
      // and the large-quotes view
      await signIn(HUGO)
      expect(await tableNames()).toEqual(['clients', 'quotes'])
      expect((await request.get('/api/tables/quotes')).status()).toBe(200)
      expect((await request.get('/api/tables/quotes/views/large_quotes')).status()).toBe(200)

      // WHEN: Nora lists the tables
      await signIn(NORA)

      // CONTROL: her list of the quotes answers as a table that does not exist
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)

      // THEN: she is named the clients alone
      expect(await tableNames()).toEqual(['clients'])

      for (const read of ['', '/views/large_quotes']) {
        // WHEN: she reads the quotes' definition and the view's, and the same
        // of a table that does not exist
        const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
        const quotes = await answerOf(await request.get(`/api/tables/quotes${read}`))

        // THEN: the quotes answer the unknown table's 404, body for body
        expect(unknown.status, read).toBe(404)
        expect(quotes, read).toEqual(unknown)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-062: the records of a view and the export of a table list a reader the rows her list admits, and answer a reader whom the list admits no row exactly as a table that does not exist, whatever the export asks',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      for (const [index, desk] of QUOTE_DESKS.entries()) {
        // GIVEN: the quote desk — without a row rule, then with one — all three
        // quotes over 10,000, Hugo, an app member granted DV-2026-0142 and
        // DV-2026-0081, and Nora, an app member with no grant
        await startServerWithSchema(desk, index === 0 ? undefined : { freshDatabase: true })
        const hugo = await createAuthenticatedMember(HUGO)
        await createAuthenticatedMember(NORA)
        await createAuthenticatedAdmin(CAMILLE)
        await seedQuoteDesk(request, hugo.user.id)

        // CONTROL: the admin's large-quotes view lists all three quotes
        const asAdmin = (await (
          await request.get('/api/tables/quotes/views/large_quotes/records')
        ).json()) as { records: { fields: Record<string, unknown> }[] }
        expect(referencesOf(asAdmin.records), desk.name).toEqual([
          'DV-2026-0072',
          'DV-2026-0081',
          'DV-2026-0142',
        ])

        // WHEN: Hugo reads the view's records, and exports the quotes
        await signIn(HUGO)
        const view = await request.get('/api/tables/quotes/views/large_quotes/records')
        const exported = await request.get('/api/tables/quotes/export?format=json')

        // THEN: both list the two quotes his grant admits
        expect(view.status(), desk.name).toBe(200)
        const viewed = (await view.json()) as { records: { fields: Record<string, unknown> }[] }
        expect(referencesOf(viewed.records), desk.name).toEqual(['DV-2026-0081', 'DV-2026-0142'])
        expect(exported.status(), desk.name).toBe(200)
        const exportedText = await exported.text()
        expect(exportedText, desk.name).toContain('DV-2026-0142')
        expect(exportedText, desk.name).not.toContain('DV-2026-0072')

        // WHEN: Nora reads the view's records and exports the quotes, then does
        // the same of a table that does not exist
        await signIn(NORA)
        for (const read of ['/views/large_quotes/records', ...EXPORT_READS]) {
          const unknown = await answerOf(await request.get(`/api/tables/warehouses${read}`))
          const quotes = await answerOf(await request.get(`/api/tables/quotes${read}`))

          // THEN: the quotes answer the unknown table's 404, body for body
          expect(unknown.status, `${desk.name} ${read}`).toBe(404)
          expect(quotes, `${desk.name} ${read}`).toEqual(unknown)
        }
      }
    }
  )

  test(
    'API-TABLES-RECORDS-GET-063: restoring a removed record its reader’s list does not admit, alone or in a batch, answers exactly as restoring a missing one, and leaves it removed',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the quote desk, DV-2026-0142 and DV-2026-0072 removed by the
      // admin, and Hugo, an app member who may restore quotes, granted
      // DV-2026-0142 and DV-2026-0081 — not DV-2026-0072
      await startServerWithSchema(quoteDeskApp)
      const hugo = await createAuthenticatedMember(HUGO)
      await createAuthenticatedAdmin(CAMILLE)
      const ids = await seedQuoteDesk(request, hugo.user.id)
      const granted = ids['DV-2026-0142']!
      const unlisted = ids['DV-2026-0072']!
      for (const id of [granted, unlisted]) {
        const removed = await request.delete(`/api/tables/quotes/records/${id}`)
        expect(removed.status(), await removed.text()).toBe(204)
      }

      // WHEN: Hugo restores DV-2026-0072, then a quote that does not exist
      await signIn(HUGO)
      const restore = async (id: string) =>
        answerOf(await request.post(`/api/tables/quotes/records/${id}/restore`, { data: {} }))
      // The batch echoes the id it was sent; the echo is the caller's own input.
      const restoreBatch = async (id: string) =>
        echoMasked(
          id,
          await answerOf(
            await request.post('/api/tables/quotes/records/batch/restore', { data: { ids: [id] } })
          )
        )

      // THEN: each restore of DV-2026-0072 answers as the missing quote's, alone and in a batch
      const missing = await restore(twinOf(unlisted))
      expect(missing.status).toBe(404)
      expect(await restore(unlisted)).toEqual(missing)
      const missingBatch = await restoreBatch(twinOf(unlisted))
      expect(missingBatch.status).toBe(404)
      expect(await restoreBatch(unlisted)).toEqual(missingBatch)

      // CONTROL: he restores DV-2026-0142, which his list admits, and lists it again
      expect((await restore(granted)).status).toBe(200)
      const quotes = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }
      expect(quotes.records.map((quote) => String(quote.id)).sort()).toEqual(
        [granted, ids['DV-2026-0081']].sort()
      )

      // THEN: DV-2026-0072 is still in the admin's trash
      await signIn(CAMILLE)
      const trash = (await (await request.get('/api/tables/quotes/trash')).json()) as {
        records: { id: string | number }[]
      }
      expect(trash.records.map((record) => String(record.id))).toEqual([unlisted])
    }
  )

  test(
    'API-TABLES-RECORDS-GET-064: a favorite and a recent item are kept per table — the same record id in two tables is two entries, and removing one leaves the other',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a workshop's projects and tasks, and Hugo, a member, who files
      // the Lefort kitchen project and its first task — each the first of its
      // table, so both hold the id 1
      await startServerWithSchema(projectBoardApp)
      await createAuthenticatedMember(HUGO)
      const firsts: string[] = []
      for (const [table, title] of [
        ['projects', 'Lefort kitchen'],
        ['tasks', 'Measure the Lefort kitchen'],
      ] as const) {
        const created = await request.post(`/api/tables/${table}/records`, {
          data: { fields: { title } },
        })
        expect(created.status(), await created.text()).toBe(201)
        firsts.push(String(((await created.json()) as { readonly id: string | number }).id))
      }
      const [project, task] = firsts as [string, string]
      expect(task).toBe(project)

      // WHEN: Hugo keeps, then opens, the project and the task
      const entry = (tableName: string) => ({ entityType: 'record', entityId: task, tableName })
      for (const list of ENTITY_LISTS) {
        for (const tableName of ['projects', 'tasks']) {
          const kept = await request.post(list, { data: entry(tableName) })
          expect(kept.status(), `${list} ${tableName}`).toBe(201)
        }

        // THEN: each list names both, each with its table
        expect(await listedTableEntries(request, list), list).toEqual([
          ['projects', task],
          ['tasks', task],
        ])
      }

      // WHEN: he removes the project from his favorites
      const removed = await request.delete('/api/favorites', { data: entry('projects') })
      expect(removed.status()).toBe(200)

      // THEN: the task stays among them
      expect(await listedTableEntries(request, '/api/favorites')).toEqual([['tasks', task]])

      // WHEN: he opens the project again
      expect((await request.post('/api/recent', { data: entry('projects') })).status()).toBe(201)

      // THEN: his recent items still name both, the project first
      const recent = await request.get('/api/recent')
      expect(
        ((await recent.json()) as { tableId: string | null; entityId: string }[]).map((item) => [
          item.tableId,
          item.entityId,
        ])
      ).toEqual([
        ['projects', task],
        ['tasks', task],
      ])
    }
  )
})
