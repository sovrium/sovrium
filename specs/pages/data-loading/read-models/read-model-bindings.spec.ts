/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { recordAnswers } from '@/specs/helpers/first-answers'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for read model bindings: a component shows a read model by name.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/read-models/read-model-bindings.md
 *   → US-PAGES-DATA-LOADING-READ-MODELS-READ-MODEL-BINDINGS
 * Schema: src/domain/models/app/pages/components/read-model-source.ts
 *
 * These specs prove the BINDING: that a page draws a read model's answer for
 * the reader who opens it, from its params, and offers nothing that writes.
 * What a read model answers, and its permissions in detail, are proven on the
 * API in query-read-models.spec.ts and code-read-models.spec.ts.
 *
 * Boots: the receivables desk (every criterion but 006 and 007, which run
 * `sovrium validate` and boot nothing). 011 to 013 hold DEC-1679 amendment A4.
 */

// ─── The receivables desk ───────────────────────────────────────────────────

const DESK_TABLES = [
  {
    name: 'clients',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'country', type: 'single-line-text' },
    ],
    permissions: { read: 'authenticated', update: ['admin'] },
  },
  {
    name: 'memos',
    fields: [{ name: 'note', type: 'single-line-text' }],
    permissions: { read: 'authenticated', create: ['admin'], update: ['admin'] },
  },
  {
    name: 'invoices',
    fields: [
      { name: 'number', type: 'single-line-text' },
      {
        name: 'client',
        type: 'relationship',
        relatedTable: 'clients',
        relationType: 'many-to-one',
      },
      { name: 'region', type: 'single-line-text' },
      { name: 'amount', type: 'integer' },
      { name: 'status', type: 'single-line-text' },
      { name: 'owner', type: 'user' },
      { name: 'issued_on', type: 'date' },
    ],
    permissions: { read: 'authenticated', create: ['admin'], update: ['admin'], delete: ['admin'] },
    rowLevelPermissions: {
      read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
    },
  },
] as const

const DESK_READ_MODELS = [
  {
    name: 'unpaid-by-region',
    kind: 'query',
    table: 'invoices',
    where: [{ field: 'status', operator: 'neq', value: 'paid' }],
    groupBy: ['region'],
    metrics: [{ name: 'unpaid_total', op: 'sum', field: 'amount' }],
    sort: [{ field: 'unpaid_total', direction: 'desc' }],
  },
  {
    name: 'receivables',
    kind: 'query',
    table: 'invoices',
    where: [{ field: 'status', operator: 'neq', value: 'paid' }],
    metrics: [{ name: 'unpaid_total', op: 'sum', field: 'amount' }],
  },
  {
    name: 'revenue-by-month',
    kind: 'query',
    table: 'invoices',
    groupBy: [{ field: 'issued_on', bucket: 'month' }],
    metrics: [{ name: 'revenue', op: 'sum', field: 'amount' }],
    sort: [{ field: 'issued_on', direction: 'asc' }],
  },
  {
    name: 'client-invoices-of',
    kind: 'query',
    params: [
      { name: 'client', type: 'id', required: true },
      { name: 'owner', type: 'text' },
    ],
    table: 'invoices',
    fields: ['number', 'amount', 'status'],
    where: [
      { field: 'client', operator: 'eq', value: '$params.client' },
      { field: 'owner', operator: 'eq', value: '$params.owner' },
    ],
    sort: [{ field: 'number', direction: 'asc' }],
  },
  {
    name: 'client-cards',
    kind: 'query',
    table: 'clients',
    fields: ['name', 'country'],
    sort: [{ field: 'name', direction: 'asc' }],
  },
  {
    name: 'unpaid-invoices',
    kind: 'query',
    table: 'invoices',
    fields: ['number', 'status', 'region'],
    where: [{ field: 'status', operator: 'neq', value: 'paid' }],
    sort: [{ field: 'number', direction: 'asc' }],
  },
] as const

