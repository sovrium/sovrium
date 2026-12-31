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
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, APIResponse } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for query read models: a read across tables declared once, read
 * with each reader's permissions.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/read-models/query-read-models.md
 *   → US-PAGES-DATA-LOADING-READ-MODELS-QUERY-READ-MODELS
 * Schema: src/domain/models/app/read-models/ (root key `readModels`, kind `query`)
 * Wire contract: src/domain/models/api/tables/read-models.ts
 *
 * The oracle of every permission criterion is the records API: a read model
 * may answer a reader nothing she could not read there. Each refusal is paired
 * with a positive control (an admin, or a readable sibling) so a read model
 * that answers nothing cannot pass by agreeing with a refusal.
 *
 * Boots: the consultancy ledger on PostgreSQL (001 to 012, 017 to 020, 026),
 * the same ledger on SQLite, spawned because an in-process worker stays bound
 * to one engine (013, 027, and 020 in the regression), a noticeboard with no
 * sign-in (014, 028), and an agency run on Paris time, spawned on both engines
 * because the operator zone is read from the server's environment (023 to
 * 025). 015, 016, 021 and 022 run `sovrium validate` and boot nothing.
 */

// ─── The consultancy ledger ─────────────────────────────────────────────────

/**
 * A small consultancy. Everyone signed in reads the clients, the projects and
 * the invoices; a member reads only the invoices she owns, never their margin.
 * Contracts and payroll are kept to admins.
 */
const LEDGER_TABLES = [
  {
    name: 'clients',
    fields: [
      { name: 'name', type: 'single-line-text' },
      { name: 'country', type: 'single-line-text' },
      {
        name: 'invoices',
        type: 'relationship',
        relatedTable: 'invoices',
        relationType: 'one-to-many',
        foreignKey: 'client',
      },
      {
        name: 'projects',
        type: 'relationship',
        relatedTable: 'projects',
        relationType: 'one-to-many',
        foreignKey: 'client',
      },
      {
        name: 'contracts',
        type: 'relationship',
        relatedTable: 'contracts',
        relationType: 'one-to-many',
        foreignKey: 'client',
      },
    ],
    permissions: { read: 'authenticated' },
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
      { name: 'amount', type: 'integer' },
      { name: 'margin', type: 'integer' },
      { name: 'status', type: 'single-line-text' },
      { name: 'owner', type: 'user' },
      { name: 'issued_on', type: 'date' },
    ],
    permissions: { read: 'authenticated', fields: [{ field: 'margin', read: ['admin'] }] },
    rowLevelPermissions: {
      read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
    },
  },
  {
    name: 'projects',
    fields: [
      { name: 'title', type: 'single-line-text' },
      {
        name: 'client',
        type: 'relationship',
        relatedTable: 'clients',
        relationType: 'many-to-one',
      },
      { name: 'status', type: 'single-line-text' },
    ],
    permissions: { read: 'authenticated' },
  },
  {
    name: 'contracts',
    fields: [
      { name: 'title', type: 'single-line-text' },
      {
        name: 'client',
        type: 'relationship',
        relatedTable: 'clients',
        relationType: 'many-to-one',
      },
    ],
    permissions: { read: ['admin'] },
  },
  {
    name: 'payroll',
    fields: [
      { name: 'employee', type: 'single-line-text' },
      { name: 'salary', type: 'integer' },
    ],
    permissions: { read: ['admin'] },
  },
] as const

const LEDGER_READ_MODELS = [
  {
    name: 'unpaid-by-client',
    kind: 'query',
    table: 'invoices',
    where: [{ field: 'status', operator: 'neq', value: 'paid' }],
    groupBy: ['client'],
    metrics: [
      { name: 'unpaid_total', op: 'sum', field: 'amount' },
      { name: 'invoice_count', op: 'count' },
    ],
    sort: [{ field: 'unpaid_total', direction: 'desc' }],
  },
  {
    name: 'client-overview',
    kind: 'query',
    params: [{ name: 'country', type: 'text' }],
    table: 'clients',
    fields: ['name', 'country'],
    include: [
      {
        field: 'projects',
        as: 'open_projects',
        fields: ['title'],
        where: [{ field: 'status', operator: 'eq', value: 'open' }],
      },
      {
        field: 'invoices',
        as: 'billing',
        metrics: [{ name: 'unpaid', op: 'sum', field: 'amount' }],
        where: [{ field: 'status', operator: 'neq', value: 'paid' }],
      },
    ],
    computed: [{ name: 'label', formula: "CONCAT(name, ' (', country, ')')" }],
    where: [{ field: 'country', operator: 'eq', value: '$params.country' }],
    sort: [{ field: 'name', direction: 'asc' }],
  },
  {
    name: 'invoice-margins',
    kind: 'query',
    table: 'invoices',
    fields: ['number', 'amount', 'margin'],
    computed: [{ name: 'margin_rate', formula: 'margin * 100 / amount' }],
    sort: [{ field: 'number', direction: 'asc' }],
  },
  {
    name: 'margin-by-client',
    kind: 'query',
    table: 'invoices',
    groupBy: ['client'],
    metrics: [
      { name: 'margin_total', op: 'sum', field: 'margin' },
      { name: 'invoice_count', op: 'count' },
    ],
  },
  {
    name: 'invoices-by-margin',
    kind: 'query',
    table: 'invoices',
    groupBy: ['margin'],
    metrics: [{ name: 'invoice_count', op: 'count' }],
  },
  {
    name: 'client-contracts',
    kind: 'query',
    table: 'clients',
    fields: ['name'],
    include: [{ field: 'contracts', as: 'contracts', fields: ['title'] }],
    sort: [{ field: 'name', direction: 'asc' }],
  },
  {
    name: 'salaries',
    kind: 'query',
    params: [{ name: 'minimum', type: 'number' }],
    table: 'payroll',
    fields: ['employee', 'salary'],
    where: [{ field: 'salary', operator: 'gte', value: '$params.minimum' }],
  },
  {
    name: 'client-invoices',
    kind: 'query',
    params: [
      { name: 'client', type: 'id', required: true },
      { name: 'status', type: 'text' },
    ],
    table: 'invoices',
    fields: ['number', 'amount', 'status'],
    where: [
      { field: 'client', operator: 'eq', value: '$params.client' },
      { field: 'status', operator: 'eq', value: '$params.status' },
    ],
    sort: [{ field: 'number', direction: 'asc' }],
  },
  {
    name: 'my-invoices',
    kind: 'query',
    table: 'invoices',
    fields: ['number'],
    where: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
    sort: [{ field: 'number', direction: 'asc' }],
  },
  {
    name: 'revenue-by-month',
    kind: 'query',
    table: 'invoices',
    groupBy: [{ field: 'issued_on', bucket: 'month' }],
    metrics: [{ name: 'revenue', op: 'sum', field: 'amount' }],
  },
  {
    // The author's own condition on the margin a member may not read (020)
    name: 'well-margined-invoices',
    kind: 'query',
    table: 'invoices',
    fields: ['number'],
    where: [{ field: 'margin', operator: 'gte', value: 250 }],
    sort: [{ field: 'number', direction: 'asc' }],
  },
  {
    // Every project of each client, listed and counted (026)
    name: 'client-project-list',
    kind: 'query',
    table: 'clients',
    fields: ['name'],
    include: [
      { field: 'projects', as: 'project_titles', fields: ['title'] },
      {
        field: 'projects',
        as: 'project_stats',
        metrics: [{ name: 'project_count', op: 'count' }],
      },
    ],
    sort: [{ field: 'name', direction: 'asc' }],
  },
] as const

const LEDGER_APP = {
  name: 'consultancy-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: LEDGER_TABLES,
  readModels: LEDGER_READ_MODELS,
} as const satisfies AppEncoded

const ADA = { email: 'ada@ledger.example', password: 'LedgerAdmin123!', name: 'Ada Brandt' }
const MAX = { email: 'max@ledger.example', password: 'LedgerMember123!', name: 'Max Okafor' }

interface AuthResult {
  readonly user: { readonly id: string }
}

interface LedgerFixtures {
  readonly startServerWithSchema: (
    app: typeof LEDGER_APP,
    options?: {
      readonly env?: Readonly<Record<string, string>>
      readonly databaseEngine?: 'sqlite'
      readonly mode?: 'spawn'
      readonly freshDatabase?: boolean
    }
  ) => Promise<unknown>
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: typeof ADA) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data: typeof MAX) => Promise<AuthResult>
}

/** Send a batch create as the signed-in admin and expect it stored. */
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

/** The six invoices, their owner named by who holds the account. */
const INVOICES = [
  {
    number: 'F-001',
    client: 1,
    amount: 1200,
    margin: 300,
    status: 'unpaid',
    owner: 'max',
    issuedOn: '2026-01-15',
  },
  {
    number: 'F-002',
    client: 1,
    amount: 800,
    margin: 200,
    status: 'paid',
    owner: 'max',
    issuedOn: '2026-01-20',
  },
  {
    number: 'F-003',
    client: 1,
    amount: 3000,
    margin: 900,
    status: 'unpaid',
    owner: 'ada',
    issuedOn: '2026-02-03',
  },
  {
    number: 'F-004',
    client: 2,
    amount: 500,
    margin: 100,
    status: 'unpaid',
    owner: 'max',
    issuedOn: '2026-02-10',
  },
  {
    number: 'F-005',
    client: 2,
    amount: 2500,
    margin: 700,
    status: 'unpaid',
    owner: 'ada',
    issuedOn: '2026-03-01',
  },
  {
    number: 'F-006',
    client: 3,
    amount: 400,
    margin: 50,
    status: 'paid',
    owner: 'ada',
    issuedOn: '2026-03-12',
  },
] as const

