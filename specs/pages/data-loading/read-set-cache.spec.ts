/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Browser, BrowserContext, Page, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the read-set cache: a page's answers are kept until a write
 * touches what they read, never shared between readers.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/read-set-cache.md
 *   → US-PAGES-DATA-LOADING-READ-SET-CACHE
 * Decision: DEC-1671 (ADR-070); criteria 012 to 015: DEC-1783
 *
 * THE INSTRUMENT. A kept answer costs no data statement. Every boot sets
 * `SOVRIUM_DB_QUERY_HEADER=on` (read at boot, hence spawned), and a criterion
 * reads `X-Sovrium-Db-Queries` of the same request twice in a row right after
 * a write to the table it reads: the first is a miss (the write moved the
 * table's generation; the reader's identity is already warm), the second is a
 * hit and costs strictly less. No clock, no sleep.
 *
 * A server keeps nothing for a moment after it starts, and whenever it is not
 * sure it has heard every write. So the round "write, read, read again" is
 * retried, write included, until the repeat costs less (`missThenRepeat`): the
 * positive control is waited for, and every assertion made after it is exact.
 *
 * THE POSITIVE CONTROL. Every criterion asserting that something is NOT
 * shared or NOT kept also asserts, in the same boot, that something else IS
 * kept. A server that keeps nothing therefore fails every criterion but 003, which is a guard.
 *
 * Both engines: every criterion boots PostgreSQL, then SQLite.
 */

const ENGINES = ['postgres', 'sqlite'] as const
type Engine = (typeof ENGINES)[number]

// ─── The co-op ledger ───────────────────────────────────────────────────────

const ADMIN = { email: 'ines.morel@coop-ledger.example', password: 'Admin123!', name: 'Ines' }
const MEMBER = { email: 'theo.martin@coop-ledger.example', password: 'Member123!', name: 'Theo' }

/** Margins only admins may read: five-digit figures found nowhere else. */
const MARGINS = [91_373, 82_641, 77_519] as const

