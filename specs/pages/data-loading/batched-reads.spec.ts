/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdTable } from '@/specs/helpers/held-database-reads'
import type { APIRequestContext, APIResponse, Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for batched reads: a page asks for all its data in one request.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/batched-reads.md
 *   → US-PAGES-DATA-LOADING-BATCHED-READS
 * Wire contract: src/domain/models/api/tables/batch-reads.ts
 *
 * `POST /api/reads` carries up to 50 reads, each the path and query of a
 * records list, one record, a table's figures or a view's records. Every read
 * is answered with exactly what its GET answers the same caller. The oracle
 * of the permission criteria is therefore the GET itself: each one compares a
 * batched answer to the GET the same session sends, and holds a positive
 * control (a read that IS answered 200 with rows) so a batch that answers
 * nothing cannot pass by agreeing with a refusal.
 *
 * The permission criteria (005 to 009) mirror, on the batch, the shapes of the
 * platform's own guard specs: `table-bound-list`, `public-anonymous-read`,
 * `user-access-junction`, `row-level-door-matrix`,
 * `api-field-permission-enforcement` and `row-rule-current-user-references`.
 *
 * Boots: the studio CRM (001 to 008, 012), the village noticeboard with no
 * sign-in (009), the CRM with a small read budget (010), the CRM on a public
 * deployment, spawned because the transport posture is read at boot (011),
 * and a dashboard of three figures and two charts (013, 014), served without
 * its data block (DEC-1670): a page's widgets start from the answers the page carries, and the
 * batch is what reads the answers it did not carry (point 7, a block over its ceiling; point 9, a
 * read that failed or ran out of time). Serving the page without the block is that case with every
 * answer left out.
 */

// ─── Shapes ─────────────────────────────────────────────────────────────────

type QueryValue = string | readonly string[]

interface BatchRead {
  readonly key: string
  readonly path: string
  readonly query?: Readonly<Record<string, QueryValue>>
}

interface BatchAnswer {
  readonly key: string
  readonly status: number
  readonly body: unknown
}

interface RecordsBody {
  readonly records: ReadonlyArray<{
    readonly id: unknown
    readonly fields: Record<string, unknown>
  }>
}

// ─── The studio CRM ─────────────────────────────────────────────────────────

/**
 * A small studio's CRM. Deals are read by every signed-in person, but their
 * margin by admins only; payroll by admins only; each note by its author only.
 */
const STUDIO_APP = {
  name: 'studio-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-line-text' },
        { name: 'value', type: 'decimal' },
        { name: 'margin', type: 'decimal' },
      ],
      permissions: { read: 'authenticated', fields: [{ field: 'margin', read: ['admin'] }] },
      views: [
        {
          id: 'won',
          name: 'Won deals',
          filters: { field: 'stage', operator: 'equals', value: 'won' },
        },
      ],
    },
    {
      name: 'payroll',
      fields: [
        { name: 'employee', type: 'single-line-text' },
        { name: 'salary', type: 'decimal' },
      ],
      permissions: { read: ['admin'] },
    },
    {
      name: 'notes',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'created_by', type: 'created-by' },
      ],
      permissions: { read: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
} as const

/** Six deals, three of them won; ids 1 to 6 in this order. */
const SEED_DEALS = `INSERT INTO deals (name, stage, value, margin) VALUES
  ('Atlas renewal', 'won', 12000, 3000),
  ('Borealis pilot', 'lead', 4000, 900),
  ('Cobalt rollout', 'won', 30000, 8000),
  ('Delta audit', 'lost', 2500, 400),
  ('Ember upgrade', 'qualified', 9000, 2100),
  ('Fjord support', 'won', 6000, 1500)`

const SEED_PAYROLL = `INSERT INTO payroll (employee, salary) VALUES ('Ada Lovelace', 98000)`

const ADA = { email: 'ada@studio.example', password: 'StudioAdmin123!', name: 'Ada Lovelace' }
const MAX = { email: 'max@studio.example', password: 'StudioMember123!', name: 'Max Ernst' }

interface BootOptions {
  readonly env?: Readonly<Record<string, string>>
  readonly mode?: 'spawn'
  readonly freshDatabase?: boolean
}

interface StudioFixtures {
  readonly startServerWithSchema: (
    app: typeof STUDIO_APP,
    options?: BootOptions
  ) => Promise<unknown>
  readonly executeQuery: (sql: string | string[]) => Promise<unknown>
  readonly createAuthenticatedAdmin: (data: typeof ADA) => Promise<{ user: { id: string } }>
  readonly createAuthenticatedMember: (data: typeof MAX) => Promise<{ user: { id: string } }>
}

/**
 * Boot the studio CRM, seed it, and leave Max (a member) signed in. Ada (an
 * admin) wrote one note, Max two. The statement-count header is on so 002 can
 * read what a batch cost.
 */
const bootStudio = async (
  fixtures: StudioFixtures,
  options: BootOptions = {}
): Promise<{ readonly adaNoteId: number }> => {
  await fixtures.startServerWithSchema(STUDIO_APP, {
    ...options,
    env: { SOVRIUM_DB_QUERY_HEADER: 'on', ...options.env },
  })
  await fixtures.executeQuery([SEED_DEALS, SEED_PAYROLL])
  const ada = await fixtures.createAuthenticatedAdmin(ADA)
  const max = await fixtures.createAuthenticatedMember(MAX)
  await fixtures.executeQuery([
    `INSERT INTO notes (title, created_by) VALUES ('Call Atlas about the renewal', '${max.user.id}')`,
    `INSERT INTO notes (title, created_by) VALUES ('Send Cobalt the rollout plan', '${max.user.id}')`,
    `INSERT INTO notes (title, created_by) VALUES ('Salary review for Max', '${ada.user.id}')`,
  ])
  return { adaNoteId: 3 }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Send one batch as the request context's caller. */
const sendBatch = (request: APIRequestContext, reads: readonly BatchRead[]): Promise<APIResponse> =>
  request.post('/api/reads', { data: { reads } })

/** The answers of a batch that must have been processed (200). */
const answersOf = async (response: APIResponse): Promise<readonly BatchAnswer[]> => {
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as { readonly answers: readonly BatchAnswer[] }
  return body.answers
}

/** The answer of the read sent under `key`. */
const answerFor = (answers: readonly BatchAnswer[], key: string): BatchAnswer => {
  const answer = answers.find((a) => a.key === key)
  expect(answer, `no answer under the key ${key}`).toBeDefined()
  return answer as BatchAnswer
}

/** What the GET a read stands for answers the same caller: its status and JSON body. */
const getAnswer = async (
  request: APIRequestContext,
  read: BatchRead
): Promise<{ readonly status: number; readonly body: unknown }> => {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(read.query ?? {})) {
    for (const one of typeof value === 'string' ? [value] : value) params.append(name, one)
  }
  const query = params.toString()
  const response = await request.get(query ? `${read.path}?${query}` : read.path)
  return { status: response.status(), body: await response.json() }
}