/**
 * Boot the ledger, create Ada (admin) and Max (member), and store the ledger
 * through the records API as Ada, so the same seed runs on both engines. Max
 * is signed in when it returns.
 *
 * Unpaid invoices: Northwind 1,200 (Max) + 3,000 (Ada); Umbra 500 (Max) +
 * 2,500 (Ada); Kestrel none. Max owns F-001, F-002 and F-004.
 */
const bootLedger = async (
  fixtures: LedgerFixtures,
  options: { readonly databaseEngine?: 'sqlite'; readonly mode?: 'spawn' } = {}
): Promise<{ readonly ada: AuthResult; readonly max: AuthResult }> => {
  await fixtures.startServerWithSchema(LEDGER_APP, {
    ...options,
    env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
  })
  const max = await fixtures.createAuthenticatedMember(MAX)
  const ada = await fixtures.createAuthenticatedAdmin(ADA)
  const { request } = fixtures

  await createAll(request, 'clients', [
    { name: 'Northwind', country: 'FR' },
    { name: 'Umbra', country: 'DE' },
    { name: 'Kestrel', country: 'FR' },
  ])
  const owners = { max: max.user.id, ada: ada.user.id }
  await createAll(
    request,
    'invoices',
    INVOICES.map(({ owner, issuedOn, ...fields }) => ({
      ...fields,
      owner: owners[owner],
      issued_on: issuedOn,
    }))
  )
  await createAll(request, 'projects', [
    { title: 'Atlas portal', client: 1, status: 'open' },
    { title: 'Billing audit', client: 1, status: 'closed' },
    { title: 'Crane rollout', client: 2, status: 'open' },
  ])
  await createAll(request, 'contracts', [{ title: 'Framework agreement 2026', client: 1 }])
  await createAll(request, 'payroll', [{ employee: 'Ada Brandt', salary: 98_000 }])
  return { ada, max }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

interface ReadModelAnswer {
  readonly rows: ReadonlyArray<Record<string, unknown>>
  readonly pagination: { readonly total: number; readonly limit: number; readonly offset: number }
}

/** `GET /api/read-models/:name` with the given query parameters. */
const readModel = (
  request: APIRequestContext,
  name: string,
  query: Readonly<Record<string, string>> = {}
): Promise<APIResponse> => {
  const search = new URLSearchParams(query).toString()
  return request.get(`/api/read-models/${name}${search ? `?${search}` : ''}`)
}

/** The rows of an answer that must have been 200. */
const rowsOf = async (response: APIResponse): Promise<ReadModelAnswer['rows']> => {
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as ReadModelAnswer).rows
}

/** Switch the request context to Ada or to Max. */
type SignIn = (data: { readonly email: string; readonly password: string }) => Promise<unknown>

/** The statements a request ran, from `X-Sovrium-Db-Queries`. */
const statementsOf = (response: APIResponse): number =>
  Number(response.headers()['x-sovrium-db-queries'])

// ─── Criteria on the ledger ─────────────────────────────────────────────────

/** API-READ-MODELS-QUERY-001 */
const expectGroupedRowsInDeclaredOrder = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada, an admin, reads the unpaid totals per client
  const response = await readModel(request, 'unpaid-by-client')

  // THEN: one row per client owing something, largest first, with its count …
  const body = (await response.json()) as ReadModelAnswer
  expect(response.status(), JSON.stringify(body)).toBe(200)
  expect(body.rows).toEqual([
    { client: '1', unpaid_total: 4200, invoice_count: 2 },
    { client: '2', unpaid_total: 3000, invoice_count: 2 },
  ])

  // … and where the page sits among them
  expect(body.pagination).toMatchObject({ total: 2, offset: 0 })
}

/** API-READ-MODELS-QUERY-002 */
const expectRowsWithIncludesRollupAndComputed = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ada reads the client overview
  const rows = await rowsOf(await readModel(request, 'client-overview'))

  // THEN: each client carries its fields, its open projects, its unpaid
  // rollup and its label, in name order
  expect(rows).toEqual([
    {
      id: '3',
      name: 'Kestrel',
      country: 'FR',
      open_projects: [],
      billing: { unpaid: null },
      label: 'Kestrel (FR)',
    },
    {
      id: '1',
      name: 'Northwind',
      country: 'FR',
      open_projects: [{ title: 'Atlas portal' }],
      billing: { unpaid: 4200 },
      label: 'Northwind (FR)',
    },
    {
      id: '2',
      name: 'Umbra',
      country: 'DE',
      open_projects: [{ title: 'Crane rollout' }],
      billing: { unpaid: 3000 },
      label: 'Umbra (DE)',
    },
  ])
}

/** API-READ-MODELS-QUERY-003 */
const expectFiguresCountOnlyReadableRows = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // GIVEN: Max, a member, who owns F-001, F-002 and F-004
  await signIn(MAX)

  // WHEN: he reads the unpaid totals and the client overview
  const totals = await rowsOf(await readModel(request, 'unpaid-by-client'))
  const overview = await rowsOf(await readModel(request, 'client-overview'))

  // THEN: his figures count his own invoices only …
  expect(totals).toEqual([
    { client: '1', unpaid_total: 1200, invoice_count: 1 },
    { client: '2', unpaid_total: 500, invoice_count: 1 },
  ])
  expect(overview.map((row) => [row['name'], row['billing']])).toEqual([
    ['Kestrel', { unpaid: null }],
    ['Northwind', { unpaid: 1200 }],
    ['Umbra', { unpaid: 500 }],
  ])

  // … exactly the invoices the records API lets him read
  const records = await request.get('/api/tables/invoices/records')
  expect(records.status()).toBe(200)
  const numbers = (
    (await records.json()) as {
      readonly records: ReadonlyArray<{ fields: Record<string, unknown> }>
    }
  ).records
    .map((record) => record.fields['number'])
    .toSorted()
  expect(numbers).toEqual(['F-001', 'F-002', 'F-004'])

  // AND: Ada, the positive control, still counts every invoice
  await signIn(ADA)
  expect(await rowsOf(await readModel(request, 'unpaid-by-client'))).toEqual([
    { client: '1', unpaid_total: 4200, invoice_count: 2 },
    { client: '2', unpaid_total: 3000, invoice_count: 2 },
  ])
}

/** API-READ-MODELS-QUERY-004 */
const expectUnreadableFieldAndItsDerivativesAbsent = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max reads the margins of his invoices and the margin per client
  await signIn(MAX)
  const margins = await rowsOf(await readModel(request, 'invoice-margins'))
  const perClient = await rowsOf(await readModel(request, 'margin-by-client'))

  // THEN: the margin, the rate computed from it and its total are absent …
  expect(margins.map((row) => row['number'])).toEqual(['F-001', 'F-002', 'F-004'])
  for (const row of [...margins, ...perClient]) {
    expect(Object.keys(row)).not.toContain('margin')
    expect(Object.keys(row)).not.toContain('margin_rate')
    expect(Object.keys(row)).not.toContain('margin_total')
  }
  // … while what he may read is answered
  expect(perClient).toEqual([
    { client: '1', invoice_count: 2 },
    { client: '2', invoice_count: 1 },
  ])

  // AND: Ada's rows carry all three
  await signIn(ADA)
  const adaMargins = await rowsOf(await readModel(request, 'invoice-margins'))
  expect(adaMargins[0]).toEqual({
    id: '1',
    number: 'F-001',
    amount: 1200,
    margin: 300,
    margin_rate: 25,
  })
  expect(await rowsOf(await readModel(request, 'margin-by-client'))).toContainEqual({
    client: '1',
    margin_total: 1400,
    invoice_count: 3,
  })
}

/** API-READ-MODELS-QUERY-005 */
const expectUnreadableBaseAnsweredAsUnknown = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max asks for the salaries, once plainly and once with a param of the wrong type
  await signIn(MAX)
  const salaries = await readModel(request, 'salaries')
  const salariesBadParam = await readModel(request, 'salaries', { minimum: 'a lot' })
  const unknown = await readModel(request, 'no-such-read-model')

  // THEN: all three are the same 404, the param never judged
  expect(salaries.status()).toBe(404)
  expect(salariesBadParam.status()).toBe(404)
  expect(unknown.status()).toBe(404)
  expect(await salaries.json()).toEqual(await unknown.json())
  expect(await salariesBadParam.json()).toEqual(await unknown.json())
  expect(await salaries.text()).not.toContain('98')

  // AND: Ada reads them
  await signIn(ADA)
  expect(await rowsOf(await readModel(request, 'salaries'))).toEqual([
    { id: '1', employee: 'Ada Brandt', salary: 98_000 },
  ])
}

/** API-READ-MODELS-QUERY-006 */
const expectUnreadableIncludeAbsent = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max reads the clients with their contracts
  await signIn(MAX)
  const rows = await rowsOf(await readModel(request, 'client-contracts'))

  // THEN: every client is answered, and no row carries the contracts
  expect(rows.map((row) => row['name'])).toEqual(['Kestrel', 'Northwind', 'Umbra'])
  for (const row of rows) expect(Object.keys(row)).not.toContain('contracts')
  expect(JSON.stringify(rows)).not.toContain('Framework agreement')

  // AND: Ada sees Northwind's contract
  await signIn(ADA)
  const adaRows = await rowsOf(await readModel(request, 'client-contracts'))
  expect(adaRows.find((row) => row['name'] === 'Northwind')?.['contracts']).toEqual([
    { title: 'Framework agreement 2026' },
  ])
}