const kpi = (
  label: string,
  table: string,
  aggregate: Record<string, unknown>,
  filter?: unknown
) => ({
  type: 'kpi' as const,
  label,
  dataSource: { table, ...(filter === undefined ? {} : { filter }) },
  kpiAggregate: aggregate,
  kpiFormat: { type: 'number' as const },
})

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the co-op` })

/**
 * A growers' co-op ledger. Admins and members read deals, but margins are the
 * admins'; payroll is the admins'; each deal names its buyer company, whose
 * name a lookup shows. A webhook digest reads the deals; another digest also
 * logs each call in `visits`, and a page binds it as a system source.
 */
const LEDGER_APP = {
  name: 'coop-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], update: ['admin'] },
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'value', type: 'decimal' as const },
        { id: 3, name: 'margin', type: 'decimal' as const },
        {
          id: 4,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'company_name',
          type: 'lookup' as const,
          relationshipField: 'company',
          relatedField: 'name',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'margin', read: ['admin'] }],
      },
    },
    {
      id: 3,
      name: 'payroll',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' as const },
        { id: 2, name: 'salary', type: 'decimal' as const },
      ],
      permissions: { read: ['admin'] },
    },
    {
      id: 4,
      name: 'visits',
      fields: [{ id: 1, name: 'page', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
    {
      id: 5,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'due_on', type: 'date' as const },
      ],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 6,
      name: 'pickers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 7,
      name: 'orchards',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'pickers',
          type: 'relationship' as const,
          relatedTable: 'pickers',
          relationType: 'many-to-many' as const,
        },
        { id: 3, name: 'picker_count', type: 'count' as const, relationshipField: 'pickers' },
      ],
      permissions: { read: ['admin', 'member'], update: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'deals-digest',
      trigger: { type: 'webhook' as const, method: 'GET' as const },
      actions: [
        {
          name: 'readDeals',
          type: 'record' as const,
          operator: 'list' as const,
          props: { table: 'deals', limit: 50 },
        },
      ],
    },
    {
      name: 'logged-digest',
      trigger: { type: 'webhook' as const, method: 'GET' as const },
      actions: [
        {
          name: 'logVisit',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'visits', data: { page: 'digest' } },
        },
        {
          name: 'answer',
          type: 'webhook' as const,
          operator: 'response' as const,
          props: { status: 200, body: { items: [{ id: 'd1', label: 'Weekly digest ready' }] } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'board',
      path: '/board',
      meta: meta('Board'),
      components: [
        kpi('Deals', 'deals', { function: 'count' }),
        kpi('Pipeline value', 'deals', { function: 'sum', field: 'value' }),
      ],
    },
    {
      name: 'margins',
      path: '/margins',
      meta: meta('Margins'),
      components: [
        {
          type: 'list' as const,
          props: { 'data-testid': 'margins' },
          dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' as const }] },
          children: [
            { type: 'text' as const, props: { className: 'deal-name' }, content: '$record.name' },
            {
              type: 'text' as const,
              props: { className: 'deal-margin' },
              content: '$record.margin',
            },
            {
              type: 'text' as const,
              props: { className: 'deal-buyer' },
              content: '$record.company_name',
            },
          ],
        },
      ],
    },
    {
      name: 'overdue',
      path: '/overdue',
      meta: meta('Overdue'),
      components: [
        kpi('Overdue tasks', 'tasks', { function: 'count' }, [
          { field: 'due_on', operator: 'lt', value: '$today' },
        ]),
      ],
    },
    {
      name: 'crews',
      path: '/crews',
      meta: meta('Crews'),
      components: [
        kpi('Pickers on the slopes', 'orchards', { function: 'sum', field: 'picker_count' }),
        {
          type: 'list' as const,
          props: { 'data-testid': 'crews' },
          dataSource: { table: 'orchards', sort: [{ field: 'name', direction: 'asc' as const }] },
          children: [
            {
              type: 'text' as const,
              props: { className: 'orchard-name' },
              content: '$record.name',
            },
            {
              type: 'text' as const,
              props: { className: 'orchard-crew' },
              content: '$record.picker_count',
            },
          ],
        },
      ],
    },
    {
      name: 'digest',
      path: '/digest',
      meta: meta('Digest'),
      components: [
        kpi('Deals', 'deals', { function: 'count' }),
        {
          type: 'list' as const,
          props: { 'data-testid': 'digest' },
          dataSource: {
            system: { endpoint: '/api/automations/logged-digest/webhook', rowsKey: 'items' },
          },
          children: [{ type: 'text' as const, content: '$record.label' }],
        },
      ],
    },
  ],
} as const

const SEED = [
  `INSERT INTO companies (name) VALUES ('Verger du Moulin'), ('Cave des Tilleuls')`,
  `INSERT INTO deals (name, value, margin, company) VALUES
    ('Apple crates', 1200, ${MARGINS[0]}, 1),
    ('Cider barrels', 3400, ${MARGINS[1]}, 2),
    ('Pear jam jars', 800, ${MARGINS[2]}, 1)`,
  `INSERT INTO payroll (employee, salary) VALUES ('Lea Fontaine', 2900)`,
  `INSERT INTO tasks (title, due_on) VALUES ('Prune the orchard', '2020-03-01'), ('Bottle the cider', '2099-10-01')`,
  `INSERT INTO pickers (name) VALUES ('Lea Fontaine'), ('Malo Kerbrat'), ('Awa Diop')`,
  `INSERT INTO orchards (name) VALUES ('North slope'), ('River field')`,
  `INSERT INTO orchards_pickers (orchard_id, picker_id) VALUES (1, 1)`,
]

interface LedgerFixtures {
  readonly startServerWithSchema: (
    app: typeof LEDGER_APP,
    options: Record<string, unknown>
  ) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: (data: typeof ADMIN) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof MEMBER) => Promise<unknown>
  readonly page: Page
  readonly browser: Browser
}

interface Ledger {
  readonly engine: Engine
  readonly admin: Page
  readonly member: Page
  readonly executeQuery: ExecuteQueryFn
  readonly close: () => Promise<void>
}

/**
 * Boot the ledger on `engine`, counting each request's statements, seed it,
 * create Theo (a member) then Ines (an admin), leave Ines signed in on the
 * test's page and open Theo's own browser page.
 */
const bootLedger = async (fixtures: LedgerFixtures, engine: Engine): Promise<Ledger> => {
  await fixtures.startServerWithSchema(LEDGER_APP, {
    mode: 'spawn',
    databaseEngine: engine,
    freshDatabase: true,
    env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
  })
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedMember(MEMBER)
  await fixtures.createAuthenticatedAdmin(ADMIN)
  await fixtures.page.goto('/board')
  const context: BrowserContext = await fixtures.browser.newContext({
    baseURL: new URL(fixtures.page.url()).origin,
  })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: MEMBER.email, password: MEMBER.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  const member = await context.newPage()
  return {
    engine,
    admin: fixtures.page,
    member,
    executeQuery: fixtures.executeQuery,
    close: () => context.close(),
  }
}

// ─── The instrument ─────────────────────────────────────────────────────────

/** The statements a response cost the database. */
const costOf = (response: Response | { headers: () => Record<string, string> } | null): number => {
  const queries = response?.headers()['x-sovrium-db-queries']
  expect(queries, 'X-Sovrium-Db-Queries missing: nothing is measured').toMatch(/^\d+$/)
  return Number(queries)
}

/** Open `path` in `page` and return what the document request cost. */
const open = async (page: Page, path: string): Promise<number> => {
  const response = await page.goto(path)
  expect(response?.status(), path).toBe(200)
  return costOf(response)
}

/** Ines changes a deal's value: a write to `deals` that moves its generation. */
const touchDeals = async (ledger: Ledger, value: number): Promise<void> => {
  const response = await ledger.admin.request.patch('/api/tables/deals/records/1', {
    data: { fields: { value } },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/**
 * The cost of a request right after `touch`, then of the same request again,
 * in the round where the repeat was served from memory (it cost strictly
 * less). The round is retried, `touch` included, so `touch` must leave the
 * data as one call of it does. A server that keeps nothing never passes.
 */
const missThenRepeat = async (
  load: () => Promise<number>,
  touch: () => Promise<void>
): Promise<{ readonly miss: number; readonly repeat: number }> => {
  const cost = { miss: 0, repeat: 0 }
  await expect(async () => {
    await touch()
    cost.miss = await load()
    cost.repeat = await load()
    expect(cost.repeat, `miss ${cost.miss} statements, repeat ${cost.repeat}`).toBeLessThan(
      cost.miss
    )
  }).toPass({ timeout: 15_000 })
  return cost
}

/** The repeat was served from memory: it cost strictly less than the miss. */
const expectServedFromMemory = (
  cost: { readonly miss: number; readonly repeat: number },
  what: string
): void => {
  expect(cost.repeat, `${what}: miss ${cost.miss} statements, repeat ${cost.repeat}`).toBeLessThan(
    cost.miss
  )
}

const kpiValue = (page: Page, label: string) =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

const userTable = (engine: Engine): string => (engine === 'sqlite' ? 'auth_user' : 'auth.user')

// ─── Criteria ───────────────────────────────────────────────────────────────

/** APP-PAGES-READ-SET-CACHE-001 */
const expectFiguresKeptUntilAWrite = async (ledger: Ledger): Promise<void> => {
  const { admin, member, engine } = ledger
  await open(admin, '/board')
  await open(member, '/board')

  // WHEN: Ines changes a deal's value, then opens the board twice
  const ines = await missThenRepeat(
    () => open(admin, '/board'),
    () => touchDeals(ledger, 1500)
  )

  // THEN: her second opening is served from memory …
  expectServedFromMemory(ines, `${engine}: Ines's board`)

  // … and shows the new total: 1,500 + 3,400 + 800
  await expect(kpiValue(admin, 'Pipeline value')).toHaveText('5,700')

  // WHEN: Theo opens the board, then Ines writes again and opens it once more
  await open(member, '/board')
  await expect(kpiValue(member, 'Pipeline value')).toHaveText('5,700')
  await touchDeals(ledger, 2000)
  await open(admin, '/board')

  // THEN: the writer's next request and the other reader's next request show
  // the new total, never the kept one
  await expect(kpiValue(admin, 'Pipeline value')).toHaveText('6,200')
  await open(member, '/board')
  await expect(kpiValue(member, 'Pipeline value')).toHaveText('6,200')
}