const DESK_PAGES = [
  {
    name: 'receivables',
    path: '/receivables',
    meta: { lang: 'en-US', title: 'Receivables', description: 'What clients owe' },
    access: 'authenticated',
    components: [
      {
        type: 'kpi',
        label: 'Unpaid',
        props: { 'data-testid': 'unpaid-kpi' },
        dataSource: { readModel: 'receivables', value: 'unpaid_total' },
        kpiFormat: { type: 'number' },
      },
      {
        type: 'table',
        props: { id: 'unpaid-by-region' },
        dataSource: { readModel: 'unpaid-by-region' },
        columns: [
          { field: 'region', label: 'Region' },
          { field: 'unpaid_total', label: 'Unpaid' },
        ],
      },
      {
        type: 'chart',
        props: { 'data-testid': 'revenue-by-month' },
        dataSource: { readModel: 'revenue-by-month' },
        chartType: 'bar',
        xAxis: { field: 'issued_on' },
        yAxis: { field: 'revenue' },
      },
      {
        type: 'table',
        props: { id: 'all-invoices' },
        dataSource: { table: 'invoices' },
        columns: [
          { field: 'number', label: 'Number' },
          { field: 'amount', label: 'Amount' },
        ],
      },
    ],
  },
  {
    name: 'client',
    path: '/clients/:client',
    meta: { lang: 'en-US', title: 'Client', description: 'One client' },
    access: 'authenticated',
    components: [
      {
        type: 'text',
        props: { 'data-testid': 'client-heading' },
        content: 'Invoices of this client',
      },
      {
        type: 'table',
        props: { id: 'my-client-invoices' },
        dataSource: {
          readModel: 'client-invoices-of',
          params: { client: '$param.client', owner: '$currentUser.id' },
        },
        columns: [
          { field: 'number', label: 'Number' },
          { field: 'amount', label: 'Amount' },
          { field: 'status', label: 'Status' },
        ],
      },
    ],
  },
  {
    name: 'clients',
    path: '/clients',
    meta: { lang: 'en-US', title: 'Clients', description: 'Every client' },
    access: 'authenticated',
    components: [
      {
        type: 'container',
        props: { id: 'client-cards' },
        dataSource: { readModel: 'client-cards' },
        children: [
          {
            type: 'text',
            props: { 'data-testid': 'client-card-$record.name' },
            content: '$record.name — $record.country',
          },
        ],
      },
    ],
  },
  {
    name: 'ledger',
    path: '/ledger',
    meta: {
      lang: 'en-US',
      title: 'Ledger',
      description: 'The unpaid total beside what is written',
    },
    access: 'authenticated',
    components: [
      {
        type: 'kpi',
        label: 'Unpaid',
        props: { 'data-testid': 'ledger-kpi' },
        dataSource: { readModel: 'receivables', value: 'unpaid_total' },
        kpiFormat: { type: 'number' },
      },
      {
        type: 'table',
        props: { id: 'ledger-invoices' },
        dataSource: { table: 'invoices', sort: [{ field: 'number', direction: 'asc' }] },
        columns: [
          { field: 'number', label: 'Number' },
          { field: 'amount', label: 'Amount' },
        ],
      },
      {
        type: 'table',
        props: { id: 'ledger-memos' },
        dataSource: { table: 'memos' },
        columns: [{ field: 'note', label: 'Note' }],
      },
    ],
  },
  {
    name: 'totals',
    path: '/totals',
    meta: { lang: 'en-US', title: 'Totals', description: 'Regions with a footer' },
    access: 'authenticated',
    components: [
      {
        type: 'table',
        props: { id: 'regions-whole' },
        dataSource: { readModel: 'unpaid-by-region' },
        columns: [
          { field: 'region', label: 'Region' },
          { field: 'unpaid_total', label: 'Unpaid' },
        ],
        summary: [{ field: 'unpaid_total', function: 'sum' }],
      },
      {
        type: 'table',
        props: { id: 'regions-paged' },
        dataSource: { readModel: 'unpaid-by-region' },
        columns: [
          { field: 'region', label: 'Region' },
          { field: 'unpaid_total', label: 'Unpaid' },
        ],
        pagination: { pageSize: 1 },
        summary: [{ field: 'unpaid_total', function: 'sum' }],
      },
    ],
  },
  {
    name: 'directory',
    path: '/directory',
    meta: { lang: 'en-US', title: 'Directory', description: 'Clients, drawn and edited' },
    access: 'authenticated',
    components: [
      {
        type: 'container',
        props: { id: 'directory-cards' },
        dataSource: { readModel: 'client-cards' },
        children: [
          {
            type: 'text',
            props: { 'data-testid': 'directory-card-$record.name' },
            content: '$record.name — $record.country',
          },
        ],
      },
      {
        type: 'list',
        props: { id: 'directory-list' },
        dataSource: { readModel: 'client-cards' },
        listDisplay: { itemTemplate: { title: '$record.name', subtitle: '$record.country' } },
      },
      {
        type: 'table',
        props: { id: 'directory-clients' },
        dataSource: { table: 'clients', sort: [{ field: 'name', direction: 'asc' }] },
        columns: [
          { field: 'name', label: 'Name' },
          { field: 'country', label: 'Country' },
        ],
      },
    ],
  },
  {
    name: 'views',
    path: '/views',
    meta: { lang: 'en-US', title: 'Views', description: 'Unpaid invoices, three ways' },
    access: 'authenticated',
    components: [
      {
        type: 'list',
        props: { id: 'unpaid-list' },
        dataSource: { readModel: 'unpaid-invoices' },
        listDisplay: { itemTemplate: { title: '$record.number' } },
      },
      {
        type: 'kanban',
        props: { id: 'unpaid-board' },
        dataSource: { readModel: 'unpaid-invoices' },
        kanbanGroupBy: { field: 'region' },
        card: { children: [{ type: 'text', element: 'h3', content: '$record.number' }] },
      },
      {
        type: 'gallery',
        props: { id: 'unpaid-gallery' },
        dataSource: { readModel: 'unpaid-invoices' },
        galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.number' }] },
      },
    ],
  },
] as const

