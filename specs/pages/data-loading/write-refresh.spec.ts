/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect, countRunsByName } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import { TEST_ENCRYPTION_KEY } from '@/specs/fixtures/test-constants'
import type { AuthResult, ExecuteQueryFn, StartedServer } from '@/specs/fixtures/types'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Page,
} from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write receipt: a write answer says what it changed, and
 * the writer recognises her own change.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH
 * Wire contract: src/domain/models/api/write-receipt.ts, and the `mutationId`
 *   of `change` and `resync` events in src/domain/models/api/realtime/realtime.ts
 *
 * A write answer carries `X-Sovrium-Wrote`, compact JSON naming each table the
 * request wrote (its own commit, and an automation run it started that ended
 * before the answer), the table's generation, and the ids written. A page
 * sends `X-Sovrium-Mutation-Id` with its write; the change events of that
 * write carry it back on the writer's session only.
 *
 * Every filtering criterion holds a positive control, so an answer that lists
 * nothing cannot pass by agreeing with a filter: the admin's receipt names the
 * table the member's leaves out (005), the database holds the record whose id
 * the receipt does not give (006, 007), and the member's stream receives the
 * same change as the writer's, only without the id (008, 009).
 *
 * A session webhook runs as its caller, so a member may write the tables the
 * desk's runs write (orders, stock, the audit log, notes) while reading only
 * what her read rules allow.
 *
 * Boots: the order desk alone, for every criterion; the regression boots its
 * variant where a member may also update her notes (018), which no other step
 * relies on being refused.
 *
 * Writes from another process (019 to 021) boot a stock room of their own and
 * run `sovrium seed` beside it, on the database the server holds: 019 and 020
 * on PostgreSQL in this worker, 021 spawned on SQLite then on PostgreSQL
 * (its statement count is latched at boot). Each is a reboot step of the regression.
 */

// ─── Shapes ─────────────────────────────────────────────────────────────────

interface ReceiptTable {
  readonly table: string
  readonly generation: number
  readonly ids?: readonly string[]
  /** The written rows the caller could read before the write and cannot after it (018). */
  readonly gone?: readonly string[]
}

interface Receipt {
  readonly tables: readonly ReceiptTable[]
  readonly pending?: true
  readonly incomplete?: true
}

interface ReadSet {
  readonly tables: ReadonlyArray<{ readonly table: string; readonly generation: number }>
}

interface WireMessage {
  readonly type: string
  readonly event?: 'insert' | 'update' | 'delete'
  readonly table?: string
  readonly recordId?: string
  readonly mutationId?: string
}

interface RecordsBody {
  readonly records: ReadonlyArray<{
    readonly id: string | number
    readonly fields: Record<string, unknown>
  }>
}

// ─── The order desk ─────────────────────────────────────────────────────────

const ADMIN = { email: 'ines.morel@atelier-brun.example', password: 'Admin123!', name: 'Ines' }
const MEMBER = { email: 'theo.martin@atelier-brun.example', password: 'Member123!', name: 'Theo' }

/** The shared inbox a desk note is assigned to: no one signs in as it. */
const DESK = 'desk@atelier-brun.example'

/** The record update an order placed on the desk makes to its stock line. */
const reserveStock = {
  name: 'reserveStock',
  type: 'record',
  operator: 'update',
  props: {
    table: 'stock',
    filter: {
      conditions: [{ field: 'sku', operator: 'equals', value: '{{trigger.data.body.sku}}' }],
    },
    data: { status: 'reserved' },
  },
} as const

/** The order a webhook call places. */
const createOrder = {
  name: 'createOrder',
  type: 'record',
  operator: 'create',
  props: {
    table: 'orders',
    data: {
      reference: '{{trigger.data.body.reference}}',
      customer: '{{trigger.data.body.customer}}',
    },
  },
} as const

/**
 * A small furniture workshop's order desk. Everyone signed in reads orders and
 * stock; only admins read the audit log; each person reads only the notes
 * assigned to her. The guestbook is public, enquiries are for admins.
 */
const ORDER_DESK_APP = {
  name: 'order-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'quantity', type: 'integer' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'stock',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', update: 'authenticated' },
    },
    {
      id: 3,
      name: 'audit_log',
      fields: [{ id: 1, name: 'entry', type: 'single-line-text' }],
      permissions: { read: ['admin'], create: 'authenticated' },
    },
    {
      id: 4,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'assignee', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
      },
    },
    {
      id: 5,
      name: 'guestbook',
      fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
      permissions: { read: 'all' },
    },
    {
      id: 6,
      name: 'enquiries',
      fields: [{ id: 1, name: 'message', type: 'single-line-text' }],
      permissions: { read: ['admin'] },
    },
    {
      id: 7,
      name: 'testimonials',
      fields: [{ id: 1, name: 'quote', type: 'single-line-text' }],
      // Open to everyone at the table, but its only field is the admins':
      // a visitor's list of it answers as a missing table
      permissions: { read: 'all', fields: [{ field: 'quote', read: ['admin'] }] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'sign-guestbook',
      title: 'Sign our guestbook',
      submitTo: { table: 'guestbook' },
      fields: [{ kind: 'table-field', column: 'message', label: 'Your message' }],
    },
    {
      id: 2,
      name: 'contact-us',
      title: 'Ask us about a piece',
      submitTo: { table: 'enquiries' },
      fields: [{ kind: 'table-field', column: 'message', label: 'Your question' }],
    },
    {
      id: 3,
      name: 'share-testimonial',
      title: 'Tell us about your piece',
      submitTo: { table: 'testimonials' },
      fields: [{ kind: 'table-field', column: 'quote', label: 'Your words' }],
    },
  ],
  automations: [
    {
      name: 'place-order',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        createOrder,
        reserveStock,
        {
          name: 'logOrder',
          type: 'record',
          operator: 'create',
          props: {
            table: 'audit_log',
            data: { entry: 'order {{trigger.data.body.reference}} placed' },
          },
        },
      ],
    },
    {
      name: 'queue-order',
      trigger: {
        type: 'webhook',
        method: 'POST',
        auth: { type: 'session' },
        respondImmediately: true,
      },
      actions: [createOrder],
    },
    {
      name: 'file-notes',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'fileMine',
          type: 'record',
          operator: 'create',
          props: {
            table: 'notes',
            data: {
              title: 'Call back {{trigger.data.body.customer}}',
              assignee: '{{trigger.user.email}}',
            },
          },
        },
        {
          name: 'fileForTheDesk',
          type: 'record',
          operator: 'create',
          props: {
            table: 'notes',
            data: { title: 'Invoice {{trigger.data.body.customer}}', assignee: DESK },
          },
        },
      ],
    },
    {
      name: 'file-desk-note',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'fileForTheDesk',
          type: 'record',
          operator: 'create',
          props: {
            table: 'notes',
            data: { title: 'Ship {{trigger.data.body.customer}}', assignee: DESK },
          },
        },
      ],
    },
    {
      name: 'stock-report',
      // No auth: the run reads as the system, so what the answer may name is
      // judged by the session the request carries
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'readStock',
          type: 'record',
          operator: 'list',
          props: { table: 'stock', limit: 50 },
        },
        {
          name: 'readAudit',
          type: 'record',
          operator: 'list',
          props: { table: 'audit_log', limit: 50 },
        },
      ],
    },
    {
      name: 'audit-digest',
      // No auth, like the stock report, but it reads the audit log alone
      trigger: { type: 'webhook', method: 'GET' },
      actions: [
        {
          name: 'readAudit',
          type: 'record',
          operator: 'list',
          props: { table: 'audit_log', limit: 50 },
        },
      ],
    },
    {
      name: 'log-then-ship',
      // Logs the shipment, then records its order: a quantity that is not a
      // number fails the second step after the first has written
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'logShipment',
          type: 'record',
          operator: 'create',
          props: {
            table: 'audit_log',
            data: { entry: 'shipment {{trigger.data.body.reference}} logged' },
          },
        },
        {
          name: 'recordShipment',
          type: 'record',
          operator: 'create',
          props: {
            table: 'orders',
            data: {
              reference: '{{trigger.data.body.reference}}',
              customer: '{{trigger.data.body.customer}}',
              quantity: '{{trigger.data.body.quantity}}',
            },
          },
        },
      ],
    },
    {
      // An order above the desk's limit waits for an administrator, then is recorded
      name: 'sign-off-order',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'askAdmin',
          type: 'approval',
          operator: 'request',
          props: {
            approvers: 'all-admins',
            message: 'Accept the order {{trigger.data.body.reference}}?',
            timeout: '72h',
            onTimeout: 'reject',
          },
        },
        {
          name: 'recordSignedOrder',
          type: 'record',
          operator: 'create',
          props: {
            table: 'orders',
            data: {
              reference: '{{trigger.data.body.reference}}',
              customer: '{{trigger.data.body.customer}}',
              quantity: 1,
            },
          },
        },
      ],
    },
    {
      name: 'restock',
      trigger: { type: 'manual', label: 'Restock', requiredRole: 'admin' },
      actions: [
        {
          name: 'markAvailable',
          type: 'record',
          operator: 'update',
          props: {
            table: 'stock',
            filter: { conditions: [{ field: 'sku', operator: 'equals', value: 'LAMP-OAK' }] },
            data: { status: 'available' },
          },
        },
      ],
    },
  ],
} as const

/** Two stock lines (ids 1 and 2) and two orders (ids 1 and 2). */
const SEED_DESK = [
  `INSERT INTO stock (sku, status) VALUES ('LAMP-OAK', 'available'), ('DESK-ASH', 'available')`,
  `INSERT INTO orders (reference, customer, quantity) VALUES
    ('PO-2040', 'Maison Leroux', 2), ('PO-2041', 'Studio Vidal', 1)`,
]

interface DeskFixtures {
  readonly startServerWithSchema: (
    app: typeof ORDER_DESK_APP | typeof HAND_OVER_DESK_APP
  ) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: (data: typeof ADMIN) => Promise<AuthResult>
  readonly createAuthenticatedMember: (data: typeof MEMBER) => Promise<AuthResult>
}

/**
 * Boot the order desk, seed it, create Theo (a member) then Ines (an admin),
 * and leave Ines signed in on the test's page and request context.
 */