/** APP-PAGES-READ-SET-CACHE-002 */
const expectAnswersNeverSharedBetweenRoles = async (ledger: Ledger): Promise<void> => {
  const { admin, member, engine } = ledger
  await open(admin, '/margins')

  // WHEN: Ines opens the margins twice after a write, so her answer is kept
  const ines = await missThenRepeat(
    () => open(admin, '/margins'),
    () => touchDeals(ledger, 1300)
  )

  // THEN (control): her repeat is served from memory and shows the margins
  expectServedFromMemory(ines, `${engine}: Ines's margins`)
  const adminHtml = await admin.content()
  for (const margin of MARGINS) expect(adminHtml).toContain(String(margin))

  // WHEN: Theo opens the same page right after her
  await open(member, '/margins')

  // THEN: he sees the deals, and none of the margins her kept answer holds
  await expect(member.getByTestId('margins').locator('.deal-name')).toHaveText([
    'Apple crates',
    'Cider barrels',
    'Pear jam jars',
  ])
  const memberHtml = await member.content()
  for (const margin of MARGINS) expect(memberHtml).not.toContain(String(margin))
}

/** APP-PAGES-READ-SET-CACHE-003 (a guard) */
const expectRefusalKeptAsRefusal = async (ledger: Ledger): Promise<void> => {
  const { member, engine } = ledger
  const ask = async (table: string) => {
    const response = await member.request.get(`/api/tables/${table}/aggregate?aggregate=salary:sum`)
    return { status: response.status(), body: await response.text() }
  }

  // WHEN: Theo asks payroll's figures twice, and a table that does not exist twice
  const hidden = [await ask('payroll'), await ask('payroll')]
  const missing = [await ask('greenhouses'), await ask('greenhouses')]

  // THEN: every answer is the same 404 with the same body: a repeat, from
  // memory or not, tells him nothing a table that does not exist would not
  for (const answer of [...hidden, ...missing]) {
    expect(answer.status, engine).toBe(404)
    expect(answer.body, engine).toBe(missing[0]?.body)
  }

  // AND (control): the same figures of a table he may read are answered
  const readable = await member.request.get('/api/tables/deals/aggregate?aggregate=value:sum')
  expect(readable.status(), engine).toBe(200)
}

/** APP-PAGES-READ-SET-CACHE-004 */
const expectLostGrantRefusedAtOnce = async (ledger: Ledger): Promise<void> => {
  const { member, engine, executeQuery } = ledger
  const figures = '/api/tables/deals/aggregate?aggregate=value:sum'
  const ask = () => member.request.get(figures)

  // GIVEN: Theo's figures, kept after a write
  expectServedFromMemory(
    await missThenRepeat(
      async () => {
        const answer = await ask()
        expect(answer.status()).toBe(200)
        return costOf(answer)
      },
      () => touchDeals(ledger, 1700)
    ),
    `${engine}: Theo's figures`
  )

  // WHEN: an operator lowers his role to viewer, in the database itself
  await executeQuery(
    `UPDATE ${userTable(engine)} SET role = 'viewer' WHERE email = '${MEMBER.email}'`
  )

  // THEN: his next request is refused, as a viewer's is, never served from memory
  const after = await ask()
  expect(after.status(), `${engine}: Theo's figures after his role was lowered`).toBe(404)
}