const DESK_APP = {
  name: 'receivables-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: DESK_TABLES,
  readModels: DESK_READ_MODELS,
  pages: DESK_PAGES,
} as const satisfies AppEncoded

const ADA = { email: 'ada@receivables.example', password: 'DeskAdmin123!', name: 'Ada Brandt' }
const MAX = { email: 'max@receivables.example', password: 'DeskMember123!', name: 'Max Okafor' }

interface AuthResult {
  readonly user: { readonly id: string }
}

interface DeskFixtures {
  readonly request: APIRequestContext
  readonly startServerWithSchema: (app: typeof DESK_APP) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof ADA) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data: typeof MAX) => Promise<AuthResult>
}

const createAll = async (
  request: APIRequestContext,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<void> => {
  const response = await request.post(`/api/tables/${table}/records/batch`, {
    data: { records: rows.map((fields) => ({ fields })) },
  })
  expect(response.status(), await response.text()).toBe(201)
}

/** The five invoices, their owner named by who holds the account. */
const INVOICES = [
  {
    number: 'F-101',
    client: 1,
    region: 'EU',
    amount: 1200,
    status: 'unpaid',
    owner: 'max',
    issued_on: '2026-01-15',
  },
  {
    number: 'F-102',
    client: 1,
    region: 'EU',
    amount: 800,
    status: 'paid',
    owner: 'max',
    issued_on: '2026-01-20',
  },
  {
    number: 'F-103',
    client: 1,
    region: 'EU',
    amount: 3000,
    status: 'unpaid',
    owner: 'ada',
    issued_on: '2026-02-03',
  },
  {
    number: 'F-104',
    client: 2,
    region: 'NA',
    amount: 500,
    status: 'unpaid',
    owner: 'max',
    issued_on: '2026-02-10',
  },
  {
    number: 'F-105',
    client: 2,
    region: 'NA',
    amount: 2500,
    status: 'unpaid',
    owner: 'ada',
    issued_on: '2026-03-01',
  },
] as const

/**
 * Boot the desk, create Max (member) then Ada (admin), store the invoices as
 * Ada, who stays signed in. Unpaid: EU 1,200 (Max) + 3,000 (Ada); NA 500
 * (Max) + 2,500 (Ada).
 */
const bootDesk = async (fixtures: DeskFixtures): Promise<void> => {
  await fixtures.startServerWithSchema(DESK_APP)
  const max = await fixtures.createAuthenticatedMember(MAX)
  const ada = await fixtures.createAuthenticatedAdmin(ADA)
  const { request } = fixtures
  await createAll(request, 'clients', [
    { name: 'Northwind', country: 'FR' },
    { name: 'Umbra', country: 'CA' },
  ])
  const owners = { max: max.user.id, ada: ada.user.id }
  await createAll(
    request,
    'invoices',
    INVOICES.map(({ owner, ...fields }) => ({ ...fields, owner: owners[owner] }))
  )
  await createAll(request, 'memos', [{ note: 'Call Northwind on Monday' }])
}

type SignIn = (data: { readonly email: string; readonly password: string }) => Promise<unknown>

/** The visible rows of a grid, each as the text of its cells. */
const gridRows = async (page: Page, id: string): Promise<readonly string[][]> => {
  const grid = page.locator(`#${id}[data-component-type="data-table"]`)
  await expect(grid).toBeVisible()
  const rows = grid.locator('tbody').getByRole('row')
  return Promise.all(
    (await rows.all()).map(async (row) =>
      (await row.getByRole('cell').allInnerTexts()).map((text) => text.trim())
    )
  )
}

// ─── Criteria on the desk ───────────────────────────────────────────────────

/** APP-READ-MODELS-BINDING-001 */
const expectGridDrawsGroupsPerReader = async (page: Page, signIn: SignIn): Promise<void> => {
  // WHEN: Ada opens the receivables page
  await page.goto('/receivables')

  // THEN: one row per region with its unpaid total, largest first
  await expect
    .poll(() => gridRows(page, 'unpaid-by-region'))
    .toEqual([
      ['EU', '4200'],
      ['NA', '3000'],
    ])

  // WHEN: Max opens the same page
  await signIn(MAX)
  await page.goto('/receivables')

  // THEN: the totals are his own invoices only
  await expect
    .poll(() => gridRows(page, 'unpaid-by-region'))
    .toEqual([
      ['EU', '1200'],
      ['NA', '500'],
    ])
  await signIn(ADA)
}

/** APP-READ-MODELS-BINDING-002 */
const expectKpiShowsNamedColumn = async (page: Page): Promise<void> => {
  // WHEN: Ada opens the receivables page
  await page.goto('/receivables')

  // THEN: the tile shows the unpaid total, formatted as a number
  await expect(page.getByTestId('unpaid-kpi').locator('[data-role="kpi-value"]')).toHaveText(
    '7,200'
  )
}

/** APP-READ-MODELS-BINDING-009 */
const expectPageArrivesWithItsReadModelAnswers = async (page: Page): Promise<void> => {
  // WHEN: Ada opens the receivables page, whose figure, grid and chart are each
  // bound to a read model
  const received = recordAnswers(page, '/api/read-models/')
  const asked: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/read-models/') || pathname === '/api/reads') asked.push(pathname)
  })
  await page.goto('/receivables')

  // THEN (control): the three are drawn from their answers
  await expect(page.getByTestId('unpaid-kpi').locator('[data-role="kpi-value"]')).toHaveText(
    '7,200'
  )
  await expect(page.locator('#unpaid-by-region tbody tr')).not.toHaveCount(0)
  await expect.poll(async () => (await received.answers()).length).toBe(3)

  // AND: each answer arrived once: inside the page or, when the server had not
  // finished it in time, in a batch after load that joined its read
  // (DEC-1862); no widget sent a read of its own, and nothing the page carried
  // was read again. Widgets that start at different moments may each send
  // their batch, never more batches than answers they joined
  const answers = await received.answers()
  expect(answers.map((answer) => answer.path).toSorted()).toEqual([
    '/api/read-models/receivables',
    '/api/read-models/revenue-by-month',
    '/api/read-models/unpaid-by-region',
  ])
  expect(answers.filter((answer) => answer.door === 'get')).toEqual([])
  expect(
    asked.filter((path) => path !== '/api/reads'),
    'reads of a model of its own'
  ).toEqual([])
  expect(asked.length, 'batches after load').toBeLessThanOrEqual(
    answers.filter((answer) => answer.door === 'batch').length
  )

  // AND: what the page carried is what Ada's own read of the model answers
  const carried = answers.find((answer) => answer.path === '/api/read-models/unpaid-by-region')
  const direct = await page.request.get('/api/read-models/unpaid-by-region')
  expect(direct.status()).toBe(200)
  expect(carried?.body).toEqual(await direct.json())
}

