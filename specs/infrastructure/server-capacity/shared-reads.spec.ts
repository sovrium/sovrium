/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { get as httpGet } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { holdReads } from '@/specs/helpers/first-answers'
import { answeredOrReached, holdTable, type HeldTable } from '@/specs/helpers/held-database-reads'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page, Request } from '@playwright/test'

/**
 * E2E Tests for shared reads: identical reads already on their way are
 * answered by one computation, per permission fingerprint, and never across a
 * write.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/server-capacity/shared-reads.md
 *   → US-INFRASTRUCTURE-SERVER-CAPACITY-SHARED-READS
 * Decisions: DEC-1775 point 1; ADR-073 D3.3; rules SC4.1 and SC4.2
 * Schema: none (engine behaviour, no config key)
 *
 * HOW A COMPUTATION IS COUNTED. The spec's own PostgreSQL connection locks a
 * table the list reads (`specs/helpers/held-database-reads.ts`): every
 * statement the server sends for it waits on the lock and shows in
 * `pg_stat_activity`. One waiting statement is one computation. No clock is
 * read. 003 locks the suppliers, not the orders: a write to the accounts reads
 * the orders that point at it, and would wait on a lock of the orders.
 *
 * HOW "EVERY READ HAS ARRIVED" IS KNOWN. A read that joins a computation shows
 * nothing in the database, so the spec first waits until the server works on
 * every read it sent (`http_admission_active`, scraped with the operator's
 * token), then sends one more read that no sharing can join (another sort): once
 * its statement waits too, the reads sent before it have reached the database
 * or joined. The count is read then, once.
 *
 * WHY POSTGRESQL ONLY. A SQLite read cannot be held from outside the server:
 * that half is a unit contract of the read path (the story's "Proved
 * elsewhere"). WHY SPAWN. The operator's metrics token is read once at boot.
 *
 * 003 is a guard: it fails a sharing that ignores a write in between.
 *
 * A PAGE'S READ THAT FINISHES LATE (007 to 009, DEC-1780 A7). The miss is made by the table, never
 * by load and never by a setting of the server: the board's table is held, so its page arrives
 * without the board's answer (a read that only feeds an island is waited for one second at most);
 * the board's own read after load is held in the browser (`page.route`); the table is let go and
 * the page's read is waited for until it has ended; the table is held again, and only then does the
 * board's read go. Answered first means it was handed an answer the server already had; a statement
 * waiting on the hold means it read the table again (`answeredOrReached`). 007 opens a visitor's
 * board, whose reads are never kept between requests (DEC-1783), so the hand-over is the only thing
 * that can spare the second statement. 008 and 009 are guards: they fail a hand-over that ignores a
 * write, or the reader's permissions.
 *
 * TWO READERS OF ONE ROLE (010). Marta and Noor are members with the same field permissions; a row
 * rule naming `$currentUser.id` gives each only the requests she filed, so an answer shared or kept
 * across them would hand one the other's rows. It is a guard: a permission fingerprint must carry
 * the account whenever a rule reads it. Its reads begin with the sequential pair, before any hold:
 * the server's first read of a table looks up its columns, and a hold taken first would hold that
 * one lookup, and every read behind it.
 *
 * A SIGNED-IN READER'S HAND-OVER (014, 015, DEC-1886 Amendment 1). The late page read is staged as
 * for 007, on an app whose row rule reads an attribute of the account. 015 changes nothing about
 * her: her grid is handed her page's read. 014 has an administrator change that attribute between
 * her page's read and her grid's: her grid reads again and is answered from her access as it now
 * stands. The hand-over is keyed by every fact the app's rules read about her.
 *
 * NO SNAPSHOT ASSERTIONS. Statuses, bodies and counts.
 */

test.use({ serverMode: 'spawn' })

const METRICS_TOKEN = 'chandlery-shared-reads-metrics-0123456789'
const ENV = { API_TIMEOUT_MS: '60000', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN }

const MEMBER = { email: 'marta.lind@chandlery.example', password: 'Member123!', name: 'Marta Lind' }
const COLLEAGUE = { email: 'noor.haddad@chandlery.example', password: 'Member123!', name: 'Noor' }
const ADMIN = { email: 'jonas.weber@chandlery.example', password: 'Admin123!', name: 'Jonas' }

/**
 * The chandlery: orders name their supplier and their account, whose names two
 * lookups show; margins are the admins'.
 */
const CHANDLERY_APP = {
  name: 'chandlery-shared-reads',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
    },
    {
      id: 3,
      name: 'accounts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        { id: 3, name: 'margin', type: 'decimal' as const },
        {
          id: 4,
          name: 'supplier',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'supplier_name',
          type: 'lookup' as const,
          relationshipField: 'supplier',
          relatedField: 'name',
        },
        {
          id: 6,
          name: 'account',
          type: 'relationship' as const,
          relatedTable: 'accounts',
          relationType: 'many-to-one' as const,
        },
        {
          id: 7,
          name: 'account_name',
          type: 'lookup' as const,
          relationshipField: 'account',
          relatedField: 'name',
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'margin', read: ['admin'] }],
      },
    },
    {
      // The harbour's berths, open to every visitor: a visitor's reads are
      // never kept between requests, so what a page hands its board is the
      // only answer she can be given without a second read
      id: 4,
      name: 'berths',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'pontoon', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, update: ['admin'] },
    },
  ],
  pages: [
    {
      // The berths on a board, one column per pontoon: a board reads its
      // records only to feed its island, so its page never waits long for
      // them (APP-SERVER-CAPACITY-SHARED-007, -008)
      name: 'berths-board',
      path: '/berths-board',
      meta: { lang: 'en-GB', title: 'Berths', description: 'Berths by pontoon' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'berths-board' },
          dataSource: { table: 'berths' },
          kanbanGroupBy: { field: 'pontoon' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.name' }],
          },
        },
      ],
    },
    {
      // The orders on a board, one column per customer, each card with its
      // margin (APP-SERVER-CAPACITY-SHARED-009)
      name: 'orders-board',
      path: '/orders-board',
      meta: { lang: 'en-GB', title: 'Orders board', description: 'Orders by customer' },
      components: [
        {
          type: 'kanban' as const,
          props: { 'data-testid': 'orders-board' },
          dataSource: { table: 'orders' },
          kanbanGroupBy: { field: 'customer' },
          card: {
            children: [
              { type: 'text' as const, element: 'h3' as const, content: '$record.item' },
              { type: 'text' as const, element: 'p' as const, content: '$record.margin' },
            ],
          },
        },
      ],
    },
  ],
} as const

const SEED = [
  "INSERT INTO suppliers (id, name) VALUES (1, 'Nordhavn Rope Works'), (2, 'Brixham Brass')",
  "INSERT INTO accounts (id, name) VALUES (1, 'Harbour Yacht Club'), (2, 'Tanaka Marine')",
  `INSERT INTO orders (item, customer, margin, supplier, account) VALUES
    ('Mooring line', 'Hana Novak', 42.5, 1, 1),
    ('Rope coils', 'Omar Haddad', 18, 1, 1),
    ('Brass cleats', 'Aiko Tanaka', 27.25, 2, 2),
    ('Tide clock', 'Farah Rahman', 61, 2, 1)`,
  `INSERT INTO berths (id, name, pontoon) VALUES
    (1, 'A12 Saltire', 'A'), (2, 'A14 Kittiwake', 'A'), (3, 'B03 Moana', 'B')`,
]

/** The one list every reader opens. */
const ORDERS_LIST = '/api/tables/orders/records?sort=item:asc'
/** A read no sharing can join: the same orders, another sort. */
const ORDERS_BY_CUSTOMER = '/api/tables/orders/records?sort=customer:asc'

type Records = { readonly records: ReadonlyArray<{ readonly fields: Record<string, unknown> }> }

/** Send a read and hand it back still on its way, inside an object, so it is not awaited. */
const sendRead = (
  reader: APIRequestContext,
  path: string
): { readonly answer: Promise<APIResponse> } => ({
  answer: reader.get(path, { timeout: 60_000 }),
})

/** How many requests the server is working on now, as the operator's scrape says. */
const activeRequests = async (request: APIRequestContext): Promise<number> => {
  const scrape = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    timeout: 10_000,
  })
  expect(scrape.status(), 'the metrics scrape was refused').toBe(200)
  const text = await scrape.text()
  return [...text.matchAll(/^http_admission_active(?:\{[^}]*\})?\s+(\d+)/gm)].reduce(
    (sum, match) => sum + Number(match[1]),
    0
  )
}

/** Wait until the server works on `count` more requests than `baseline`. */
const expectWorkingOn = async (
  request: APIRequestContext,
  baseline: number,
  count: number
): Promise<void> => {
  await expect
    .poll(() => activeRequests(request), {
      message: `the server never worked on the ${String(count)} reads sent`,
      timeout: 15_000,
    })
    .toBe(baseline + count)
}

/**
 * Send the read no sharing can join, wait until the database holds `total`
 * statements or more, and return the count then: the computations of every
 * read sent before it, plus its own.
 */