/** Every read of a batch was answered exactly what its GET answers. */
const expectSameAsTheirGets = async (
  request: APIRequestContext,
  reads: readonly BatchRead[],
  answers: readonly BatchAnswer[]
): Promise<void> => {
  for (const read of reads) {
    const answer = answerFor(answers, read.key)
    const get = await getAnswer(request, read)
    expect({ status: answer.status, body: answer.body }, `read ${read.key}`).toEqual(get)
  }
}

const recordsOf = (answer: BatchAnswer): RecordsBody['records'] => {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  return (answer.body as RecordsBody).records
}

/** The session cookies the browser context holds, as one `Cookie` header. */
const sessionCookieOf = async (page: Page): Promise<string> =>
  (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')

const filterOn = (field: string, operator: string, value: unknown): string =>
  JSON.stringify({ and: [{ field, operator, value }] })

// ─── Criteria on the studio CRM (Max, a member, is signed in) ───────────────

/** API-TABLES-BATCH-READS-001 */
const expectEachReadAnsweredAsItsGet = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Max asks for the three largest deals, deal 3, the pipeline figures
  // and the won deals' view in one batch
  const reads: readonly BatchRead[] = [
    {
      key: 'largest',
      path: '/api/tables/deals/records',
      query: { sort: 'value:desc', limit: '3' },
    },
    { key: 'cobalt', path: '/api/tables/deals/records/3' },
    {
      key: 'pipeline',
      path: '/api/tables/deals/aggregate',
      query: { aggregate: 'value:sum,value:count' },
    },
    { key: 'won', path: '/api/tables/deals/views/won/records' },
  ]
  const response = await sendBatch(request, reads)

  // THEN: the batch is processed, never cached and carries no timing
  const answers = await answersOf(response)
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(response.headers()['server-timing']).toBeUndefined()

  // AND: each read is answered, in the order sent, under its key …
  expect(answers.map((a) => a.key)).toEqual(['largest', 'cobalt', 'pipeline', 'won'])
  expect(recordsOf(answerFor(answers, 'largest')).map((r) => r.fields['name'])).toEqual([
    'Cobalt rollout',
    'Atlas renewal',
    'Ember upgrade',
  ])
  expect(recordsOf(answerFor(answers, 'won'))).toHaveLength(3)

  // … with exactly the status and body its own GET answers
  await expectSameAsTheirGets(request, reads, answers)
}

/** The statements a request ran, from `X-Sovrium-Db-Queries`. */
const statementsOf = (response: APIResponse): number =>
  Number(response.headers()['x-sovrium-db-queries'])

/**
 * The statements a batch cost right after a write to `deals` (_live_: the
 * write moved the table's generation, so the figure is read from the
 * database), then the same batch again with nothing written (_asked again_:
 * the figure is answered from memory, ADR-070). A cost criterion compares
 * live with live and asked again with asked again, never one with the other.
 *
 * The write renames a deal and names it back, so the data stay those of the
 * seed. The round is retried, write included, until the repeat costs less: a
 * server keeps nothing for a moment after it starts, or while it is not sure
 * it heard every write. The live response is returned for its answers.
 */
const batchLiveThenAgain = async (
  send: () => Promise<APIResponse>,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<{ readonly live: number; readonly again: number; readonly response: APIResponse }> => {
  const round = { live: 0, again: 0, response: undefined as APIResponse | undefined }
  await expect(async () => {
    await executeQuery([
      "UPDATE deals SET name = 'Atlas renewal (saved)' WHERE name = 'Atlas renewal'",
      "UPDATE deals SET name = 'Atlas renewal' WHERE name = 'Atlas renewal (saved)'",
    ])
    const live = await send()
    expect(live.status()).toBe(200)
    round.live = statementsOf(live)
    round.response = live
    const again = await send()
    expect(again.status()).toBe(200)
    round.again = statementsOf(again)
    expect(round.again, `live ${round.live} statements, asked again ${round.again}`).toBeLessThan(
      round.live
    )
  }).toPass({ timeout: 15_000 })
  if (round.response === undefined) throw new Error('no round met its control')
  return { live: round.live, again: round.again, response: round.response }
}

/** API-TABLES-BATCH-READS-002 */
const expectIdenticalReadsReadOnce = async (
  request: APIRequestContext,
  executeQuery: (sql: string | string[]) => Promise<unknown>
): Promise<void> => {
  const pipeline = { path: '/api/tables/deals/aggregate', query: { aggregate: 'value:sum' } }

  // GIVEN: the figure has been asked once, so nothing is left to warm
  await answersOf(await sendBatch(request, [{ key: 'warm', ...pipeline }]))

  // WHEN: right after a deal is saved, Max asks for the figure once, then
  // again with nothing written; and the same, asking it twice under two keys
  const once = await batchLiveThenAgain(
    () => sendBatch(request, [{ key: 'total', ...pipeline }]),
    executeQuery
  )
  const twice = await batchLiveThenAgain(
    () =>
      sendBatch(request, [
        { key: 'header-total', ...pipeline },
        { key: 'summary-total', ...pipeline },
      ]),
    executeQuery
  )

  // THEN: both keys get the same answer …
  const answers = await answersOf(twice.response)
  expect(answerFor(answers, 'summary-total').body).toEqual(answerFor(answers, 'header-total').body)
  expect(answerFor(answers, 'header-total').status).toBe(200)

  // … and asking twice cost the database what asking once cost: read live,
  // the figure is read once from the database, not once per key …
  expect(twice.live, 'live against live').toBe(once.live)
  // … and asked again, it costs what asking once again costs
  expect(twice.again, 'asked again against asked again').toBe(once.again)
}

/** API-TABLES-BATCH-READS-003 */
const expectOtherPathsAnsweredAsUnknown = async (request: APIRequestContext): Promise<void> => {
  // WHEN: one batch names a deals list, two routes that exist but cannot be
  // batched, a route that does not exist, and a path carrying its own query
  const response = await sendBatch(request, [
    { key: 'deals', path: '/api/tables/deals/records' },
    { key: 'export', path: '/api/tables/deals/export' },
    { key: 'users', path: '/api/admin/users' },
    { key: 'nowhere', path: '/api/tables/deals/forecast' },
    { key: 'inline-query', path: '/api/tables/deals/records?limit=1' },
  ])

  // THEN: the batch is processed and the deals list answered
  const answers = await answersOf(response)
  expect(recordsOf(answerFor(answers, 'deals'))).toHaveLength(6)

  // AND: every other read is answered alone as an unknown address, the same
  // body whether the route exists or not
  const unknown = answerFor(answers, 'nowhere')
  expect(unknown.status).toBe(404)
  for (const key of ['export', 'users', 'inline-query']) {
    const answer = answerFor(answers, key)
    expect({ status: answer.status, body: answer.body }, `read ${key}`).toEqual({
      status: 404,
      body: unknown.body,
    })
  }
}

/** API-TABLES-BATCH-READS-004 */
const expectMalformedBatchRefusedWhole = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  const deals = { path: '/api/tables/deals/records' }
  const refused = async (data: unknown): Promise<void> => {
    const response = await request.post('/api/reads', { data })
    expect(response.status(), JSON.stringify(data).slice(0, 80)).toBe(400)
    expect(await response.json()).not.toHaveProperty('answers')
  }

  // GIVEN: the control: a well-formed batch is answered
  await answersOf(await sendBatch(request, [{ key: 'deals', ...deals }]))

  // WHEN / THEN: 51 reads, no read, two reads under one key, a read with no
  // path and a body with no reads are each refused whole, answering no read
  await refused({
    reads: Array.from({ length: 51 }, (_, n) => ({ key: `deals-${String(n)}`, ...deals })),
  })
  await refused({ reads: [] })
  await refused({
    reads: [
      { key: 'deals', ...deals },
      { key: 'deals', ...deals },
    ],
  })
  await refused({ reads: [{ key: 'deals' }] })
  await refused({ deals })

  // WHEN: the same well-formed batch is sent as plain text, as a form on
  // another site could send it
  const plain = await request.post('/api/reads', {
    headers: { cookie: await sessionCookieOf(page), 'content-type': 'text/plain' },
    data: JSON.stringify({ reads: [{ key: 'deals', ...deals }] }),
  })

  // THEN: it is refused 415, answering no read
  expect(plain.status()).toBe(415)
  expect(await plain.json()).not.toHaveProperty('answers')
}