/** APP-READ-MODELS-BINDING-003 */
const expectChartDrawsAnswerRows = async (page: Page): Promise<void> => {
  // WHEN: Ada opens the receivables page
  await page.goto('/receivables')

  // THEN: one bar per month of the answer: January, February, March
  await expect(page.getByTestId('revenue-by-month').locator('.recharts-bar-rectangle')).toHaveCount(
    3
  )
}

/** APP-READ-MODELS-BINDING-004 */
const expectParamsFromPathAndReader = async (page: Page, signIn: SignIn): Promise<void> => {
  // WHEN: Max opens Northwind's page
  await signIn(MAX)
  await page.goto('/clients/1')

  // THEN: he sees Northwind's invoices that are his, and only those
  await expect
    .poll(() => gridRows(page, 'my-client-invoices'))
    .toEqual([
      ['F-101', '1200', 'unpaid'],
      ['F-102', '800', 'paid'],
    ])

  // WHEN: he opens Umbra's page
  await page.goto('/clients/2')

  // THEN: the path's client changes the answer
  await expect
    .poll(() => gridRows(page, 'my-client-invoices'))
    .toEqual([['F-104', '500', 'unpaid']])

  // AND: Ada, on Northwind's page, sees her own Northwind invoice
  await signIn(ADA)
  await page.goto('/clients/1')
  await expect
    .poll(() => gridRows(page, 'my-client-invoices'))
    .toEqual([['F-103', '3000', 'unpaid']])
}

/** APP-READ-MODELS-BINDING-005 */
const expectServerDrawnCardsInHtml = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  // WHEN: the clients page is fetched as HTML, before any script runs
  const html = await (await request.get('/clients')).text()

  // THEN: one card per client is in the page's HTML
  expect(html).toContain('Northwind — FR')
  expect(html).toContain('Umbra — CA')

  // AND: the cards are on screen, in the read model's order
  await page.goto('/clients')
  await expect(page.getByTestId('client-card-Northwind')).toHaveText('Northwind — FR')
  await expect(page.getByTestId('client-card-Umbra')).toHaveText('Umbra — CA')
}

/** APP-READ-MODELS-BINDING-008 */
const expectNothingWritesOnReadModelGrid = async (page: Page): Promise<void> => {
  // WHEN: Ada, who may create, edit and delete invoices, opens the receivables page
  await page.goto('/receivables')
  const readModelGrid = page.locator('#unpaid-by-region[data-component-type="data-table"]')
  const tableGrid = page.locator('#all-invoices[data-component-type="data-table"]')
  await expect(readModelGrid).toBeVisible()

  // THEN: the grid over the invoices table offers her a new row (the control) …
  await expect(tableGrid.getByRole('button', { name: /new row/i })).toBeVisible()
  await tableGrid.locator('tbody').getByRole('cell').first().dblclick()
  await expect(tableGrid.locator('tbody input, tbody textarea')).not.toHaveCount(0)
  await page.keyboard.press('Escape')

  // … while the grid over the read model offers nothing that writes
  await expect(readModelGrid.getByRole('button', { name: /new row/i })).toHaveCount(0)
  await expect(readModelGrid.getByRole('button', { name: /delete/i })).toHaveCount(0)
  await expect(
    readModelGrid.locator('[contenteditable="true"], input:not([type="checkbox"])')
  ).toHaveCount(0)
  await readModelGrid.locator('tbody').getByRole('cell').first().dblclick()
  await expect(readModelGrid.locator('input, textarea, [contenteditable="true"]')).toHaveCount(0)
}