/** API-READ-MODELS-QUERY-007 */
const expectGroupingByUnreadableFieldIs404 = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Max reads the invoices grouped by margin
  await signIn(MAX)
  const response = await readModel(request, 'invoices-by-margin')

  // THEN: it is the 404 of an unknown name, no margin value in it
  expect(response.status()).toBe(404)
  expect(await response.json()).toEqual(await (await readModel(request, 'nope')).json())

  // AND: Ada gets one group per margin
  await signIn(ADA)
  expect(await rowsOf(await readModel(request, 'invoices-by-margin'))).toHaveLength(6)
}

/** API-READ-MODELS-QUERY-008 */
const expectBadParamsRefusedNamingThem = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada reads a client's invoices without the client, with a client
  // that is not a record id, and with a param the read model does not take
  const missing = await readModel(request, 'client-invoices')
  const wrongType = await readModel(request, 'client-invoices', { client: 'northwind' })
  const undeclared = await readModel(request, 'client-invoices', { client: '1', colour: 'red' })

  // THEN: each is refused 400, naming the param
  for (const [response, param] of [
    [missing, 'client'],
    [wrongType, 'client'],
    [undeclared, 'colour'],
  ] as const) {
    expect(response.status(), await response.text()).toBe(400)
    const body = (await response.json()) as { readonly error: string; readonly param: string }
    expect(body.param).toBe(param)
    expect(body.error).toContain(param)
  }
}

/** API-READ-MODELS-QUERY-009 */
const expectOptionalParamDropsConditionAndSqlIsAValue = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ada reads Northwind's invoices without a status, then only the unpaid ones
  const all = await rowsOf(await readModel(request, 'client-invoices', { client: '1' }))
  const unpaid = await rowsOf(
    await readModel(request, 'client-invoices', { client: '1', status: 'unpaid' })
  )

  // THEN: without the status every Northwind invoice is answered, with it the unpaid ones
  expect(all.map((row) => row['number'])).toEqual(['F-001', 'F-002', 'F-003'])
  expect(unpaid.map((row) => row['number'])).toEqual(['F-001', 'F-003'])

  // WHEN: the status holds SQL text
  const injected = await rowsOf(
    await readModel(request, 'client-invoices', {
      client: '1',
      status: "unpaid' OR '1'='1",
    })
  )
  const dropped = await rowsOf(
    await readModel(request, 'client-invoices', {
      client: '1',
      status: "paid'; DROP TABLE invoices; --",
    })
  )

  // THEN: it is compared as a value, matching nothing, and the invoices are still there
  expect(injected).toEqual([])
  expect(dropped).toEqual([])
  const records = await request.get('/api/tables/invoices/records')
  expect(records.status()).toBe(200)
  expect(((await records.json()) as { readonly records: unknown[] }).records).toHaveLength(6)
}

/** API-READ-MODELS-QUERY-010 */
const expectCurrentUserConditionAnswersOwnRows = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Ada, then Max, read "my invoices"
  await signIn(ADA)
  const adas = await rowsOf(await readModel(request, 'my-invoices'))
  await signIn(MAX)
  const maxs = await rowsOf(await readModel(request, 'my-invoices'))

  // THEN: each gets her own, even Ada, whose role reads every invoice
  expect(adas.map((row) => row['number'])).toEqual(['F-003', 'F-005', 'F-006'])
  expect(maxs.map((row) => row['number'])).toEqual(['F-001', 'F-002', 'F-004'])
  await signIn(ADA)
}

/** API-READ-MODELS-QUERY-011 */
const expectPagingAndReaderSort = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Ada pages through the margins two by two
  const first = await readModel(request, 'invoice-margins', { limit: '2' })
  const second = await readModel(request, 'invoice-margins', { limit: '2', offset: '2' })

  // THEN: the pages follow each other, and both know the whole
  const firstBody = (await first.json()) as ReadModelAnswer
  const secondBody = (await second.json()) as ReadModelAnswer
  expect(firstBody.rows.map((row) => row['number'])).toEqual(['F-001', 'F-002'])
  expect(secondBody.rows.map((row) => row['number'])).toEqual(['F-003', 'F-004'])
  expect(firstBody.pagination).toMatchObject({ total: 6, limit: 2, offset: 0 })

  // WHEN: she sorts by amount, largest first
  const byAmount = await rowsOf(
    await readModel(request, 'invoice-margins', { sort: 'amount:desc', limit: '3' })
  )

  // THEN: the order is hers for this read
  expect(byAmount.map((row) => row['number'])).toEqual(['F-003', 'F-005', 'F-001'])

  // WHEN: Max sorts by the margin he may not read, and by a column that does not exist
  await signIn(MAX)
  const hidden = await readModel(request, 'invoice-margins', { sort: 'margin:desc' })
  const missing = await readModel(request, 'invoice-margins', { sort: 'colour:desc' })

  // THEN: both are the same refusal, so the sort reveals nothing
  expect(hidden.status()).toBe(400)
  expect(missing.status()).toBe(400)
  expect(((await hidden.json()) as { param: string }).param).toBe('sort')
  expect(await hidden.text()).not.toContain('300')
  await signIn(ADA)
}

/** API-READ-MODELS-QUERY-012 */
const expectStatementBudgetConstantInRows = async (
  request: APIRequestContext,
  executeQuery: (sql: string | string[]) => Promise<unknown>,
  ada: AuthResult
): Promise<void> => {
  // GIVEN: what reading one invoice and one client costs Ada
  const oneInvoice = statementsOf(await request.get('/api/tables/invoices/records/1'))
  const oneClient = statementsOf(await request.get('/api/tables/clients/records/1'))
  expect(oneInvoice).toBeGreaterThan(0)

  // WHEN: she reads the grouped totals and the overview with two includes
  const grouped = statementsOf(await readModel(request, 'unpaid-by-client'))
  const overview = statementsOf(await readModel(request, 'client-overview'))

  // THEN: each costs at most 3 statements more than one record of its base table
  expect(grouped - oneInvoice).toBeLessThanOrEqual(3)
  expect(overview - oneClient).toBeLessThanOrEqual(3)

  // WHEN: the ledger grows to 1,000 invoices and 1,000 clients
  await executeQuery([
    `INSERT INTO clients (name, country)
       SELECT 'Client ' || g, 'FR' FROM generate_series(1, 997) AS g`,
    `INSERT INTO invoices (number, client, amount, margin, status, owner, issued_on)
       SELECT 'G-' || g, 1 + (g % 1000), 100, 10, 'unpaid', '${ada.user.id}', DATE '2026-04-01'
       FROM generate_series(1, 994) AS g`,
  ])

  // THEN: the same reads cost the same number of statements
  expect(statementsOf(await readModel(request, 'unpaid-by-client', { limit: '100' }))).toBe(
    statementsOf(await readModel(request, 'unpaid-by-client'))
  )
  expect(statementsOf(await readModel(request, 'unpaid-by-client'))).toBe(grouped)
  expect(statementsOf(await readModel(request, 'client-overview'))).toBe(overview)
}

/** API-READ-MODELS-QUERY-013, the PostgreSQL half: what the SQLite boot must equal */
const ledgerAnswers = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> => ({
  unpaid: await rowsOf(await readModel(request, 'unpaid-by-client')),
  overview: await rowsOf(await readModel(request, 'client-overview')),
  months: await rowsOf(await readModel(request, 'revenue-by-month')),
})

/** API-READ-MODELS-QUERY-017 */
const expectReadSetNamesOnlyReadableTables = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  const tablesOf = (response: APIResponse): readonly string[] => {
    const raw = response.headers()['x-sovrium-read-set']
    expect(raw, 'no X-Sovrium-Read-Set on the answer').toBeDefined()
    return (JSON.parse(raw as string) as { tables: ReadonlyArray<{ table: string }> }).tables
      .map((entry) => entry.table)
      .toSorted()
  }

  // WHEN: Ada reads the clients with their contracts
  const ada = await readModel(request, 'client-contracts')

  // THEN: the read set names both tables
  expect(ada.status()).toBe(200)
  expect(tablesOf(ada)).toEqual(['clients', 'contracts'])

  // WHEN: Max reads the same
  await signIn(MAX)
  const max = await readModel(request, 'client-contracts')

  // THEN: his names the clients only, the contracts nowhere
  expect(max.status()).toBe(200)
  expect(tablesOf(max)).toEqual(['clients'])
  expect(max.headers()['x-sovrium-read-set']).not.toContain('contracts')
  await signIn(ADA)
}

/** API-READ-MODELS-QUERY-018 */
const expectNoRunWritten = async (request: APIRequestContext): Promise<void> => {
  const runCount = async (): Promise<number> => {
    const response = await request.get('/api/automations/runs')
    expect(response.status()).toBe(200)
    return ((await response.json()) as { readonly runs: readonly unknown[] }).runs.length
  }

  // GIVEN: the run history as it stands
  const before = await runCount()

  // WHEN: Ada reads three read models
  await rowsOf(await readModel(request, 'unpaid-by-client'))
  await rowsOf(await readModel(request, 'client-overview'))
  await rowsOf(await readModel(request, 'revenue-by-month'))

  // THEN: not one run was written
  expect(await runCount()).toBe(before)
}

/** API-READ-MODELS-QUERY-019 */
const expectReadModelsInApiReference = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada opens the app's API reference
  const response = await request.get('/api/openapi.json')
  expect(response.status()).toBe(200)
  const document = (await response.json()) as {
    readonly paths: Record<string, Record<string, { responses?: Record<string, unknown> }>>
  }

  // THEN: the read-model read is there with its three answers
  const read = document.paths['/api/read-models/{name}']?.['get']
  expect(read, 'GET /api/read-models/{name} is not in the API reference').toBeDefined()
  expect(Object.keys(read?.responses ?? {})).toEqual(expect.arrayContaining(['200', '400', '404']))
}