/** API-TABLES-BATCH-READS-005 */
const expectUnreadableTableAnsweredItsGet404 = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Max asks for the deals and the payroll in one batch
  const reads: readonly BatchRead[] = [
    { key: 'deals', path: '/api/tables/deals/records' },
    { key: 'payroll', path: '/api/tables/payroll/records' },
    {
      key: 'payroll-total',
      path: '/api/tables/payroll/aggregate',
      query: { aggregate: 'salary:sum' },
    },
    { key: 'payroll-row', path: '/api/tables/payroll/records/1' },
  ]
  const answers = await answersOf(await sendBatch(request, reads))

  // THEN: the deals are answered, and every payroll read is the 404 its GET
  // answers him, the salary nowhere in it
  expect(recordsOf(answerFor(answers, 'deals'))).toHaveLength(6)
  for (const key of ['payroll', 'payroll-total', 'payroll-row']) {
    expect(answerFor(answers, key).status).toBe(404)
    expect(JSON.stringify(answerFor(answers, key).body)).not.toContain('98000')
  }
  await expectSameAsTheirGets(request, reads, answers)
}

/** API-TABLES-BATCH-READS-006 */
const expectRowRuleHoldsInBatch = async (
  request: APIRequestContext,
  adaNoteId: number
): Promise<void> => {
  // WHEN: Max asks for the notes, and for Ada's note by its id
  const reads: readonly BatchRead[] = [
    { key: 'mine', path: '/api/tables/notes/records' },
    { key: 'adas', path: `/api/tables/notes/records/${String(adaNoteId)}` },
  ]
  const answers = await answersOf(await sendBatch(request, reads))

  // THEN: the list holds his two notes only
  expect(
    recordsOf(answerFor(answers, 'mine'))
      .map((r) => r.fields['title'])
      .toSorted()
  ).toEqual(['Call Atlas about the renewal', 'Send Cobalt the rollout plan'])

  // AND: Ada's note is the 404 its GET answers him
  expect(answerFor(answers, 'adas').status).toBe(404)
  expect(JSON.stringify(answerFor(answers, 'adas').body)).not.toContain('Salary review')
  await expectSameAsTheirGets(request, reads, answers)
}

/** API-TABLES-BATCH-READS-007 */
const expectUnreadableFieldAbsent = async (
  request: APIRequestContext,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> => {
  const reads: readonly BatchRead[] = [
    { key: 'list', path: '/api/tables/deals/records' },
    { key: 'record', path: '/api/tables/deals/records/1' },
    { key: 'view', path: '/api/tables/deals/views/won/records' },
  ]

  // WHEN: Max reads the deals as a list, one record and the won view
  const maxAnswers = await answersOf(await sendBatch(request, reads))

  // THEN: no answer carries the margin
  for (const key of ['list', 'view']) {
    for (const record of recordsOf(answerFor(maxAnswers, key))) {
      expect(record.fields, `read ${key}`).not.toHaveProperty('margin')
      expect(record.fields).toHaveProperty('value')
    }
  }
  const record = answerFor(maxAnswers, 'record')
  expect(record.status).toBe(200)
  expect(JSON.stringify(record.body)).not.toContain('margin')
  await expectSameAsTheirGets(request, reads, maxAnswers)

  // WHEN: Ada, an admin, sends the same batch
  await signIn({ email: ADA.email, password: ADA.password })
  const adaAnswers = await answersOf(await sendBatch(request, reads))

  // THEN: she reads the margin, the control that the field is there to hide
  expect(recordsOf(answerFor(adaAnswers, 'list'))[0]?.fields).toHaveProperty('margin')

  await signIn({ email: MAX.email, password: MAX.password })
}

/** API-TABLES-BATCH-READS-008 */
const expectFilterOnUnreadableFieldNoOracle = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Max filters the deals on the margin he may not read, once with a
  // value one deal has and once with a value none has, and on the value he
  // may read as the control
  const reads: readonly BatchRead[] = [
    {
      key: 'margin-hit',
      path: '/api/tables/deals/records',
      query: { filter: filterOn('margin', 'equals', 8000) },
    },
    {
      key: 'margin-miss',
      path: '/api/tables/deals/records',
      query: { filter: filterOn('margin', 'equals', 7999) },
    },
    {
      key: 'margin-count',
      path: '/api/tables/deals/aggregate',
      query: { aggregate: 'value:count', filter: filterOn('margin', 'greaterThan', 2000) },
    },
    {
      key: 'value-hit',
      path: '/api/tables/deals/records',
      query: { filter: filterOn('value', 'equals', 30_000) },
    },
  ]
  const answers = await answersOf(await sendBatch(request, reads))

  // THEN: the control filter finds Cobalt
  expect(recordsOf(answerFor(answers, 'value-hit')).map((r) => r.fields['name'])).toEqual([
    'Cobalt rollout',
  ])

  // AND: a deal that matches on the margin and one that matches nothing are
  // answered alike, as their GETs answer him: the batch is no oracle the GET
  // is not
  expect(answerFor(answers, 'margin-hit').status).toBe(answerFor(answers, 'margin-miss').status)
  await expectSameAsTheirGets(request, reads, answers)
}