const bootDesk = async (
  fixtures: DeskFixtures,
  app: typeof ORDER_DESK_APP | typeof HAND_OVER_DESK_APP = ORDER_DESK_APP
): Promise<void> => {
  await fixtures.startServerWithSchema(app)
  await fixtures.executeQuery(SEED_DESK)
  await fixtures.createAuthenticatedMember(MEMBER)
  await fixtures.createAuthenticatedAdmin(ADMIN)
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const MUTATION_ID = 'X-Sovrium-Mutation-Id'

/** The decoded `X-Sovrium-Wrote` of an answer, or undefined when it carries none. */
const receiptOf = (response: APIResponse): Receipt | undefined => {
  const raw = response.headers()['x-sovrium-wrote']
  return raw === undefined ? undefined : (JSON.parse(raw) as Receipt)
}

/** The decoded receipt of an answer that must carry one. */
const requireReceipt = (response: APIResponse): Receipt => {
  const receipt = receiptOf(response)
  expect(receipt, `no X-Sovrium-Wrote on a ${String(response.status())} answer`).toBeDefined()
  return receipt as Receipt
}

/** The names of the tables a receipt lists, in its order. */
const tableNames = (receipt: Receipt): readonly string[] => receipt.tables.map((t) => t.table)

/** The entry of `table` in a receipt. */
const entryFor = (receipt: Receipt, table: string): ReceiptTable => {
  const entry = receipt.tables.find((t) => t.table === table)
  expect(entry, `the receipt does not list ${table}`).toBeDefined()
  return entry as ReceiptTable
}

/** The id of the newest row of a table, as the records API writes it. */
const newestId = async (executeQuery: ExecuteQueryFn, table: string): Promise<string> => {
  const result = await executeQuery(`SELECT MAX(id) AS id FROM ${table}`)
  return String(result.rows[0]?.id)
}

/** How many rows a table holds. */
const countRows = async (executeQuery: ExecuteQueryFn, table: string): Promise<number> => {
  const result = await executeQuery(`SELECT CAST(COUNT(*) AS INTEGER) AS count FROM ${table}`)
  return Number(result.rows[0]?.count ?? 0)
}

/** Open an SSE subscription to `table` in the page and keep every byte it carries. */
const openSseSink = async (page: Page, table: string): Promise<void> => {
  await page.evaluate(async (tableName) => {
    const sink = window as unknown as { sseEvents: string }
    sink.sseEvents = ''
    const response = await fetch(`/api/tables/${tableName}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.sseEvents += decoder.decode(value)
      }
    })()
  }, table)
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { sseEvents: string }).sseEvents))
    .toContain('"type":"subscribed"')
}

/** Every `data:` frame the page's stream has carried so far, parsed. */
const sseMessages = async (page: Page): Promise<readonly WireMessage[]> =>
  (await page.evaluate(() => (window as unknown as { sseEvents: string }).sseEvents))
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length).trim()) as WireMessage)

/** The `change` frames of one kind and record the page's stream carried. */
const changesFor = async (
  page: Page,
  kind: 'insert' | 'update' | 'delete',
  recordId: string
): Promise<readonly WireMessage[]> =>
  (await sseMessages(page)).filter(
    (m) => m.type === 'change' && m.event === kind && String(m.recordId) === recordId
  )

/**
 * A second browser context on the same server, signed in as `credentials`,
 * with a page open on the app: another person at another desk, or the same
 * person on another device (another session). The caller closes it.
 */
const openSignedInPage = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<{ readonly context: BrowserContext; readonly page: Page }> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  const other = await context.newPage()
  await other.goto('/')
  return { context, page: other }
}

/** A context with no session: a visitor. */
const openVisitor = (
  playwright: {
    readonly request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> }
  },
  page: Page
): Promise<APIRequestContext> =>
  playwright.request.newContext({ baseURL: new URL(page.url()).origin })

// ─── Criteria ───────────────────────────────────────────────────────────────

/** API-TABLES-WRITE-RECEIPT-001 */
const expectRecordWritesAnswerTheirReceipt = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // WHEN: Ines records a new order, corrects its quantity, then deletes it
  const created = await request.post('/api/tables/orders/records', {
    headers: { [MUTATION_ID]: 'm-create-po-2042' },
    data: { fields: { reference: 'PO-2042', customer: 'Atelier Brun', quantity: 3 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const id = await newestId(executeQuery, 'orders')

  const updated = await request.patch(`/api/tables/orders/records/${id}`, {
    headers: { [MUTATION_ID]: 'm-update-po-2042' },
    data: { fields: { quantity: 4 } },
  })
  expect(updated.status(), await updated.text()).toBe(200)

  const deleted = await request.delete(`/api/tables/orders/records/${id}`, {
    headers: { [MUTATION_ID]: 'm-delete-po-2042' },
  })
  expect(deleted.ok(), await deleted.text()).toBe(true)

  // THEN: each answer names the orders table, its generation and the order's id, and nothing else
  ;[created, updated, deleted].forEach((answer) => {
    const receipt = requireReceipt(answer)
    expect(receipt).toEqual({
      tables: [{ table: 'orders', generation: expect.any(Number), ids: [id] }],
    })
    expect(Number.isInteger(entryFor(receipt, 'orders').generation)).toBe(true)
  })

  // WHEN: she records an order whose quantity is not a number
  const refused = await request.post('/api/tables/orders/records', {
    headers: { [MUTATION_ID]: 'm-create-refused' },
    data: { fields: { reference: 'PO-2043', customer: 'Atelier Brun', quantity: 'three' } },
  })

  // THEN: it is refused for its body, writes nothing and carries no receipt
  expect(refused.status()).toBe(400)
  expect(receiptOf(refused)).toBeUndefined()
}

/** `count` orders of an import, referenced `<prefix>-1` onwards. */
const importedOrders = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => ({
    fields: { reference: `${prefix}-${String(i + 1)}`, customer: 'Import Lavigne', quantity: 1 },
  }))

/** API-TABLES-WRITE-RECEIPT-002 */
const expectReceiptDropsIdsPastOneHundred = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines imports a batch of 100 orders
  const hundred = await request.post('/api/tables/orders/records/batch', {
    headers: { [MUTATION_ID]: 'm-batch-100' },
    data: { records: importedOrders(100, 'LAV-A'), returnRecords: true },
  })
  expect(hundred.status(), await hundred.text()).toBe(201)
  const createdIds = ((await hundred.json()) as RecordsBody).records.map((r) => String(r.id))

  // THEN: the receipt lists the 100 ids written
  const full = entryFor(requireReceipt(hundred), 'orders')
  expect([...(full.ids ?? [])].sort()).toEqual([...createdIds].sort())
  expect(full.ids).toHaveLength(100)

  // WHEN: she imports a batch of 101 orders
  const hundredAndOne = await request.post('/api/tables/orders/records/batch', {
    headers: { [MUTATION_ID]: 'm-batch-101' },
    data: { records: importedOrders(101, 'LAV-B') },
  })
  expect(hundredAndOne.status(), await hundredAndOne.text()).toBe(201)

  // THEN: the receipt lists the orders table with no ids: read it again
  const receipt = requireReceipt(hundredAndOne)
  expect(tableNames(receipt)).toEqual(['orders'])
  expect(entryFor(receipt, 'orders').ids).toBeUndefined()
  expect(receipt.incomplete).toBeUndefined()
}

/** API-TABLES-WRITE-RECEIPT-003 */
const expectGenerationsRiseAndFloorsChangeNothing = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ines changes the first order's quantity twice
  const first = await request.patch('/api/tables/orders/records/1', {
    headers: { [MUTATION_ID]: 'm-quantity-5' },
    data: { fields: { quantity: 5 } },
  })
  const second = await request.patch('/api/tables/orders/records/1', {
    headers: { [MUTATION_ID]: 'm-quantity-6' },
    data: { fields: { quantity: 6 } },
  })
  expect(first.status()).toBe(200)
  expect(second.status()).toBe(200)

  // THEN: the second write answers a higher generation for orders than the first
  const before = entryFor(requireReceipt(first), 'orders').generation
  const after = entryFor(requireReceipt(second), 'orders').generation
  expect(after).toBeGreaterThan(before)

  // WHEN: she reads the orders with no floor, with the floor she was given,
  // with a floor no write has reached, and with a malformed floor
  const read = async (floor?: string) => {
    const response = await request.get('/api/tables/orders/records', {
      headers: floor === undefined ? {} : { 'X-Sovrium-Min-Generation': floor },
    })
    expect(response.status(), `floor ${String(floor)}`).toBe(200)
    return (await response.json()) as RecordsBody
  }
  const live = await read()

  // THEN: every read answers exactly what the read without a floor answers
  expect(live.records.find((r) => String(r.id) === '1')?.fields['quantity']).toBe(6)
  expect(await read(JSON.stringify({ orders: after }))).toEqual(live)
  expect(await read(JSON.stringify({ orders: after + 1000 }))).toEqual(live)
  expect(await read('orders=not-a-generation')).toEqual(live)
}

/** API-TABLES-WRITE-RECEIPT-004 */
const expectWebhookReceiptNamesEveryTableItsRunWrote = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // WHEN: Ines places an order through the desk's webhook, which also
  // reserves the lamp in stock and writes the audit log
  const answer = await request.post('/api/automations/place-order/webhook', {
    headers: { [MUTATION_ID]: 'm-place-po-2050' },
    data: { reference: 'PO-2050', customer: 'Hotel Sauvage', sku: 'LAMP-OAK' },
  })
  expect(answer.status(), await answer.text()).toBe(200)

  // THEN: the receipt names the three tables the run wrote, each with the ids it wrote
  const receipt = requireReceipt(answer)
  expect(tableNames(receipt)).toEqual(['audit_log', 'orders', 'stock'])
  expect(entryFor(receipt, 'orders').ids).toEqual([await newestId(executeQuery, 'orders')])
  expect(entryFor(receipt, 'stock').ids).toEqual(['1'])
  expect(entryFor(receipt, 'audit_log').ids).toEqual([await newestId(executeQuery, 'audit_log')])
}

/** API-TABLES-WRITE-RECEIPT-005 */
const expectMemberReceiptLeavesOutUnreadableTable = async (
  request: APIRequestContext,
  memberRequest: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const auditBefore = await countRows(executeQuery, 'audit_log')

  // WHEN: Theo, a member, places an order through the same webhook
  const memberAnswer = await memberRequest.post('/api/automations/place-order/webhook', {
    headers: { [MUTATION_ID]: 'm-place-po-2051' },
    data: { reference: 'PO-2051', customer: 'Cafe Lumen', sku: 'DESK-ASH' },
  })
  expect(memberAnswer.status(), await memberAnswer.text()).toBe(200)

  // THEN: his receipt names orders and stock, and the audit log nowhere, not even its name
  const memberReceipt = requireReceipt(memberAnswer)
  expect(tableNames(memberReceipt)).toEqual(['orders', 'stock'])
  expect(memberAnswer.headers()['x-sovrium-wrote']).not.toContain('audit')

  // AND: the run did write the audit log
  expect(await countRows(executeQuery, 'audit_log')).toBe(auditBefore + 1)

  // WHEN: Ines places the next order through it
  const adminAnswer = await request.post('/api/automations/place-order/webhook', {
    headers: { [MUTATION_ID]: 'm-place-po-2052' },
    data: { reference: 'PO-2052', customer: 'Cafe Lumen', sku: 'DESK-ASH' },
  })
  expect(adminAnswer.status(), await adminAnswer.text()).toBe(200)

  // THEN: her receipt names the audit log too
  expect(tableNames(requireReceipt(adminAnswer))).toEqual(['audit_log', 'orders', 'stock'])
}

/** API-TABLES-WRITE-RECEIPT-006 */
const expectHiddenRecordsGiveNoId = async (
  memberRequest: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const notesBefore = await countRows(executeQuery, 'notes')

  // WHEN: Theo files notes for a customer: one in his name, one for the desk
  const both = await memberRequest.post('/api/automations/file-notes/webhook', {
    headers: { [MUTATION_ID]: 'm-notes-lumen' },
    data: { customer: 'Cafe Lumen' },
  })
  expect(both.status(), await both.text()).toBe(200)

  // THEN: the run wrote both notes, and the receipt gives only the id of his own
  expect(await countRows(executeQuery, 'notes')).toBe(notesBefore + 2)
  const mine = await executeQuery(
    `SELECT id, assignee FROM notes WHERE title = 'Call back Cafe Lumen'`
  )
  const forTheDesk = await executeQuery(
    `SELECT assignee FROM notes WHERE title = 'Invoice Cafe Lumen'`
  )
  // (his note is assigned to him; the desk note to the desk, which his row rule hides)
  expect(mine.rows[0]?.assignee).toBe(MEMBER.email)
  expect(forTheDesk.rows[0]?.assignee).toBe(DESK)
  expect(entryFor(requireReceipt(both), 'notes').ids).toEqual([String(mine.rows[0]?.id)])

  // WHEN: he files a note only for the desk, which he may not read
  const hidden = await memberRequest.post('/api/automations/file-desk-note/webhook', {
    headers: { [MUTATION_ID]: 'm-notes-desk' },
    data: { customer: 'Cafe Lumen' },
  })
  expect(hidden.status(), await hidden.text()).toBe(200)

  // THEN: the note is written, and his receipt leaves the notes table out
  expect(await countRows(executeQuery, 'notes')).toBe(notesBefore + 3)
  expect(requireReceipt(hidden)).toEqual({ tables: [] })
}

/** API-TABLES-WRITE-RECEIPT-007 */
const expectVisitorReceiptFollowsVisitorReadRules = async (
  visitor: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // WHEN: a visitor signs the guestbook
  const signed = await visitor.post('/api/forms/sign-guestbook/submissions', {
    headers: { [MUTATION_ID]: 'm-guestbook' },
    data: { message: 'Lovely oak lamps, thank you' },
  })
  expect(signed.ok(), await signed.text()).toBe(true)

  // THEN: the receipt names the guestbook and the entry, which visitors may read
  expect(requireReceipt(signed)).toEqual({
    tables: [
      {
        table: 'guestbook',
        generation: expect.any(Number),
        ids: [await newestId(executeQuery, 'guestbook')],
      },
    ],
  })

  // WHEN: the visitor asks a question through the contact form
  const asked = await visitor.post('/api/forms/contact-us/submissions', {
    headers: { [MUTATION_ID]: 'm-enquiry' },
    data: { message: 'Do you deliver to Lyon?' },
  })
  expect(asked.ok(), await asked.text()).toBe(true)

  // THEN: the enquiry is stored, and the receipt is empty, naming no table
  expect(await countRows(executeQuery, 'enquiries')).toBe(1)
  expect(requireReceipt(asked)).toEqual({ tables: [] })
  expect(asked.headers()['x-sovrium-wrote']).not.toContain('enquiries')
}

/** API-TABLES-WRITE-RECEIPT-008 */
const expectWriteEventCarriesMutationIdToWriterSessionOnly = async (
  page: Page,
  request: APIRequestContext,
  browser: Browser
): Promise<void> => {
  // GIVEN: Ines's tab, Ines on her tablet and Theo, each listening to orders
  await page.goto('/')
  await openSseSink(page, 'orders')
  const tablet = await openSignedInPage(browser, page, ADMIN)
  const theo = await openSignedInPage(browser, page, MEMBER)
  try {
    await openSseSink(tablet.page, 'orders')
    await openSseSink(theo.page, 'orders')

    // WHEN: Ines's tab changes the second order's customer, with its mutation id
    const answer = await request.patch('/api/tables/orders/records/2', {
      headers: { [MUTATION_ID]: 'm-rename-studio-vidal' },
      data: { fields: { customer: 'Studio Vidal & Fils' } },
    })
    expect(answer.status(), await answer.text()).toBe(200)

    // THEN: her tab's stream receives the update with its mutation id
    await expect
      .poll(async () => (await changesFor(page, 'update', '2')).map((m) => m.mutationId))
      .toEqual(['m-rename-studio-vidal'])

    // AND: her tablet and Theo receive the same update, without it
    await expect.poll(async () => (await changesFor(tablet.page, 'update', '2')).length).toBe(1)
    await expect.poll(async () => (await changesFor(theo.page, 'update', '2')).length).toBe(1)
    expect((await changesFor(tablet.page, 'update', '2'))[0]?.mutationId).toBeUndefined()
    expect((await changesFor(theo.page, 'update', '2'))[0]?.mutationId).toBeUndefined()
  } finally {
    await tablet.context.close()
    await theo.context.close()
  }
}

/** API-TABLES-WRITE-RECEIPT-009 */
const expectPendingRunMarksItsEventsForTheWriter = async (
  page: Page,
  request: APIRequestContext,
  browser: Browser,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: Ines's tab and Theo, each listening to orders
  await page.goto('/')
  await openSseSink(page, 'orders')
  const theo = await openSignedInPage(browser, page, MEMBER)
  try {
    await openSseSink(theo.page, 'orders')
    const ordersBefore = await countRows(executeQuery, 'orders')

    // WHEN: Ines queues an order through the webhook that answers before its run ends
    const answer = await request.post('/api/automations/queue-order/webhook', {
      headers: { [MUTATION_ID]: 'm-queue-po-2060' },
      data: { reference: 'PO-2060', customer: 'Librairie Ferrand' },
    })

    // THEN: it is answered 202 with a pending receipt
    expect(answer.status(), await answer.text()).toBe(202)
    const receipt = requireReceipt(answer)
    expect(receipt.pending).toBe(true)
    expect(tableNames(receipt).every((name) => name === 'orders')).toBe(true)

    // AND: once the run has written the order, her tab's insert carries the mutation id
    await expect.poll(() => countRows(executeQuery, 'orders')).toBe(ordersBefore + 1)
    const orderId = await newestId(executeQuery, 'orders')
    await expect
      .poll(async () => (await changesFor(page, 'insert', orderId)).map((m) => m.mutationId))
      .toEqual(['m-queue-po-2060'])

    // AND: Theo receives the same insert without it
    await expect.poll(async () => (await changesFor(theo.page, 'insert', orderId)).length).toBe(1)
    expect((await changesFor(theo.page, 'insert', orderId))[0]?.mutationId).toBeUndefined()
  } finally {
    await theo.context.close()
  }
}

/** API-TABLES-WRITE-RECEIPT-010 */
const expectMalformedMutationIdRefusedEverywhere = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const malformed = ['x'.repeat(65), 'order #41', 'po.2041']
  const counts = async () => ({
    orders: await countRows(executeQuery, 'orders'),
    guestbook: await countRows(executeQuery, 'guestbook'),
    placeOrderRuns: await countRunsByName(executeQuery, 'place-order'),
    restockRuns: await countRunsByName(executeQuery, 'restock'),
  })
  const before = await counts()
  const quantityBefore = (await executeQuery('SELECT quantity FROM orders WHERE id = 1')).rows[0]
    ?.quantity

  // WHEN: each write door receives each malformed mutation id
  const doors = (id: string): ReadonlyArray<readonly [string, Promise<APIResponse>]> => [
    [
      'record update',
      request.patch('/api/tables/orders/records/1', {
        headers: { [MUTATION_ID]: id },
        data: { fields: { quantity: 99 } },
      }),
    ],
    [
      'batch create',
      request.post('/api/tables/orders/records/batch', {
        headers: { [MUTATION_ID]: id },
        data: { records: [{ fields: { reference: 'PO-9999', customer: 'Nobody', quantity: 1 } }] },
      }),
    ],
    [
      'webhook',
      request.post('/api/automations/place-order/webhook', {
        headers: { [MUTATION_ID]: id },
        data: { reference: 'PO-9998', customer: 'Nobody', sku: 'LAMP-OAK' },
      }),
    ],
    [
      'manual trigger',
      request.post('/api/automations/restock/trigger', {
        headers: { [MUTATION_ID]: id },
        data: {},
      }),
    ],
    [
      'page button',
      request.post('/api/automations/restock/form-action', {
        headers: { [MUTATION_ID]: id },
        data: { inputData: {} },
      }),
    ],
    [
      'form submission',
      request.post('/api/forms/sign-guestbook/submissions', {
        headers: { [MUTATION_ID]: id },
        data: { message: 'Should not be written' },
      }),
    ],
  ]

  // THEN: every one is refused 400 for the mutation id, before anything is written
  for (const id of malformed) {
    for (const [door, pending] of doors(id)) {
      const answer = await pending
      expect(answer.status(), `${door} with ${JSON.stringify(id)}`).toBe(400)
      const body = (await answer.json()) as { readonly code: string; readonly message: string }
      expect(body.code).toBe('BAD_REQUEST')
      expect(body.message).toContain('X-Sovrium-Mutation-Id')
      expect(receiptOf(answer)).toBeUndefined()
    }
  }
  expect(await counts()).toEqual(before)
  expect((await executeQuery('SELECT quantity FROM orders WHERE id = 1')).rows[0]?.quantity).toBe(
    quantityBefore
  )

  // AND: a mutation id of exactly 64 characters is accepted
  const accepted = await request.patch('/api/tables/orders/records/1', {
    headers: { [MUTATION_ID]: 'a'.repeat(64) },
    data: { fields: { quantity: 7 } },
  })
  expect(accepted.status(), await accepted.text()).toBe(200)
}

/** API-TABLES-WRITE-RECEIPT-011 */
const expectMutationIdIsNeitherPermissionNorOneTimeToken = async (
  request: APIRequestContext,
  memberRequest: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: Ines deleted an order with her mutation id; only admins may delete orders
  const removed = await request.delete('/api/tables/orders/records/2', {
    headers: { [MUTATION_ID]: 'm-ines-delete' },
  })
  expect(removed.ok(), await removed.text()).toBe(true)

  // WHEN: Theo tries to delete the first order, first alone, then sending Ines's mutation id
  const alone = await memberRequest.delete('/api/tables/orders/records/1')
  const borrowed = await memberRequest.delete('/api/tables/orders/records/1', {
    headers: { [MUTATION_ID]: 'm-ines-delete' },
  })

  // THEN: both attempts are answered alike, and the order is still there
  expect(alone.ok()).toBe(false)
  expect(borrowed.status()).toBe(alone.status())
  expect(await borrowed.json()).toEqual(await alone.json())
  const kept = await request.get('/api/tables/orders/records/1')
  expect(kept.status(), 'the order Theo tried to delete is gone').toBe(200)

  // WHEN: Ines records two orders with one and the same mutation id
  const ordersBefore = await countRows(executeQuery, 'orders')
  const once = await request.post('/api/tables/orders/records', {
    headers: { [MUTATION_ID]: 'm-same-twice' },
    data: { fields: { reference: 'PO-2070', customer: 'Atelier Roux', quantity: 1 } },
  })
  const twice = await request.post('/api/tables/orders/records', {
    headers: { [MUTATION_ID]: 'm-same-twice' },
    data: { fields: { reference: 'PO-2071', customer: 'Atelier Roux', quantity: 1 } },
  })

  // THEN: both are written, each with its own id
  expect(once.status()).toBe(201)
  expect(twice.status()).toBe(201)
  expect(await countRows(executeQuery, 'orders')).toBe(ordersBefore + 2)
  expect(entryFor(requireReceipt(once), 'orders').ids).not.toEqual(
    entryFor(requireReceipt(twice), 'orders').ids
  )
}

/** API-TABLES-WRITE-RECEIPT-012 */
const expectReadSetFollowsCallerReadRules = async (
  request: APIRequestContext,
  memberRequest: APIRequestContext
): Promise<void> => {
  const readSetOf = (response: APIResponse): ReadSet => {
    const raw = response.headers()['x-sovrium-read-set']
    expect(raw, 'no X-Sovrium-Read-Set on the answer').toBeDefined()
    return JSON.parse(raw as string) as ReadSet
  }

  // WHEN: Ines asks the stock report, whose run reads the stock and the audit log
  const adminAnswer = await request.get('/api/automations/stock-report/webhook')
  expect(adminAnswer.status(), await adminAnswer.text()).toBe(200)

  // THEN: its read set names both tables, with their generations
  expect(readSetOf(adminAnswer)).toEqual({
    tables: [
      { table: 'audit_log', generation: expect.any(Number) },
      { table: 'stock', generation: expect.any(Number) },
    ],
  })

  // WHEN: Theo asks the same report
  const memberAnswer = await memberRequest.get('/api/automations/stock-report/webhook')
  expect(memberAnswer.status(), await memberAnswer.text()).toBe(200)

  // THEN: his read set names the stock only, and the audit log nowhere
  expect(readSetOf(memberAnswer)).toEqual({
    tables: [{ table: 'stock', generation: expect.any(Number) }],
  })
  expect(memberAnswer.headers()['x-sovrium-read-set']).not.toContain('audit')
}

/** API-TABLES-WRITE-RECEIPT-013 */
const expectReceiptInApiReference = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines, an admin, opens the app's API reference
  const response = await request.get('/api/openapi.json')
  expect(response.status()).toBe(200)
  const document = (await response.json()) as {
    readonly paths: Record<
      string,
      Record<
        string,
        {
          readonly parameters?: ReadonlyArray<{ readonly in: string; readonly name: string }>
          readonly responses?: Record<string, { readonly headers?: Record<string, unknown> }>
        }
      >
    >
  }

  // THEN: the record writes and the webhook take the mutation id and answer the receipt
  const operations = [
    ['/api/tables/orders/records', 'post', '201'],
    ['/api/tables/orders/records/{recordId}', 'patch', '200'],
    ['/api/tables/orders/records/{recordId}', 'delete', '200'],
    ['/api/automations/place-order/webhook', 'post', '200'],
  ] as const
  operations.forEach(([path, method, status]) => {
    const operation = document.paths[path]?.[method]
    expect(operation, `${method.toUpperCase()} ${path} is not in the API reference`).toBeDefined()
    expect(
      (operation?.parameters ?? []).some(
        (p) => p.in === 'header' && p.name === 'X-Sovrium-Mutation-Id'
      ),
      `${method.toUpperCase()} ${path} does not document the mutation id`
    ).toBe(true)
    expect(
      Object.keys(operation?.responses?.[status]?.headers ?? {}),
      `${method.toUpperCase()} ${path} ${status} does not document the receipt`
    ).toContain('X-Sovrium-Wrote')
  })

  // AND: the webhook's answer documents the read set as well
  expect(
    Object.keys(
      document.paths['/api/automations/place-order/webhook']?.['post']?.responses?.['200']
        ?.headers ?? {}
    )
  ).toContain('X-Sovrium-Read-Set')
}

/** API-TABLES-WRITE-RECEIPT-014 */
const expectVisitorReceiptLeavesOutTableShowingHerNoField = async (
  visitor: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN (control): the testimonials table is open to everyone, but a
  // visitor's list of it answers as a missing table, its only field being the admins'
  const listed = await visitor.get('/api/tables/testimonials/records')
  expect(listed.status()).toBe(404)
  const testimonialsBefore = await countRows(executeQuery, 'testimonials')

  // WHEN: a visitor leaves a testimonial through the public form
  const shared = await visitor.post('/api/forms/share-testimonial/submissions', {
    headers: { [MUTATION_ID]: 'm-testimonial' },
    data: { quote: 'The ash desk is perfect for my studio' },
  })
  expect(shared.ok(), await shared.text()).toBe(true)

  // THEN: the testimonial is stored, and her receipt names no table at all
  expect(await countRows(executeQuery, 'testimonials')).toBe(testimonialsBefore + 1)
  expect(requireReceipt(shared)).toEqual({ tables: [] })
  expect(shared.headers()['x-sovrium-wrote']).not.toContain('testimonials')

  // AND (control): the same visitor signing the guestbook, whose message she
  // reads, gets a receipt naming it
  const signed = await visitor.post('/api/forms/sign-guestbook/submissions', {
    headers: { [MUTATION_ID]: 'm-guestbook-again' },
    data: { message: 'Back for a second lamp' },
  })
  expect(signed.ok(), await signed.text()).toBe(true)
  expect(tableNames(requireReceipt(signed))).toEqual(['guestbook'])
}

interface ListedRun {
  readonly id: string
  readonly triggerData?: { readonly body?: Record<string, unknown> }
}

/** API-TABLES-WRITE-RECEIPT-015 */
const expectRunTriggerDataKeepsNoWriteContractHeader = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ines places an order through the webhook from her tablet, her page
  // sending its mutation id and a read floor with the request
  const answer = await request.post('/api/automations/place-order/webhook', {
    headers: {
      [MUTATION_ID]: 'm-tablet-po-2080',
      'X-Sovrium-Min-Generation': JSON.stringify({ orders: 3 }),
      'X-Request-Source': 'order-desk-tablet',
    },
    data: { reference: 'PO-2080', customer: 'Galerie Noyer', sku: 'LAMP-OAK' },
  })
  expect(answer.status(), await answer.text()).toBe(200)

  // AND: she opens that run through the runs API
  const listed = await request.get('/api/automations/runs?automationName=place-order&pageSize=100')
  expect(listed.status(), await listed.text()).toBe(200)
  const run = ((await listed.json()) as { readonly runs: readonly ListedRun[] }).runs.find(
    (candidate) => candidate.triggerData?.body?.['reference'] === 'PO-2080'
  )
  expect(run, 'the run of PO-2080 is not listed').toBeDefined()
  const detail = await request.get(`/api/automations/runs/${String(run?.id)}`)
  expect(detail.status(), await detail.text()).toBe(200)
  const text = await detail.text()
  const headers = (JSON.parse(text) as { triggerData: { headers: Record<string, unknown> } })
    .triggerData.headers

  // THEN (control): the run keeps the request's own headers
  expect(headers['x-request-source']).toBe('order-desk-tablet')

  // AND: neither the mutation id nor the read floor is among them, nor anywhere in the run
  expect(Object.keys(headers)).not.toContain('x-sovrium-mutation-id')
  expect(Object.keys(headers)).not.toContain('x-sovrium-min-generation')
  expect(text).not.toContain('m-tablet-po-2080')
  expect((await listed.text()).includes('m-tablet-po-2080')).toBe(false)
}

/** API-TABLES-WRITE-RECEIPT-016 */
const expectNoReadSetWhenRunReadOnlyHiddenTables = async (
  request: APIRequestContext,
  memberRequest: APIRequestContext
): Promise<void> => {
  // WHEN: Ines asks the audit digest, whose run reads the audit log alone
  const adminAnswer = await request.get('/api/automations/audit-digest/webhook')
  expect(adminAnswer.status(), await adminAnswer.text()).toBe(200)

  // THEN (control): her answer carries a read set naming the audit log
  const adminReadSet = adminAnswer.headers()['x-sovrium-read-set']
  expect(adminReadSet, 'no X-Sovrium-Read-Set on the admin’s answer').toBeDefined()
  expect((JSON.parse(adminReadSet as string) as ReadSet).tables.map((t) => t.table)).toEqual([
    'audit_log',
  ])

  // WHEN: Theo, who may not read the audit log, asks the same digest
  const memberAnswer = await memberRequest.get('/api/automations/audit-digest/webhook')
  expect(memberAnswer.status(), await memberAnswer.text()).toBe(200)

  // THEN: his answer carries no read set at all, not even an empty one
  expect(memberAnswer.headers()['x-sovrium-read-set']).toBeUndefined()
}

/** API-TABLES-WRITE-RECEIPT-017 */
const expectFailedAnswerCarriesNoReceiptForHiddenWrite = async (
  request: APIRequestContext,
  memberRequest: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const auditBefore = await countRows(executeQuery, 'audit_log')

  // WHEN: Theo logs a shipment whose quantity is not a number: the run writes
  // the audit log, which he may not read, then fails to record the order
  const memberAnswer = await memberRequest.post('/api/automations/log-then-ship/webhook', {
    headers: { [MUTATION_ID]: 'm-ship-po-2090' },
    data: { reference: 'PO-2090', customer: 'Atelier Brun', quantity: 'a dozen' },
  })

  // THEN: the run failed after its first write, and his answer carries no receipt
  expect(memberAnswer.status(), await memberAnswer.text()).toBe(500)
  expect(await countRows(executeQuery, 'audit_log')).toBe(auditBefore + 1)
  expect(memberAnswer.headers()['x-sovrium-wrote']).toBeUndefined()

  // WHEN (control): Ines logs a shipment that fails the same way
  const adminAnswer = await request.post('/api/automations/log-then-ship/webhook', {
    headers: { [MUTATION_ID]: 'm-ship-po-2091' },
    data: { reference: 'PO-2091', customer: 'Atelier Brun', quantity: 'a dozen' },
  })

  // THEN: her failed answer carries a receipt naming the audit log the run wrote
  expect(adminAnswer.status(), await adminAnswer.text()).toBe(500)
  expect(entryFor(requireReceipt(adminAnswer), 'audit_log').ids).toEqual([
    await newestId(executeQuery, 'audit_log'),
  ])
}

/** A request context signed in as Theo, the member. The caller disposes of it. */
const signInMember = async (
  playwright: {
    readonly request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> }
  },
  page: Page
): Promise<APIRequestContext> => {
  const context = await openVisitor(playwright, page)
  const signedIn = await context.post('/api/auth/sign-in/email', {
    data: { email: MEMBER.email, password: MEMBER.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/**
 * The order desk where a member may also update the notes she reads, so she
 * can hand one over to the desk (API-TABLES-WRITE-RECEIPT-018).
 */
const HAND_OVER_DESK_APP = {
  ...ORDER_DESK_APP,
  tables: ORDER_DESK_APP.tables.map((table) =>
    table.name === 'notes'
      ? { ...table, permissions: { ...table.permissions, update: 'authenticated' as const } }
      : table
  ),
}

/** API-TABLES-WRITE-RECEIPT-018 */
const expectLostRowsNamedGone = async (
  memberRequest: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  await executeQuery(
    `INSERT INTO notes (id, title, assignee) VALUES
      (41, 'Call back Maison Leroux', '${MEMBER.email}'),
      (42, 'Order oak for Studio Vidal', '${MEMBER.email}')`
  )

  // WHEN: Theo corrects the title of a note that stays his
  const kept = await memberRequest.patch('/api/tables/notes/records/42', {
    headers: { [MUTATION_ID]: 'm-note-retitle' },
    data: { fields: { title: 'Order ash for Studio Vidal' } },
  })
  expect(kept.status(), await kept.text()).toBe(200)

  // THEN: the receipt gives its id, and names nothing he lost
  const keptEntry = entryFor(requireReceipt(kept), 'notes')
  expect(keptEntry.ids).toEqual(['42'])
  expect(keptEntry.gone).toBeUndefined()

  // WHEN: he hands the other note over to the desk, which his row rule hides from him
  const handedOver = await memberRequest.patch('/api/tables/notes/records/41', {
    headers: { [MUTATION_ID]: 'm-note-hand-over' },
    data: { fields: { assignee: DESK } },
  })

  // THEN: the write committed and is answered as such…
  expect(handedOver.status(), await handedOver.text()).toBe(200)
  expect((await executeQuery('SELECT assignee FROM notes WHERE id = 41')).rows).toEqual([
    { assignee: DESK },
  ])
  // …and the receipt says it is the row he can no longer read
  const goneEntry = entryFor(requireReceipt(handedOver), 'notes')
  expect(goneEntry.ids).toEqual(['41'])
  expect(goneEntry.gone).toEqual(['41'])
  // Positive control: his next read no longer returns it
  expect((await memberRequest.get('/api/tables/notes/records/41')).status()).toBe(404)
}

// ─── Writes from another process (019 to 021) ──────────────────────────────

/**
 * A stock room open to every visitor, and a report whose run reads its three
 * tables, so its answer's read set gives each table's generation.
 */
const STOCK_ROOM_APP = {
  name: 'stock-room',
  tables: [
    {
      id: 1,
      name: 'shelves',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all' },
    },
    {
      id: 2,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' },
        { id: 2, name: 'quantity', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all' },
    },
    {
      id: 3,
      name: 'suppliers',
      fields: [{ id: 1, name: 'company', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all' },
    },
  ],
  automations: [
    {
      name: 'stock-count',
      trigger: { type: 'webhook', method: 'GET' },
      // One row of each table: the read set names a table and its generation
      // whatever it lists, and the probe stays cheap beside a 3000-row seed
      actions: [
        {
          name: 'readShelves',
          type: 'record',
          operator: 'list',
          props: { table: 'shelves', limit: 1 },
        },
        {
          name: 'readProducts',
          type: 'record',
          operator: 'list',
          props: { table: 'products', limit: 1 },
        },
        {
          name: 'readSuppliers',
          type: 'record',
          operator: 'list',
          props: { table: 'suppliers', limit: 1 },
        },
      ],
    },
    {
      name: 'receive-delivery',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'shelveIt',
          type: 'record',
          operator: 'create',
          props: {
            table: 'products',
            data: { sku: '{{trigger.data.sku}}', quantity: '{{trigger.data.quantity}}' },
          },
        },
      ],
    },
  ],
} as const

/** Three products the stock room's seed file brings in. */
const PRODUCTS_SEED = `records:
  - key: linen-shirt
    fields:
      sku: LIN-001
      quantity: 12
  - key: linen-trousers
    fields:
      sku: LIN-002
      quantity: 7
  - key: wool-scarf
    fields:
      sku: WOO-010
      quantity: 30
`

/** A seed file of `count` records, one text field each: long enough to stop in the middle of. */
const bulkSeed = (field: string, prefix: string, count: number): string =>
  `records:\n${Array.from(
    { length: count },
    (_, index) =>
      `  - key: ${prefix}-${String(index + 1)}\n    fields:\n      ${field}: ${prefix} ${String(index + 1)}\n`
  ).join('')}`

/**
 * The stock room as a project on disk, pointed at the database the running
 * server holds: its config, and the seed files `seeds` names (file → content).
 */
const stockRoomProject = async (
  server: StartedServer,
  seeds: Readonly<Record<string, string>>
): Promise<{
  readonly configPath: string
  readonly env: Record<string, string>
  readonly dispose: () => Promise<void>
}> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-stock-room-'))
  const configPath = join(dir, 'app.yaml')
  // JSON is YAML: the project declares the very app the server runs
  await writeFile(configPath, JSON.stringify(STOCK_ROOM_APP, null, 2), 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await Promise.all(
    Object.entries(seeds).map(([file, content]) =>
      writeFile(join(dir, 'seed', file), content, 'utf-8')
    )
  )
  expect(server.databaseUrl, 'the server booted with no DATABASE_URL').toBeDefined()
  const env: Record<string, string> = {
    DATABASE_URL: server.databaseUrl as string,
    ...(server.dataDir === undefined ? {} : { SOVRIUM_DATA_DIR: server.dataDir }),
  }
  return { configPath, env, dispose: () => rm(dir, { recursive: true, force: true }) }
}

/**
 * How often the one-second promise is probed. The promise is measured to the
 * arrival of the first answer showing the move, which can only overstate the
 * delay; the probe reads one row per table so that overstatement stays small.
 */
const PROBE_EVERY = { timeout: 1000, intervals: [25] }

/** Each table's generation, read off the stock report's read set. */
const stockGenerations = async (
  request: APIRequestContext
): Promise<Readonly<Record<string, number>>> => {
  const answer = await request.get('/api/automations/stock-count/webhook')
  expect(answer.status(), await answer.text()).toBe(200)
  const raw = answer.headers()['x-sovrium-read-set']
  expect(raw, 'no X-Sovrium-Read-Set on the stock report').toBeDefined()
  const readSet = JSON.parse(raw as string) as ReadSet
  return Object.fromEntries(readSet.tables.map((entry) => [entry.table, entry.generation]))
}

/** API-TABLES-WRITE-RECEIPT-019 */
const expectSeedBesideServerMovesWhatItWrote = async (
  request: APIRequestContext,
  server: StartedServer
): Promise<void> => {
  // Control: with nobody writing, the generations do not move by themselves
  // (the listener's heartbeat is not a write), so a rise below means a write
  const before = await stockGenerations(request)
  await new Promise((resolve) => setTimeout(resolve, 1200))
  expect(await stockGenerations(request)).toEqual(before)

  // WHEN: the warehouse manager seeds three products from her terminal while
  // the server runs on the same database
  const project = await stockRoomProject(server, { 'products.yaml': PRODUCTS_SEED })
  try {
    const run = await captureCliCommand('seed', [project.configPath], { env: project.env })
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
    const exitedAt = Date.now()

    // THEN: within one second of the command's exit, the products' generation is higher
    await expect
      .poll(async () => (await stockGenerations(request)).products ?? 0, PROBE_EVERY)
      .toBeGreaterThan(before.products ?? 0)
    expect(Date.now() - exitedAt).toBeLessThanOrEqual(1500)
    // AND: the rows it wrote are there to read
    const listed = await request.get('/api/tables/products/records')
    expect(listed.status()).toBe(200)
    expect(JSON.stringify(await listed.json())).toContain('WOO-010')
    // AND: the tables it did not write keep their generation
    const after = await stockGenerations(request)
    expect(after.shelves).toBe(before.shelves)
    expect(after.suppliers).toBe(before.suppliers)
  } finally {
    await project.dispose()
  }
}

/** API-TABLES-WRITE-RECEIPT-020 */
const expectSeedStoppedBySigtermAnnouncesWhatItWrote = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  server: StartedServer
): Promise<void> => {
  const tables = ['shelves', 'products', 'suppliers'] as const
  const before = await stockGenerations(request)
  const project = await stockRoomProject(server, {
    'shelves.yaml': bulkSeed('label', 'Shelf', 3000),
    'products.yaml': bulkSeed('sku', 'SKU', 3000),
    'suppliers.yaml': bulkSeed('company', 'Supplier', 3000),
  })
  try {
    // WHEN: she starts a large seed, and stops it with SIGTERM as soon as its
    // first table has rows in the database
    const child = spawn(...sovriumArgv(['seed', project.configPath]), {
      env: { ...childBaseEnv(), SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY, ...project.env },
      stdio: 'pipe',
    })
    const output: string[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => output.push(chunk.toString()))
    const exitState = { exited: false }
    const exited = new Promise<number | null>((resolve) =>
      child.on('exit', (code) => {
        exitState.exited = true
        resolve(code)
      })
    )
    const rowsOf = async (): Promise<Readonly<Record<string, number>>> =>
      Object.fromEntries(
        await Promise.all(
          tables.map(async (table) => [table, await countRows(executeQuery, table)] as const)
        )
      )
    // The seed boots a whole server before its first row: on a loaded machine
    // that alone can take most of a minute. Wait on its state, not a clock:
    // rows arrive (a seed that ended first is named in the failure).
    test.setTimeout(test.info().timeout + 120_000)
    await expect
      .poll(
        async () => {
          if (Object.values(await rowsOf()).some((count) => count > 0)) return 'rows written'
          return exitState.exited ? 'seed ended before writing a row' : 'booting'
        },
        { timeout: 150_000, intervals: [20] }
      )
      .toBe('rows written')
    child.kill('SIGTERM')
    const exitCode = await exited
    const exitedAt = Date.now()

    // THEN: it exits 143 and prints no success line
    const said = output.join('')
    expect(exitCode, said).toBe(143)
    expect(said).not.toContain('✓')
    // AND: it stopped before its last table (a control: the signal landed
    // while it was writing, not after it had finished)
    const rows = await rowsOf()
    const written = tables.filter((table) => (rows[table] ?? 0) > 0)
    expect(written.length).toBeGreaterThan(0)
    expect(written.length).toBeLessThan(tables.length)
    // AND: within one second, every table it wrote has a higher generation
    await expect
      .poll(async () => {
        const now = await stockGenerations(request)
        return written.every((table) => (now[table] ?? 0) > (before[table] ?? 0))
      }, PROBE_EVERY)
      .toBe(true)
    expect(Date.now() - exitedAt).toBeLessThanOrEqual(1500)
  } finally {
    await project.dispose()
  }
}

/** API-TABLES-WRITE-RECEIPT-022 */
const expectAutomationRunFromShellMovesWhatItWrote = async (
  request: APIRequestContext,
  server: StartedServer
): Promise<void> => {
  const before = await stockGenerations(request)
  const project = await stockRoomProject(server, {})
  const input = join(dirname(project.configPath), 'delivery.json')
  await writeFile(input, JSON.stringify({ trigger: { sku: 'CAN-204', quantity: 48 } }), 'utf-8')
  try {
    // WHEN: the warehouse manager runs the delivery automation from her
    // terminal, on a delivery she pinned in a file, while the server runs on
    // the same database
    const run = await captureCliCommand(
      'automations',
      ['test', 'receive-delivery', project.configPath, '--input', input],
      { env: project.env, timeout: 90_000 }
    )
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
    expect(run.stdout).toContain('completed')
    const exitedAt = Date.now()

    // THEN: within one second of the command's exit, the products' generation is higher
    await expect
      .poll(async () => (await stockGenerations(request)).products ?? 0, PROBE_EVERY)
      .toBeGreaterThan(before.products ?? 0)
    expect(Date.now() - exitedAt).toBeLessThanOrEqual(1500)
    // AND: the product the run shelved is there to read
    const listed = await request.get('/api/tables/products/records')
    expect(listed.status()).toBe(200)
    expect(JSON.stringify(await listed.json())).toContain('CAN-204')
    // AND: the tables it did not write keep their generation
    const after = await stockGenerations(request)
    expect(after.shelves).toBe(before.shelves)
    expect(after.suppliers).toBe(before.suppliers)
  } finally {
    await project.dispose()
  }
}

/** The data statements an answer says it cost (`X-Sovrium-Db-Queries`). */
const statementsOf = (response: APIResponse): number =>
  Number(response.headers()['x-sovrium-db-queries'] ?? Number.NaN)

/** The stock room's figure: how many products it holds in all, summed over every product. */
const STOCK_FIGURE = '/api/tables/products/aggregate?aggregate=quantity:sum'

/** The sum a figure's answer carries, as a number (0 when the table is empty). */
const sumIn = async (response: APIResponse): Promise<number> => {
  const body = (await response.json()) as { aggregations?: { sum?: string | number | null } }
  return Number(body.aggregations?.sum ?? 0)
}

/** API-TABLES-WRITE-RECEIPT-021, on one engine: `wait` is how long after the exit the read starts. */
const expectKeptFigureReadAgainAfterSeed = async (
  request: APIRequestContext,
  server: StartedServer,
  wait: number
): Promise<void> => {
  // GIVEN: the stock figure of an empty stock room, read once from the database
  const first = await request.get(STOCK_FIGURE)
  expect(first.status(), await first.text()).toBe(200)
  expect(statementsOf(first)).toBeGreaterThan(0)
  expect(await sumIn(first)).toBe(0)

  // Control: asked again, it is answered from memory, with no data statement
  // (retried for the moment after a start during which a server keeps nothing)
  await expect
    .poll(async () => statementsOf(await request.get(STOCK_FIGURE)), { timeout: 15_000 })
    .toBe(0)

  // WHEN: the warehouse manager seeds three products from her terminal
  const project = await stockRoomProject(server, { 'products.yaml': PRODUCTS_SEED })
  try {
    const run = await captureCliCommand('seed', [project.configPath], { env: project.env })
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)
    await new Promise((resolve) => setTimeout(resolve, wait))

    // THEN: the next read is answered from the database and counts what she seeded
    const next = await request.get(STOCK_FIGURE)
    expect(next.status()).toBe(200)
    expect(statementsOf(next)).toBeGreaterThan(0)
    expect(await sumIn(next)).toBe(49)

    // AND: asked again with nothing written, the new figure is answered from memory
    const again = await request.get(STOCK_FIGURE)
    expect(statementsOf(again)).toBe(0)
    expect(await sumIn(again)).toBe(49)
  } finally {
    await project.dispose()
  }
}

/** The receipt a write outside the tables must answer: it names no table. */
const expectReceiptNamingNoTable = (response: APIResponse, incomplete: boolean): void => {
  const receipt = requireReceipt(response)
  expect(receipt.tables).toEqual([])
  expect(receipt.incomplete === true, 'incomplete').toBe(incomplete)
}

/** API-TABLES-WRITE-RECEIPT-023 */
const expectUserDirectoryWritesAnswerReceipt = async (
  request: APIRequestContext,
  theoId: string
): Promise<void> => {
  // WHEN: Ines bans Theo, then gives him back his access, then makes him a viewer
  const banned = await request.post('/api/auth/admin/ban-user', {
    headers: { [MUTATION_ID]: 'm-ban-theo' },
    data: { userId: theoId },
  })
  expect(banned.status()).toBe(200)
  const unbanned = await request.post('/api/auth/admin/unban-user', {
    headers: { [MUTATION_ID]: 'm-unban-theo' },
    data: { userId: theoId },
  })
  expect(unbanned.status()).toBe(200)
  const demoted = await request.post('/api/auth/admin/set-role', {
    headers: { [MUTATION_ID]: 'm-viewer-theo' },
    data: { userId: theoId, role: 'viewer' },
  })
  expect(demoted.status()).toBe(200)

  // THEN: each answers a receipt naming no table and saying it is incomplete:
  // a person shows on any table, so every element of the page reads again
  for (const answer of [banned, unbanned, demoted]) expectReceiptNamingNoTable(answer, true)

  // AND: a malformed mutation id is refused before anything is changed
  const malformed = await request.post('/api/auth/admin/ban-user', {
    headers: { [MUTATION_ID]: 'not a valid id' },
    data: { userId: theoId },
  })
  expect(malformed.status()).toBe(400)
  expect(receiptOf(malformed)).toBeUndefined()
}

/** API-TABLES-WRITE-RECEIPT-024 */
const expectOwnAccountWriteAnswersReceipt = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines changes the name on her own account
  const renamed = await request.post('/api/auth/update-user', {
    headers: { [MUTATION_ID]: 'm-rename-ines' },
    data: { name: 'Ines Morel' },
  })
  expect(renamed.status()).toBe(200)

  // THEN: the answer carries a receipt naming no table and saying it is incomplete
  expectReceiptNamingNoTable(renamed, true)
}

/** API-TABLES-WRITE-RECEIPT-025 */
const expectBucketWriteAnswersReceipt = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines stores a delivery note in the system bucket
  const stored = await request.post('/api/buckets/system/files', {
    headers: { [MUTATION_ID]: 'm-store-note' },
    multipart: {
      file: {
        name: 'delivery-note-2042.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Delivered to Atelier Brun, 12 oak panels.'),
      },
    },
  })
  expect(stored.status()).toBe(201)

  // THEN: the answer carries a receipt naming no table: a stored file changes no
  // table, and only what is read from an endpoint reads again
  expectReceiptNamingNoTable(stored, false)
}

/** API-TABLES-WRITE-RECEIPT-026 */
const expectEngineWritesAnswerReceiptNamingNoTable = async (
  request: APIRequestContext
): Promise<void> => {
  // WHEN: Ines pauses the restock automation and resumes it, then makes a
  // short link and switches it off
  const paused = await request.post('/api/admin/automations/restock/pause', {
    headers: { [MUTATION_ID]: 'm-pause-restock' },
  })
  expect(paused.status()).toBe(200)
  const resumed = await request.post('/api/admin/automations/restock/resume', {
    headers: { [MUTATION_ID]: 'm-resume-restock' },
  })
  expect(resumed.status()).toBe(200)
  const minted = await request.post('/api/admin/links', {
    headers: { [MUTATION_ID]: 'm-mint-link' },
    data: { slug: 'oak-lamps', destination: 'https://atelier-brun.example/lamps/oak' },
  })
  expect(minted.status()).toBe(201)
  const disabled = await request.post('/api/admin/links/oak-lamps/disable', {
    headers: { [MUTATION_ID]: 'm-disable-link' },
  })
  expect(disabled.status()).toBe(200)

  // THEN: each answers a receipt naming no table, and none says it is incomplete:
  // only what a page reads from an endpoint reads again
  for (const answer of [paused, resumed, minted, disabled]) {
    expectReceiptNamingNoTable(answer, false)
  }

  // AND: a malformed mutation id is refused, with no receipt
  const malformed = await request.post('/api/admin/automations/restock/pause', {
    headers: { [MUTATION_ID]: 'not a valid id' },
  })
  expect(malformed.status()).toBe(400)
  expect(receiptOf(malformed)).toBeUndefined()
}

/** A 1 by 1 PNG, the smallest picture an account takes. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** API-TABLES-WRITE-RECEIPT-027 */
const expectOwnPictureAnswersReceipt = async (request: APIRequestContext): Promise<void> => {
  // WHEN: Ines stores her own picture
  const stored = await request.post('/api/account/avatar', {
    headers: { [MUTATION_ID]: 'm-picture-ines' },
    multipart: { file: { name: 'ines.png', mimeType: 'image/png', buffer: PICTURE } },
  })
  expect(stored.status()).toBe(201)

  // THEN: the answer carries a receipt naming no table and saying it is
  // incomplete: her picture shows wherever a table names her
  expectReceiptNamingNoTable(stored, true)
}

/** The request waiting for a decision on the order `reference`. */
const waitingApprovalOf = async (
  request: APIRequestContext,
  reference: string
): Promise<{ readonly runId: string; readonly approvalId: string }> => {
  const listed = await request.get('/api/automations/approvals?status=pending')
  expect(listed.status()).toBe(200)
  const { approvals } = (await listed.json()) as {
    approvals: readonly { runId: string; approvalId: string; message: string }[]
  }
  const waiting = approvals.find((approval) => approval.message.includes(reference))
  expect(waiting, `no request waits for ${reference}`).toBeDefined()
  return waiting as { runId: string; approvalId: string }
}

/** API-TABLES-WRITE-RECEIPT-028 */
const expectApprovalDecisionAnswersWhatTheRunWrote = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  // GIVEN: two orders above the desk's limit, each waiting for an administrator
  for (const reference of ['PO-3001', 'PO-3002']) {
    const sent = await request.post('/api/automations/sign-off-order/webhook', {
      data: { reference, customer: 'Maison Ferrand' },
    })
    expect(sent.status()).toBe(200)
  }
  const ordersBefore = await countRows(executeQuery, 'orders')

  // WHEN: Ines accepts the first
  const first = await waitingApprovalOf(request, 'PO-3001')
  const approved = await request.post(
    `/api/automations/runs/${first.runId}/approvals/${first.approvalId}/approve`,
    { headers: { [MUTATION_ID]: 'm-approve-3001' } }
  )
  expect(approved.status()).toBe(200)

  // THEN: the answer names the order the resumed run recorded, and says the
  // run is over: nothing is left to listen for
  expect(await countRows(executeQuery, 'orders')).toBe(ordersBefore + 1)
  const receipt = requireReceipt(approved)
  expect(tableNames(receipt)).toEqual(['orders'])
  expect(entryFor(receipt, 'orders').ids).toEqual([await newestId(executeQuery, 'orders')])
  expect(receipt.pending).toBeUndefined()

  // WHEN: she turns the second down, which writes nothing
  const second = await waitingApprovalOf(request, 'PO-3002')
  const rejected = await request.post(
    `/api/automations/runs/${second.runId}/approvals/${second.approvalId}/reject`,
    { headers: { [MUTATION_ID]: 'm-reject-3002' } }
  )
  expect(rejected.status()).toBe(200)

  // THEN: the answer carries a receipt naming no table
  expect(await countRows(executeQuery, 'orders')).toBe(ordersBefore + 1)
  expectReceiptNamingNoTable(rejected, false)

  // AND: a malformed mutation id is refused before the decision is taken
  const malformed = await request.post(
    `/api/automations/runs/${second.runId}/approvals/${second.approvalId}/approve`,
    { headers: { [MUTATION_ID]: 'not a valid id' } }
  )
  expect(malformed.status()).toBe(400)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH: A write answer says what it changed, and the writer recognises her own change', () => {
  test(
    'API-TABLES-WRITE-RECEIPT-001: creating, updating and deleting a record each answer a receipt naming the table, its generation and the record’s id, and a write refused for its body carries no receipt',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she creates, updates and deletes an order, then sends a refused one
      // THEN: each write answers its receipt, the refused one none
      await expectRecordWritesAnswerTheirReceipt(request, executeQuery)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-002: a batch of 100 created records lists their 100 ids, and a batch of 101 lists its table with no ids',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she imports a batch of 100 orders, then one of 101
      // THEN: the first receipt lists 100 ids, the second the table alone
      await expectReceiptDropsIdsPastOneHundred(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-003: each write to a table answers a higher generation for it than the write before, and a read sending a generation floor, met, unmet or malformed, answers exactly what it answers without one',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she updates an order twice, then reads the orders with and without floors
      // THEN: the generation rises, and every floor answers the live read
      await expectGenerationsRiseAndFloorsChangeNothing(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-004: a webhook whose run writes two tables answers a receipt naming both, each with the ids its run wrote',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she places an order through the webhook
      // THEN: the receipt names every table its run wrote, with their ids
      await expectWebhookReceiptNamesEveryTableItsRunWrote(request, executeQuery)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-005: a member calling that webhook gets a receipt that leaves out, name and all, the table she may not read, while an admin’s receipt names both',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Theo, then Ines, place an order through the webhook
        // THEN: his receipt leaves the audit log out, hers names it
        await expectMemberReceiptLeavesOutUnreadableTable(request, theo, executeQuery)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-006: a run writing a record the caller may read and one she may not lists only the first’s id, and a run writing only records she may not read leaves their table out',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Theo files his own note and a desk note, then a desk note alone
        // THEN: only his note's id is given, and the desk note alone leaves notes out
        await expectHiddenRecordsGiveNoId(theo, executeQuery)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-007: a visitor’s form submission answers a receipt naming the table when visitors may read it, and an empty receipt when they may not',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, and a visitor with no session
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const visitor = await openVisitor(playwright, page)
      try {
        // WHEN: the visitor signs the guestbook, then asks a question
        // THEN: the guestbook is named, the enquiries table is not
        await expectVisitorReceiptFollowsVisitorReadRules(visitor, executeQuery)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-008: the change event of a write carries its mutation id on the connection of the writer’s session, and the same change reaches the writer’s other device and another member without it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in on the test's page
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines's tab updates an order while her tablet and Theo listen
      // THEN: only her tab's event carries the mutation id
      await expectWriteEventCarriesMutationIdToWriterSessionOnly(page, request, browser)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-009: a webhook that answers before its run ends answers a pending receipt, and the change events of its run carry the mutation id to the writer’s session only',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in on the test's page
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: Ines queues an order through the webhook that answers at once
      // THEN: the receipt is pending, and the run's insert carries her id to her tab only
      await expectPendingRunMarksItsEventsForTheWriter(page, request, browser, executeQuery)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-010: a mutation id longer than 64 characters or holding a character other than a letter, a digit, a hyphen or an underscore is refused 400 by a record write, a batch, a webhook, a manual trigger, a page button and a form submission, which write nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: every write door receives a malformed mutation id
      // THEN: each refuses it 400 and nothing is written, while a 64-character id is accepted
      await expectMalformedMutationIdRefusedEverywhere(request, executeQuery)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-011: a mutation id is never a permission nor a one-time token: a member sending an admin’s id is refused as without it, and the same id sent twice writes twice',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Theo borrows Ines's mutation id to delete an order, and Ines reuses one id
        // THEN: Theo is refused as without it, and Ines's two writes both happen
        await expectMutationIdIsNeitherPermissionNorOneTimeToken(request, theo, executeQuery)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-012: a webhook whose run reads two tables answers a read set naming both for an admin, and only the one a member may read for her',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Ines, then Theo, ask the stock report
        // THEN: her read set names both tables, his the stock only
        await expectReadSetFollowsCallerReadRules(request, theo)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-013: the app’s API reference documents the mutation id on the record writes and the webhook, and the receipt on their answers',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she opens the API reference
      // THEN: the writes take the mutation id and answer the receipt
      await expectReceiptInApiReference(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-014: a visitor’s form submission to a table open to everyone but showing her no field answers a receipt naming no table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, and a visitor with no session
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const visitor = await openVisitor(playwright, page)
      try {
        // WHEN: the visitor leaves a testimonial, then signs the guestbook
        // THEN: the testimonial's receipt names nothing, the guestbook's names it
        await expectVisitorReceiptLeavesOutTableShowingHerNoField(visitor, executeQuery)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-015: a webhook run started with a mutation id and a read floor keeps neither among the request headers the runs API shows',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she places an order sending her mutation id and a floor, then opens the run
      // THEN: the run shows her other headers, and neither of those
      await expectRunTriggerDataKeepsNoWriteContractHeader(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-016: a webhook whose run reads only a table the caller may not read answers with no read set at all, while an admin’s answer names it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Ines, then Theo, ask the audit digest
        // THEN: her answer names the audit log, his carries no read set
        await expectNoReadSetWhenRunReadOnlyHiddenTables(request, theo)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-017: a run that fails after writing only a table the caller may not read answers its failure with no receipt, while an admin’s failed answer names the table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      request,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in, Theo (a member) on his own context
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Theo, then Ines, log a shipment whose run fails after writing the audit log
        // THEN: his failed answer carries no receipt, hers names the audit log
        await expectFailedAnswerCarriesNoReceiptForHiddenWrite(request, theo, executeQuery)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-018: an update that takes a row out of its writer’s read rule names that row as gone in her receipt, while an update she can still read names nothing gone',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk where Theo may update the notes he reads, two of them his
      await startServerWithSchema(HAND_OVER_DESK_APP)
      await executeQuery(SEED_DESK)
      await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      try {
        // WHEN: Theo retitles one note, then hands the other to the desk
        // THEN: only the hand-over's receipt names a gone row, and it is that note
        await expectLostRowsNamedGone(theo, executeQuery)
      } finally {
        await theo.dispose()
      }
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-019: on PostgreSQL, the read set’s generation of a table sovrium seed wrote beside a running server is higher within one second of the command’s exit, and a table it did not write keeps its generation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the stock room running on PostgreSQL, its products empty
      const server = await startServerWithSchema(STOCK_ROOM_APP)

      // WHEN: sovrium seed writes three products into the same database
      // THEN: the products' generation rises within the second, the others' does not
      await expectSeedBesideServerMovesWhatItWrote(request, server)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-020: on PostgreSQL, sovrium seed stopped by SIGTERM after its first table exits 143 with no success line and writes no later table, and the read set’s generation of the table it wrote is higher within one second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the stock room running on PostgreSQL, its three tables empty
      const server = await startServerWithSchema(STOCK_ROOM_APP)

      // WHEN: a large seed of its three tables is stopped by SIGTERM after its first table
      // THEN: it exits 143, unfinished, and what it wrote is announced within the second
      await expectSeedStoppedBySigtermAnnouncesWhatItWrote(request, executeQuery, server)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-022: on PostgreSQL, the read set’s generation of a table an automation run from the shell wrote beside a running server is higher within one second of the command’s exit, and a table it did not write keeps its generation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the stock room running on PostgreSQL
      const server = await startServerWithSchema(STOCK_ROOM_APP)

      // WHEN: sovrium automations test runs the delivery automation on the same database
      // THEN: the products' generation rises within the second, the others' does not
      await expectAutomationRunFromShellMovesWhatItWrote(request, server)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-021: a table’s figure answered from memory before sovrium seed is read from the database after it and counts the seeded rows, at once on SQLite and from one second after the command’s exit on PostgreSQL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ request, startServerWithSchema }) => {
      // The statement count is latched at boot, and SQLite cannot share an
      // in-process worker bound to PostgreSQL: both boots are spawned
      const env = { SOVRIUM_DB_QUERY_HEADER: 'on' }

      // GIVEN: the stock room on SQLite, the default engine
      const onSqlite = await startServerWithSchema(STOCK_ROOM_APP, {
        databaseEngine: 'sqlite',
        mode: 'spawn',
        env,
      })
      // WHEN: its stock figure, answered from memory, is followed by sovrium seed
      // THEN: the read that comes at once after the command counts the seeded rows
      await expectKeptFigureReadAgainAfterSeed(request, onSqlite, 0)

      // GIVEN: the stock room on PostgreSQL
      const onPostgres = await startServerWithSchema(STOCK_ROOM_APP, {
        mode: 'spawn',
        freshDatabase: true,
        env,
      })
      // WHEN: its stock figure, answered from memory, is followed by sovrium seed
      // THEN: a read starting one second after the command counts the seeded rows
      await expectKeptFigureReadAgainAfterSeed(request, onPostgres, 1000)
    }
  )

  // ─── Writes outside the tables join the contract (DEC-1667 amendment 4) ────

  test(
    'API-TABLES-WRITE-RECEIPT-023: banning a person, restoring her access and changing her role each answer a receipt that names no table and says it is incomplete, and a malformed mutation id is refused 400',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Theo (a member) and Ines (an admin), Ines signed in
      await startServerWithSchema(ORDER_DESK_APP)
      await executeQuery(SEED_DESK)
      const theo = await createAuthenticatedMember(MEMBER)
      await createAuthenticatedAdmin(ADMIN)

      // WHEN: she bans him, restores him and changes his role
      // THEN: each answer tells the page to read everything again
      await expectUserDirectoryWritesAnswerReceipt(request, theo.user.id)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-024: a person changing her own account answers a receipt that names no table and says it is incomplete',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she changes her name
      // THEN: the answer tells the page to read everything again
      await expectOwnAccountWriteAnswersReceipt(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-025: storing a file in a bucket answers a receipt that names no table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she stores a file in the system bucket
      // THEN: the answer carries a receipt naming no table
      await expectBucketWriteAnswersReceipt(request)
    }
  )

  // ─── One criterion per door of the contract (DEC-1667 amendment 5, point 7) ─

  test(
    'API-TABLES-WRITE-RECEIPT-026: pausing and resuming an automation, creating a short link and switching it off each answer a receipt that names no table, and a malformed mutation id is refused 400',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she pauses and resumes an automation, makes a link and switches it off
      // THEN: each answer names no table, and none asks for everything to be read again
      await expectEngineWritesAnswerReceiptNamingNoTable(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-027: a person storing her own picture answers a receipt that names no table and says it is incomplete',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she stores her picture
      // THEN: the answer tells the page to read everything again
      await expectOwnPictureAnswersReceipt(request)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-028: accepting a waiting run answers a receipt naming the record the resumed run wrote and not pending, turning one down answers a receipt that names no table, and a malformed mutation id is refused 400',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the order desk, Ines (an admin) signed in
      await bootDesk({
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })

      // WHEN: she accepts one waiting order and turns another down
      // THEN: the first answer names the order recorded, the second names nothing
      await expectApprovalDecisionAnswersWhatTheRunWrote(request, executeQuery)
    }
  )

  test(
    'API-TABLES-WRITE-RECEIPT-REGRESSION: a day at an order desk: every write tells the page what it changed, judged for each caller, and only the writer’s session recognises its own changes',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      request,
      browser,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one boot of the order desk (where Theo may also update the notes
      // he reads) serves every step, Ines signed in
      await bootDesk(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        HAND_OVER_DESK_APP
      )
      await page.goto('/')
      const theo = await signInMember(playwright, page)
      const visitor = await openVisitor(playwright, page)

      try {
        await test.step('API-TABLES-WRITE-RECEIPT-013: the API reference documents the receipt', async () => {
          await expectReceiptInApiReference(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-010: a malformed mutation id is refused everywhere', async () => {
          await expectMalformedMutationIdRefusedEverywhere(request, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-008: the writer’s session alone gets the mutation id', async () => {
          await expectWriteEventCarriesMutationIdToWriterSessionOnly(page, request, browser)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-009: a pending run marks its events for the writer', async () => {
          await expectPendingRunMarksItsEventsForTheWriter(page, request, browser, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-001: record writes answer their receipt', async () => {
          await expectRecordWritesAnswerTheirReceipt(request, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-003: generations rise, floors change nothing', async () => {
          await expectGenerationsRiseAndFloorsChangeNothing(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-004: a webhook names every table its run wrote', async () => {
          await expectWebhookReceiptNamesEveryTableItsRunWrote(request, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-005: a member’s receipt leaves out what she may not read', async () => {
          await expectMemberReceiptLeavesOutUnreadableTable(request, theo, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-006: hidden records give no id', async () => {
          await expectHiddenRecordsGiveNoId(theo, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-007: a visitor’s receipt follows a visitor’s read rules', async () => {
          await expectVisitorReceiptFollowsVisitorReadRules(visitor, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-014: a table showing a visitor no field stays out of her receipt', async () => {
          await expectVisitorReceiptLeavesOutTableShowingHerNoField(visitor, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-012: a read set follows the caller’s read rules', async () => {
          await expectReadSetFollowsCallerReadRules(request, theo)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-016: a run that read only hidden tables answers no read set', async () => {
          await expectNoReadSetWhenRunReadOnlyHiddenTables(request, theo)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-017: a failed answer after a hidden write carries no receipt', async () => {
          await expectFailedAnswerCarriesNoReceiptForHiddenWrite(request, theo, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-015: a run keeps no write contract header', async () => {
          await expectRunTriggerDataKeepsNoWriteContractHeader(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-002: past 100 ids the receipt lists the table alone', async () => {
          await expectReceiptDropsIdsPastOneHundred(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-011: a mutation id is neither a permission nor a one-time token', async () => {
          await expectMutationIdIsNeitherPermissionNorOneTimeToken(request, theo, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-018: a row handed out of the writer’s view is named gone', async () => {
          await expectLostRowsNamedGone(theo, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-024: a change to her own account answers a receipt naming no table', async () => {
          await expectOwnAccountWriteAnswersReceipt(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-025: a file stored in a bucket answers a receipt naming no table', async () => {
          await expectBucketWriteAnswersReceipt(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-026: a pause, a resume, a link and its switch each answer a receipt naming no table', async () => {
          await expectEngineWritesAnswerReceiptNamingNoTable(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-027: her own picture answers a receipt naming no table, incomplete', async () => {
          await expectOwnPictureAnswersReceipt(request)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-028: a decision answers what the resumed run wrote', async () => {
          await expectApprovalDecisionAnswersWhatTheRunWrote(request, executeQuery)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-023: a ban, a restore and a role change each answer a receipt naming no table', async () => {
          const directory = await request.get('/api/admin/users')
          const { users } = (await directory.json()) as {
            users: readonly { id: string; email: string }[]
          }
          const theoId = users.find((user) => user.email === MEMBER.email)?.id ?? ''
          await expectUserDirectoryWritesAnswerReceipt(request, theoId)
        })

        // One boot of the stock room serves 019 and 022: each compares the
        // generations before and after its own command
        const seededRoom = await startServerWithSchema(STOCK_ROOM_APP, { freshDatabase: true })

        await test.step('API-TABLES-WRITE-RECEIPT-019: sovrium seed beside a running server moves what it wrote within the second', async () => {
          await expectSeedBesideServerMovesWhatItWrote(request, seededRoom)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-022: an automation run from the shell moves what it wrote within the second', async () => {
          await expectAutomationRunFromShellMovesWhatItWrote(request, seededRoom)
        })

        await test.step('API-TABLES-WRITE-RECEIPT-020: a seed stopped by SIGTERM announces what it wrote within the second', async () => {
          const stockRoom = await startServerWithSchema(STOCK_ROOM_APP, { freshDatabase: true })
          await expectSeedStoppedBySigtermAnnouncesWhatItWrote(request, executeQuery, stockRoom)
        })

        // Two reboots: the statement count is read at boot, and SQLite cannot
        // share this worker's in-process PostgreSQL, so both are spawned
        await test.step('API-TABLES-WRITE-RECEIPT-021: a figure answered from memory is read again after sovrium seed, on both engines', async () => {
          const env = { SOVRIUM_DB_QUERY_HEADER: 'on' }
          const onSqlite = await startServerWithSchema(STOCK_ROOM_APP, {
            databaseEngine: 'sqlite',
            mode: 'spawn',
            env,
          })
          await expectKeptFigureReadAgainAfterSeed(request, onSqlite, 0)
          const onPostgres = await startServerWithSchema(STOCK_ROOM_APP, {
            mode: 'spawn',
            freshDatabase: true,
            env,
          })
          await expectKeptFigureReadAgainAfterSeed(request, onPostgres, 1000)
        })
      } finally {
        await theo.dispose()
        await visitor.dispose()
      }
    }
  )
})