/** Type a new value into a grid cell and commit it. */
const editCell = async (
  page: Page,
  gridId: string,
  current: string,
  next: string
): Promise<void> => {
  const cell = page.locator(`#${gridId} tbody`).getByRole('cell', { name: current, exact: true })
  await cell.dblclick()
  const editor = page.locator(`#${gridId} td input:focus, #${gridId} td textarea:focus`)
  await expect(editor).toBeVisible()
  await editor.fill(next)
  await editor.press('Enter')
  await expect(
    page.locator(`#${gridId} tbody`).getByRole('cell', { name: next, exact: true })
  ).toBeVisible()
}

/** APP-READ-MODELS-BINDING-010 */
const expectRefusedReadLeavesPageStanding = async (page: Page): Promise<void> => {
  // WHEN: Ada opens a client page whose address holds no record id, so the read
  // model refuses the `client` param it is given
  const response = await page.goto('/clients/not-a-client')

  // THEN: the page answers, and what it draws beside the grid is there
  expect(response?.status()).toBe(200)
  await expect(page.getByTestId('client-heading')).toHaveText('Invoices of this client')

  // AND: the grid says it could not load, under its own column headers …
  const grid = page.locator('#my-client-invoices[data-component-type="data-table"]')
  await expect(grid.getByText('Couldn’t load records.')).toBeVisible()
  await expect(grid.getByRole('columnheader', { name: 'Number' })).toBeVisible()
  await expect(grid.locator('tbody')).not.toContainText('F-1')

  // … and offers no Retry: asking again with the same address is refused again
  await expect(grid.getByRole('button', { name: /retry|try again/i })).toHaveCount(0)

  // AND (control): the same grid draws Ada's rows at an address that holds an id
  await page.goto('/clients/1')
  await expect
    .poll(() => gridRows(page, 'my-client-invoices'))
    .toEqual([['F-103', '3000', 'unpaid']])
}

/** What a page sent, in order: a write to a table, or a read of a read model. */
const recordWritesAndReadModelReads = (page: Page): string[] => {
  const sent: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const method = request.method()
    const written = /^\/api\/tables\/([^/]+)\//.exec(pathname)
    if (method !== 'GET' && written) sent.push(`write:${written[1]}`)
    if (method === 'GET' && pathname.startsWith('/api/read-models/')) sent.push('read')
    if (method === 'POST' && pathname === '/api/reads') {
      const body = request.postDataJSON() as {
        readonly reads?: readonly { path?: string }[]
      } | null
      const reads = (body?.reads ?? []).filter((read) => read.path?.startsWith('/api/read-models/'))
      sent.push(...reads.map(() => 'read'))
    }
  })
  return sent
}

/** APP-READ-MODELS-BINDING-011 */
const expectOnlyConcernedWritesReadAgain = async (page: Page): Promise<void> => {
  // GIVEN: the ledger, its figure drawn from the read model over invoices
  await page.goto('/ledger')
  const figure = page.getByTestId('ledger-kpi').locator('[data-role="kpi-value"]')
  await expect(figure).toHaveText('7,200')
  const sent = recordWritesAndReadModelReads(page)

  // WHEN: Ada rewrites a memo, a table the read model does not read
  await editCell(page, 'ledger-memos', 'Call Northwind on Monday', 'Call Northwind on Tuesday')
  // A read that write would cause leaves with its refresh; give it a second to show
  await page.waitForTimeout(1000)

  // AND: then raises an unpaid invoice, a table it does read
  await editCell(page, 'ledger-invoices', '1200', '1300')

  // THEN (control): the figure follows the invoice, read again after that write
  await expect(figure).toHaveText('7,300')
  const invoiceWrite = sent.indexOf('write:invoices')
  expect(invoiceWrite).toBeGreaterThan(-1)
  expect(sent.slice(invoiceWrite + 1)).toContain('read')

  // AND: the memo's write sent no read of the read model
  expect(sent.slice(0, invoiceWrite)).toEqual(['write:memos'])
}

/** APP-READ-MODELS-BINDING-012 */
const expectFooterNeverTotalsOnePage = async (page: Page): Promise<void> => {
  // WHEN: Ada opens the totals page: the two regions in one grid, and one region
  // per page in the other, each with a footer summing the unpaid column
  await page.goto('/totals')
  const footerOf = (id: string) =>
    page.locator(`#${id} [data-summary="true"] [data-summary-field="unpaid_total"]`)

  // THEN (control): the grid holding the whole answer sums it
  await expect.poll(() => gridRows(page, 'regions-whole')).toHaveLength(2)
  await expect(footerOf('regions-whole')).toContainText('7200')

  // AND: the grid showing one page of two shows no figure: never the page's own sum
  await expect(page.locator('#regions-paged tbody tr').first()).toContainText('EU')
  await expect(footerOf('regions-paged')).not.toContainText(/\d/)
}