/** API-READ-MODELS-QUERY-020 */
const expectAuthorConditionOnHiddenFieldAppliedAsWritten = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Ada (signed in), who reads every margin, reads the invoices with a margin of 250 or more
  const adas = await rowsOf(await readModel(request, 'well-margined-invoices'))

  // THEN: the condition picks F-001 (300), F-003 (900) and F-005 (700)
  expect(adas.map((row) => row['number'])).toEqual(['F-001', 'F-003', 'F-005'])

  // WHEN: Max, who may not read the margin, reads the same read model
  await signIn(MAX)
  const maxs = await rowsOf(await readModel(request, 'well-margined-invoices'))

  // THEN: the author's condition still applies to his own invoices, as a
  // view's filter does: F-001 (300) stays, F-002 (200) and F-004 (100) do not …
  expect(maxs.map((row) => row['number'])).toEqual(['F-001'])

  // … and the margin itself reaches him nowhere
  expect(JSON.stringify(maxs)).not.toContain('300')
  for (const row of maxs) expect(Object.keys(row)).not.toContain('margin')
  await signIn(ADA)
}

/** API-READ-MODELS-QUERY-026 */
const expectCostBoundedByThePage = async (
  request: APIRequestContext,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<void> => {
  // GIVEN: Kestrel, which had no project, now runs 150 of them
  await executeQuery(
    `INSERT INTO projects (title, client, status)
       SELECT 'Kestrel workstream ' || g, 3, 'open' FROM generate_series(1, 150) AS g`
  )

  // WHEN: Ada reads each client with its projects listed and counted
  const rows = await rowsOf(await readModel(request, 'client-project-list'))
  const kestrel = rows.find((row) => row['name'] === 'Kestrel')
  const titles = kestrel?.['project_titles'] as ReadonlyArray<{ readonly title: string }>

  // THEN: the list holds the first 100 linked records by id, while the
  // figure counts all 150
  expect(titles).toHaveLength(100)
  expect(titles[0]).toEqual({ title: 'Kestrel workstream 1' })
  expect(titles[99]).toEqual({ title: 'Kestrel workstream 100' })
  expect(kestrel?.['project_stats']).toEqual({ project_count: 150 })

  // WHEN: she asks for a page 10,000 rows in, then one row further
  const deepest = await readModel(request, 'invoice-margins', { offset: '10000' })
  const beyond = await readModel(request, 'invoice-margins', { offset: '10001' })

  // THEN: the first is an empty page, the second is refused naming the offset
  expect(await rowsOf(deepest)).toEqual([])
  expect(beyond.status(), await beyond.text()).toBe(400)
  const body = (await beyond.json()) as { readonly error: string; readonly param: string }
  expect(body.param).toBe('offset')
  expect(body.error).toContain('10000')
}

/**
 * API-READ-MODELS-QUERY-027: grow the ledger to 1,000 invoices and 1,000
 * clients through the records API, so the same growth runs on SQLite, and
 * check the statement count did not move.
 */
const expectSqliteStatementBudgetConstantInRows = async (
  request: APIRequestContext,
  ada: AuthResult
): Promise<void> => {
  // GIVEN: what reading one invoice and one client costs Ada on SQLite
  const oneInvoice = statementsOf(await request.get('/api/tables/invoices/records/1'))
  const oneClient = statementsOf(await request.get('/api/tables/clients/records/1'))
  expect(oneInvoice).toBeGreaterThan(0)

  // WHEN: she reads the grouped totals and the overview with two includes
  const grouped = statementsOf(await readModel(request, 'unpaid-by-client'))
  const overview = statementsOf(await readModel(request, 'client-overview'))

  // THEN: each costs at most 3 statements more than one record of its base table
  expect(grouped - oneInvoice).toBeLessThanOrEqual(3)
  expect(overview - oneClient).toBeLessThanOrEqual(3)

  // WHEN: the ledger grows to 1,000 clients and 1,000 invoices
  await createAll(
    request,
    'clients',
    Array.from({ length: 997 }, (_, i) => ({ name: `Client ${String(i + 1)}`, country: 'FR' }))
  )
  await createAll(
    request,
    'invoices',
    Array.from({ length: 994 }, (_, i) => ({
      number: `G-${String(i + 1)}`,
      client: 1 + ((i + 1) % 1000),
      amount: 100,
      margin: 10,
      status: 'unpaid',
      owner: ada.user.id,
      issued_on: '2026-04-01',
    }))
  )

  // THEN: the same reads cost the same number of statements
  expect(statementsOf(await readModel(request, 'unpaid-by-client'))).toBe(grouped)
  expect(statementsOf(await readModel(request, 'client-overview'))).toBe(overview)
  expect(statementsOf(await readModel(request, 'unpaid-by-client', { limit: '100' }))).toBe(grouped)
}

// ─── The noticeboard, with no sign-in (014) ─────────────────────────────────

const NOTICEBOARD_APP = {
  name: 'village-noticeboard',
  tables: [
    {
      name: 'notices',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'category', type: 'single-line-text' },
      ],
      permissions: { read: 'all' },
    },
    {
      name: 'council_minutes',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      // Small ads: the board shows the approved ones, never the seller's phone
      name: 'classifieds',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'state', type: 'single-select', options: ['pending', 'approved'] },
        { name: 'price', type: 'integer' },
        { name: 'phone', type: 'single-line-text' },
      ],
      permissions: { read: 'all', fields: [{ field: 'phone', read: 'authenticated' }] },
      rowLevelPermissions: {
        read: { when: { field: 'state', operator: 'eq', value: 'approved' } },
      },
    },
  ],
  readModels: [
    {
      name: 'notices-by-category',
      kind: 'query',
      table: 'notices',
      groupBy: ['category'],
      metrics: [{ name: 'notice_count', op: 'count' }],
      sort: [{ field: 'category', direction: 'asc' }],
    },
    { name: 'minutes', kind: 'query', table: 'council_minutes', fields: ['title'] },
    {
      name: 'classified-list',
      kind: 'query',
      table: 'classifieds',
      fields: ['title', 'price', 'phone'],
      sort: [{ field: 'title', direction: 'asc' }],
    },
    {
      name: 'classified-totals',
      kind: 'query',
      table: 'classifieds',
      metrics: [
        { name: 'ad_count', op: 'count' },
        { name: 'asking_total', op: 'sum', field: 'price' },
      ],
    },
  ],
} as const

const SEED_NOTICEBOARD = [
  `INSERT INTO notices (title, category) VALUES
     ('Fete on Saturday', 'events'), ('Library closed Monday', 'services'),
     ('Choir rehearsal', 'events')`,
  `INSERT INTO council_minutes (title) VALUES ('Budget for the new bus shelter')`,
  `INSERT INTO classifieds (title, state, price, phone) VALUES
     ('Bicycle, red', 'approved', 80, '+33 6 39 98 33 44'),
     ('Garden table', 'approved', 45, '+33 6 39 98 77 88'),
     ('Vintage radio', 'pending', 900, '+33 6 39 98 11 22')`,
]

/** API-READ-MODELS-QUERY-014 */
const expectVisitorReadsOnlyPublicReadModels = async (
  visitor: APIRequestContext
): Promise<void> => {
  // WHEN: a visitor reads the notices per category, then the minutes
  const notices = await rowsOf(await readModel(visitor, 'notices-by-category'))
  const minutes = await readModel(visitor, 'minutes')

  // THEN: the public notices are counted, the minutes are a 404 that says nothing
  expect(notices).toEqual([
    { category: 'events', notice_count: 2 },
    { category: 'services', notice_count: 1 },
  ])
  expect(minutes.status()).toBe(404)
  expect(await minutes.text()).not.toContain('bus shelter')
}

/** API-READ-MODELS-QUERY-028 */
const expectVisitorJudgedAsTheRecordsApiJudgesHer = async (
  visitor: APIRequestContext
): Promise<void> => {
  // GIVEN: what the records API lets a visitor read of the small ads
  const records = await visitor.get('/api/tables/classifieds/records')
  expect(records.status(), await records.text()).toBe(200)
  const listed = (
    (await records.json()) as {
      readonly records: ReadonlyArray<{ readonly fields: Record<string, unknown> }>
    }
  ).records
    .map((record) => record.fields)
    .toSorted((a, b) => String(a['title']).localeCompare(String(b['title'])))
  expect(listed.map((fields) => fields['title'])).toEqual(['Bicycle, red', 'Garden table'])
  for (const fields of listed) expect(Object.keys(fields)).not.toContain('phone')

  // WHEN: she reads the list and the totals through read models
  const rows = await rowsOf(await readModel(visitor, 'classified-list'))
  const totals = await rowsOf(await readModel(visitor, 'classified-totals'))

  // THEN: the list holds the same approved ads, with no phone …
  expect(rows.map((row) => [row['title'], row['price']])).toEqual(
    listed.map((fields) => [fields['title'], fields['price']])
  )
  for (const row of rows) expect(Object.keys(row)).not.toContain('phone')
  expect(JSON.stringify(rows)).not.toContain('+33')

  // … and the totals count only those two, never the pending radio
  expect(totals).toEqual([{ ad_count: 2, asking_total: 125 }])
}

// ─── The agency, run from Paris (023 to 025) ────────────────────────────────

/**
 * A small agency whose instance runs on Paris time (`SOVRIUM_TIMEZONE`). Deals
 * belong to a company and are staffed by consultants, many to many; a
 * consultant's day rate is for admins only.
 */