/** API-TABLES-BATCH-READS-012 */
const expectBatchInApiReference = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ada, an admin, opens the app's API reference
  const response = await request.get('/api/openapi.json')
  expect(response.status()).toBe(200)
  const document = (await response.json()) as {
    readonly paths: Record<
      string,
      Record<string, { requestBody?: unknown; responses?: Record<string, unknown> }>
    >
  }

  // THEN: the batch is there, with its body and its three answers
  const batch = document.paths['/api/reads']?.['post']
  expect(batch, 'POST /api/reads is not in the API reference').toBeDefined()
  expect(batch?.requestBody).toBeDefined()
  expect(Object.keys(batch?.responses ?? {})).toEqual(expect.arrayContaining(['200', '400', '429']))
}

// ─── The village noticeboard, with no sign-in (009) ─────────────────────────

const NOTICEBOARD_APP = {
  name: 'village-noticeboard',
  tables: [
    {
      name: 'notices',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      name: 'council_minutes',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

const SEED_NOTICEBOARD = [
  `INSERT INTO notices (title) VALUES ('Fete on Saturday'), ('Library closed Monday')`,
  `INSERT INTO council_minutes (title) VALUES ('Budget for the new bus shelter')`,
]

/** API-TABLES-BATCH-READS-009 */
const expectAnonymousBatchHonoursReadRules = async (visitor: APIRequestContext): Promise<void> => {
  // WHEN: a visitor asks for the notices and the council minutes in one batch
  const reads: readonly BatchRead[] = [
    { key: 'notices', path: '/api/tables/notices/records' },
    { key: 'minutes', path: '/api/tables/council_minutes/records' },
  ]
  const answers = await answersOf(await sendBatch(visitor, reads))

  // THEN: the notices are answered …
  expect(
    recordsOf(answerFor(answers, 'notices'))
      .map((r) => r.fields['title'])
      .toSorted()
  ).toEqual(['Fete on Saturday', 'Library closed Monday'])

  // … and the minutes as their GET answers her, the budget nowhere in it
  expect(answerFor(answers, 'minutes').status).not.toBe(200)
  expect(JSON.stringify(answerFor(answers, 'minutes').body)).not.toContain('bus shelter')
  await expectSameAsTheirGets(visitor, reads, answers)
}

// ─── The read budget (010) ──────────────────────────────────────────────────

/** The CRM's read and write budgets, made small enough to spend. */
const SMALL_BUDGETS = { RATE_LIMIT_READS: '6', RATE_LIMIT_WRITES: '1' } as const

/** The deals list, one deal at a time from the `n`th: a distinct read for each `n`. */
const pageOfDeals = (n: number): BatchRead => ({
  key: `page-${String(n)}`,
  path: '/api/tables/deals/records',
  query: { limit: '1', page: String(n + 1) },
})

/** API-TABLES-BATCH-READS-010 */
const expectEveryReadCountsAgainstReadBudget = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Max sends two batches of two reads, the second after the one write
  // his budget allows would be spent if a batch were a write
  await answersOf(await sendBatch(request, [pageOfDeals(0), pageOfDeals(1)]))
  await answersOf(await sendBatch(request, [pageOfDeals(2), pageOfDeals(3)]))

  // AND: a third batch of three reads, when two are left
  const overBudget = await sendBatch(request, [pageOfDeals(4), pageOfDeals(5), pageOfDeals(6)])

  // THEN: it is refused whole, with a Retry-After, answering no read
  expect(overBudget.status()).toBe(429)
  expect(Number(overBudget.headers()['retry-after'])).toBeGreaterThan(0)
  expect(await overBudget.json()).not.toHaveProperty('answers')

  // AND: it spent nothing: the two reads left are still served …
  expect((await request.get('/api/tables/deals/records?limit=1')).status()).toBe(200)
  expect((await request.get('/api/tables/deals/records?limit=2')).status()).toBe(200)

  // … and the batches counted one per read: the seventh read is refused
  expect((await request.get('/api/tables/deals/records?limit=3')).status()).toBe(429)
}

// ─── A public deployment (011) ──────────────────────────────────────────────

const APP_ORIGIN = 'https://crm.studio.example'
const FORGED_ORIGIN = 'https://evil.example.com'

/**
 * Boot the studio CRM as a public deployment (an https `BASE_URL`, read at
 * boot, so the server is spawned) and sign Max up. A sign-up is the one way
 * in that needs no `Origin`: Better Auth's own check refuses a sign-in
 * without one on a public deployment.
 */
const bootPublicStudio = async (
  fixtures: Pick<StudioFixtures, 'startServerWithSchema' | 'executeQuery'> & {
    readonly signUp: (data: typeof MAX) => Promise<unknown>
  },
  options: Pick<BootOptions, 'freshDatabase'> = {}
): Promise<void> => {
  await fixtures.startServerWithSchema(STUDIO_APP, {
    ...options,
    mode: 'spawn',
    env: { BASE_URL: APP_ORIGIN },
  })
  await fixtures.executeQuery(SEED_DEALS)
  await fixtures.signUp(MAX)
}

/** API-TABLES-BATCH-READS-011 */
const expectCrossSiteBatchRefused = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  const cookie = await sessionCookieOf(page)
  const batchFrom = (headers: Readonly<Record<string, string>>) =>
    request.post('/api/reads', {
      headers: { cookie, ...headers },
      data: { reads: [{ key: 'deals', path: '/api/tables/deals/records' }] },
    })

  // WHEN: Max's browser sends the batch from the app's own page
  const fromApp = await batchFrom({ origin: APP_ORIGIN, 'sec-fetch-site': 'same-origin' })

  // THEN: it is answered
  expect(recordsOf(answerFor(await answersOf(fromApp), 'deals'))).toHaveLength(6)

  // WHEN: another site makes his browser send the same batch
  const forged = await batchFrom({ origin: FORGED_ORIGIN })

  // THEN: it is refused before any read runs
  // 403 OK: a cross-site request refusal, the status every route answers it with
  expect(forged.status()).toBe(403)
  expect(await forged.text()).not.toContain('Cobalt')
}

// ─── The dashboard in the browser (013 to 015) ──────────────────────────────

const DASHBOARD_APP = {
  name: 'studio-dashboard',
  tables: [
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'stage', type: 'single-line-text' },
        { name: 'value', type: 'decimal' },
      ],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'pipeline',
      path: '/pipeline',
      meta: { lang: 'en-US', title: 'Pipeline', description: 'The studio pipeline' },
      components: [
        {
          type: 'kpi',
          label: 'Deals',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'count' },
          kpiFormat: { type: 'number' },
        },
        {
          type: 'kpi',
          label: 'Pipeline value',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum', field: 'value' },
          kpiFormat: { type: 'number' },
        },
        {
          type: 'kpi',
          label: 'Won deals',
          dataSource: {
            table: 'deals',
            filter: [{ field: 'stage', operator: 'eq', value: 'won' }],
          },
          kpiAggregate: { function: 'count' },
          kpiFormat: { type: 'number' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'deals-by-stage' },
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count', groupBy: 'stage' },
        },
        {
          type: 'chart',
          props: { 'data-testid': 'value-by-stage' },
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'sum', field: 'value', groupBy: 'stage' },
        },
      ],
    },
    {
      id: '2',
      name: 'stages',
      path: '/stages',
      meta: { lang: 'en-US', title: 'Stages', description: 'The deals and their stages' },
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'stages-grid' },
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'stage', label: 'Stage' },
          ],
        },
        {
          type: 'chart',
          props: { 'data-testid': 'stages-chart' },
          dataSource: { table: 'deals' },
          chartType: 'bar',
          xAxis: { field: 'stage' },
          chartAggregate: { function: 'count', groupBy: 'stage' },
        },
      ],
    },
  ],
} as const