/** APP-READ-MODELS-BINDING-013 */
const expectServerDrawnRowsFollowWrite = async (page: Page): Promise<void> => {
  // GIVEN: the directory, its cards and its list drawn by the server from the
  // read model over clients
  await page.goto('/directory')
  await expect(page.getByTestId('directory-card-Umbra')).toHaveText('Umbra — CA')
  const list = page.locator('#directory-list')
  await expect(list.getByText('CA', { exact: true })).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { stayed?: boolean }).stayed = true
  })

  // WHEN: Ada corrects Umbra's country in the grid over the clients table
  await editCell(page, 'directory-clients', 'CA', 'US')

  // THEN: the card and the list row show the new answer …
  await expect(page.getByTestId('directory-card-Umbra')).toHaveText('Umbra — US')
  await expect(list.getByText('US', { exact: true })).toBeVisible()
  await expect(list.getByText('CA', { exact: true })).toHaveCount(0)

  // … on the page she was on: the document was not loaded again
  expect(
    await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed === true)
  ).toBe(true)
}

/** APP-READ-MODELS-BINDING-014 */
const expectListBoardAndGalleryDrawAnswer = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  const unpaid = ['F-101', 'F-103', 'F-104', 'F-105']

  // WHEN: the views page is fetched as HTML, before any script runs
  const html = await (await request.get('/views')).text()

  // THEN: the list's rows are in it, in the read model's order
  const listHtml = html.slice(html.indexOf('id="unpaid-list"'), html.indexOf('id="unpaid-board"'))
  const places = unpaid.map((number) => listHtml.indexOf(`>${number}<`))
  expect(places.every((place) => place > -1)).toBe(true)
  expect(places).toEqual(places.toSorted((a, b) => a - b))
  expect(listHtml).not.toContain('F-102')

  // WHEN: Ada opens the page
  await page.goto('/views')

  // THEN: the list, the board and the gallery each draw the four unpaid invoices
  for (const id of ['unpaid-list', 'unpaid-board', 'unpaid-gallery']) {
    for (const number of unpaid) {
      await expect(page.locator(`#${id}`).getByText(number, { exact: true })).toBeVisible()
    }
    await expect(page.locator(`#${id}`).getByText('F-102', { exact: true })).toHaveCount(0)
  }

  // AND: the board sorts them into a column per region of the answer
  const board = page.locator('#unpaid-board')
  await expect(board).toContainText(/EU\s*2\s*F-101\s*F-103/)
  await expect(board).toContainText(/NA\s*2\s*F-104\s*F-105/)

  // AND: a list the server drew starts from the page: once it runs, it has sent
  // no read of its read model
  const sent = recordWritesAndReadModelReads(page)
  await page.goto('/directory')
  await waitForIslandReady(page, '#directory-list')
  await expect(
    page.locator('#directory-list').getByText('Northwind', { exact: true })
  ).toBeVisible()
  // A read the list would send at its start leaves at once; give it a second to show
  await page.waitForTimeout(1000)
  expect(sent).toEqual([])
}

// ─── `sovrium validate` (006, 007) ──────────────────────────────────────────

const validate = async (
  app: Record<string, unknown>
): Promise<{
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The desk with one more page holding the given component. */
const deskWithComponent = (component: Record<string, unknown>): Record<string, unknown> => ({
  ...DESK_APP,
  pages: [
    ...DESK_APP.pages,
    {
      name: 'extra',
      path: '/extra',
      meta: { lang: 'en-US', title: 'Extra', description: 'A page under test' },
      components: [component],
    },
  ],
})

/** APP-READ-MODELS-BINDING-006 */
const expectBrokenBindingsRefused = async (): Promise<void> => {
  // GIVEN: the desk validates (the control)
  const control = await validate(DESK_APP)
  expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)

  const refusals: ReadonlyArray<{
    readonly component: Record<string, unknown>
    readonly mentions: readonly string[]
  }> = [
    // an unknown read model
    {
      component: { type: 'table', dataSource: { readModel: 'aged-debt' } },
      mentions: ['aged-debt'],
    },
    // a param the read model does not declare
    {
      component: {
        type: 'table',
        dataSource: { readModel: 'client-cards', params: { country: 'FR' } },
      },
      mentions: ['client-cards', 'country'],
    },
    // a required param left out
    {
      component: { type: 'table', dataSource: { readModel: 'client-invoices-of' } },
      mentions: ['client-invoices-of', 'client'],
    },
    // a column the answer does not have
    {
      component: {
        type: 'table',
        dataSource: { readModel: 'unpaid-by-region' },
        columns: [{ field: 'vat_total', label: 'VAT' }],
      },
      mentions: ['vat_total'],
    },
    // a KPI showing a column the answer does not have
    {
      component: {
        type: 'kpi',
        label: 'VAT',
        dataSource: { readModel: 'receivables', value: 'vat_total' },
      },
      mentions: ['vat_total'],
    },
    // a form bound to a read model
    {
      component: { type: 'form', dataSource: { readModel: 'client-cards' } },
      mentions: ['client-cards'],
    },
    // a grid declaring itself writable over a read model
    {
      component: { type: 'table', readOnly: false, dataSource: { readModel: 'client-cards' } },
      mentions: ['client-cards', 'readOnly'],
    },
  ]

  // WHEN / THEN: each is refused, naming what is wrong
  for (const { component, mentions } of refusals) {
    const { stdout, stderr, exitCode } = await validate(deskWithComponent(component))
    const output = `${stdout}\n${stderr}`
    expect(exitCode, `accepted: ${JSON.stringify(component)}\n${output}`).toBe(1)
    for (const mention of mentions) expect(output).toContain(mention)
  }
}