const AGENCY_APP = {
  name: 'paris-agency',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'companies',
      fields: [{ name: 'name', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
    {
      name: 'consultants',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'day_rate', type: 'integer' },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'day_rate', read: ['admin'] }] },
    },
    {
      name: 'deals',
      fields: [
        { name: 'title', type: 'single-line-text' },
        {
          name: 'client',
          type: 'relationship',
          relatedTable: 'companies',
          relationType: 'many-to-one',
          displayField: 'name',
        },
        {
          name: 'consultants',
          type: 'relationship',
          relatedTable: 'consultants',
          relationType: 'many-to-many',
        },
        { name: 'closed_at', type: 'datetime' },
        { name: 'signed_on', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
  readModels: [
    {
      name: 'deals-closed-by-day',
      kind: 'query',
      table: 'deals',
      groupBy: [{ field: 'closed_at', bucket: 'day' }],
      metrics: [{ name: 'deal_count', op: 'count' }],
    },
    {
      name: 'deals-closed-by-week',
      kind: 'query',
      table: 'deals',
      groupBy: [{ field: 'closed_at', bucket: 'week' }],
      metrics: [{ name: 'deal_count', op: 'count' }],
    },
    {
      name: 'deals-signed-by-day',
      kind: 'query',
      table: 'deals',
      groupBy: [{ field: 'signed_on', bucket: 'day' }],
      metrics: [{ name: 'deal_count', op: 'count' }],
    },
    {
      name: 'deal-clients',
      kind: 'query',
      table: 'deals',
      fields: ['title', 'client'],
      sort: [{ field: 'title', direction: 'asc' }],
    },
    {
      name: 'deals-by-client',
      kind: 'query',
      table: 'deals',
      groupBy: ['client'],
      metrics: [{ name: 'deal_count', op: 'count' }],
    },
  ],
} as const satisfies AppEncoded

/**
 * The agency with each deal's team included through the many-to-many link
 * (023). Kept apart from the app 024 and 025 boot, whose deals include no team; the regression
 * boots this one for all three.
 */
const AGENCY_TEAMS_APP = {
  ...AGENCY_APP,
  readModels: [
    ...AGENCY_APP.readModels,
    {
      name: 'deal-teams',
      kind: 'query',
      table: 'deals',
      fields: ['title'],
      include: [
        { field: 'consultants', as: 'team', fields: ['name', 'day_rate'] },
        {
          field: 'consultants',
          as: 'staffing',
          metrics: [
            { name: 'headcount', op: 'count' },
            { name: 'daily_cost', op: 'sum', field: 'day_rate' },
          ],
        },
      ],
      sort: [{ field: 'title', direction: 'asc' }],
    },
  ],
} as const satisfies AppEncoded

const IRIS = { email: 'iris@agency.example', password: 'AgencyAdmin123!', name: 'Iris Moreau' }
const NOAH = { email: 'noah@agency.example', password: 'AgencyMember123!', name: 'Noah Petit' }

interface AgencyFixtures {
  readonly startServerWithSchema: (
    app: typeof AGENCY_APP | typeof AGENCY_TEAMS_APP,
    options?: {
      readonly env?: Readonly<Record<string, string>>
      readonly databaseEngine?: 'sqlite'
      readonly mode?: 'spawn'
      readonly freshDatabase?: boolean
    }
  ) => Promise<unknown>
  readonly request: APIRequestContext
  readonly createAuthenticatedAdmin: (data: typeof IRIS) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data: typeof NOAH) => Promise<AuthResult>
}

/**
 * Boot the agency on Paris time, spawned (the operator zone is read from the
 * server's environment), create Iris (admin) and Noah (member), and store the
 * deals through the records API as Iris, so the same seed runs on both
 * engines. Iris is signed in when it returns.
 *
 * Closing times, in UTC then in Paris (UTC+1 in early March):
 * - Atlas portal: Sunday 1 March 23:30 UTC, Monday 2 March 00:30 in Paris;
 * - Crane rollout: Monday 2 March 10:00 UTC, 11:00 in Paris;
 * - Data audit: Sunday 8 March 22:30 UTC, 23:30 in Paris.
 */
const bootAgency = async (
  fixtures: AgencyFixtures,
  options: {
    readonly databaseEngine?: 'sqlite'
    readonly app?: typeof AGENCY_APP | typeof AGENCY_TEAMS_APP
    readonly freshDatabase?: boolean
  } = {}
): Promise<void> => {
  const { app = AGENCY_APP, ...engine } = options
  await fixtures.startServerWithSchema(app, {
    ...engine,
    mode: 'spawn',
    env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
  })
  await fixtures.createAuthenticatedMember(NOAH)
  await fixtures.createAuthenticatedAdmin(IRIS)
  const { request } = fixtures
  await createAll(request, 'companies', [{ name: 'Northwind' }, { name: 'Umbra' }])
  await createAll(request, 'consultants', [
    { name: 'Iris Moreau', day_rate: 900 },
    { name: 'Omar Haddad', day_rate: 750 },
  ])
  await createAll(request, 'deals', [
    {
      title: 'Atlas portal',
      client: 1,
      consultants: [1, 2],
      closed_at: '2026-03-01T23:30:00.000Z',
      signed_on: '2026-03-01',
    },
    {
      title: 'Crane rollout',
      client: 2,
      consultants: [2],
      closed_at: '2026-03-02T10:00:00.000Z',
      signed_on: '2026-03-01',
    },
    {
      title: 'Data audit',
      client: 1,
      consultants: [],
      closed_at: '2026-03-08T22:30:00.000Z',
      signed_on: '2026-03-09',
    },
  ])
}

/** A row without its record id, to compare rows whatever the id's spelling (025 rules it). */
const withoutId = (row: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'id'))

/** API-READ-MODELS-QUERY-023 */
const expectManyToManyIncludeReadAsTheReader = async (
  request: APIRequestContext,
  signIn: SignIn
): Promise<void> => {
  // WHEN: Iris, an admin, reads each deal with its team listed and summed up
  const adminRows = await rowsOf(await readModel(request, 'deal-teams'))

  // THEN: each deal carries its consultants, by id, and their headcount and daily cost
  expect(adminRows.map(withoutId)).toEqual([
    {
      title: 'Atlas portal',
      team: [
        { name: 'Iris Moreau', day_rate: 900 },
        { name: 'Omar Haddad', day_rate: 750 },
      ],
      staffing: { headcount: 2, daily_cost: 1650 },
    },
    {
      title: 'Crane rollout',
      team: [{ name: 'Omar Haddad', day_rate: 750 }],
      staffing: { headcount: 1, daily_cost: 750 },
    },
    { title: 'Data audit', team: [], staffing: { headcount: 0, daily_cost: null } },
  ])

  // WHEN: Noah, a member who may not read a day rate, reads the same
  await signIn(NOAH)
  const memberRows = await rowsOf(await readModel(request, 'deal-teams'))

  // THEN: he gets the same teams and headcounts, without a rate or a cost anywhere
  expect(memberRows.map(withoutId)).toEqual([
    {
      title: 'Atlas portal',
      team: [{ name: 'Iris Moreau' }, { name: 'Omar Haddad' }],
      staffing: { headcount: 2 },
    },
    { title: 'Crane rollout', team: [{ name: 'Omar Haddad' }], staffing: { headcount: 1 } },
    { title: 'Data audit', team: [], staffing: { headcount: 0 } },
  ])
  expect(JSON.stringify(memberRows)).not.toContain('750')
  await signIn(IRIS)
}

/** API-READ-MODELS-QUERY-024: the buckets the agency's deals fall in */
const agencyBuckets = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, unknown>>> => ({
  closedByDay: await rowsOf(await readModel(request, 'deals-closed-by-day')),
  closedByWeek: await rowsOf(await readModel(request, 'deals-closed-by-week')),
  signedByDay: await rowsOf(await readModel(request, 'deals-signed-by-day')),
})

/** API-READ-MODELS-QUERY-024: what they must be on Paris time, on either engine */
const PARIS_BUCKETS = {
  // Atlas closed at 00:30 on Monday 2 March in Paris, not on Sunday 1 March
  closedByDay: [
    { closed_at: '2026-03-02', deal_count: 2 },
    { closed_at: '2026-03-08', deal_count: 1 },
  ],
  // A week starts on Monday: all three closed in the week of Monday 2 March
  closedByWeek: [{ closed_at: '2026-03-02', deal_count: 3 }],
  // A date is a calendar day, bucketed as written, whatever the zone
  signedByDay: [
    { signed_on: '2026-03-01', deal_count: 2 },
    { signed_on: '2026-03-09', deal_count: 1 },
  ],
}

/** API-READ-MODELS-QUERY-025 */
const expectLinkSpelledAsTheRecordsApiSpellsIt = async (
  request: APIRequestContext
): Promise<void> => {
  // GIVEN: how the records API spells each deal's id, its client and the client's label
  const records = await request.get('/api/tables/deals/records')
  expect(records.status()).toBe(200)
  const byTitle = new Map(
    (
      (await records.json()) as {
        readonly records: ReadonlyArray<{
          readonly id: unknown
          readonly fields: Record<string, unknown>
          readonly _display?: Record<string, unknown>
        }>
      }
    ).records.map((record) => [record.fields['title'], record])
  )
  expect(byTitle.get('Atlas portal')?.fields['client']).toBe('1')
  expect(byTitle.get('Atlas portal')?._display?.['client']).toBe('Northwind')

  // WHEN: Iris reads the deals with their client through a read model
  const rows = await rowsOf(await readModel(request, 'deal-clients'))

  // THEN: each row spells the id, the client and its label exactly as the records API does
  expect(rows.map((row) => row['title'])).toEqual(['Atlas portal', 'Crane rollout', 'Data audit'])
  for (const row of rows) {
    const record = byTitle.get(row['title'])
    expect(row['id']).toBe(record?.id)
    expect(row['client']).toBe(record?.fields['client'])
    expect(row['_display']).toEqual({ client: record?._display?.['client'] })
  }

  // WHEN: she reads the deals grouped by client
  const groups = await rowsOf(await readModel(request, 'deals-by-client'))

  // THEN: each group is named by the client's id, spelled the same way, with its label
  expect(groups).toEqual([
    { client: '1', _display: { client: 'Northwind' }, deal_count: 2 },
    { client: '2', _display: { client: 'Umbra' }, deal_count: 1 },
  ])
}