/** The figures the dashboard must draw over the six seeded deals. */
const DASHBOARD_FIGURES = { Deals: '6', 'Pipeline value': '63,500', 'Won deals': '3' } as const

/** The value line of the KPI card carrying exactly `label`. */
const kpiValue = (page: Page, label: string): Locator =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

/** Start recording the page's single table reads and its batches, before it navigates. */
const recordDataRequests = (
  page: Page
): { readonly singles: Request[]; readonly batches: Request[] } => {
  const singles: Request[] = []
  const batches: Request[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET' && pathname.startsWith('/api/tables/')) singles.push(request)
    if (request.method() === 'POST' && pathname === '/api/reads') batches.push(request)
  })
  return { singles, batches }
}

const expectDashboardFigures = async (page: Page): Promise<void> => {
  for (const [label, figure] of Object.entries(DASHBOARD_FIGURES)) {
    await expect(kpiValue(page, label)).toHaveText(figure)
  }
  // Both charts drawn from their own reads: one bar per stage
  for (const chart of ['deals-by-stage', 'value-by-stage']) {
    await expect(page.getByTestId(chart).locator('[data-bar-key="won"]')).toBeVisible()
    await expect(page.getByTestId(chart).locator('[data-bar-key="lost"]')).toBeVisible()
  }
}

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>[\s\S]*?<\/script>/

/**
 * Serve `path` without its data block, as the browser receives a page none of
 * whose answers fit in it: every widget then reads after load. The block must
 * be there to remove, so a page that carries none cannot pass for one that did.
 */
const serveWithoutPageData = async (page: Page, path: string): Promise<void> => {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const html = await response.text()
      expect(html, 'the page carries no data block to leave out').toMatch(PAGE_DATA_BLOCK)
      await route.fulfill({ response, body: html.replace(PAGE_DATA_BLOCK, '') })
    }
  )
}

/** The KPI card carrying exactly `label`, whatever state it is in. */
const kpiCard = (page: Page, label: string): Locator =>
  page.locator('[data-component="kpi"]').filter({ has: page.getByText(label, { exact: true }) })

/** API-TABLES-BATCH-READS-013 */
const expectFaultedBatchFailsAtOnce = async (page: Page): Promise<void> => {
  // GIVEN: the pipeline reaches the browser without its answers, and every
  // batch fails with a 503 that names no wait: a fault, not a busy answer
  // (a busy instance names its wait in Retry-After and is asked again once,
  // after it: APP-SERVER-CAPACITY-BUSY-005)
  await serveWithoutPageData(page, '/pipeline')
  const requests = recordDataRequests(page)
  await page.route('**/api/reads', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: '{"success":false}' })
  )

  // WHEN: the sales lead opens the pipeline
  await page.goto('/pipeline')

  // THEN: each figure meets the fault as its own read would and shows its
  // failure state, never a skeleton held forever and never an empty chart,
  // and tells the reader how to ask again: by refreshing the page
  for (const label of Object.keys(DASHBOARD_FIGURES)) {
    const alert = kpiCard(page, label).getByRole('alert')
    await expect(alert).toContainText('Failed to load KPI records')
    await expect(alert).toContainText('Refresh the page to try again.')
  }
  for (const chart of ['deals-by-stage', 'value-by-stage']) {
    const alert = page.getByTestId(chart).getByRole('alert')
    await expect(alert).toContainText('Couldn’t load the chart.')
    await expect(alert).toContainText('Refresh the page to try again.')
  }

  // AND: each read was asked once, through the batch, and never again on its
  // own: a server that faults is not sent the same work a second time
  const timesAsked = new Map<string, number>()
  for (const question of requests.batches.flatMap((batch) => questionsOf(batch))) {
    timesAsked.set(question, (timesAsked.get(question) ?? 0) + 1)
  }
  expect(timesAsked.size).toBeGreaterThanOrEqual(2)
  for (const [question, times] of timesAsked) {
    expect(times, `${question} was asked ${times} time(s)`).toBe(1)
  }

  // AND: no read went out alone: a faulting server is not sent the batch's
  // reads one by one
  expect(requests.singles).toEqual([])
  await page.unrouteAll()
}

/** API-TABLES-BATCH-READS-015 */
const expectRefusedDoorFallsBackToSingleReads = async (page: Page): Promise<void> => {
  // GIVEN: the pipeline reaches the browser without its answers, and the batch
  // door is unknown where the page is served (a proxy that does not know the
  // route answers 404)
  await serveWithoutPageData(page, '/pipeline')
  const requests = recordDataRequests(page)
  await page.route('**/api/reads', (route) =>
    route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' })
  )

  // WHEN: the sales lead opens the pipeline
  await page.goto('/pipeline')

  // THEN: the page tried its batch, then sent the reads it carried one by one
  await expect.poll(() => requests.batches.length).toBeGreaterThanOrEqual(1)
  await expect
    .poll(() => new Set(requests.singles.map((r) => new URL(r.url()).search)).size)
    .toBeGreaterThanOrEqual(2)
  expect(
    requests.singles.every((r) => new URL(r.url()).pathname === '/api/tables/deals/aggregate')
  ).toBe(true)

  // AND: every figure is still drawn, from those answers
  await expectDashboardFigures(page)
  await page.unrouteAll()
}

/** The questions a batch request carries, each as its path and query. */
const questionsOf = (request: Request): readonly string[] =>
  (
    request.postDataJSON() as {
      readonly reads: ReadonlyArray<{ readonly path: string; readonly query?: unknown }>
    }
  ).reads.map((read) => `${read.path} ${JSON.stringify(read.query ?? {})}`)