/** APP-PAGES-READ-SET-CACHE-005 */
const expectSystemSourceRunsEveryRequest = async (ledger: Ledger): Promise<void> => {
  const { admin, engine, executeQuery } = ledger
  const visits = async (): Promise<number> => {
    const result = await executeQuery(`SELECT COUNT(*) AS n FROM visits`)
    return Number(result.rows[0]?.n)
  }
  await open(admin, '/digest')

  // GIVEN (control): the deals figure beside the digest is served from memory
  // after a write
  const ines = await missThenRepeat(
    () => open(admin, '/digest'),
    () => touchDeals(ledger, 1400)
  )
  expectServedFromMemory(ines, `${engine}: the digest page's deals figure`)

  // WHEN: Ines opens the digest twice more, nothing written in between
  const before = await visits()
  await open(admin, '/digest')
  await open(admin, '/digest')

  // THEN: the automation bound as a source ran on both requests
  await expect(admin.getByTestId('digest')).toContainText('Weekly digest ready')
  expect(await visits(), `${engine}: visits logged`).toBe(before + 2)
}

/** APP-PAGES-READ-SET-CACHE-006 */
const expectClockAnswerReadEveryRequest = async (ledger: Ledger): Promise<void> => {
  const { admin, engine } = ledger
  await open(admin, '/overdue')
  await open(admin, '/board')

  // GIVEN (control): the board's figures are served from memory after a write
  expectServedFromMemory(
    await missThenRepeat(
      () => open(admin, '/board'),
      () => touchDeals(ledger, 1600)
    ),
    `${engine}: the board`
  )

  // WHEN: Ines opens the overdue figure, filtered on today's date, twice
  const first = await open(admin, '/overdue')
  const second = await open(admin, '/overdue')

  // THEN: both requests read it: the second costs what the first did
  expect(second, `${engine}: overdue, ${first} then ${second} statements`).toBe(first)
  await expect(kpiValue(admin, 'Overdue tasks')).toHaveText('1')
}

/** APP-PAGES-READ-SET-CACHE-007 */
const expectUnmetFloorReadLive = async (ledger: Ledger): Promise<void> => {
  const { admin, engine } = ledger
  const figures = '/api/tables/deals/aggregate?aggregate=value:sum'
  const ask = async (floor?: string) => {
    const response = await admin.request.get(figures, {
      headers: floor === undefined ? {} : { 'X-Sovrium-Min-Generation': floor },
    })
    expect(response.status()).toBe(200)
    return { cost: costOf(response), body: await response.json() }
  }

  // GIVEN: the figures, kept after a write
  const kept = await missThenRepeat(
    async () => (await ask()).cost,
    () => touchDeals(ledger, 1800)
  )
  expectServedFromMemory(kept, `${engine}: the figures`)
  const miss = { cost: kept.miss }
  const hit = await ask()
  expect(hit.cost, `${engine}: the figures, asked a third time`).toBe(kept.repeat)

  // WHEN: Ines asks with a floor no write has reached
  const floored = await ask(JSON.stringify({ deals: 1_000_000 }))

  // THEN: it is read live, costing what the miss cost, and answers the same
  expect(floored.cost, `${engine}: floored read`).toBe(miss.cost)
  expect(floored.body).toEqual(hit.body)

  // AND: its answer replaced nothing: the next read with no floor is still kept
  expect((await ask()).cost).toBe(hit.cost)

  // AND: a malformed floor changes nothing either
  expect((await ask('deals=soon')).cost).toBe(hit.cost)
}

/** APP-PAGES-READ-SET-CACHE-008 */
const expectHitNamedForAdminOnly = async (ledger: Ledger): Promise<void> => {
  const { admin, member, engine } = ledger
  // GIVEN (control): the board is served from memory to each of them after a write
  for (const reader of [admin, member]) {
    expectServedFromMemory(
      await missThenRepeat(
        () => open(reader, '/board'),
        () => touchDeals(ledger, 1900)
      ),
      `${engine}: the board`
    )
  }
  // Theo's round wrote after Ines's: each opens the board once more, so the
  // openings below follow no write
  await admin.goto('/board')
  await member.goto('/board')

  // WHEN: Ines and Theo each open the board again, from memory
  const adminTiming = (await admin.goto('/board'))?.headers()['server-timing'] ?? ''
  const memberTiming = (await member.goto('/board'))?.headers()['server-timing'] ?? ''

  // THEN: Ines's Server-Timing names the deals answers served from memory
  expect(adminTiming, `${engine}: admin Server-Timing`).toMatch(
    /(^|,\s*)cache;[^,]*desc="hit deals"/
  )

  // AND: Theo's says nothing about it
  expect(memberTiming, `${engine}: member Server-Timing`).not.toContain('cache')
  expect(memberTiming).not.toContain('hit')
}