const computationsWithMarker = async (
  reader: APIRequestContext,
  held: HeldTable,
  total: number
): Promise<{ readonly computations: number; readonly marker: Promise<APIResponse> }> => {
  const { answer: marker } = sendRead(reader, ORDERS_BY_CUSTOMER)
  await expect
    .poll(() => held.waitingStatements(), {
      message: 'the reads never reached the database',
      timeout: 15_000,
    })
    .toBeGreaterThanOrEqual(total)
  return { computations: await held.waitingStatements(), marker }
}

/** The session cookies the browser context holds, as one `Cookie` header. */
const sessionCookieOf = async (page: Page): Promise<string> =>
  (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')

/**
 * A read sent on a connection of its own, which `close` ends as a reader
 * closing her tab does: the socket is destroyed, whatever the answer.
 */
const openAndClose = (url: string, cookie: string): { readonly close: () => void } => {
  const sent = httpGet(url, { headers: { cookie } })
  sent.on('error', () => undefined)
  return { close: () => sent.destroy() }
}

const recordsOf = async (response: APIResponse): Promise<Records['records']> => {
  expect(response.status(), await response.text()).toBe(200)
  return ((await response.json()) as Records).records
}

const itemsOf = (records: Records['records']): readonly unknown[] =>
  records.map((record) => record.fields['item'])

/** A second desk: a request context signed in as `who`. The caller disposes of it. */
const anotherDesk = async (
  playwright: {
    request: { newContext: (options: { baseURL: string }) => Promise<APIRequestContext> }
  },
  baseURL: string,
  who: { readonly email: string; readonly password: string }
): Promise<APIRequestContext> => {
  const desk = await playwright.request.newContext({ baseURL })
  const signedIn = await desk.post('/api/auth/sign-in/email', {
    data: { email: who.email, password: who.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return desk
}

/**
 * A signed-in reader's own reads of the orders are kept once answered, so a
 * second step of the regression would find them in memory and never reach the
 * database it counts. Marta saves the rope works under its own name, a write
 * to a table every orders read reaches through its lookup that changes no
 * value: every kept answer of the orders is voided, and the next step starts
 * from what a fresh boot holds.
 */
const forgetKeptOrders = async (reader: APIRequestContext): Promise<void> => {
  const saved = await reader.patch('/api/tables/suppliers/records/1', {
    data: { fields: { name: 'Nordhavn Rope Works' } },
  })
  expect(saved.status(), await saved.text()).toBe(200)
}

/** APP-SERVER-CAPACITY-SHARED-001 */
const expectIdenticalReadsShareOneStatement = async ({
  reader,
  request,
  held,
}: {
  readonly reader: APIRequestContext
  readonly request: APIRequestContext
  readonly held: HeldTable
}): Promise<void> => {
  // GIVEN: the orders are held, and the server is otherwise idle
  const baseline = await activeRequests(request)

  // WHEN: Marta's three tabs ask for the same list of orders at the same moment
  const reads = [
    sendRead(reader, ORDERS_LIST),
    sendRead(reader, ORDERS_LIST),
    sendRead(reader, ORDERS_LIST),
  ]
  await expectWorkingOn(request, baseline, 3)
  const { computations, marker } = await computationsWithMarker(reader, held, 2)

  // THEN: the database computes the list once (the second statement is the marker's)
  expect(
    computations,
    'each identical read ran its own statement: the three were not answered by one computation'
  ).toBe(2)

  // AND: once the orders are free, each tab gets the same rows
  await held.release()
  const answers = await Promise.all(
    reads.map(async ({ answer }) => itemsOf(await recordsOf(await answer)))
  )
  expect(answers[0]).toEqual(['Brass cleats', 'Mooring line', 'Rope coils', 'Tide clock'])
  expect(answers[1]).toEqual(answers[0])
  expect(answers[2]).toEqual(answers[0])
  expect((await marker).status()).toBe(200)
}

/** APP-SERVER-CAPACITY-SHARED-002 */
const expectOneStatementPerFingerprint = async ({
  members,
  admins,
  request,
  held,
}: {
  readonly members: readonly [APIRequestContext, APIRequestContext]
  readonly admins: readonly [APIRequestContext, APIRequestContext]
  readonly request: APIRequestContext
  readonly held: HeldTable
}): Promise<void> => {
  // GIVEN: the orders are held, and the server is otherwise idle
  const baseline = await activeRequests(request)

  // WHEN: two members and two admins open the same list at the same moment
  const memberReads = members.map((desk) => sendRead(desk, ORDERS_LIST))
  const adminReads = admins.map((desk) => sendRead(desk, ORDERS_LIST))
  await expectWorkingOn(request, baseline, 4)
  const { computations, marker } = await computationsWithMarker(members[0], held, 3)

  // THEN: the database computes the list once per kind of reader (the third
  // statement is the marker's)
  expect(
    computations,
    'each reader ran her own statement: reads of one permission fingerprint were not shared'
  ).toBe(3)

  // AND: the members' answers never carry the margin, the admins' always do
  await held.release()
  for (const { answer } of memberReads) {
    const records = await recordsOf(await answer)
    expect(records).toHaveLength(4)
    for (const record of records) expect(record.fields).not.toHaveProperty('margin')
  }
  for (const { answer } of adminReads) {
    const records = await recordsOf(await answer)
    // Positive control: the field exists, and an admin reads it (a decimal is
    // answered as text on both databases, so it is compared by its value)
    expect(records.map((record) => Number(record.fields['margin']))).toContain(61)
  }
  expect((await marker).status()).toBe(200)
}

/** APP-SERVER-CAPACITY-SHARED-003 */
const expectWriteInBetweenIsNeverHidden = async ({
  reader,
  held,
}: {
  readonly reader: APIRequestContext
  readonly held: HeldTable
}): Promise<void> => {
  // GIVEN: Marta's list of orders is on its way, held on the suppliers its
  // lookup reads
  const before = sendRead(reader, ORDERS_LIST)
  await held.expectWaiting(1, 'the first read never reached the database')

  // WHEN: the yacht club, which the other lookup reads, is renamed, then Marta
  // asks for the same list again
  const renamed = await reader.patch('/api/tables/accounts/records/1', {
    data: { fields: { name: 'Royal Harbour Yacht Club' } },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)
  const after = sendRead(reader, ORDERS_LIST)

  // THEN: the second read is a computation of its own
  await held.expectWaiting(
    2,
    'the read sent after the write joined the computation started before it'
  )

  // AND: once the orders are free, it shows the new name
  await held.release()
  expect((await before.answer).status()).toBe(200)
  const records = await recordsOf(await after.answer)
  const mooring = records.find((record) => record.fields['item'] === 'Mooring line')
  expect(JSON.stringify(mooring?.fields['account_name'])).toContain('Royal Harbour Yacht Club')
}

/**
 * APP-SERVER-CAPACITY-SHARED-004
 *
 * WHO LEADS IS SET, NEVER RACED. The first tab's read is sent alone and waited
 * for until it is the one statement waiting; only then does the second tab
 * ask. So the reader who leaves is always the one who joined: a leader who
 * leaves is another case (her read is stopped and the first tab starts a new
 * one), and a spec that let either lead would measure both.
 *
 * "THE COMPUTATION GOES ON" IS READ AS AN IDENTITY. After the close, the
 * statement the first tab started must still be the one waiting: a count
 * alone cannot tell it from a computation stopped and started again.
 */
const expectLeavingJoinerLetGo = async ({
  page,
  request,
  held,
  origin,
}: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly held: HeldTable
  readonly origin: string
}): Promise<void> => {
  const baseline = await activeRequests(request)
  // WHEN: her first tab asks for the list, and its statement waits alone
  const first = sendRead(page.request, ORDERS_LIST)
  await held.expectWaiting(1, "the first tab's read never reached the database")
  const started = await held.waitingStatementStarts()
  // AND: her second tab asks for the same list while it is on its way
  const second = openAndClose(`${origin}${ORDERS_LIST}`, await sessionCookieOf(page))
  await expectWorkingOn(request, baseline, 2)
  const { computations, marker } = await computationsWithMarker(page.request, held, 2)
  // Positive control: the second tab joined the first tab's computation
  expect(computations, 'the second tab did not join the first one').toBe(2)

  // AND: she closes the second tab
  second.close()

  // THEN: the server lets the second tab go at once, while the table is still held
  await expectWorkingOn(request, baseline, 2)
  // AND: the computation goes on for the first tab (the second statement
  // is the marker's)
  await held.expectWaiting(
    2,
    'the reader who left stopped the computation the first tab was waiting for'
  )
  expect(
    await held.waitingStatementStarts(),
    'the computation the first tab was waiting for was stopped and started again'
  ).toEqual(expect.arrayContaining([...started]))

  // WHEN: the report ends
  await held.release()

  // THEN: the first tab is answered its orders
  expect(itemsOf(await recordsOf(await first.answer))).toEqual([
    'Brass cleats',
    'Mooring line',
    'Rope coils',
    'Tide clock',
  ])
  expect((await marker).status()).toBe(200)
}

// ─── A page's read that finishes after its page was sent (DEC-1780 A7) ─────

/** A board of the chandlery: its page, the table it reads, and its host. */
interface Board {
  readonly path: string
  readonly table: string
  readonly testId: string
}

/** The berths by pontoon, open to every visitor. */
const BERTHS_BOARD: Board = { path: '/berths-board', table: 'berths', testId: 'berths-board' }
/** The orders by customer, each card with its margin. */
const ORDERS_BOARD: Board = { path: '/orders-board', table: 'orders', testId: 'orders-board' }

/** The names of the seeded berths, every one a card of their board. */
const BERTH_NAMES = ['A12 Saltire', 'A14 Kittiwake', 'B03 Moana'] as const
/** The items of the seeded orders, every one a card of their board. */
const ORDER_ITEMS = ['Brass cleats', 'Mooring line', 'Rope coils', 'Tide clock'] as const

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/

/** Whether a browser request reads `table`: its own GET, or a batch carrying one. */
const readsTable =
  (table: string) =>
  (request: Request): boolean => {
    const prefix = `/api/tables/${table}/`
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET') return pathname.startsWith(prefix)
    if (request.method() !== 'POST' || pathname !== '/api/reads') return false
    const body = request.postDataJSON() as { readonly reads?: ReadonlyArray<{ path?: string }> }
    return (body.reads ?? []).some((read) => (read.path ?? '').startsWith(prefix))
  }

/** The records a read was answered, by its own GET or inside a batch. */
const recordsAnswered = async (
  response: {
    readonly status: () => number
    readonly text: () => Promise<string>
    readonly json: () => Promise<unknown>
  } | null
): Promise<Records['records']> => {
  expect(response, 'the read was never answered').not.toBeNull()
  if (response === null) return []
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as
    Records | { readonly answers: ReadonlyArray<{ readonly body: unknown }> }
  if ('records' in body) return body.records
  const answers = body.answers.filter((answer) => Array.isArray((answer.body as Records).records))
  expect(answers, 'the batch carried no answer of the records').toHaveLength(1)
  return (answers[0]?.body as Records).records
}

/** What a board opened after its page's read is left with. */
interface BoardAfterItsPageRead {
  /** The board's own read after load, held in the browser. */
  readonly askedAfterLoad: Request
  /** Let the board's read go. */
  readonly letItGo: () => void
  readonly documentLoads: () => number
  readonly readsAfterLoad: () => number
}

/**
 * Open `board` while every read of its table is held, so the page arrives
 * without the board's answer and the board asks for it after load, and hold
 * that request in the browser. Then let the page's read run and wait until it
 * has ended: its answer exists, and the board has not asked yet. The miss is
 * made by the table, never by load or by a setting of the server.
 */
const openBoardAfterItsPageRead = async (
  page: Page,
  databaseUrl: string,
  board: Board
): Promise<BoardAfterItsPageRead> => {
  const documents: Request[] = []
  const reads: Request[] = []
  const readsItsTable = readsTable(board.table)
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents.push(request)
    if (readsItsTable(request)) reads.push(request)
  })
  const letItGo = await holdReads(page, `/api/tables/${board.table}/`)
  const held = await holdTable(databaseUrl, board.table)
  try {
    const asked = page.waitForRequest(readsItsTable, { timeout: 30_000 })
    const arrived = await page.goto(board.path)
    expect(arrived?.status()).toBe(200)

    // Control: the page arrived without the board's answer, while its read
    // is still on its way
    const block = PAGE_DATA_BLOCK.exec((await arrived?.text()) ?? '')?.[1]
    const answers = Object.keys(
      (JSON.parse(block ?? '{}') as { answers?: Record<string, unknown> }).answers ?? {}
    )
    expect(
      answers.filter((key) => key.startsWith(`/api/tables/${board.table}/records`)),
      "the page waited for the board's read it should have left late"
    ).toEqual([])
    await expect
      .poll(() => held.waitingStatements(), {
        message: "the page's read never reached the database",
        timeout: 15_000,
      })
      .toBeGreaterThanOrEqual(1)

    // The board asks for its records after load, and its request is held
    const askedAfterLoad = await asked

    // The page's read finishes: its answer exists before the board's request arrives
    await held.releaseOnceEnded("the page's read never finished")
    return {
      askedAfterLoad,
      letItGo,
      documentLoads: () => documents.length,
      readsAfterLoad: () => reads.length,
    }
  } finally {
    await held.release()
  }
}

/** The same read the board sent, sent by `reader` from her own session. */
const sameReadAs = (reader: APIRequestContext, sent: Request): Promise<APIResponse> =>
  sent.method() === 'GET'
    ? reader.get(sent.url(), { timeout: 60_000 })
    : reader.post(sent.url(), { data: sent.postDataJSON(), timeout: 60_000 })

/** APP-SERVER-CAPACITY-SHARED-007 */
const expectLateAnswerGivenToTheBoard = async ({
  page,
  databaseUrl,
}: {
  readonly page: Page
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: a visitor's board page arrived without its answer, and the page's
  // read of the berths finished before the board asks
  const board = await openBoardAfterItsPageRead(page, databaseUrl, BERTHS_BOARD)

  // WHEN: the board's read after load reaches the server, the berths held again
  const again = await holdTable(databaseUrl, 'berths')
  try {
    const answered = board.askedAfterLoad.response()
    board.letItGo()

    // THEN: it is answered without reading the berths again: the page's
    // answer is handed to it
    expect(
      await answeredOrReached(again, answered),
      "the board's read after load ran the read again: the page's late answer was not handed to it"
    ).toBe('answered')
  } finally {
    await again.release()
  }

  // AND: the board shows every berth, after one document load and one read after load
  const cards = page.getByTestId(BERTHS_BOARD.testId)
  for (const name of BERTH_NAMES) {
    await expect(cards.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  expect(board.documentLoads(), 'the page was loaded again').toBe(1)
  expect(board.readsAfterLoad(), 'the board asked for its berths more than once').toBe(1)
}

/** APP-SERVER-CAPACITY-SHARED-008 */
const expectWriteVoidsTheLateAnswer = async ({
  page,
  admin,
  databaseUrl,
}: {
  readonly page: Page
  readonly admin: APIRequestContext
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: a visitor's board page arrived without its answer, and the page's
  // read of the berths has finished
  const board = await openBoardAfterItsPageRead(page, databaseUrl, BERTHS_BOARD)

  // WHEN: Jonas renames a berth before the board asks for its berths
  const renamed = await admin.patch('/api/tables/berths/records/1', {
    data: { fields: { name: 'A12 Saltire II' } },
  })
  expect(renamed.status(), await renamed.text()).toBe(200)

  // AND: the board's read after load reaches the server, the berths held again
  const again = await holdTable(databaseUrl, 'berths')
  const answered = board.askedAfterLoad.response()
  try {
    board.letItGo()

    // THEN: it reads the berths again, once
    expect(
      await answeredOrReached(again, answered),
      "the board was handed the page's answer, read before the write"
    ).toBe('reached')
    await again.expectWaiting(1, 'the board read the berths more than once')
  } finally {
    await again.release()
  }

  // AND: it is answered, and shows, the new name
  const records = await recordsAnswered(await answered)
  expect(records.map((record) => record.fields['name'])).toContain('A12 Saltire II')
  const cards = page.getByTestId(BERTHS_BOARD.testId)
  await expect(cards.getByRole('heading', { name: 'A12 Saltire II', exact: true })).toBeVisible()
  await expect(cards.getByRole('heading', { name: 'A12 Saltire', exact: true })).toHaveCount(0)
}

/**
 * The spawned server's PID (`StartedServer.pid`). It is `undefined`
 * in-process: the criterion then fails here, naming why.
 */
const pidOf = (server: { readonly pid: number | undefined }): number => {
  const { pid } = server
  if (pid === undefined) throw new Error('the server was not spawned: it has no PID of its own')
  return pid
}

/** How long the server is not scheduled: twice its listener's 750 ms window. */
const STALL_MS = 1500

/** APP-SERVER-CAPACITY-SHARED-011 */
const expectLateHeartbeatVoidsNothing = async ({
  page,
  pid,
  databaseUrl,
}: {
  readonly page: Page
  readonly pid: number
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: a visitor's board page arrived without its answer, and the page's
  // read of the berths finished before the board asks
  const board = await openBoardAfterItsPageRead(page, databaseUrl, BERTHS_BOARD)

  // WHEN: the server is not scheduled for a moment, as a busy host does to
  // it: its write listener's next heartbeat comes back late, in order, and
  // nobody writes anything
  process.kill(pid, 'SIGSTOP')
  try {
    await new Promise((resolve) => setTimeout(resolve, STALL_MS))
  } finally {
    process.kill(pid, 'SIGCONT')
  }

  // AND: the board's read after load reaches the server, the berths held again
  const again = await holdTable(databaseUrl, 'berths')
  try {
    const answered = board.askedAfterLoad.response()
    board.letItGo()

    // THEN: it is answered without reading the berths again: hearing late is
    // not a write, so the page's answer is still handed to it
    expect(
      await answeredOrReached(again, answered),
      "the board's read after load ran the read again: a late heartbeat voided the page's answer"
    ).toBe('answered')
  } finally {
    await again.release()
  }

  await expectEveryBerthAfterOneReadAfterLoad(page, board)
}

/** The board shows every berth, after one document load and one read after load. */
const expectEveryBerthAfterOneReadAfterLoad = async (
  page: Page,
  board: BoardAfterItsPageRead
): Promise<void> => {
  const cards = page.getByTestId(BERTHS_BOARD.testId)
  for (const name of BERTH_NAMES) {
    await expect(cards.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  expect(board.documentLoads(), 'the page was loaded again').toBe(1)
  expect(board.readsAfterLoad(), 'the board asked for its berths more than once').toBe(1)
}

/** APP-SERVER-CAPACITY-SHARED-012 */
const expectHeldAnswerWaitsForTheNextProof = async ({
  page,
  pid,
  databaseUrl,
}: {
  readonly page: Page
  readonly pid: number
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: a visitor's board page arrived without its answer, and the page's
  // read of the berths finished before the board asks; the berths are held
  // again, so a second read of them would wait in the database
  const board = await openBoardAfterItsPageRead(page, databaseUrl, BERTHS_BOARD)
  const again = await holdTable(databaseUrl, 'berths')
  try {
    const answered = board.askedAfterLoad.response()

    // WHEN: the server is not scheduled for a moment, and the board's read
    // after load is sent DURING the stall: it waits in the server's socket,
    // and on resume it reaches the server before a fresh heartbeat can come
    // back, while the listener's last proof is older than its window
    process.kill(pid, 'SIGSTOP')
    try {
      board.letItGo()
      await new Promise((resolve) => setTimeout(resolve, STALL_MS))
    } finally {
      process.kill(pid, 'SIGCONT')
    }

    // THEN: it is answered without reading the berths again: the held answer
    // waited for the listener's next proof instead of being dropped
    expect(
      await answeredOrReached(again, answered),
      "the board's read after load ran the read again: the held answer was dropped instead of waiting for the listener's next proof"
    ).toBe('answered')
  } finally {
    await again.release()
  }

  await expectEveryBerthAfterOneReadAfterLoad(page, board)
}

/**
 * The charter desk: yachts out on charter, open to every visitor, with a view
 * of them by skipper and a row rule that hides a withdrawn yacht. A grid over
 * a table that declares a view opens a view switcher, so its page reads its
 * rows only to feed its island and never waits long for them. The row rule is
 * the point: the app then reads a fact about its callers beyond their role
 * (their grant roles decide under a row rule), so no two readers share a
 * computation; a page's late read is still its own reader's, and handed to
 * her island (APP-SERVER-CAPACITY-SHARED-013, DEC-1886).
 */
const CHARTER_DESK_APP = {
  name: 'charter-desk-shared-reads',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'charters',
      fields: [
        { id: 1, name: 'yacht', type: 'single-line-text' as const },
        { id: 2, name: 'skipper', type: 'single-line-text' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq' as const, value: 'withdrawn' } },
      },
      views: [
        {
          id: 'by_skipper',
          name: 'By skipper',
          sorts: [{ field: 'skipper', direction: 'asc' as const }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'charters',
      path: '/charters',
      meta: { lang: 'en-GB', title: 'Charters', description: 'Yachts out on charter' },
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'charters-grid' },
          dataSource: { table: 'charters' },
          columns: [
            { field: 'yacht', label: 'Yacht' },
            { field: 'skipper', label: 'Skipper' },
          ],
        },
      ],
    },
  ],
} as const

const CHARTER_SEED = `INSERT INTO charters (id, yacht, skipper, status) VALUES
  (1, 'Saltire', 'Ines Moreau', 'out'), (2, 'Kittiwake', 'Tomas Berg', 'out'),
  (3, 'Moana', 'Leilani Kahale', 'out'), (4, 'Petrel', 'Ana Silva', 'withdrawn')`

/** The charters grid, open to every visitor. */
const CHARTERS_GRID: Board = { path: '/charters', table: 'charters', testId: 'charters-grid' }

/** The yachts a visitor sees, every one a row of the grid; the withdrawn one never. */
const CHARTER_YACHTS = ['Saltire', 'Kittiwake', 'Moana'] as const

/** APP-SERVER-CAPACITY-SHARED-013 */
const expectLateAnswerGivenToTheGrid = async ({
  page,
  databaseUrl,
}: {
  readonly page: Page
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: a visitor's charters page arrived without the grid's answer, and
  // the page's read of the charters finished before the grid asks
  const grid = await openBoardAfterItsPageRead(page, databaseUrl, CHARTERS_GRID)

  // WHEN: the grid's read after load reaches the server, the charters held again
  const again = await holdTable(databaseUrl, 'charters')
  try {
    const answered = grid.askedAfterLoad.response()
    grid.letItGo()

    // THEN: it is answered without reading the charters again: the page's
    // answer is handed to it, though the app's row rule shares nothing between readers
    expect(
      await answeredOrReached(again, answered),
      "the grid's read after load ran the read again: the page's late answer was not handed to it"
    ).toBe('answered')
  } finally {
    await again.release()
  }

  // AND: the grid shows every yacht out, never the withdrawn one, after one
  // document load and one read after load
  const rows = page.getByTestId(CHARTERS_GRID.testId).getByRole('row')
  for (const yacht of CHARTER_YACHTS) {
    await expect(rows.filter({ hasText: yacht })).toBeVisible()
  }
  await expect(rows.filter({ hasText: 'Petrel' })).toHaveCount(0)
  expect(grid.documentLoads(), 'the page was loaded again').toBe(1)
  expect(grid.readsAfterLoad(), 'the grid asked for its charters more than once').toBe(1)
}

/**
 * The fleet desk: each skipper reads the yachts of the base set on her account
 * (an attribute an administrator sets, read by a row rule), on a grid with a
 * view switcher, so its page reads its rows only to feed its island. Her
 * attribute is a fact about her the page's read was answered under: when it
 * changes between her page's read and her grid's, she is answered from her
 * access as it now stands (APP-SERVER-CAPACITY-SHARED-014); when nothing about
 * her changed, her grid is handed her page's read (APP-SERVER-CAPACITY-SHARED-015).
 */
const FLEET_DESK_APP = {
  name: 'fleet-desk-shared-reads',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    attributes: [
      {
        name: 'base',
        type: 'single-select' as const,
        options: ['lisbon', 'porto'],
        label: 'Base',
      },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'fleet',
      fields: [
        { id: 1, name: 'yacht', type: 'single-line-text' as const },
        { id: 2, name: 'skipper', type: 'single-line-text' as const },
        { id: 3, name: 'base', type: 'single-select' as const, options: ['lisbon', 'porto'] },
      ],
      permissions: { read: 'authenticated' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'base', operator: 'eq' as const, value: '$currentUser.attributes.base' },
        },
      },
      views: [
        {
          id: 'by_yacht',
          name: 'By yacht',
          sorts: [{ field: 'yacht', direction: 'asc' as const }],
        },
      ],
    },
  ],
  pages: [
    {
      name: 'fleet',
      path: '/fleet',
      meta: { lang: 'en-GB', title: 'Fleet', description: 'The yachts of my base' },
      components: [
        {
          type: 'table' as const,
          props: { 'data-testid': 'fleet-grid' },
          dataSource: { table: 'fleet' },
          columns: [
            { field: 'yacht', label: 'Yacht' },
            { field: 'skipper', label: 'Skipper' },
          ],
        },
      ],
    },
  ],
} as const

const FLEET_SEED = `INSERT INTO fleet (id, yacht, skipper, base) VALUES
  (1, 'Gaivota', 'Rita Sousa', 'lisbon'), (2, 'Tejo Star', 'Rui Almeida', 'lisbon'),
  (3, 'Douro Wind', 'Sofia Pinto', 'porto'), (4, 'Ribeira', 'Nuno Costa', 'porto')`

/** The fleet grid, open to every signed-in skipper. */
const FLEET_GRID: Board = { path: '/fleet', table: 'fleet', testId: 'fleet-grid' }

const LISBON_YACHTS = ['Gaivota', 'Tejo Star'] as const
const PORTO_YACHTS = ['Douro Wind', 'Ribeira'] as const

const SKIPPER = { email: 'rita.sousa@fleet-desk.example', password: 'Skipper123!', name: 'Rita' }
const HARBOUR_MASTER = {
  email: 'joao.ferreira@fleet-desk.example',
  password: 'Admin123!',
  name: 'Joao',
}

/** Set the base on an account, as an administrator does from her desk. */
const setBaseOf = async (
  admin: APIRequestContext,
  userId: string,
  base: 'lisbon' | 'porto'
): Promise<void> => {
  const set = await admin.post('/api/auth/admin/set-user-attributes', {
    data: { userId, attributes: { base } },
  })
  expect(set.status(), await set.text()).toBe(200)
}

/** The fleet desk with Rita, a Lisbon skipper, signed in on `page`, and the harbour master's desk. */
interface FleetDesk {
  readonly databaseUrl: string
  readonly skipperId: string
  readonly admin: APIRequestContext
}

/** Boot the fleet desk, seed it, and seat Rita at Lisbon, signed in on the page. */
const bootFleetDesk = async (fixtures: {
  readonly playwright: Parameters<typeof anotherDesk>[0]
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ServerFixtures['executeQuery']
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedMember: ServerFixtures['createAuthenticatedMember']
  readonly freshDatabase?: boolean
}): Promise<FleetDesk> => {
  const server = await fixtures.startServerWithSchema(FLEET_DESK_APP, {
    env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
    ...(fixtures.freshDatabase === true ? { freshDatabase: true } : {}),
  })
  await fixtures.executeQuery(FLEET_SEED)
  await fixtures.createAuthenticatedAdmin(HARBOUR_MASTER)
  const skipper = await fixtures.createAuthenticatedMember(SKIPPER)
  const admin = await anotherDesk(fixtures.playwright, server.url, HARBOUR_MASTER)
  await setBaseOf(admin, skipper.user.id, 'lisbon')
  return { databaseUrl: server.databaseUrl!, skipperId: skipper.user.id, admin }
}

/** The yachts a fleet grid shows, and those it must never show. */
const expectFleetGridShows = async (
  page: Page,
  shown: readonly string[],
  hidden: readonly string[]
): Promise<void> => {
  const rows = page.getByTestId(FLEET_GRID.testId).getByRole('row')
  for (const yacht of shown) await expect(rows.filter({ hasText: yacht })).toBeVisible()
  for (const yacht of hidden) await expect(rows.filter({ hasText: yacht })).toHaveCount(0)
}

/** APP-SERVER-CAPACITY-SHARED-014 */
const expectChangedAccessAnsweredAsItNowStands = async ({
  page,
  desk,
}: {
  readonly page: Page
  readonly desk: FleetDesk
}): Promise<void> => {
  // GIVEN: Rita's fleet page arrived without the grid's answer, and the page's
  // read of the Lisbon yachts finished before the grid asks
  const grid = await openBoardAfterItsPageRead(page, desk.databaseUrl, FLEET_GRID)

  // WHEN: the harbour master moves her to Porto before her grid asks: she
  // loses the Lisbon yachts
  await setBaseOf(desk.admin, desk.skipperId, 'porto')

  // AND: her grid's read after load reaches the server, the fleet held again
  const again = await holdTable(desk.databaseUrl, 'fleet')
  const answered = grid.askedAfterLoad.response()
  try {
    grid.letItGo()

    // THEN: it reads the fleet again, once, under her access as it now stands
    expect(
      await answeredOrReached(again, answered),
      "the grid was handed the page's answer, read under the access she has lost"
    ).toBe('reached')
    await again.expectWaiting(1, 'the grid read the fleet more than once')
  } finally {
    await again.release()
  }

  // AND: she is answered, and shown, the Porto yachts, never the Lisbon ones
  const records = await recordsAnswered(await answered)
  expect(records.map((record) => record.fields['yacht']).sort()).toEqual([...PORTO_YACHTS])
  await expectFleetGridShows(page, PORTO_YACHTS, LISBON_YACHTS)

  // AND: the same read again keeps nothing of what she lost
  const repeated = await recordsAnswered(await sameReadAs(page.request, grid.askedAfterLoad))
  expect(repeated.map((record) => record.fields['yacht']).sort()).toEqual([...PORTO_YACHTS])

  // AND: her page opened again still shows none of the Lisbon yachts
  const reopened = await page.reload()
  expect(reopened?.status()).toBe(200)
  await expectFleetGridShows(page, PORTO_YACHTS, LISBON_YACHTS)
}

/** APP-SERVER-CAPACITY-SHARED-015 */
const expectUnchangedAccessHandedThePageRead = async ({
  page,
  desk,
}: {
  readonly page: Page
  readonly desk: FleetDesk
}): Promise<void> => {
  // GIVEN: Rita's fleet page arrived without the grid's answer, and the page's
  // read of the Lisbon yachts finished before the grid asks
  const grid = await openBoardAfterItsPageRead(page, desk.databaseUrl, FLEET_GRID)

  // WHEN: nothing about her changes, and her grid's read after load reaches
  // the server, the fleet held again
  const again = await holdTable(desk.databaseUrl, 'fleet')
  try {
    const answered = grid.askedAfterLoad.response()
    grid.letItGo()

    // THEN: it is answered without reading the fleet again: her page's answer
    // is handed to her grid
    expect(
      await answeredOrReached(again, answered),
      "Rita's grid read the fleet again: her page's late answer was not handed to it"
    ).toBe('answered')
  } finally {
    await again.release()
  }

  // AND: the grid shows the Lisbon yachts, never the Porto ones, after one
  // document load and one read after load
  await expectFleetGridShows(page, LISBON_YACHTS, PORTO_YACHTS)
  expect(grid.documentLoads(), 'the page was loaded again').toBe(1)
  expect(grid.readsAfterLoad(), 'the grid asked for the fleet more than once').toBe(1)
}

/** APP-SERVER-CAPACITY-SHARED-009 */
const expectOtherReaderNeverTakesIt = async ({
  page,
  member,
  databaseUrl,
}: {
  readonly page: Page
  readonly member: APIRequestContext
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: Jonas's board page, whose cards show each order's margin, arrived
  // without its answer, and the page's read of the orders has finished
  const board = await openBoardAfterItsPageRead(page, databaseUrl, ORDERS_BOARD)

  // WHEN: Marta, who may not read the margins, sends the very read his board
  // is about to send, the orders held again
  const again = await holdTable(databaseUrl, 'orders')
  const hers = sameReadAs(member, board.askedAfterLoad)
  try {
    // THEN: her own read runs
    expect(
      await answeredOrReached(again, hers),
      "Marta was handed Jonas's answer: her own read never reached the database"
    ).toBe('reached')
  } finally {
    await again.release()
  }

  // AND: no margin is answered to her, while every order is
  const records = await recordsAnswered(await hers)
  expect(records.map((record) => record.fields['item']).sort()).toEqual([...ORDER_ITEMS])
  for (const record of records) expect(record.fields).not.toHaveProperty('margin')

  // AND (control): Jonas's board, once it asks, is answered the margins he may read
  const his = board.askedAfterLoad.response()
  board.letItGo()
  const answeredHim = await recordsAnswered(await his)
  expect(answeredHim.map((record) => Number(record.fields['margin']))).toContain(61)
}

/**
 * The chandlery's service desk: each member reads only the requests she
 * filed (a row rule naming `$currentUser.id`), and the triage note is the
 * admins'. Marta and Noor are both members: one role, the same field
 * permissions, different rows (APP-SERVER-CAPACITY-SHARED-010).
 */
const SERVICE_DESK_APP = {
  name: 'chandlery-service-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'service_requests',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'requested_by', type: 'single-line-text' as const },
        { id: 3, name: 'triage_note', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [{ field: 'triage_note', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        read: {
          when: { field: 'requested_by', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
} as const

/** The one list both requesters open: "my open requests". */
const MY_REQUESTS = '/api/tables/service_requests/records?sort=subject:asc'

const MARTA_REQUESTS = ['Replace the fender on A12', 'Winch service before Friday']
const NOOR_REQUESTS = ['Invoice copy for October', 'Shore power at B03 trips']

/** Each member's requests, with a note only admins may read. */
const seedServiceDesk = async (
  executeQuery: ServerFixtures['executeQuery'],
  ids: { readonly marta: string; readonly noor: string }
): Promise<void> => {
  await executeQuery(
    `INSERT INTO service_requests (subject, requested_by, triage_note) VALUES
      ('${MARTA_REQUESTS[0]}', '${ids.marta}', 'Fender stock low'),
      ('${MARTA_REQUESTS[1]}', '${ids.marta}', 'Owner is a club member'),
      ('${NOOR_REQUESTS[0]}', '${ids.noor}', 'Billing dispute last year'),
      ('${NOOR_REQUESTS[1]}', '${ids.noor}', 'Electrician booked')`
  )
}

/**
 * Marta saves her first request under its own subject: a write that changes no
 * value and voids every kept answer of the requests, so each requester's next
 * read starts from what a fresh boot holds.
 */
const forgetKeptRequests = async (
  marta: APIRequestContext,
  executeQuery: ServerFixtures['executeQuery']
): Promise<void> => {
  const found = await executeQuery(
    `SELECT id FROM service_requests WHERE subject = '${MARTA_REQUESTS[0]}'`
  )
  const id = String((found.rows[0] as { readonly id: unknown } | undefined)?.id)
  const saved = await marta.patch(`/api/tables/service_requests/records/${id}`, {
    data: { fields: { subject: MARTA_REQUESTS[0] } },
  })
  expect(saved.status(), await saved.text()).toBe(200)
}

/** The subjects of a requester's answer, checked to carry no triage note. */
const ownRequestsOf = async (response: APIResponse): Promise<readonly unknown[]> => {
  const records = await recordsOf(response)
  for (const record of records) expect(record.fields).not.toHaveProperty('triage_note')
  return records.map((record) => record.fields['subject'])
}

/**
 * APP-SERVER-CAPACITY-SHARED-010, the shared road (PostgreSQL): Marta and Noor
 * ask for "my open requests" at the same moment, while the table is held. Had
 * the two reads shared one computation, one of them would be answered the
 * other's rows.
 */
const expectRequestersNeverShareAnInFlightAnswer = async ({
  marta,
  noor,
  request,
  held,
}: {
  readonly marta: APIRequestContext
  readonly noor: APIRequestContext
  readonly request: APIRequestContext
  readonly held: HeldTable
}): Promise<void> => {
  // GIVEN: the requests are held, and the server is otherwise idle
  const baseline = await activeRequests(request)

  // WHEN: both open the same list at the same moment
  const hers = sendRead(marta, MY_REQUESTS)
  const his = sendRead(noor, MY_REQUESTS)
  await expectWorkingOn(request, baseline, 2)

  // THEN: each read is a computation of its own
  await held.expectWaiting(2, 'two requesters were answered by one computation')

  // AND: once the table is free, each is answered only her own requests, no note
  await held.release()
  expect(await ownRequestsOf(await hers.answer)).toEqual(MARTA_REQUESTS)
  expect(await ownRequestsOf(await his.answer)).toEqual(NOOR_REQUESTS)
}

/**
 * APP-SERVER-CAPACITY-SHARED-010, the kept road (PostgreSQL), from a desk where
 * no answer is kept: Marta's answer is kept, which her own second read proves
 * by never reaching the held table; Noor's identical read, sent next, reaches
 * the table and is answered her rows.
 */
const expectRequestersNeverShareAKeptAnswer = async ({
  marta,
  noor,
  databaseUrl,
}: {
  readonly marta: APIRequestContext
  readonly noor: APIRequestContext
  readonly databaseUrl: string
}): Promise<void> => {
  // GIVEN: Marta has read her requests once, and the table is then held
  expect(await ownRequestsOf(await marta.get(MY_REQUESTS))).toEqual(MARTA_REQUESTS)
  const held = await holdTable(databaseUrl, 'service_requests')
  try {
    // AND (control): her own second read is answered without reaching the table
    const again = marta.get(MY_REQUESTS, { timeout: 60_000 })
    expect(await answeredOrReached(held, again), 'Marta’s answer was not kept').toBe('answered')
    expect(await ownRequestsOf(await again)).toEqual(MARTA_REQUESTS)

    // WHEN: Noor sends the very same read
    const his = noor.get(MY_REQUESTS, { timeout: 60_000 })

    // THEN: it reads the table for her, and she is answered only her requests
    expect(await answeredOrReached(held, his), 'Noor was handed Marta’s kept answer').toBe(
      'reached'
    )
    await held.release()
    expect(await ownRequestsOf(await his)).toEqual(NOOR_REQUESTS)
  } finally {
    await held.release()
  }
}

/**
 * APP-SERVER-CAPACITY-SHARED-010, the kept road as a plain sequential pair, on
 * either engine: Marta, then Noor, then Marta again open the same list.
 */
const expectRequestersReadOnlyTheirOwnInTurn = async (
  marta: APIRequestContext,
  noor: APIRequestContext
): Promise<void> => {
  expect(await ownRequestsOf(await marta.get(MY_REQUESTS))).toEqual(MARTA_REQUESTS)
  expect(await ownRequestsOf(await noor.get(MY_REQUESTS))).toEqual(NOOR_REQUESTS)
  expect(await ownRequestsOf(await marta.get(MY_REQUESTS))).toEqual(MARTA_REQUESTS)
}

/** Boot the service desk on `engine`, with Marta and Noor each at her own desk. */
const bootServiceDesk = async (
  fixtures: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedMember'
  > & { readonly playwright: Parameters<typeof anotherDesk>[0] },
  engine: 'postgres' | 'sqlite',
  freshDatabase: boolean
) => {
  const server = await fixtures.startServerWithSchema(SERVICE_DESK_APP, {
    env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
    databaseEngine: engine,
    freshDatabase,
  })
  const noorAccount = await fixtures.createAuthenticatedMember(COLLEAGUE)
  const martaAccount = await fixtures.createAuthenticatedMember(MEMBER)
  await seedServiceDesk(fixtures.executeQuery, {
    marta: martaAccount.user.id,
    noor: noorAccount.user.id,
  })
  const marta = await anotherDesk(fixtures.playwright, server.url, MEMBER)
  const noor = await anotherDesk(fixtures.playwright, server.url, COLLEAGUE)
  return { server, marta, noor }
}

/**
 * APP-SERVER-CAPACITY-SHARED-010 on both engines. Its first reads are the
 * sequential pair, which also lets the server learn the table's columns before
 * any hold (a hold taken first would hold that one lookup, and every read
 * behind it).
 */
const expectRequestersNeverShareAnAnswer = async (
  fixtures: Parameters<typeof bootServiceDesk>[0] & { readonly request: APIRequestContext }
): Promise<void> => {
  // GIVEN: the service desk on PostgreSQL, Marta and Noor at their desks
  const desk = await bootServiceDesk(fixtures, 'postgres', true)
  try {
    // WHEN: Marta, Noor, then Marta again open "my open requests"
    // THEN: each is answered only her own requests, never the triage note
    await expectRequestersReadOnlyTheirOwnInTurn(desk.marta, desk.noor)

    // WHEN: no answer is kept, and both open the list at the same moment, the table held
    // THEN: two computations, and each is answered only her own requests
    await forgetKeptRequests(desk.marta, fixtures.executeQuery)
    const held = await holdTable(desk.server.databaseUrl!, 'service_requests')
    try {
      await expectRequestersNeverShareAnInFlightAnswer({ ...desk, request: fixtures.request, held })
    } finally {
      await held.release()
    }

    // WHEN: no answer is kept, Marta's answer is kept, and Noor sends the same read
    // THEN: Noor's read reaches the table, and she is answered her own requests
    await forgetKeptRequests(desk.marta, fixtures.executeQuery)
    await expectRequestersNeverShareAKeptAnswer({ ...desk, databaseUrl: desk.server.databaseUrl! })
  } finally {
    await desk.marta.dispose()
    await desk.noor.dispose()
  }

  // GIVEN: the same desk on SQLite
  const sqliteDesk = await bootServiceDesk(fixtures, 'sqlite', true)
  try {
    // WHEN: Marta, Noor, then Marta again open the list
    // THEN: each is answered only her own requests, never the triage note
    await expectRequestersReadOnlyTheirOwnInTurn(sqliteDesk.marta, sqliteDesk.noor)
  } finally {
    await sqliteDesk.marta.dispose()
    await sqliteDesk.noor.dispose()
  }
}

test.describe('US-INFRASTRUCTURE-SERVER-CAPACITY-SHARED-READS: Shared reads', () => {
  test(
    'APP-SERVER-CAPACITY-SHARED-001: three identical reads of a list by one member, all on their way while the table is held, cost the database one statement, and each is answered the same rows once the table is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the chandlery's orders, Marta signed in, and a report in another
      // session that keeps every read of the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, { env: ENV })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: her three tabs ask for the same list at the same moment
        // THEN: one statement computes it, and each tab gets the same rows
        await expectIdenticalReadsShareOneStatement({ reader: page.request, request, held })
      } finally {
        await held.release()
      }
    }
  )

  test(
    "APP-SERVER-CAPACITY-SHARED-002: two members and two admins reading the same list at the same moment cost two statements, one per permission fingerprint, and the members' answers never carry the field only admins read",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two admins and two members of the chandlery, each at her own desk,
      // and the orders held
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedMember(COLLEAGUE)
      await createAuthenticatedMember(MEMBER)
      const desks = [
        await anotherDesk(playwright, server.url, COLLEAGUE),
        await anotherDesk(playwright, server.url, ADMIN),
        await anotherDesk(playwright, server.url, ADMIN),
      ] as const
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: the four open the same list at the same moment
        // THEN: two statements, one per fingerprint, and no margin for a member
        await expectOneStatementPerFingerprint({
          members: [page.request, desks[0]],
          admins: [desks[1], desks[2]],
          request,
          held,
        })
      } finally {
        await held.release()
        for (const desk of desks) await desk.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-SHARED-003: a read that starts after a write to a table its lookup reads is never answered by the computation already on its way: it costs its own statement and shows the new value',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the chandlery, Marta signed in, the suppliers held (a write to
      // the orders' own tables would wait on a lock of the orders)
      const server = await startServerWithSchema(CHANDLERY_APP, { env: ENV })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      const held = await holdTable(server.databaseUrl!, 'suppliers')
      try {
        // WHEN: a read is on its way, a supplier is renamed, and the same read is sent again
        // THEN: the second read has its own statement and shows the new name
        await expectWriteInBetweenIsNeverHidden({ reader: page.request, held })
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 B4: a joiner who leaves takes nothing from the others.
  test(
    'APP-SERVER-CAPACITY-SHARED-004: a reader who leaves a computation she joined is let go at once, while the computation goes on and the reader who started it is answered once the table is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the chandlery, whose operator lets a silent request wait a
      // minute (so the idle guard never answers the first tab while the
      // second one is still there), Marta signed in, and a report that keeps
      // every read of the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: her second tab joins her first tab's read, then she closes it
        // THEN: it is let go at once, and the computation goes on for the first
        await expectLeavingJoinerLetGo({ page, request, held, origin: server.url })
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 D: when the computation they joined is stopped at its deadline,
  // the readers who joined it are answered busy with the time to wait; nobody
  // starts it again for them.
  test(
    'APP-SERVER-CAPACITY-SHARED-005: when a shared computation is stopped at the request deadline, the reader who started it is answered 504 and each reader who joined it is answered 503 with Retry-After, and the database starts no computation for them',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the chandlery on a three-second request deadline, Marta signed
      // in, and a report that keeps every read of the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, API_TIMEOUT_MS: '3000' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: her three tabs ask for the same list at the same moment
        const reads = [
          sendRead(page.request, ORDERS_LIST),
          sendRead(page.request, ORDERS_LIST),
          sendRead(page.request, ORDERS_LIST),
        ]
        await held.expectWaiting(1, 'the three tabs did not share one computation')
        const statuses = await Promise.all(reads.map(async ({ answer }) => (await answer).status()))

        // THEN: the tab that started the computation is answered by the
        // deadline, and the two that joined it are answered busy
        expect([...statuses].sort()).toEqual([503, 503, 504])
        for (const { answer } of reads) {
          const response = await answer
          if (response.status() === 503)
            expect(response.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
        }
        // AND: nothing of theirs is left waiting in the database
        await held.expectWaiting(0, 'a reader who joined started the computation again for herself')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 D: when the computation they joined fails, the readers who
  // joined it gather ONCE behind a new one, and take its answer as it is.
  test(
    'APP-SERVER-CAPACITY-SHARED-006: when a shared computation is cancelled by DATABASE_STATEMENT_TIMEOUT_MS, the readers who joined it cost the database one new statement between them, never one each, and a second cancellation is their answer',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the chandlery whose operator caps a statement at four seconds,
      // under a one-minute deadline, Marta signed in, and a report that keeps
      // every read of the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, DATABASE_STATEMENT_TIMEOUT_MS: '4000' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: her three tabs ask for the same list at the same moment
        const baseline = await activeRequests(request)
        const reads = [
          sendRead(page.request, ORDERS_LIST),
          sendRead(page.request, ORDERS_LIST),
          sendRead(page.request, ORDERS_LIST),
        ]
        await expectWorkingOn(request, baseline, 3)
        await held.expectWaiting(1, 'the three tabs did not share one computation')
        // AND: the operator's cap cancels the computation: one tab is answered 504
        const first = await Promise.race(reads.map(({ answer }) => answer))
        expect(first.status()).toBe(504)
        // AND: one more read that no sharing can join, so once it waits too
        // the two other tabs have reached the database or gathered
        const { computations, marker } = await computationsWithMarker(page.request, held, 2)

        // THEN: the two tabs cost one new statement between them (the second
        // is the marker's)
        expect(
          computations,
          'each tab that joined the cancelled computation started one of its own'
        ).toBe(2)
        // AND: that one is cancelled too, and its answer is theirs: no third round
        const statuses = await Promise.all(reads.map(async ({ answer }) => (await answer).status()))
        expect(statuses).toEqual([504, 504, 504])
        expect((await marker).status()).toBe(504)
        await held.expectWaiting(0, 'the tabs gathered again after a second cancellation')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 A7: a page's read past its allowance is neither stopped nor
  // discarded; finished before the board asks, it is handed to the board. A
  // visitor's reads are never kept between requests, so nothing but that
  // hand-over can spare the second statement.
  test(
    'APP-SERVER-CAPACITY-SHARED-007: a visitor’s board whose read finishes after its page was sent is answered by that read when it asks after load, without a second statement, after one document load and one read after load',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the chandlery's berths, open to visitors, under an operator who
      // lets a silent request wait a minute (so the page's own wait outlasts
      // the spec), and a visitor with no session
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)

      // WHEN: her board page arrives without its answer, the page's read
      // finishes, and then the board asks for its berths
      // THEN: the board is answered without a second statement, and shows every berth
      await expectLateAnswerGivenToTheBoard({ page, databaseUrl: server.databaseUrl! })
    }
  )

  // DEC-1780 A7: a write to the read's table voids the held answer. A guard: it
  // fails a holder that ignores the write generations.
  test(
    'APP-SERVER-CAPACITY-SHARED-008: a write to the berths between a visitor’s board page and the board’s own read after load voids the page’s late answer: the board reads the berths again, once, and shows the new name',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the chandlery under a one-minute idle guard, Jonas at his
      // desk, and a visitor with no session on the board
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)
      await createAuthenticatedAdmin(ADMIN)
      const admin = await anotherDesk(playwright, server.url, ADMIN)
      await page.context().clearCookies()
      try {
        // WHEN: the page's late read has finished, Jonas renames a berth,
        // and the board asks for its berths
        // THEN: the board reads them again once and shows the new name
        await expectWriteVoidsTheLateAnswer({ page, admin, databaseUrl: server.databaseUrl! })
      } finally {
        await admin.dispose()
      }
    }
  )

  // DEC-1780 A7: the held answer is the caller's alone. A guard: it fails a
  // holder keyed without the permission fingerprint.
  test(
    'APP-SERVER-CAPACITY-SHARED-009: a member sending the very read an admin’s board is about to send never takes the admin’s late page answer: her own read runs, and no margin she may not read is answered to her',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the chandlery under a one-minute idle guard, Marta at her desk,
      // and Jonas signed in on the board, whose cards show the margins
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      const member = await anotherDesk(playwright, server.url, MEMBER)
      try {
        // WHEN: Jonas's page read has finished late, and Marta sends the read
        // his board is about to send
        // THEN: her own read runs, and she is answered no margin
        await expectOtherReaderNeverTakesIt({ page, member, databaseUrl: server.databaseUrl! })
      } finally {
        await member.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-SHARED-010: two members of one role whose list depends on who reads it never share an answer, kept or on its way: each is answered only her own rows, and never the field her role may not read',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
    }) => {
      // GIVEN: two members of one role, each filing her own requests, on each engine
      // WHEN: they open the same list in turn, at the same moment, and after a kept answer
      // THEN: each is answered only her own requests, and never the triage note
      await expectRequestersNeverShareAnAnswer({
        request,
        playwright,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
      })
    }
  )

  // A heartbeat that comes back late, in order, is not a lost notice, so it
  // voids nothing. The stall is made by stopping the spawned server by its
  // PID (`StartedServer.pid`), never by load. It pins lateness alone: the
  // board asks after the stall, once the listener is confirmed again, so it
  // stays green without the held answer's wait (-012 pins that).
  test(
    'APP-SERVER-CAPACITY-SHARED-011: a visitor’s board whose read finished after its page was sent is still answered by that read, without a second statement, when the server stalled for a moment before the board asked: hearing late is not a write',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the chandlery's berths, open to visitors, under a one-minute
      // idle guard (so the page's own wait outlasts the spec), on a server of
      // its own on PostgreSQL, and a visitor with no session
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)

      // WHEN: her board page arrives without its answer, the page's read
      // finishes, the server stalls for a moment, and then the board asks
      // THEN: the board is answered without a second statement, and shows every berth
      await expectLateHeartbeatVoidsNothing({
        page,
        pid: pidOf(server),
        databaseUrl: server.databaseUrl!,
      })
    }
  )

  // A held answer taken while the listener's last proof is merely old waits for
  // its next proof, briefly, instead of being dropped. The board's read is sent
  // while the server is stopped by its PID, so on resume it reaches the server
  // before any fresh heartbeat can come back. Without that wait it would read
  // the berths again.
  test(
    'APP-SERVER-CAPACITY-SHARED-012: a visitor’s board whose read reaches the server just as it resumes from a stall, before its write listener has heard itself again, is still answered by the page’s finished read, without a second statement: an old proof is waited on, not taken for a write',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the chandlery's berths, open to visitors, under a one-minute
      // idle guard, on a server of its own on PostgreSQL, and a visitor with
      // no session
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)

      // WHEN: her board page arrives without its answer, the page's read
      // finishes, and the board asks while the server is stalled
      // THEN: the board is answered without a second statement, and shows every berth
      await expectHeldAnswerWaitsForTheNextProof({
        page,
        pid: pidOf(server),
        databaseUrl: server.databaseUrl!,
      })
    }
  )

  // The hand-over belongs to the reader, not to sharing: an app whose config
  // reads a fact about its callers (here a row rule) shares no computation
  // between readers, yet still hands a page's late read to its own reader's
  // island (DEC-1886). Made without load, as 007: the table is held while the
  // page is read, then the page's read is let finish before the grid's read goes.
  test(
    'APP-SERVER-CAPACITY-SHARED-013: a visitor’s grid with a view switcher, on an app whose row rule shares no read between readers, is answered by its page’s read that finished after the page was sent, without a second statement',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the charter desk, open to visitors, a row rule hiding a
      // withdrawn yacht, under a one-minute idle guard, on a server of its own
      // on PostgreSQL, and a visitor with no session
      const server = await startServerWithSchema(CHARTER_DESK_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(CHARTER_SEED)

      // WHEN: her charters page arrives without the grid's answer, the page's
      // read finishes, and then the grid asks
      // THEN: the grid is answered without a second statement, and shows every yacht out
      await expectLateAnswerGivenToTheGrid({ page, databaseUrl: server.databaseUrl! })
    }
  )

  // The hand-over is keyed by every fact the config reads about the reader,
  // never by her account alone (DEC-1886 Amendment 1). Her access is changed
  // by an administrator setting the attribute her row rule reads, between her
  // page's read and her grid's, made without load as 013.
  test(
    'APP-SERVER-CAPACITY-SHARED-014: a reader whose access changed between her page’s late read and her grid’s read after load is answered from her access as it now stands: the rows she lost are absent, and a second read of the same page still leaves them out',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the fleet desk, a row rule reading the base on each account,
      // under a one-minute idle guard, on a server of its own on PostgreSQL;
      // Rita, a Lisbon skipper, signed in, and the harbour master at his desk
      const desk = await bootFleetDesk({
        playwright,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      try {
        // WHEN: her fleet page arrives without the grid's answer, the page's
        // read finishes, she is moved to Porto, and then the grid asks
        // THEN: the grid reads the fleet again and shows only the Porto yachts,
        // then and on a second read
        await expectChangedAccessAnsweredAsItNowStands({ page, desk })
      } finally {
        await desk.admin.dispose()
      }
    }
  )

  // 013's twin for a signed-in reader: nothing about her changed, so her own
  // page's late read is handed to her grid.
  test(
    'APP-SERVER-CAPACITY-SHARED-015: a signed-in member’s grid, on an app whose row rule reads her account, is answered by her page’s read that finished after the page was sent, without a second statement, when nothing about her changed in between',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the fleet desk on a server of its own on PostgreSQL, Rita, a
      // Lisbon skipper, signed in
      const desk = await bootFleetDesk({
        playwright,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      try {
        // WHEN: her fleet page arrives without the grid's answer, the page's
        // read finishes, and then the grid asks
        // THEN: the grid is answered without a second statement, and shows the Lisbon yachts
        await expectUnchangedAccessHandedThePageRead({ page, desk })
      } finally {
        await desk.admin.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-SHARED-REGRESSION: a crowd opening the same list costs one statement per kind of reader, never one per reader, and a write in between is never hidden',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
      })
      await executeQuery(SEED)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedMember(COLLEAGUE)
      await createAuthenticatedMember(MEMBER)
      const desks = [
        await anotherDesk(playwright, server.url, COLLEAGUE),
        await anotherDesk(playwright, server.url, ADMIN),
        await anotherDesk(playwright, server.url, ADMIN),
      ] as const
      try {
        await test.step('APP-SERVER-CAPACITY-SHARED-001: three identical reads cost one statement', async () => {
          const held = await holdTable(server.databaseUrl!, 'orders')
          try {
            await expectIdenticalReadsShareOneStatement({ reader: page.request, request, held })
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-002: one statement per permission fingerprint', async () => {
          await forgetKeptOrders(page.request)
          const held = await holdTable(server.databaseUrl!, 'orders')
          try {
            await expectOneStatementPerFingerprint({
              members: [page.request, desks[0]],
              admins: [desks[1], desks[2]],
              request,
              held,
            })
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-003: a write in between is never hidden', async () => {
          await forgetKeptOrders(page.request)
          const held = await holdTable(server.databaseUrl!, 'suppliers')
          try {
            await expectWriteInBetweenIsNeverHidden({ reader: page.request, held })
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-004: a reader who leaves a computation she joined is let go at once', async () => {
          await forgetKeptOrders(page.request)
          const held = await holdTable(server.databaseUrl!, 'orders')
          try {
            await expectLeavingJoinerLetGo({ page, request, held, origin: server.url })
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-007: a visitor’s board is handed its page’s late answer', async () => {
          await page.context().clearCookies()
          await expectLateAnswerGivenToTheBoard({ page, databaseUrl: server.databaseUrl! })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-011: a server that stalled before the board asks still hands it the page’s late answer', async () => {
          await page.context().clearCookies()
          await expectLateHeartbeatVoidsNothing({
            page,
            pid: pidOf(server),
            databaseUrl: server.databaseUrl!,
          })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-012: a read reaching the server as it resumes waits for the listener’s next proof', async () => {
          await page.context().clearCookies()
          await expectHeldAnswerWaitsForTheNextProof({
            page,
            pid: pidOf(server),
            databaseUrl: server.databaseUrl!,
          })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-008: a write before the board asks voids the page’s late answer', async () => {
          await page.context().clearCookies()
          await expectWriteVoidsTheLateAnswer({
            page,
            admin: desks[1],
            databaseUrl: server.databaseUrl!,
          })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-009: another reader never takes an admin’s late page answer', async () => {
          await forgetKeptOrders(desks[0])
          const signedIn = await page.request.post('/api/auth/sign-in/email', {
            data: { email: ADMIN.email, password: ADMIN.password, rememberMe: false },
          })
          expect(signedIn.status()).toBe(200)
          await expectOtherReaderNeverTakesIt({
            page,
            member: desks[0],
            databaseUrl: server.databaseUrl!,
          })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-005: readers who joined a computation stopped at the deadline are answered busy', async () => {
          const short = await startServerWithSchema(CHANDLERY_APP, {
            env: { ...ENV, API_TIMEOUT_MS: '3000' },
            freshDatabase: true,
          })
          await executeQuery(SEED)
          await createAuthenticatedMember(MEMBER)
          const held = await holdTable(short.databaseUrl!, 'orders')
          try {
            const reads = [
              sendRead(page.request, ORDERS_LIST),
              sendRead(page.request, ORDERS_LIST),
              sendRead(page.request, ORDERS_LIST),
            ]
            await held.expectWaiting(1, 'the three tabs did not share one computation')
            const statuses = await Promise.all(
              reads.map(async ({ answer }) => (await answer).status())
            )
            expect([...statuses].sort()).toEqual([503, 503, 504])
            for (const { answer } of reads) {
              const response = await answer
              if (response.status() === 503)
                expect(response.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
            }
            await held.expectWaiting(
              0,
              'a reader who joined started the computation again for herself'
            )
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-006: readers who joined a computation the statement timeout cancelled gather once behind one new statement', async () => {
          const capped = await startServerWithSchema(CHANDLERY_APP, {
            env: { ...ENV, DATABASE_STATEMENT_TIMEOUT_MS: '4000' },
            freshDatabase: true,
          })
          await executeQuery(SEED)
          await createAuthenticatedMember(MEMBER)
          const held = await holdTable(capped.databaseUrl!, 'orders')
          try {
            const baseline = await activeRequests(request)
            const reads = [
              sendRead(page.request, ORDERS_LIST),
              sendRead(page.request, ORDERS_LIST),
              sendRead(page.request, ORDERS_LIST),
            ]
            await expectWorkingOn(request, baseline, 3)
            await held.expectWaiting(1, 'the three tabs did not share one computation')
            const first = await Promise.race(reads.map(({ answer }) => answer))
            expect(first.status()).toBe(504)
            const { computations, marker } = await computationsWithMarker(page.request, held, 2)
            expect(
              computations,
              'each tab that joined the cancelled computation started one of its own'
            ).toBe(2)
            const statuses = await Promise.all(
              reads.map(async ({ answer }) => (await answer).status())
            )
            expect(statuses).toEqual([504, 504, 504])
            expect((await marker).status()).toBe(504)
            await held.expectWaiting(0, 'the tabs gathered again after a second cancellation')
          } finally {
            await held.release()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-010: two members of one role never share an answer that names its reader', async () => {
          await expectRequestersNeverShareAnAnswer({
            request,
            playwright,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedMember,
          })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-013: a visitor’s grid on an app with a row rule is handed its page’s late answer', async () => {
          const charterDesk = await startServerWithSchema(CHARTER_DESK_APP, {
            env: { ...ENV, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' },
            freshDatabase: true,
          })
          await executeQuery(CHARTER_SEED)
          await page.context().clearCookies()
          await expectLateAnswerGivenToTheGrid({ page, databaseUrl: charterDesk.databaseUrl! })
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-015: a signed-in member’s grid is handed her page’s late answer when nothing about her changed', async () => {
          const fleetDesk = await bootFleetDesk({
            playwright,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            freshDatabase: true,
          })
          try {
            await expectUnchangedAccessHandedThePageRead({ page, desk: fleetDesk })
          } finally {
            await fleetDesk.admin.dispose()
          }
        })

        await test.step('APP-SERVER-CAPACITY-SHARED-014: a reader whose access changed is answered from her access as it now stands', async () => {
          const fleetDesk = await bootFleetDesk({
            playwright,
            startServerWithSchema,
            executeQuery,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            freshDatabase: true,
          })
          try {
            await expectChangedAccessAnsweredAsItNowStands({ page, desk: fleetDesk })
          } finally {
            await fleetDesk.admin.dispose()
          }
        })
      } finally {
        for (const desk of desks) await desk.dispose()
      }
    }
  )
})