/** API-TABLES-BATCH-READS-014 */
const expectWaitAndRetryOn429 = async (page: Page): Promise<void> => {
  // GIVEN: the pipeline reaches the browser without its answers, and its first
  // batch is refused for the read budget, for one second. Each batch is
  // recorded with the time it was sent and the reads it carried, so the
  // refused batch's retry is told apart from another widget's batch
  await serveWithoutPageData(page, '/pipeline')
  const requests = recordDataRequests(page)
  const sent: { readonly at: number; readonly questions: readonly string[] }[] = []
  await page.route('**/api/reads', async (route) => {
    sent.push({ at: Date.now(), questions: questionsOf(route.request()) })
    if (sent.length === 1) {
      await route.fulfill({
        status: 429,
        headers: { 'retry-after': '1' },
        contentType: 'application/json',
        body: '{"success":false,"message":"Too many requests"}',
      })
      return
    }
    await route.continue()
  })

  // WHEN: the sales lead opens the pipeline
  await page.goto('/pipeline')

  // THEN: every figure is drawn …
  await expectDashboardFigures(page)

  // … the refused reads were sent again in a batch, no sooner than
  // Retry-After said
  const [refused, ...later] = sent
  if (refused === undefined) throw new Error('no batch was sent')
  expect(refused.questions.length).toBeGreaterThanOrEqual(1)
  const retry = later.find((batch) =>
    refused.questions.every((question) => batch.questions.includes(question))
  )
  if (retry === undefined) throw new Error('the refused reads were never sent again in a batch')
  expect(retry.at - refused.at).toBeGreaterThanOrEqual(1000)

  // AND: no read went out alone, which would spend the same budget
  expect(requests.singles).toEqual([])
  await page.unrouteAll()
}

/**
 * How much slower than a laptop the sales lead's device runs (API-TABLES-BATCH-READS-016):
 * a busy or modest device, on which the grid and the chart start their reads
 * a few hundred milliseconds apart instead of a few.
 */
const SLOW_DEVICE_RATE = 10

/** API-TABLES-BATCH-READS-016 */
const expectLateReadsGoTogether = async (page: Page, databaseUrl: string): Promise<void> => {
  // GIVEN: the sales lead's device runs ten times slower than a laptop
  const requests = recordDataRequests(page)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW_DEVICE_RATE })

  // WHEN: the sales lead opens the stages page while the deals cannot be
  // read, so the page arrives with neither the grid's nor the chart's answer,
  // and both widgets ask for theirs after load
  const held = await holdTable(databaseUrl, 'deals')
  const arrived = await (async () => {
    try {
      return await page.goto('/stages')
    } finally {
      await held.release()
    }
  })()
  expect(arrived?.status()).toBe(200)
  const block = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/.exec(
    (await arrived?.text()) ?? ''
  )?.[1]
  const carried = Object.keys(
    (JSON.parse(block ?? '{}') as { readonly answers?: Record<string, unknown> }).answers ?? {}
  )
  expect(
    carried.filter((key) => key.startsWith('/api/tables/deals/')),
    'the page carried an answer of the deals it should have left late'
  ).toEqual([])

  // THEN: the grid and the chart draw the deals
  await expect(page.getByTestId('stages-grid').getByText('Atlas renewal')).toBeVisible()
  await expect(page.getByTestId('stages-chart').locator('[data-bar-key="won"]')).toBeVisible()

  // AND: their two reads went in one batch after load, and none went alone
  // (a control: on this device they start their reads apart, so the batch
  // had to wait for the second)
  expect(requests.singles).toEqual([])
  expect(
    requests.batches.map((batch) => questionsOf(batch)),
    "the grid's and the chart's reads after load went in more than one batch"
  ).toHaveLength(1)
  const questions = requests.batches.flatMap((batch) => questionsOf(batch))
  expect(questions.some((question) => question.startsWith('/api/tables/deals/records '))).toBe(true)
  expect(questions.some((question) => question.startsWith('/api/tables/deals/aggregate '))).toBe(
    true
  )
  await page.unrouteAll()
}

/**
 * Record, in the page's own clock, when each `POST /api/reads` was sent. The
 * grid asks its read once its code has arrived and run.
 */
const recordBatchTimes = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const batches: number[] = []
    Object.assign(window, { __batchTimes: batches })
    const send = window.fetch.bind(window)
    const recorded = (...args: Parameters<typeof fetch>): Promise<Response> => {
      const [input] = args
      const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href
      if (url.endsWith('/api/reads')) batches.push(performance.now())
      return send(...args)
    }
    Object.assign(window, { fetch: recorded })
  })
}

/**
 * How long after the grid's code arrived its read went out, in the page's own
 * clock: the time to run that code, plus whatever the batch waited.
 */
const gridWaitedMs = async (page: Page): Promise<number> => {
  const { arrived, batches } = await page.evaluate(() => ({
    arrived:
      performance
        .getEntriesByType('resource')
        .filter((entry): entry is PerformanceResourceTiming => 'responseEnd' in entry)
        .find((entry) => entry.name.includes('/data-table-island-'))?.responseEnd ?? -1,
    batches: (window as unknown as { readonly __batchTimes: readonly number[] }).__batchTimes,
  }))
  expect(arrived, "the grid's code never arrived").toBeGreaterThanOrEqual(0)
  const first = batches.find((at) => at >= arrived)
  if (first === undefined) throw new Error("no batch was sent after the grid's code arrived")
  return first - arrived
}

/**
 * Under the one-second bound a batch stays open for an island that owes a
 * read, and above the time the grid's code takes to run on a loaded machine:
 * a batch kept open for the chart can never pass under it.
 */
const NOT_KEPT_OPEN_MS = 800

/** API-TABLES-BATCH-READS-017 */
const expectFailedIslandOwesNothing = async (page: Page, databaseUrl: string): Promise<void> => {
  // GIVEN: the chart's code cannot be fetched, so its island shows its failure
  // and never commits, while the grid's code loads
  await recordBatchTimes(page)
  await page.route('**/assets/islands/chunks/chart-island-*.js', (route) => route.abort())

  // WHEN: the sales lead opens the stages page while the deals cannot be
  // read, so the page arrives with neither the grid's nor the chart's answer
  const held = await holdTable(databaseUrl, 'deals')
  const arrived = await (async () => {
    try {
      return await page.goto('/stages')
    } finally {
      await held.release()
    }
  })()
  expect(arrived?.status()).toBe(200)

  // THEN: the grid draws the deals
  await expect(page.getByTestId('stages-grid').getByText('Atlas renewal')).toBeVisible()

  // AND: its read went out at once, without waiting for the chart that will
  // never ask (the control: the chart drew nothing)
  await expect(page.getByTestId('stages-chart').locator('[data-bar-key="won"]')).toHaveCount(0)
  expect(
    await gridWaitedMs(page),
    "the grid's read waited for a chart whose code failed to load"
  ).toBeLessThan(NOT_KEPT_OPEN_MS)
  await page.unrouteAll()
}