// ─── `sovrium validate` (015, 016, 021, 022) ────────────────────────────────

/** Validate an app built from the ledger tables and the given read models. */
const validateLedgerWith = async (
  readModels: ReadonlyArray<Record<string, unknown>>
): Promise<{
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
}> => {
  const configPath = await createTempConfigFile(
    JSON.stringify({ ...LEDGER_APP, readModels }),
    'json'
  )
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** One refused read model: its name and a fragment of the message. */
interface Refusal {
  readonly readModel: Record<string, unknown>
  readonly mentions: readonly string[]
}

const expectEachRefusedNamingIt = async (refusals: readonly Refusal[]): Promise<void> => {
  for (const { readModel: model, mentions } of refusals) {
    const { stdout, stderr, exitCode } = await validateLedgerWith([model])
    const output = `${stdout}\n${stderr}`
    expect(exitCode, `${String(model['name'])} was accepted:\n${output}`).toBe(1)
    expect(output).toContain(String(model['name']))
    for (const mention of mentions) expect(output).toContain(mention)
  }
}

/** API-READ-MODELS-QUERY-015 */
const expectUnknownReferencesRefused = async (): Promise<void> => {
  // GIVEN: the ledger's own read models validate (the control)
  const control = await validateLedgerWith(LEDGER_READ_MODELS)
  expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)

  // WHEN / THEN: each read model naming something that does not exist is refused, naming it
  await expectEachRefusedNamingIt([
    {
      readModel: { name: 'ghost-table', kind: 'query', table: 'quotes', fields: ['number'] },
      mentions: ['quotes'],
    },
    {
      readModel: { name: 'ghost-field', kind: 'query', table: 'invoices', fields: ['vat_number'] },
      mentions: ['vat_number'],
    },
    {
      readModel: {
        name: 'not-a-link',
        kind: 'query',
        table: 'clients',
        include: [{ field: 'country', fields: ['name'] }],
      },
      mentions: ['country'],
    },
    {
      readModel: {
        name: 'ghost-param',
        kind: 'query',
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'status', operator: 'eq', value: '$params.state' }],
      },
      mentions: ['state'],
    },
  ])
}

/** API-READ-MODELS-QUERY-016 */
const expectShapeRulesRefused = async (): Promise<void> => {
  // WHEN / THEN: each read model breaking a rule of the vocabulary is refused, naming it
  await expectEachRefusedNamingIt([
    {
      readModel: {
        name: 'sum-of-text',
        kind: 'query',
        table: 'invoices',
        metrics: [{ name: 'total', op: 'sum', field: 'status' }],
      },
      mentions: ['status'],
    },
    {
      readModel: {
        name: 'fieldless-sum',
        kind: 'query',
        table: 'invoices',
        metrics: [{ name: 'total', op: 'sum' }],
      },
      mentions: ['total'],
    },
    {
      readModel: {
        name: 'rows-and-totals',
        kind: 'query',
        table: 'invoices',
        fields: ['number'],
        metrics: [{ name: 'total', op: 'sum', field: 'amount' }],
      },
      mentions: ['groupBy'],
    },
    {
      readModel: {
        name: 'reserved-param',
        kind: 'query',
        params: [{ name: 'limit', type: 'number' }],
        table: 'invoices',
        fields: ['number'],
      },
      mentions: ['limit'],
    },
    {
      readModel: {
        name: 'twin-columns',
        kind: 'query',
        table: 'invoices',
        fields: ['amount'],
        computed: [{ name: 'amount', formula: 'amount * 2' }],
      },
      mentions: ['amount'],
    },
    {
      readModel: {
        name: 'sneaky-formula',
        kind: 'query',
        table: 'invoices',
        computed: [{ name: 'pay', formula: '"salary" * 2' }],
      },
      mentions: ['pay'],
    },
  ])
}

/** API-READ-MODELS-QUERY-021 */
const expectHiddenFieldConditionNamedByValidate = async (): Promise<void> => {
  // WHEN: the ledger is validated with a read model whose own condition reads
  // the margin, and one whose include's condition reads it
  const { stdout, stderr, exitCode } = await validateLedgerWith([
    {
      name: 'well-margined-invoices',
      kind: 'query',
      table: 'invoices',
      fields: ['number'],
      where: [{ field: 'margin', operator: 'gte', value: 250 }],
    },
    {
      name: 'clients-with-big-margins',
      kind: 'query',
      table: 'clients',
      fields: ['name'],
      include: [
        {
          field: 'invoices',
          as: 'big_ones',
          fields: ['number'],
          where: [{ field: 'margin', operator: 'gt', value: 500 }],
        },
      ],
    },
  ])
  const output = `${stdout}\n${stderr}`

  // THEN: the config still loads …
  expect(exitCode, output).toBe(0)

  // … and a notice names each read model, the field, its table and who may not read it
  expect(output).toContain(
    "Read model 'well-margined-invoices' filters on 'margin' of table 'invoices', which "
  )
  expect(output).toContain(
    "Read model 'clients-with-big-margins' filters on 'margin' of table 'invoices', which "
  )
  expect(output).toContain('"member"')
  expect(output).toContain('may not read: the rows it answers them follow that field.')

  // AND: the ledger's read models whose conditions read only readable fields get no such notice
  const control = await validateLedgerWith([
    LEDGER_READ_MODELS.find((model) => model.name === 'unpaid-by-client') ?? {},
  ])
  expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)
  expect(`${control.stdout}\n${control.stderr}`).not.toContain("Read model 'unpaid-by-client'")
}

/** API-READ-MODELS-QUERY-022 */
const expectRangeAndListParamsRefused = async (): Promise<void> => {
  // GIVEN: a range written as two conditions, each with its own optional param, validates
  const control = await validateLedgerWith([
    {
      name: 'invoices-issued-between',
      kind: 'query',
      params: [
        { name: 'from', type: 'date' },
        { name: 'to', type: 'date' },
      ],
      table: 'invoices',
      fields: ['number'],
      where: [
        { field: 'issued_on', operator: 'gte', value: '$params.from' },
        { field: 'issued_on', operator: 'lte', value: '$params.to' },
      ],
    },
  ])
  expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)

  // WHEN / THEN: a param or the reader on `between` or `in` is refused, naming
  // the read model, the operator and the value
  await expectEachRefusedNamingIt([
    {
      readModel: {
        name: 'issued-in-period',
        kind: 'query',
        params: [{ name: 'period', type: 'date' }],
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'issued_on', operator: 'between', value: '$params.period' }],
      },
      mentions: ['between', '$params.period'],
    },
    {
      readModel: {
        name: 'invoices-in-states',
        kind: 'query',
        params: [{ name: 'states', type: 'text' }],
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'status', operator: 'in', value: '$params.states' }],
      },
      mentions: ['in', '$params.states'],
    },
    {
      readModel: {
        name: 'owned-in',
        kind: 'query',
        table: 'invoices',
        fields: ['number'],
        where: [{ field: 'owner', operator: 'in', value: '$currentUser.id' }],
      },
      mentions: ['in', '$currentUser.id'],
    },
  ])
}

/** Validate any app, returning its combined output and exit code. */
const validateApp = async (
  app: Record<string, unknown>
): Promise<{ readonly output: string; readonly exitCode: number | null }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
    return { output: `${stdout}\n${stderr}`, exitCode }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The ledger, plus its suppliers kept in the firm's own purchasing database. */