/** An app reading two webhook automations from a page: one only reads, one writes. */
const WEBHOOK_SOURCED_APP = {
  name: 'webhook-sourced-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'region', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
      ],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'page_visits',
      fields: [{ name: 'page', type: 'single-line-text' }],
      permissions: { read: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'unpaid-report',
      trigger: { type: 'webhook', method: 'GET', auth: { type: 'session' } },
      actions: [
        {
          name: 'totals',
          type: 'record',
          operator: 'aggregate',
          props: {
            table: 'invoices',
            groupBy: 'region',
            aggregations: [{ field: 'amount', op: 'sum' }],
          },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { rows: '{{steps.totals.rows}}' } },
        },
      ],
    },
    {
      name: 'visit-log',
      trigger: { type: 'webhook', method: 'GET', auth: { type: 'session' } },
      actions: [
        {
          name: 'remember',
          type: 'record',
          operator: 'create',
          props: { table: 'page_visits', data: { page: 'receivables' } },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: { status: 200, body: { rows: [] } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'receivables',
      path: '/receivables',
      meta: { lang: 'en-US', title: 'Receivables', description: 'What clients owe' },
      components: [
        {
          type: 'table',
          dataSource: {
            system: { endpoint: '/api/automations/unpaid-report/webhook', rowsKey: 'rows' },
          },
          columns: [{ field: 'region', label: 'Region' }],
        },
        {
          type: 'table',
          dataSource: {
            system: { endpoint: '/api/automations/visit-log/webhook', rowsKey: 'rows' },
          },
          columns: [{ field: 'page', label: 'Page' }],
        },
      ],
    },
  ],
} as const satisfies AppEncoded

/** APP-READ-MODELS-BINDING-007 */
const expectHintForReadOnlyWebhookSource = async (): Promise<void> => {
  // WHEN: the app reading two webhook automations is validated
  const { stdout, stderr, exitCode } = await validate(WEBHOOK_SOURCED_APP)

  // THEN: it is valid …
  expect(exitCode, `${stdout}\n${stderr}`).toBe(0)

  // … with one warning naming the read-only automation, its page and the replacement
  const warnings = stderr.split('\n').filter((line) => line.startsWith('Warning:'))
  const hint = warnings.filter((line) => line.includes('unpaid-report'))
  expect(hint).toHaveLength(1)
  expect(hint[0]).toContain('receivables')
  expect(hint[0]).toContain('readModels')

  // AND: nothing about the automation that writes, which a read model could not replace
  expect(warnings.join('\n')).not.toContain('visit-log')
}

// ─── Tests ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-READ-MODELS-READ-MODEL-BINDINGS: a component shows a read model by name', () => {
  test(
    'APP-READ-MODELS-BINDING-001: should draw one grid row per group, the reader seeing only her own totals',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should draw one grid row per group, the reader seeing only her own totals
      await expectGridDrawsGroupsPerReader(page, signIn)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-002: should show in a KPI the column its value names',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should show in a KPI the column its value names
      await expectKpiShowsNamedColumn(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-003: should draw one chart bar per row of the answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should draw one chart bar per row of the answer
      await expectChartDrawsAnswerRows(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-004: should read params from the page path and the signed-in person',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should read params from the page path and the signed-in person
      await expectParamsFromPathAndReader(page, signIn)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-005: should draw a server-side row template from a read model into the HTML',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should draw a server-side row template from a read model into the HTML
      await expectServerDrawnCardsInHtml(page, request)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-006: should refuse at validate an unknown read model, an undeclared or missing required param, a column the answer does not have, a form bound to a read model and an editable grid',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the desk validates; each broken binding is refused
      // WHEN: each config is validated
      // THEN: it should refuse at validate an unknown read model, an undeclared or missing required param, a column the answer does not have, a form bound to a read model and an editable grid
      await expectBrokenBindingsRefused()
    }
  )

  test(
    'APP-READ-MODELS-BINDING-007: should warn at validate about a page source that is a read-only webhook automation',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: one warning for the automation that only reads, none for the one that writes
      // WHEN: each config is validated
      // THEN: it should warn at validate about a page source that is a read-only webhook automation
      await expectHintForReadOnlyWebhookSource()
    }
  )

  test(
    'APP-READ-MODELS-BINDING-008: should offer nothing that writes on a grid bound to a read model',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (who may write invoices) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should offer nothing that writes on a grid bound to a read model
      await expectNothingWritesOnReadModelGrid(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-009: should arrive with the answers of its read models, each read once and none by a request of its own: an answer the server had not finished in time joins its read in a batch after load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should arrive with the answers of its read models
      await expectPageArrivesWithItsReadModelAnswers(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-010: should leave the page standing when a read model refuses its read, the grid saying it could not load and offering no Retry',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads and writes this criterion describes
      // THEN: it should leave the page standing when a read model refuses its read, the grid saying it could not load and offering no Retry
      await expectRefusedReadLeavesPageStanding(page)
    }
  )

  test.fixme(
    'APP-READ-MODELS-BINDING-011: should read a bound read model again after a write to a table it reads, and send no read of it after a write to any other table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads and writes this criterion describes
      // THEN: it should read a bound read model again after a write to a table it reads, and send no read of it after a write to any other table
      await expectOnlyConcernedWritesReadAgain(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-012: should sum a read-model grid footer over the whole answer, and show no figure when the grid holds one page of several',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads and writes this criterion describes
      // THEN: it should sum a read-model grid footer over the whole answer, and show no figure when the grid holds one page of several
      await expectFooterNeverTotalsOnePage(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-013: should redraw the rows the server drew from a read model after a write to a table it reads, without loading the document again',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads and writes this criterion describes
      // THEN: it should redraw the rows the server drew from a read model after a write to a table it reads, without loading the document again
      await expectServerDrawnRowsFollowWrite(page)
    }
  )

  test(
    'APP-READ-MODELS-BINDING-014: should draw a read model in a list, a board and a gallery, the list in the HTML of the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the receivables desk, Ada (admin) signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads and writes this criterion describes
      // THEN: it should draw a read model in a list, a board and a gallery, the list in the HTML of the page
      await expectListBoardAndGalleryDrawAnswer(page, request)
    }
  )

  // The file's ONE regression: one boot of the desk serves every step after the
  // two that only run `sovrium validate`.
  test(
    'APP-READ-MODELS-BINDING-REGRESSION: a page drawn from read models shows each reader her own answer, and nothing on it writes',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // No boot: validate runs on files
      await test.step('APP-READ-MODELS-BINDING-006: broken bindings refused at validate', async () => {
        await expectBrokenBindingsRefused()
      })

      await test.step('APP-READ-MODELS-BINDING-007: a hint for a read-only webhook source', async () => {
        await expectHintForReadOnlyWebhookSource()
      })

      // One boot of the desk serves the rest; Ada is signed in
      await bootDesk({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      await test.step('APP-READ-MODELS-BINDING-001: a grid of groups, per reader', async () => {
        await expectGridDrawsGroupsPerReader(page, signIn)
      })

      await test.step('APP-READ-MODELS-BINDING-002: a KPI shows its named column', async () => {
        await expectKpiShowsNamedColumn(page)
      })

      await test.step('APP-READ-MODELS-BINDING-003: a chart bar per row', async () => {
        await expectChartDrawsAnswerRows(page)
      })

      await test.step('APP-READ-MODELS-BINDING-004: params from the path and the reader', async () => {
        await expectParamsFromPathAndReader(page, signIn)
      })

      await test.step('APP-READ-MODELS-BINDING-005: server-drawn cards in the HTML', async () => {
        await expectServerDrawnCardsInHtml(page, request)
      })

      await test.step('APP-READ-MODELS-BINDING-008: nothing writes on a read-model grid', async () => {
        await expectNothingWritesOnReadModelGrid(page)
      })

      await test.step('APP-READ-MODELS-BINDING-009: the page arrives with its read models’ answers', async () => {
        await expectPageArrivesWithItsReadModelAnswers(page)
      })

      await test.step('APP-READ-MODELS-BINDING-010: a refused read leaves the page standing', async () => {
        await expectRefusedReadLeavesPageStanding(page)
      })

      await test.step('APP-READ-MODELS-BINDING-014: a list, a board and a gallery draw the answer', async () => {
        await expectListBoardAndGalleryDrawAnswer(page, request)
      })

      await test.step('APP-READ-MODELS-BINDING-012: a footer never totals one page as the answer', async () => {
        await expectFooterNeverTotalsOnePage(page)
      })

      // Last: it changes a client's country
      await test.step('APP-READ-MODELS-BINDING-013: server-drawn rows follow a write', async () => {
        await expectServerDrawnRowsFollowWrite(page)
      })
    }
  )
})