const SEED_DASHBOARD = `INSERT INTO deals (name, stage, value) VALUES
  ('Atlas renewal', 'won', 12000), ('Borealis pilot', 'lead', 4000),
  ('Cobalt rollout', 'won', 30000), ('Delta audit', 'lost', 2500),
  ('Ember upgrade', 'qualified', 9000), ('Fjord support', 'won', 6000)`

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-BATCHED-READS: A page asks for all its data in one request', () => {
  test(
    "API-TABLES-BATCH-READS-001: a batch of a records list with a query, one record, a table's figures and a view's records answers each read, in order and under its key, with the status and body its GET answers, never cached and untimed",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM with six deals, Max (a member) signed in
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max asks for a list, a record, the figures and a view in one batch
      // THEN: each read is answered as its GET answers, in order, never cached
      await expectEachReadAnsweredAsItsGet(request)
    }
  )

  test(
    'API-TABLES-BATCH-READS-002: two identical reads under two keys get the same answer and cost the database what one of them costs',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, counting the statements each request runs
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max asks for one figure once, then twice under two keys
      // THEN: both keys share one answer, read once
      await expectIdenticalReadsReadOnce(request, executeQuery)
    }
  )

  test(
    'API-TABLES-BATCH-READS-003: a read naming a path other than the four batchable reads is answered alone as an unknown address, with the same body whether the route exists or not, while the other reads of the batch are answered',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, Max signed in
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: one batch names paths that are not batchable reads
      // THEN: each is answered alone as an unknown address
      await expectOtherPathsAnsweredAsUnknown(request)
    }
  )

  test(
    'API-TABLES-BATCH-READS-004: a batch of more than 50 reads, of no read, with two reads under one key or with a read missing its path is refused 400, and one whose body is not sent as JSON is refused 415, answering no read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, Max signed in
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max sends malformed batches and one sent as plain text
      // THEN: each is refused whole, answering no read
      await expectMalformedBatchRefusedWhole(page, request)
    }
  )

  test(
    "API-TABLES-BATCH-READS-005: a member's read of a table she may not read is answered the 404 its GET answers, while her read of a table she may read in the same batch is answered",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, whose payroll only admins read, Max signed in
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max batches the deals and the payroll
      // THEN: the payroll reads are the 404 their GETs answer him
      await expectUnreadableTableAnsweredItsGet404(request)
    }
  )

  test(
    "API-TABLES-BATCH-READS-006: a member's batch lists only the rows her row rule lets her read, and her read of a colleague's row is answered the 404 its GET answers",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, where each note is read by its author only;
      // Max wrote two, Ada one
      const { adaNoteId } = await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max batches the notes and Ada's note
      // THEN: he lists his own notes and Ada's is the 404 its GET answers
      await expectRowRuleHoldsInBatch(request, adaNoteId)
    }
  )

  test(
    'API-TABLES-BATCH-READS-007: a field a member may not read is absent from her batched list, record and view reads, and present for an admin',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, where only admins read a deal's margin
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max, then Ada, batch the deals
      // THEN: the margin is absent for him and present for her
      await expectUnreadableFieldAbsent(request, signIn)
    }
  )

  test(
    "API-TABLES-BATCH-READS-008: a member's batched read filtering on a field she may not read gets the status and body her GET gets, so a batch tells her nothing the GET would not",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, where only admins read a deal's margin
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Max batches filters on the margin he may not read
      // THEN: each is answered as its GET answers him
      await expectFilterOnUnreadableFieldNoOracle(request)
    }
  )

  test(
    "API-TABLES-BATCH-READS-009: in an app with no sign-in, a visitor's batch is answered the public table's rows, and for a table the app keeps to a role, the answer its GET gives",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, playwright, startServerWithSchema, executeQuery }) => {
      // GIVEN: a village noticeboard with no sign-in: its notices are public,
      // its council minutes are not
      await startServerWithSchema(NOTICEBOARD_APP)
      await executeQuery(SEED_NOTICEBOARD)
      await page.goto('/')
      const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })

      try {
        // WHEN: a visitor batches the notices and the minutes
        // THEN: the notices are answered, the minutes as their GET
        await expectAnonymousBatchHonoursReadRules(visitor)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-BATCH-READS-010: each read of a batch counts against the read budget and none against the write budget, and a batch that does not fit in what is left is refused 429 with a Retry-After, spending nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: the studio CRM with a read budget of 6 and a write budget of 1
      // a minute, Max signed in
      await bootStudio(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        { env: SMALL_BUDGETS }
      )

      // WHEN: Max spends his read budget in batches
      // THEN: each read counts, and the batch that does not fit is refused whole
      await expectEveryReadCountsAgainstReadBudget(request)
    }
  )

  test(
    "API-TABLES-BATCH-READS-011: on a public deployment, a signed-in member's batch sent by another site is refused 403, and the same batch from the app's own origin is answered",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: the studio CRM served as a public deployment, Max signed up
      // and signed in
      await bootPublicStudio({ startServerWithSchema, executeQuery, signUp })

      // WHEN: Max's batch comes from the app, then from another site
      // THEN: the first is answered and the second refused 403
      await expectCrossSiteBatchRefused(page, request)
    }
  )

  test(
    "API-TABLES-BATCH-READS-012: the app's API reference documents the batch, its body and its 200, 400 and 429 answers",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      signIn,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the studio CRM, Ada (an admin) signed in
      await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await signIn({ email: ADA.email, password: ADA.password })

      // WHEN: Ada opens the API reference
      // THEN: the batch is documented
      await expectBatchInApiReference(request)
    }
  )

  test(
    'API-TABLES-BATCH-READS-013: when the batch reading the answers a dashboard did not carry fails with a 5xx naming no wait, each figure at once shows its failure state, which says to refresh the page; its read went once, through the batch, never again on its own and never alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's pipeline dashboard of three figures and two charts over six deals
      await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)

      // WHEN: the pipeline opens without its answers, and every batch fails with a 503 naming no wait
      // THEN: each widget shows its failure state at once, its read asked once, through the batch only
      await expectFaultedBatchFailsAtOnce(page)
    }
  )

  test(
    'API-TABLES-BATCH-READS-015: when the batch door itself is refused (a 404 from a proxy that does not know the route), the dashboard sends those reads one by one and still draws every figure',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's pipeline dashboard of three figures and two charts over six deals
      await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)

      // WHEN: the pipeline opens without its answers, and the batch door answers 404
      // THEN: every figure is drawn from single reads
      await expectRefusedDoorFallsBackToSingleReads(page)
    }
  )

  test(
    'API-TABLES-BATCH-READS-014: when the batch reading the answers a dashboard did not carry is refused for the read budget, the dashboard waits as long as Retry-After says, sends the batch again and draws every figure, without falling back to single reads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's pipeline dashboard of three figures over six deals
      await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)

      // WHEN: the pipeline opens without its answers, and its first batch is refused with 429
      // THEN: the batch is sent again after Retry-After and every figure drawn
      await expectWaitAndRetryOn429(page)
    }
  )

  // The reads of answers a page did not carry go after load together,
  // whichever widgets ask them: on a slow device the grid's read and the
  // chart's start apart, and the batch waits for the second.
  test(
    'API-TABLES-BATCH-READS-016: a page whose grid and chart it did not carry sends one batch after load carrying both reads, even on a device ten times slower than a laptop, where the two start their reads apart, and draws both',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's stages page, a grid and a chart over six deals
      const server = await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)

      // WHEN: the page arrives without either answer, on a slow device
      // THEN: both reads go in one batch, and both widgets draw the deals
      await expectLateReadsGoTogether(page, server.databaseUrl!)
    }
  )

  // An island that shows its failure owes nothing: the chart's code is made to
  // fail to load (its chunk is aborted), so the batch after load must not wait
  // the one-second bound for it. The batch's make-up is the same either way;
  // only when it goes differs. Not run: it needs a fixed point in the page's own clock for when the
  // grid asked its read, and the arrival of the grid's code (resource timing, used below) is not a
  // reliable one on a busy machine.
  test.fixme(
    "API-TABLES-BATCH-READS-017: a page whose grid and chart it did not carry, where the chart's code fails to load, sends the grid's read after load at once, without waiting for the chart, and draws the grid",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's stages page, a grid and a chart over six deals
      const server = await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)

      // WHEN: the page arrives without either answer, and the chart's code fails
      // THEN: the grid's read goes at once, and the grid draws the deals
      await expectFailedIslandOwesNothing(page, server.databaseUrl!)
    }
  )

  // Once the page's first batch after load has gone, no later read waits for
  // an island that still owes one. Not run: it needs a way to keep an island owing its read
  // (mounting, its code held) for longer than the one-second bound lets a click sequence run under
  // load. The sequence: the stages page arrives without its answers; the chart's code is held; the
  // reader edits a deal's stage inline (the write sends the first batch at once); she then sorts
  // the grid by Deal; the sort's read goes out at once, not when the chart asks.
  test.fixme(
    'API-TABLES-BATCH-READS-018: once a page has sent its first batch after load, a read the reader then causes, such as sorting the grid, goes out at once even while another island still owes the read the page left out, and the grid shows the sorted deals',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's stages page, a grid and a chart over six deals
      const server = await startServerWithSchema(DASHBOARD_APP)
      await executeQuery(SEED_DASHBOARD)
      await recordBatchTimes(page)
      const held = await holdTable(server.databaseUrl!, 'deals')
      const arrived = await (async () => {
        try {
          return await page.goto('/stages')
        } finally {
          await held.release()
        }
      })()
      expect(arrived?.status()).toBe(200)
      await expect(page.getByTestId('stages-grid').getByText('Atlas renewal')).toBeVisible()

      // WHEN: she sorts the grid by Deal after its first batch has gone
      const sorted = page.waitForRequest((r) => r.url().endsWith('/api/reads'))
      await page.getByTestId('stages-grid').getByRole('button', { name: 'Deal' }).click()

      // THEN: the sort's read goes out, and the grid shows the deals by name
      await sorted
      await expect(page.getByTestId('stages-grid').getByRole('row').nth(1)).toContainText(
        'Atlas renewal'
      )
    }
  )

  test(
    "API-TABLES-BATCH-READS-REGRESSION: a page's reads travel in one batch that answers each of them as its GET would, for every caller",
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      playwright,
      request,
      signIn,
      signUp,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // One boot of the studio CRM serves 001 to 008 and 012; Max is signed in
      const { adaNoteId } = await bootStudio({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      await test.step('API-TABLES-BATCH-READS-001: each read answered as its GET, in order, uncached', async () => {
        await expectEachReadAnsweredAsItsGet(request)
      })

      await test.step('API-TABLES-BATCH-READS-002: identical reads read once', async () => {
        await expectIdenticalReadsReadOnce(request, executeQuery)
      })

      await test.step('API-TABLES-BATCH-READS-003: other paths answered as an unknown address', async () => {
        await expectOtherPathsAnsweredAsUnknown(request)
      })

      await test.step('API-TABLES-BATCH-READS-004: a malformed batch refused whole', async () => {
        await expectMalformedBatchRefusedWhole(page, request)
      })

      await test.step('API-TABLES-BATCH-READS-005: an unreadable table answered its GET 404', async () => {
        await expectUnreadableTableAnsweredItsGet404(request)
      })

      await test.step('API-TABLES-BATCH-READS-006: the row rule holds in a batch', async () => {
        await expectRowRuleHoldsInBatch(request, adaNoteId)
      })

      await test.step('API-TABLES-BATCH-READS-007: an unreadable field is absent', async () => {
        await expectUnreadableFieldAbsent(request, signIn)
      })

      await test.step('API-TABLES-BATCH-READS-008: a filter on an unreadable field is no oracle', async () => {
        await expectFilterOnUnreadableFieldNoOracle(request)
      })

      await test.step('API-TABLES-BATCH-READS-012: the batch is in the API reference', async () => {
        await signIn({ email: ADA.email, password: ADA.password })
        await expectBatchInApiReference(request)
      })

      await test.step('API-TABLES-BATCH-READS-009: an anonymous batch honours the read rules', async () => {
        // A different app, with no sign-in: a reboot on a fresh database
        await startServerWithSchema(NOTICEBOARD_APP, { freshDatabase: true })
        await executeQuery(SEED_NOTICEBOARD)
        await page.goto('/')
        const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
        try {
          await expectAnonymousBatchHonoursReadRules(visitor)
        } finally {
          await visitor.dispose()
        }
      })

      /** The dashboard's database, booted by 013 for the steps that share it. */
      const dashboard: { databaseUrl?: string } = {}

      await test.step('API-TABLES-BATCH-READS-013: a 5xx batch naming no wait is not asked again, and each widget shows its failure at once', async () => {
        // The dashboard boots on its own fresh database; 013, 015, 014 and 016 share it
        dashboard.databaseUrl = (
          await startServerWithSchema(DASHBOARD_APP, { freshDatabase: true })
        ).databaseUrl
        await executeQuery(SEED_DASHBOARD)
        await expectFaultedBatchFailsAtOnce(page)
      })

      await test.step('API-TABLES-BATCH-READS-015: a refused batch door falls back to single reads', async () => {
        await expectRefusedDoorFallsBackToSingleReads(page)
      })

      await test.step('API-TABLES-BATCH-READS-014: a 429 batch of the answers a page did not carry waits and is sent again', async () => {
        await expectWaitAndRetryOn429(page)
      })

      await test.step('API-TABLES-BATCH-READS-016: the reads a page did not carry go after load in one batch, even on a slow device', async () => {
        try {
          await expectLateReadsGoTogether(page, dashboard.databaseUrl!)
        } finally {
          // The device runs at full speed again for the steps after this one.
          const cdp = await page.context().newCDPSession(page)
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
          await cdp.detach()
        }
      })

      await test.step('API-TABLES-BATCH-READS-010: every read counts against the read budget', async () => {
        // A small budget is read at boot: the CRM again, on a fresh database
        await bootStudio(
          {
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
          },
          { env: SMALL_BUDGETS, freshDatabase: true }
        )
        await expectEveryReadCountsAgainstReadBudget(request)
      })

      await test.step('API-TABLES-BATCH-READS-011: a cross-site batch is refused', async () => {
        // The transport posture is read at boot by the spawned server
        await bootPublicStudio(
          { startServerWithSchema, executeQuery, signUp },
          { freshDatabase: true }
        )
        await expectCrossSiteBatchRefused(page, request)
      })
    }
  )
})