const LEDGER_WITH_SUPPLIERS = {
  ...LEDGER_APP,
  env: [{ key: 'PURCHASING_DB_USER' }, { key: 'PURCHASING_DB_PASSWORD', secret: true }],
  connections: [
    {
      name: 'purchasing-db',
      type: 'postgres',
      props: {
        host: 'purchasing.internal',
        port: 5432,
        database: 'purchasing',
        username: '$env.PURCHASING_DB_USER',
        password: '$env.PURCHASING_DB_PASSWORD',
        tls: { mode: 'disable' },
      },
    },
  ],
  tables: [
    ...LEDGER_TABLES,
    {
      name: 'suppliers',
      source: { connection: 'purchasing-db', table: 'public.suppliers', primaryKey: 'supplier_id' },
      fields: [
        { name: 'supplier_id', type: 'integer' },
        { name: 'company', type: 'single-line-text' },
        { name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: ['admin'] },
    },
  ],
}

/** API-READ-MODELS-QUERY-029 */
const expectOutsideTableRefusedForBothKinds = async (): Promise<void> => {
  // GIVEN: the ledger with its outside suppliers validates (the control)
  const control = await validateApp(LEDGER_WITH_SUPPLIERS)
  expect(control.exitCode, control.output).toBe(0)

  // WHEN / THEN: a query read model over the suppliers, and a code read model
  // reading them, are each refused, naming the read model and the table
  for (const readModel of [
    {
      name: 'suppliers-by-city',
      kind: 'query',
      table: 'suppliers',
      groupBy: ['city'],
      metrics: [{ name: 'supplier_count', op: 'count' }],
    },
    {
      name: 'supplier-directory',
      kind: 'code',
      reads: ['suppliers'],
      code: `async function execute(context) {
  const suppliers = await context.actions.record.list({ table: 'suppliers' })
  return suppliers.records.map((supplier) => ({ company: supplier.company }))
}`,
    },
  ]) {
    const { output, exitCode } = await validateApp({
      ...LEDGER_WITH_SUPPLIERS,
      readModels: [readModel],
    })
    expect(exitCode, `${readModel.name} was accepted:\n${output}`).toBe(1)
    expect(output).toContain(
      `Read model '${readModel.name}' reads table 'suppliers', whose rows live in an outside database: a read model reads the app's own tables.`
    )
  }
}

/** The ledger, its invoices also stamped with the moment they were sent, in a zone of the author's choosing. */
const ledgerWithSentAt = (timeZone: string): Record<string, unknown> => ({
  ...LEDGER_APP,
  tables: LEDGER_TABLES.map((table) =>
    table.name === 'invoices'
      ? { ...table, fields: [...table.fields, { name: 'sent_at', type: 'datetime', timeZone }] }
      : table
  ),
  readModels: [
    {
      name: 'invoices-sent-by-week',
      kind: 'query',
      table: 'invoices',
      groupBy: [{ field: 'sent_at', bucket: 'week' }],
      metrics: [{ name: 'sent_count', op: 'count' }],
    },
  ],
})

/** API-READ-MODELS-QUERY-030 */
const expectUnknownZoneWarned = async (): Promise<void> => {
  // GIVEN: a date-time field in a known zone validates with no warning about it (the control)
  const known = await validateApp(ledgerWithSentAt('Europe/Paris'))
  expect(known.exitCode, known.output).toBe(0)
  expect(known.output).not.toContain("names time zone 'Europe/Paris'")

  // WHEN: the same field names a zone that does not exist
  const unknown = await validateApp(ledgerWithSentAt('Europe/Pariss'))

  // THEN: the config still loads, with a warning naming the table, the field and the zone
  expect(unknown.exitCode, unknown.output).toBe(0)
  expect(unknown.output).toContain(
    "Field 'sent_at' of table 'invoices' names time zone 'Europe/Pariss', which is not a known IANA zone: its values are shown and grouped in UTC."
  )
}

// ─── Tests ──────────────────────────────────────────────────────────────────

test.describe("US-PAGES-DATA-LOADING-READ-MODELS-QUERY-READ-MODELS: a read across tables declared once, read with each reader's permissions", () => {
  test(
    'API-READ-MODELS-QUERY-001: should answer one row per group with its figures in the declared order',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada (admin) signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer one row per group with its figures in the declared order
      await expectGroupedRowsInDeclaredOrder(request)
    }
  )

  test(
    'API-READ-MODELS-QUERY-002: should answer fields, included links, a rollup and a computed column per record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer fields, included links, a rollup and a computed column per record
      await expectRowsWithIncludesRollupAndComputed(request)
    }
  )

  test(
    "API-READ-MODELS-QUERY-003: should count only the rows the reader's row rule lets her read",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should count only the rows the reader
      await expectFiguresCountOnlyReadableRows(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-004: should leave out a field the reader may not read and everything computed from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should leave out a field the reader may not read and everything computed from it
      await expectUnreadableFieldAndItsDerivativesAbsent(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-005: should answer an unreadable base table with the 404 of an unknown name, before judging params',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer an unreadable base table with the 404 of an unknown name, before judging params
      await expectUnreadableBaseAnsweredAsUnknown(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-006: should leave out an include over a table the reader may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should leave out an include over a table the reader may not read
      await expectUnreadableIncludeAbsent(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-007: should answer a grouping by an unreadable field with a 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer a grouping by an unreadable field with a 404
      await expectGroupingByUnreadableFieldIs404(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-008: should refuse a missing, mistyped or undeclared param with a 400 naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should refuse a missing, mistyped or undeclared param with a 400 naming it
      await expectBadParamsRefusedNamingThem(request)
    }
  )

  test(
    'API-READ-MODELS-QUERY-009: should drop the condition of an absent optional param and compare SQL text as a value',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should drop the condition of an absent optional param and compare SQL text as a value
      await expectOptionalParamDropsConditionAndSqlIsAValue(request)
    }
  )

  test(
    'API-READ-MODELS-QUERY-010: should answer each signed-in person her own rows on a $currentUser condition',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer each signed-in person her own rows on a $currentUser condition
      await expectCurrentUserConditionAnswersOwnRows(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-011: should page within the declared limit and sort only by a column the reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should page within the declared limit and sort only by a column the reader may read
      await expectPagingAndReaderSort(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-012: should answer in at most 3 statements more than one record, whatever the number of rows',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger with the statement count header on, Ada signed in
      const { ada } = await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should answer in at most 3 statements more than one record, whatever the number of rows
      await expectStatementBudgetConstantInRows(request, executeQuery, ada)
    }
  )

  test(
    'API-READ-MODELS-QUERY-013: should answer on SQLite exactly the rows PostgreSQL answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger on PostgreSQL, and what it answers Ada
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      const postgres = await ledgerAnswers(request)

      // WHEN: the same ledger, seeded the same way, runs on SQLite
      await bootLedger(
        { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember },
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )

      // THEN: the grouped totals, the overview and the months are the same rows
      expect(await ledgerAnswers(request)).toEqual(postgres)
    }
  )

  test(
    'API-READ-MODELS-QUERY-014: should let a visitor read a read model over a public table and nothing else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: a noticeboard with no sign-in, its notices public, its minutes not
      await startServerWithSchema(NOTICEBOARD_APP)
      await executeQuery(SEED_NOTICEBOARD)
      await page.goto('/')
      const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })

      try {
        // WHEN: the reader makes the reads this criterion describes
        // THEN: it should let a visitor read a read model over a public table and nothing else
        await expectVisitorReadsOnlyPublicReadModels(visitor)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-READ-MODELS-QUERY-015: should refuse at validate a read model naming a table, field, link or param that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the ledger validates; each broken reference is refused
      // WHEN: each config is validated
      // THEN: it should refuse at validate a read model naming a table, field, link or param that does not exist
      await expectUnknownReferencesRefused()
    }
  )

  test(
    'API-READ-MODELS-QUERY-016: should refuse at validate a sum over a text field, a metric without its field, fields beside metrics without a grouping, a reserved param name, two columns of one name and a formula reading another table',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: each shape the vocabulary forbids is refused
      // WHEN: each config is validated
      // THEN: it should refuse at validate a sum over a text field, a metric without its field, fields beside metrics without a grouping, a reserved param name, two columns of one name and a formula reading another table
      await expectShapeRulesRefused()
    }
  )

  test(
    'API-READ-MODELS-QUERY-017: should name in the read set only the tables the reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should name in the read set only the tables the reader may read
      await expectReadSetNamesOnlyReadableTables(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-018: should write nothing to the run history',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should write nothing to the run history
      await expectNoRunWritten(request)
    }
  )

  test(
    'API-READ-MODELS-QUERY-019: should document the read-model read in the API reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: the reader makes the reads this criterion describes
      // THEN: it should document the read-model read in the API reference
      await expectReadModelsInApiReference(request)
    }
  )

  test(
    "API-READ-MODELS-QUERY-020: should apply the author's own condition on a field the reader may not read, as a view's filter does, and never show her the field",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ada, then Max, read the invoices kept by a condition on the margin
      // THEN: each gets her own rows the condition admits, Max never the margin
      await expectAuthorConditionOnHiddenFieldAppliedAsWritten(request, signIn)
    }
  )

  test(
    'API-READ-MODELS-QUERY-021: should name at validate a read model whose condition reads a field some of its readers may not read, and still load the config',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the ledger with read models filtering on the margin members may not read
      // WHEN: the config is validated
      // THEN: it loads, and a notice names each read model, the field and who may not read it
      await expectHiddenFieldConditionNamedByValidate()
    }
  )

  test(
    'API-READ-MODELS-QUERY-022: should refuse at validate a param or the reader as the value of a between or an in condition, and accept a range written as two conditions',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a range written as gte and lte with two optional params
      // WHEN: it and three read models giving between or in a single value are validated
      // THEN: the range validates, and each of the three is refused naming the operator and the value
      await expectRangeAndListParamsRefused()
    }
  )

  test(
    'API-READ-MODELS-QUERY-023: should include the records of a many-to-many link, listed and rolled up, each reader seeing the linked fields she may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the agency, its deals staffed by consultants many to many, Iris signed in
      await bootAgency(
        { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember },
        { app: AGENCY_TEAMS_APP }
      )

      // WHEN: Iris, then Noah, read each deal with its team
      // THEN: each gets the teams and headcounts, the day rates only for Iris
      await expectManyToManyIncludeReadAsTheReader(request, signIn)
    }
  )

  test(
    "API-READ-MODELS-QUERY-024: should bucket a date-time by the instance's time zone and a date as written, weeks starting on Monday, alike on PostgreSQL and SQLite",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      const fixtures = {
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }

      // GIVEN: the agency on PostgreSQL, its instance on Paris time
      await bootAgency(fixtures)

      // WHEN: Iris reads the deals closed per day and per week, and signed per day
      // THEN: a deal closed at 23:30 UTC on Sunday falls on Monday, Paris's day
      expect(await agencyBuckets(request)).toEqual(PARIS_BUCKETS)

      // WHEN: the same agency, seeded the same way, runs on SQLite
      await bootAgency(fixtures, { databaseEngine: 'sqlite' })

      // THEN: it answers the same buckets
      expect(await agencyBuckets(request)).toEqual(PARIS_BUCKETS)
    }
  )

  test(
    'API-READ-MODELS-QUERY-025: should spell a record id and a to-one link as the records API spells them, with the link label the records API gives the same reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the agency, each deal linked to a company labelled by its name, Iris signed in
      await bootAgency({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Iris reads the deals with their client, and the deals grouped by client
      // THEN: ids and links read as the records API's strings, each with its label
      await expectLinkSpelledAsTheRecordsApiSpellsIt(request)
    }
  )

  test(
    'API-READ-MODELS-QUERY-026: should list at most 100 linked records per row while a rollup counts them all, and refuse an offset beyond 10,000 naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger, Ada signed in
      await bootLedger({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Kestrel gets 150 projects, and Ada reads them and pages deep
      // THEN: the list stops at 100, the count says 150, and the deepest page is 10,000 rows in
      await expectCostBoundedByThePage(request, executeQuery)
    }
  )

  test(
    'API-READ-MODELS-QUERY-027: should answer on SQLite in at most 3 statements more than one record, the same count for 1,000 rows as for a few',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the consultancy ledger on SQLite, spawned (an in-process worker keeps one engine)
      const { ada } = await bootLedger(
        { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember },
        { databaseEngine: 'sqlite', mode: 'spawn' }
      )

      // WHEN: Ada reads the grouped totals and the overview, before and after the ledger grows
      // THEN: each costs at most 3 statements more than one record, and the count does not move
      await expectSqliteStatementBudgetConstantInRows(request, ada)
    }
  )

  test(
    'API-READ-MODELS-QUERY-028: should judge a visitor of an app with no sign-in by the row rule and field permissions the records API applies to her',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: the noticeboard with no sign-in, its approved small ads public, phones kept back
      await startServerWithSchema(NOTICEBOARD_APP)
      await executeQuery(SEED_NOTICEBOARD)
      await page.goto('/')
      const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })

      try {
        // WHEN: a visitor reads the small ads through the records API and through read models
        // THEN: both answer the same approved ads, with no phone, and the totals count only those
        await expectVisitorJudgedAsTheRecordsApiJudgesHer(visitor)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-READ-MODELS-QUERY-029: should refuse at validate a query or code read model reading a table served from an outside database, naming both',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the ledger with its suppliers kept in an outside database
      // WHEN: it is validated with a query read model over them, then a code read model reading them
      // THEN: each is refused, naming the read model and the table
      await expectOutsideTableRefusedForBothKinds()
    }
  )

  test(
    'API-READ-MODELS-QUERY-030: should warn at validate about a date-time field naming a time zone that does not exist, and still load the config',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the ledger whose invoices carry a date-time field bucketed by week
      // WHEN: the field names a known zone, then one that does not exist
      // THEN: the unknown zone is warned about, naming the table, the field and the zone, and the config loads
      await expectUnknownZoneWarned()
    }
  )

  // The file's ONE regression: every criterion of the file, one step each.
  test(
    'API-READ-MODELS-QUERY-REGRESSION: a declared read across tables answers each reader what her permissions allow, cheaply and alike on both engines',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      playwright,
      request,
      signIn,
      executeQuery,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // No boot: validate runs on files
      await test.step('API-READ-MODELS-QUERY-015: unknown references refused at validate', async () => {
        await expectUnknownReferencesRefused()
      })

      await test.step('API-READ-MODELS-QUERY-016: vocabulary rules refused at validate', async () => {
        await expectShapeRulesRefused()
      })

      await test.step('API-READ-MODELS-QUERY-021: a condition on a hidden field named at validate', async () => {
        await expectHiddenFieldConditionNamedByValidate()
      })

      await test.step('API-READ-MODELS-QUERY-022: a param or the reader on between or in refused', async () => {
        await expectRangeAndListParamsRefused()
      })

      await test.step('API-READ-MODELS-QUERY-029: a table in an outside database refused for both kinds', async () => {
        await expectOutsideTableRefusedForBothKinds()
      })

      await test.step('API-READ-MODELS-QUERY-030: an unknown time zone warned at validate, the config loaded', async () => {
        await expectUnknownZoneWarned()
      })

      // One boot of the ledger on PostgreSQL serves 001 to 011 and 017 to 019; Ada is signed in
      const fixtures = {
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }
      const { ada } = await bootLedger(fixtures)

      await test.step('API-READ-MODELS-QUERY-001: grouped rows in the declared order', async () => {
        await expectGroupedRowsInDeclaredOrder(request)
      })

      await test.step('API-READ-MODELS-QUERY-002: fields, includes, rollup and computed column', async () => {
        await expectRowsWithIncludesRollupAndComputed(request)
      })

      await test.step('API-READ-MODELS-QUERY-003: figures count only readable rows', async () => {
        await expectFiguresCountOnlyReadableRows(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-004: an unreadable field and its derivatives absent', async () => {
        await expectUnreadableFieldAndItsDerivativesAbsent(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-005: an unreadable base answered as unknown', async () => {
        await expectUnreadableBaseAnsweredAsUnknown(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-006: an unreadable include absent', async () => {
        await expectUnreadableIncludeAbsent(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-007: a grouping by an unreadable field is a 404', async () => {
        await expectGroupingByUnreadableFieldIs404(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-008: bad params refused naming them', async () => {
        await expectBadParamsRefusedNamingThem(request)
      })

      await test.step('API-READ-MODELS-QUERY-009: optional param dropped, SQL text a value', async () => {
        await expectOptionalParamDropsConditionAndSqlIsAValue(request)
      })

      await test.step('API-READ-MODELS-QUERY-010: $currentUser answers own rows', async () => {
        await expectCurrentUserConditionAnswersOwnRows(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-011: paging and a reader sort', async () => {
        await expectPagingAndReaderSort(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-017: the read set names readable tables only', async () => {
        await expectReadSetNamesOnlyReadableTables(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-018: no run written', async () => {
        await expectNoRunWritten(request)
      })

      await test.step('API-READ-MODELS-QUERY-019: documented in the API reference', async () => {
        await expectReadModelsInApiReference(request)
      })

      // What PostgreSQL answers, kept for 013 before 012 grows the ledger
      const postgres = await ledgerAnswers(request)
      let sqliteAda: AuthResult | undefined

      // Kestrel's 150 projects are read by no step 013 compares
      await test.step('API-READ-MODELS-QUERY-026: a cost bounded by the page', async () => {
        await expectCostBoundedByThePage(request, executeQuery)
      })

      // Last on this boot: it grows the ledger to 1,000 rows
      await test.step('API-READ-MODELS-QUERY-012: a statement budget constant in rows', async () => {
        await expectStatementBudgetConstantInRows(request, executeQuery, ada)
      })

      await test.step('API-READ-MODELS-QUERY-013: SQLite answers what PostgreSQL answers', async () => {
        // Reboot: the same ledger on SQLite, spawned (an in-process worker keeps one engine)
        sqliteAda = (await bootLedger(fixtures, { databaseEngine: 'sqlite', mode: 'spawn' })).ada
        expect(await ledgerAnswers(request)).toEqual(postgres)
      })

      // Same SQLite boot, whose sign-in budget is fresh (the PostgreSQL boot's is spent)
      await test.step("API-READ-MODELS-QUERY-020: the author's condition on a hidden field applied as written", async () => {
        await expectAuthorConditionOnHiddenFieldAppliedAsWritten(request, signIn)
      })

      // Same SQLite boot; last on it, since it grows the ledger to 1,000 rows
      await test.step('API-READ-MODELS-QUERY-027: a statement budget constant in rows on SQLite', async () => {
        await expectSqliteStatementBudgetConstantInRows(request, sqliteAda ?? ada)
      })

      // Reboot: the noticeboard, with no sign-in; one visitor serves 014 and 028
      await startServerWithSchema(NOTICEBOARD_APP, { freshDatabase: true })
      await executeQuery(SEED_NOTICEBOARD)
      await page.goto('/')
      const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
      try {
        await test.step('API-READ-MODELS-QUERY-014: a visitor reads public read models only', async () => {
          await expectVisitorReadsOnlyPublicReadModels(visitor)
        })

        await test.step('API-READ-MODELS-QUERY-028: a visitor judged as the records API judges her', async () => {
          await expectVisitorJudgedAsTheRecordsApiJudgesHer(visitor)
        })
      } finally {
        await visitor.dispose()
      }

      // Reboot: the agency on Paris time, spawned on PostgreSQL; Iris is signed in
      await bootAgency(fixtures, { app: AGENCY_TEAMS_APP, freshDatabase: true })

      await test.step('API-READ-MODELS-QUERY-023: a many-to-many include read as the reader', async () => {
        await expectManyToManyIncludeReadAsTheReader(request, signIn)
      })

      await test.step('API-READ-MODELS-QUERY-025: ids and links spelled as the records API spells them', async () => {
        await expectLinkSpelledAsTheRecordsApiSpellsIt(request)
      })

      await test.step("API-READ-MODELS-QUERY-024: dates bucketed in the instance's zone, alike on both engines", async () => {
        expect(await agencyBuckets(request)).toEqual(PARIS_BUCKETS)
        // Reboot: the same agency on SQLite, spawned
        await bootAgency(fixtures, { app: AGENCY_TEAMS_APP, databaseEngine: 'sqlite' })
        expect(await agencyBuckets(request)).toEqual(PARIS_BUCKETS)
      })
    }
  )
})