/** APP-PAGES-READ-SET-CACHE-009 */
const expectLinkedTableInReadSet = async (ledger: Ledger): Promise<void> => {
  const { admin, engine } = ledger

  // WHEN: Ines asks the digest whose read step lists deals, with their buyer's name
  const digest = await admin.request.get('/api/automations/deals-digest/webhook')
  expect(digest.status(), await digest.text()).toBe(200)

  // THEN: its read set names deals and the companies the lookup reached
  const readSet = JSON.parse(digest.headers()['x-sovrium-read-set'] ?? '{"tables":[]}') as {
    readonly tables: ReadonlyArray<{ readonly table: string }>
  }
  expect(readSet.tables.map((t) => t.table).sort(), engine).toEqual(['companies', 'deals'])

  // GIVEN: the margins page, kept after a write
  await open(admin, '/margins')
  expectServedFromMemory(
    await missThenRepeat(
      () => open(admin, '/margins'),
      () => touchDeals(ledger, 1250)
    ),
    `${engine}: the margins page`
  )

  // WHEN: Ines renames the orchard that buys the apple crates
  const renamed = await admin.request.patch('/api/tables/companies/records/1', {
    data: { fields: { name: 'Verger des Collines' } },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)

  // THEN: the page's next request shows the new name beside the crates
  await open(admin, '/margins')
  await expect(admin.getByTestId('margins').locator('.deal-buyer').first()).toHaveText(
    'Verger des Collines'
  )
}

/** APP-PAGES-READ-SET-CACHE-010 */
const expectLinksOnlyUpdateReadAgain = async (ledger: Ledger): Promise<void> => {
  const { admin, engine } = ledger
  // The crews list is sorted by name: the north slope comes first
  const northSlopeCrew = admin.getByTestId('crews').locator('.orchard-crew').first()
  await open(admin, '/crews')

  // GIVEN (control): the crews page is served from memory after an orchard was saved
  const kept = await missThenRepeat(
    () => open(admin, '/crews'),
    async () => {
      const saved = await admin.request.patch('/api/tables/orchards/records/1', {
        data: { fields: { name: 'North slope' } },
      })
      expect(saved.status(), await saved.text()).toBe(200)
    }
  )
  expectServedFromMemory(kept, `${engine}: the crews page`)
  await expect(kpiValue(admin, 'Pickers on the slopes')).toHaveText('1')

  // WHEN: Ines adds Malo to the north slope's crew, an update naming its
  // pickers and no other field
  const linked = await admin.request.patch('/api/tables/orchards/records/1', {
    data: { fields: { pickers: [2] } },
  })
  expect(linked.status(), await linked.text()).toBe(200)

  // THEN: her next request reads the page's answers again, costing what the
  // read after any write cost, and counts two pickers on the north slope
  const next = await open(admin, '/crews')
  expect(next, `${engine}: the crews page after the crew changed`).toBe(kept.miss)
  await expect(kpiValue(admin, 'Pickers on the slopes')).toHaveText('2')
  await expect(northSlopeCrew).toHaveText('2')

  // AND: asked again with nothing written, the new figures are served from memory
  expect(await open(admin, '/crews'), `${engine}: the crews page, asked again`).toBe(kept.repeat)
  await expect(kpiValue(admin, 'Pickers on the slopes')).toHaveText('2')
}

/** A list of records as the records API answers it. */
interface RecordsAnswer {
  readonly records: ReadonlyArray<{ readonly fields: Record<string, unknown> }>
}

/** The orchards sorted by how many pickers each crew counts, most first. */
const CREWS_BY_SIZE = '/api/tables/orchards/records?sort=picker_count:desc'

/** The deals sorted by value, highest first. */
const DEALS_BY_VALUE = '/api/tables/deals/records?sort=value:desc'

/** `reader` asks `path` through her browser's session; what it cost and what it answered. */
const askAs = async (
  reader: Page,
  path: string,
  headers: Record<string, string> = {}
): Promise<{ readonly cost: number; readonly body: RecordsAnswer }> => {
  const response = await reader.request.get(path, { headers })
  expect(response.status(), path).toBe(200)
  return { cost: costOf(response), body: (await response.json()) as RecordsAnswer }
}

/** Ines saves the north slope under its own name: a write to `orchards` that changes no value. */
const touchOrchards = async (ledger: Ledger): Promise<void> => {
  const saved = await ledger.admin.request.patch('/api/tables/orchards/records/1', {
    data: { fields: { name: 'North slope' } },
  })
  expect(saved.status(), await saved.text()).toBe(200)
}

const orchardNames = (answer: RecordsAnswer): unknown[] =>
  answer.records.map((record) => record.fields.name)

/** APP-PAGES-READ-SET-CACHE-012 */
const expectReaderSortKeptUntilAWrite = async (ledger: Ledger): Promise<void> => {
  const { admin, member, engine } = ledger

  // WHEN: Ines sorts the orchards by crew size right after a write, then sorts them again
  const kept = await missThenRepeat(
    async () => (await askAs(admin, CREWS_BY_SIZE)).cost,
    () => touchOrchards(ledger)
  )

  // THEN: her second sort is served from memory: it costs less than the first
  expectServedFromMemory(kept, `${engine}: Ines's sort by crew size`)
  expect(orchardNames((await askAs(admin, CREWS_BY_SIZE)).body)).toEqual([
    'North slope',
    'River field',
  ])

  // WHEN: Ines sends Malo and Awa to the river field, an update of its links only
  const linked = await admin.request.patch('/api/tables/orchards/records/2', {
    data: { fields: { pickers: [2, 3] } },
  })
  expect(linked.status(), await linked.text()).toBe(200)

  // THEN: her next sort and Theo's show the river field first, with its crew of
  // two (a count is answered as a number on SQLite and as its digits on
  // PostgreSQL, APP-TABLES-FIELD-TYPES-COUNT-011, so it is compared by its value)
  for (const reader of [admin, member]) {
    const { body } = await askAs(reader, CREWS_BY_SIZE)
    expect(orchardNames(body), engine).toEqual(['River field', 'North slope'])
    expect(Number(body.records[0]?.fields.picker_count), engine).toBe(2)
  }
}

/**
 * The sort by value asked with `apiKey` right after a write, then again with
 * nothing written: a key's read is never kept, so asked again it costs what it
 * cost live.
 */
const keyReadsLiveThenAgain = async (ledger: Ledger, apiKey: string): Promise<void> => {
  const byKey = { 'x-api-key': apiKey }
  await touchDeals(ledger, 1360)
  const live = await askAs(ledger.member, DEALS_BY_VALUE, byKey)
  const again = await askAs(ledger.member, DEALS_BY_VALUE, byKey)
  expect(again.cost, `${ledger.engine}: by key, live ${live.cost}, again ${again.cost}`).toBe(
    live.cost
  )
}

/** APP-PAGES-READ-SET-CACHE-013 */
const expectReaderSortNeverCrossesRolesOrKeys = async (
  ledger: Ledger,
  apiKey: string
): Promise<void> => {
  const { admin, member, engine } = ledger

  // GIVEN (control): Ines's sort of the deals by value is served from memory after a write
  expectServedFromMemory(
    await missThenRepeat(
      async () => (await askAs(admin, DEALS_BY_VALUE)).cost,
      () => touchDeals(ledger, 1350)
    ),
    `${engine}: Ines's sort by value`
  )
  const hers = JSON.stringify((await askAs(admin, DEALS_BY_VALUE)).body)
  for (const margin of MARGINS) expect(hers).toContain(String(margin))

  // WHEN: Theo asks the same sort right after her
  const his = await askAs(member, DEALS_BY_VALUE)

  // THEN: he gets the three deals and none of the margins her kept answer holds
  expect(his.body.records.map((record) => record.fields.name)).toEqual([
    'Cider barrels',
    'Apple crates',
    'Pear jam jars',
  ])
  for (const margin of MARGINS) expect(JSON.stringify(his.body)).not.toContain(String(margin))

  // WHEN: right after a write, the same sort is asked twice with Ines's API key
  // THEN: both are read from the database: asked again, it costs what it cost live
  await keyReadsLiveThenAgain(ledger, apiKey)
}

/** The figures of the board, asked by `reader` through the API, kept after a write. */
const keptFiguresCost = async (ledger: Ledger, reader: Page): Promise<number> => {
  const figures = '/api/tables/deals/aggregate?aggregate=value:sum'
  const kept = await missThenRepeat(
    async () => {
      const answer = await reader.request.get(figures)
      expect(answer.status()).toBe(200)
      return costOf(answer)
    },
    () => touchDeals(ledger, 1450)
  )
  expectServedFromMemory(kept, `${ledger.engine}: the board's figures by the API`)
  return kept.repeat
}

/** APP-PAGES-READ-SET-CACHE-014 */
const expectKeptPageResolvesItsReaderOnce = async (ledger: Ledger): Promise<void> => {
  const { admin, engine } = ledger

  // GIVEN: Ines's board figures asked through the API, served from memory
  const api = await keptFiguresCost(ledger, admin)

  // WHEN: she opens the board twice after a write
  const page = await missThenRepeat(
    () => open(admin, '/board'),
    () => touchDeals(ledger, 1550)
  )

  // THEN: the board served from memory costs no more than her kept figures by the API
  expectServedFromMemory(page, `${engine}: the board`)
  expect(page.repeat, `${engine}: board ${page.repeat} statements, API ${api}`).toBeLessThanOrEqual(
    api
  )
}

/** APP-PAGES-READ-SET-CACHE-015 */
const expectKeptPageFollowsItsReader = async (ledger: Ledger): Promise<void> => {
  const { admin, member, engine, executeQuery } = ledger
  await open(member, '/margins')
  await expect(member.getByTestId('margins').locator('.deal-name')).toHaveCount(3)

  // GIVEN (control): Ines's margins page served from memory, at the cost of her kept figures
  const api = await keptFiguresCost(ledger, admin)
  const kept = await missThenRepeat(
    () => open(admin, '/margins'),
    () => touchDeals(ledger, 1650)
  )
  expectServedFromMemory(kept, `${engine}: Ines's margins`)
  expect(
    kept.repeat,
    `${engine}: margins ${kept.repeat} statements, API ${api}`
  ).toBeLessThanOrEqual(api)
  for (const margin of MARGINS) expect(await admin.content()).toContain(String(margin))

  // WHEN: an operator lowers Ines to member and deletes Theo's sessions, in the database itself
  await executeQuery(
    `UPDATE ${userTable(engine)} SET role = 'member' WHERE email = '${ADMIN.email}'`
  )
  const sessions = engine === 'sqlite' ? 'auth_session' : 'auth.session'
  await executeQuery(
    `DELETE FROM ${sessions} WHERE user_id IN (SELECT id FROM ${userTable(engine)} WHERE email = '${MEMBER.email}')`
  )

  // THEN: Ines's next page is drawn as a member's: the deals without a single margin
  await open(admin, '/margins')
  await expect(admin.getByTestId('margins').locator('.deal-name')).toHaveCount(3)
  for (const margin of MARGINS) expect(await admin.content()).not.toContain(String(margin))

  // AND: Theo's next page is drawn signed out: no deal reaches him
  await member.goto('/margins')
  await expect(member.getByTestId('margins').locator('.deal-name')).toHaveCount(0)
  expect(await member.content()).not.toContain('Apple crates')
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-READ-SET-CACHE: A page’s answers are kept until a write touches what they read, never shared between readers', () => {
  test(
    'APP-PAGES-READ-SET-CACHE-001: a page’s figures are kept: requesting it again costs no data statement; after a write to their table, the writer’s next request and another reader’s next request show the new figure, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, its board showing the deals and their total, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines writes a deal and opens the board twice; Theo opens it; Ines writes again
        // THEN: her repeat is served from memory and both readers see each new total on their next request
        await expectFiguresKeptUntilAWrite(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-002: an admin’s kept answer is never served to a member: the margins only admins may read are absent from the member’s page, while the admin’s own repeat is served from memory',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, whose margins only admins may read, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines's margins are kept, then Theo opens the same page
        // THEN: her repeat is served from memory and none of the margins reach Theo
        await expectAnswersNeverSharedBetweenRoles(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-003: a member asking a table’s figures twice for a table she may not read gets the same 404 both times, with the body of a table that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, whose payroll only admins may read, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Theo asks payroll's figures twice, and a missing table's twice
        // THEN: every answer is the same 404 with the same body
        await expectRefusalKeptAsRefusal(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-004: a member whose role an operator lowers in the database is refused the figures she was served from memory a moment before, on her next request',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, whose deals members and admins may read, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Theo's figures are kept, then an operator lowers his role in the database
        // THEN: his next request is refused
        await expectLostGrantRefusedAtOnce(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-005: an automation bound to a page as a system source runs on every request of the page, while the page’s table figures beside it are served from memory',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, its digest page bound to an automation that logs each call, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines opens the digest twice after a write
        // THEN: the deals figure is served from memory and the digest automation ran twice
        await expectSystemSourceRunsEveryRequest(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-006: a figure filtered on today’s date is read again on every request, while a figure with no date filter is served from memory',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, one task overdue and one due in years, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines opens the overdue figure twice
        // THEN: it is read on both requests, while the board is served from memory
        await expectClockAnswerReadEveryRequest(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-007: a read sending a generation floor the server has not reached is read live and its answer not kept, while the same read with no floor is served from memory before and after',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines asks the kept figures with a floor no write has reached
        // THEN: that read is live, and the next read with no floor is still kept
        await expectUnmetFloorReadLive(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-008: an admin’s page answer names the figures served from memory in its Server-Timing, and a member’s answer to the same page does not',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, its board seen by Ines and by Theo, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines and Theo each open the board again, from memory
        // THEN: Ines's Server-Timing names the hit and Theo's says nothing about it
        await expectHitNamedForAdminOnly(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-009: a read step reaching a linked table through a lookup names that table in its read set, and renaming the linked record shows the new name on a kept page’s next request',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, each deal showing its buyer's name through a lookup, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines asks the digest, then renames a buyer company
        // THEN: the read set names companies and the kept page shows the new name
        await expectLinkedTableInReadSet(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-010: a page served from memory is read again after an update that changes only a record’s many-to-many links, and shows the counts computed from them as they stand after',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, whose crews page counts each orchard's pickers, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: the crews page is served from memory, then Ines adds a picker to an orchard's crew
        // THEN: her next request reads it again and counts the new crew
        await expectLinksOnlyUpdateReadAgain(ledger)
        await ledger.close()
      }
    }
  )

  // Not run here: the engine side is held by unit tests, and this criterion needs a SECOND server
  // process of the same app on the database the first one runs on (its own port, the same
  // `DATABASE_URL` and encryption key, `SOVRIUM_DB_QUERY_HEADER=on`), started and stopped on demand
  // while the first keeps running, and a request context on each. PostgreSQL only: SQLite refuses a
  // second server on its file.
  test.fixme(
    'APP-PAGES-READ-SET-CACHE-011: on PostgreSQL, while a second server runs on the same database both servers read every answer from the database, and each answers from memory again within a second of the other stopping',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      // GIVEN: the co-op ledger on PostgreSQL, its board served from memory
      // after a write (control)
      const ledger = await bootLedger(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          page,
          browser,
        },
        'postgres'
      )
      expectServedFromMemory(
        await missThenRepeat(
          () => open(ledger.admin, '/board'),
          () => touchDeals(ledger, 2100)
        ),
        'the board, one server'
      )

      // WHEN: a second server of the same app starts on the same database,
      // and Ines opens the board three times on the first server, a second apart
      // THEN: each opening costs what the opening after a write cost: nothing
      // is answered from memory on either server, hers or the second one's

      // WHEN: the second server stops
      // THEN: within a second, the first server's repeat costs less again
      expect(true, 'the two-server harness is not built').toBe(false)
      await ledger.close()
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-012: a sort a signed-in reader asks of a list, on a column counting each record’s links, is served from memory when she asks it again with nothing written, and after a write that changes the counts her next sort and another reader’s show the new order, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, its orchards counting their pickers, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines sorts the orchards by crew size twice, then sends two pickers to the river field
        // THEN: her repeat is served from memory, and both readers' next sorts show the new order
        await expectReaderSortKeptUntilAWrite(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-013: a member asking the same sort right after an admin’s kept answer gets none of the margins only admins may read, and the same sort asked with an API key costs as much every time it is asked',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, whose margins only admins may read, and an API key of Ines's, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )
        const { key } = await createApiKey({ name: 'Ledger export' })

        // WHEN: Ines's sort by value is kept, Theo asks the same sort, and her key asks it twice
        // THEN: no margin reaches Theo, and each read by key is read from the database
        await expectReaderSortNeverCrossesRolesOrKeys(ledger, key)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-014: a page served from memory costs no more database statements than the same reader’s kept figures asked through the API',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, its board figures kept for Ines through the API, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: Ines opens the board twice after a write
        // THEN: the board served from memory costs no more than her kept figures by the API
        await expectKeptPageResolvesItsReaderOnce(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-015: a reader whose page is served from memory is drawn as her new role on her next page once an operator lowers it in the database, and a reader whose session an operator deletes is drawn signed out on his next page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      page,
      browser,
    }) => {
      for (const engine of ENGINES) {
        // GIVEN: the co-op ledger, Ines's margins page served from memory and Theo reading the deals, on PostgreSQL then SQLite
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        // WHEN: an operator lowers Ines to member and deletes Theo's sessions in the database
        // THEN: Ines's next page shows no margin, and Theo's next page is drawn signed out
        await expectKeptPageFollowsItsReader(ledger)
        await ledger.close()
      }
    }
  )

  test(
    'APP-PAGES-READ-SET-CACHE-REGRESSION: a co-op’s ledger answers repeat requests from memory, for each reader exactly what she may see, and never a figure older than the last write',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      page,
      browser,
    }) => {
      // Two boots per engine, every criterion a step on both: the second boot
      // serves the criterion that lowers Ines and signs Theo out
      for (const engine of ENGINES) {
        const ledger = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        await test.step('APP-PAGES-READ-SET-CACHE-001: figures kept until a write, for the writer and another reader', async () => {
          await expectFiguresKeptUntilAWrite(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-002: an admin’s kept answer never served to a member', async () => {
          await expectAnswersNeverSharedBetweenRoles(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-003: a refusal answers as a missing table does', async () => {
          await expectRefusalKeptAsRefusal(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-005: a system source runs on every request', async () => {
          await expectSystemSourceRunsEveryRequest(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-006: a figure filtered on today read on every request', async () => {
          await expectClockAnswerReadEveryRequest(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-007: an unmet generation floor read live and not kept', async () => {
          await expectUnmetFloorReadLive(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-008: a hit named to an admin only', async () => {
          await expectHitNamedForAdminOnly(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-009: a table reached through a lookup named and followed', async () => {
          await expectLinkedTableInReadSet(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-010: a links-only update makes a kept page be read again', async () => {
          await expectLinksOnlyUpdateReadAgain(ledger)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-013: a reader’s kept sort never crosses roles, and a key reads live', async () => {
          const { key } = await createApiKey({ name: 'Ledger export' })
          await expectReaderSortNeverCrossesRolesOrKeys(ledger, key)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-014: a kept page resolves its reader in no more statements than the API', async () => {
          await expectKeptPageResolvesItsReaderOnce(ledger)
        })

        // Last: it lowers Theo's role for the rest of the boot
        await test.step('APP-PAGES-READ-SET-CACHE-004: a lowered role refused on the next request', async () => {
          await expectLostGrantRefusedAtOnce(ledger)
        })

        await ledger.close()

        // Reboot: 015 lowers Ines and signs Theo out, so it runs on a ledger of
        // its own; 012 runs there first, on the orchards as seeded (010 above
        // changed the north slope's crew, which would tie the two crews)
        const fresh = await bootLedger(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            page,
            browser,
          },
          engine
        )

        await test.step('APP-PAGES-READ-SET-CACHE-012: a reader’s sort on a count kept until a write', async () => {
          await expectReaderSortKeptUntilAWrite(fresh)
        })

        await test.step('APP-PAGES-READ-SET-CACHE-015: a kept page follows a role lowered and a session deleted in the database', async () => {
          await expectKeptPageFollowsItsReader(fresh)
        })

        await fresh.close()
      }
    }
  )
})
