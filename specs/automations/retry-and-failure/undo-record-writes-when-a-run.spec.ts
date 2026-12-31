/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { countRunsByName, getLatestRunByName } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { openHeldService } from '@/specs/helpers/held-doors'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for undoing a failed run's record writes
 *
 * User Story: US-AUTOMATIONS-RETRY-AND-FAILURE-011
 * Source: src/domain/models/app/automations/automation.ts (`onFailure`),
 *         src/domain/models/app/automations/actions/flow/commit.ts
 *
 * A shop invoices an order, reserves its stock, then charges the card. The
 * payment service answers 500. With `onFailure: rollback` the run leaves the
 * tables as they were; the assertions read the invoices, the stock and the
 * run's error.
 */

test.use({ serverMode: 'inprocess' })

interface ShopOptions {
  readonly automation: string
  readonly onFailure?: 'keep' | 'rollback'
  readonly commitAfterInvoice?: boolean
  readonly waitBeforeCharge?: boolean
  readonly retry?: { readonly maxAttempts: number }
}

/** The shop: invoice, reserve stock, then charge a payment service that fails. */
const shopApp = (mockServer: MockServer, options: ShopOptions) => ({
  name: 'corner-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'order_ref', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'number' as const },
      ],
    },
    {
      id: 2,
      name: 'stock',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text' as const },
        { id: 2, name: 'reserved', type: 'number' as const },
      ],
    },
  ],
  automations: [
    {
      name: options.automation,
      ...(options.onFailure === undefined ? {} : { onFailure: options.onFailure }),
      ...(options.retry === undefined ? {} : { retry: options.retry }),
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'createInvoice',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'invoices',
            data: { order_ref: '{{trigger.data.order}}', total: '{{trigger.data.total}}' },
          },
        },
        ...(options.commitAfterInvoice === true
          ? [{ name: 'keepInvoice', type: 'flow' as const, operator: 'commit' as const, props: {} }]
          : []),
        {
          name: 'reserveStock',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'stock',
            id: '{{trigger.data.stockId}}',
            data: { reserved: '{{trigger.data.quantity}}' },
          },
        },
        ...(options.waitBeforeCharge === true
          ? [
              {
                name: 'settle',
                type: 'delay' as const,
                operator: 'wait' as const,
                props: { duration: '4s' },
              },
            ]
          : []),
        {
          name: 'chargeCard',
          type: 'http' as const,
          operator: 'request' as const,
          props: { url: mockServer.getApiUrl('charge'), method: 'POST' as const },
        },
      ],
    },
    {
      name: `${options.automation}-on-invoice-deleted`,
      trigger: { type: 'record' as const, table: 'invoices', events: ['delete' as const] },
      actions: [
        {
          name: 'note',
          type: 'flow' as const,
          operator: 'stop' as const,
          props: { status: 'success' as const },
        },
      ],
    },
  ],
})

/** An attendee desk: a badge per attendee, printed again by an automation that may fail after. */
const badgeDeskApp = (service: string) => ({
  name: 'badge-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'badges' }],
  tables: [
    {
      id: 1,
      name: 'attendees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'badge', type: 'single-attachment' as const, bucket: 'badges' },
      ],
    },
  ],
  automations: [
    {
      name: 'reprint-badge',
      onFailure: 'rollback' as const,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'print',
          type: 'document' as const,
          operator: 'generateImage' as const,
          props: {
            template: {
              inline:
                '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="31" viewBox="0 0 60 31"><rect width="60" height="31" fill="#0f172a"/></svg>',
            },
            data: {},
            output: {
              filename: 'badge.png',
              attachTo: {
                table: 'attendees',
                record: '{{trigger.data.id}}',
                field: 'badge',
                mode: 'replace' as const,
              },
            },
          },
        },
        {
          name: 'ask',
          type: 'http' as const,
          operator: 'get' as const,
          props: { url: `${service}/weather` },
        },
        {
          name: 'stamp',
          type: 'record' as const,
          operator: 'update' as const,
          props: { table: 'attendees', id: '{{trigger.data.last}}', data: { name: 'Printed' } },
        },
      ],
    },
  ],
})

/** The status a download of the badge at `key` answers. */
const downloads = async (request: APIRequestContext, key: string): Promise<number> =>
  (await request.get(`/api/buckets/badges/files/${key}`)).status()

/** What attendee `id`'s badge cell holds, as text. */
const badgeOf = async (executeQuery: ExecuteQueryFn, id: string): Promise<string> => {
  const { rows } = await executeQuery(
    `SELECT CAST(badge AS TEXT) AS badge FROM attendees WHERE id = ${id}`
  )
  return String(rows[0]?.['badge'])
}

/** The payment service declines every charge until told otherwise. */
const declineCharges = (mockServer: MockServer) =>
  mockServer.seedResponse('charge', { error: 'card declined' }, 500)

/** Seed one stock line with nothing reserved; answer its id. */
async function seedStock(executeQuery: ExecuteQueryFn): Promise<string> {
  const seeded = await executeQuery(
    `INSERT INTO stock (item, reserved) VALUES ('Oak shelf', 0) RETURNING id`
  )
  return String(seeded.rows[0]?.id)
}

/** The invoices' order references, oldest first. */
async function invoiceRefs(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery('SELECT order_ref FROM invoices ORDER BY id')
  return result.rows.map((row: { order_ref: string }) => row.order_ref)
}

/** The stock line's reserved quantity. */
async function reservedOf(executeQuery: ExecuteQueryFn, stockId: string): Promise<number> {
  const result = await executeQuery('SELECT reserved FROM stock WHERE id = $1', [stockId])
  return Number(result.rows[0]?.reserved)
}

/**
 * A shop automation undoing on failure: `steps`, an optional wait so a test can
 * act meanwhile, then the charge that fails. `tables` replace the shop's.
 */
const rollbackDesk = <Tables extends readonly unknown[], Steps extends readonly unknown[]>(
  mockServer: MockServer,
  input: {
    readonly automation: string
    readonly tables: Tables
    readonly steps: Steps
    readonly waitBeforeCharge?: string
  }
) => ({
  name: 'corner-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: input.tables,
  automations: [
    {
      name: input.automation,
      onFailure: 'rollback' as const,
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        ...input.steps,
        ...(input.waitBeforeCharge === undefined
          ? []
          : [
              {
                name: 'settle',
                type: 'delay' as const,
                operator: 'wait' as const,
                props: { duration: input.waitBeforeCharge },
              },
            ]),
        {
          name: 'chargeCard',
          type: 'http' as const,
          operator: 'request' as const,
          props: { url: mockServer.getApiUrl('charge'), method: 'POST' as const },
        },
      ],
    },
  ],
})

/** How many journal entries name a record, whatever run kept them. */
async function journalEntriesNaming(
  executeQuery: ExecuteQueryFn,
  table: string,
  recordId: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.automation_run_writes
      WHERE table_name = $1 AND record_id = $2`,
    [table, recordId]
  )
  return Number(result.rows[0]?.count)
}

/** The journal entries of one record that already hold what the write left, not only what was before it. */
async function completedEntriesNaming(
  executeQuery: ExecuteQueryFn,
  table: string,
  recordId: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT previous FROM system.automation_run_writes WHERE table_name = $1 AND record_id = $2`,
    [table, recordId]
  )
  return result.rows.filter((row) => JSON.stringify(row).includes('deleted_at')).length
}

/** Schedule the signed-in account's erasure, collapse its grace window, and run the due sweep. */
async function eraseAccount(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  accountId: string
): Promise<void> {
  const scheduled = await request.post('/api/account/delete', {
    headers: { 'Content-Type': 'application/json' },
    data: { confirm: true },
  })
  expect(scheduled.status()).toBe(202)
  await executeQuery(
    `UPDATE auth."user" SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
    [accountId]
  )
  const swept = await request.post('/api/account/purge-due', {
    headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
  })
  expect(swept.status()).toBe(200)
}

/** Wait for the latest run of `automation` to end in a final status; answer it. */
async function endedRun(executeQuery: ExecuteQueryFn, automation: string) {
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, automation)).status, {
      timeout: 30_000,
    })
    .toMatch(/^(failed|exhausted|completed)$/)
  return getLatestRunByName(executeQuery, automation)
}

/** The regression's sales desk: a spaced table name, and a table counting its activities. */
const SALES_TABLES = [
  {
    id: 1,
    name: 'Open Deals',
    fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
  },
  {
    id: 2,
    name: 'deals',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'activities',
        type: 'relationship' as const,
        relatedTable: 'activities',
        relationType: 'one-to-many' as const,
        foreignKey: 'deal',
      },
      { id: 3, name: 'activity_count', type: 'count' as const, relationshipField: 'activities' },
    ],
  },
  {
    id: 3,
    name: 'activities',
    fields: [
      { id: 1, name: 'subject', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'deal',
        type: 'relationship' as const,
        relatedTable: 'deals',
        relationType: 'many-to-one' as const,
      },
    ],
  },
] as const

/** A stock line computing twice its reservation. */
const PAIRED_STOCK = {
  id: 2,
  name: 'stock',
  fields: [
    { id: 1, name: 'item', type: 'single-line-text' as const },
    { id: 2, name: 'reserved', type: 'number' as const },
    {
      id: 3,
      name: 'reserved_pairs',
      type: 'formula' as const,
      formula: 'reserved * 2',
      resultType: 'number' as const,
    },
  ],
}

const RESERVE_STEP = {
  name: 'reserveStock',
  type: 'record' as const,
  operator: 'update' as const,
  props: {
    table: 'stock',
    id: '{{trigger.data.stockId}}',
    data: { reserved: '{{trigger.data.quantity}}' },
  },
}

/** A catalogue listing with a JSON specification. */
const LISTINGS = {
  id: 1,
  name: 'listings',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'spec', type: 'json' as const },
  ],
}

const RESPEC_STEP = {
  name: 'respec',
  type: 'record' as const,
  operator: 'update' as const,
  props: {
    table: 'listings',
    id: '{{trigger.data.listingId}}',
    data: { spec: { size: 'XL', finish: 'raw' } },
  },
}

/** Customers, and orders that go with their customer. */
const CUSTOMER_TABLES = [
  {
    id: 1,
    name: 'customers',
    fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
  },
  {
    id: 2,
    name: 'orders',
    fields: [
      { id: 1, name: 'reference', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'customer',
        type: 'relationship' as const,
        relatedTable: 'customers',
        relationType: 'many-to-one' as const,
        onDelete: 'cascade' as const,
      },
    ],
  },
] as const

const CREATE_CUSTOMER_STEP = {
  name: 'createCustomer',
  type: 'record' as const,
  operator: 'create' as const,
  props: { table: 'customers', data: { company: '{{trigger.data.company}}' } },
}

/** The id of the customer named `company`, once a run has created it. */
async function customerIdOf(executeQuery: ExecuteQueryFn, company: string): Promise<string> {
  await expect
    .poll(async () => {
      const found = await executeQuery('SELECT id FROM customers WHERE company = $1', [company])
      return found.rows.length
    })
    .toBe(1)
  const found = await executeQuery('SELECT id FROM customers WHERE company = $1', [company])
  return String(found.rows[0]?.id)
}

const TICKETS = {
  id: 1,
  name: 'tickets',
  fields: [{ id: 1, name: 'subject', type: 'single-line-text' as const }],
}

const DROP_TICKET_STEP = {
  name: 'dropTicket',
  type: 'record' as const,
  operator: 'delete' as const,
  props: {
    table: 'tickets',
    filter: {
      conditions: [
        { field: 'id', operator: 'equals' as const, value: '{{trigger.data.ticketId}}' },
      ],
    },
  },
}

/** Whether a ticket is in the trash. */
async function isTrashed(executeQuery: ExecuteQueryFn, ticketId: string): Promise<boolean> {
  const found = await executeQuery('SELECT deleted_at FROM tickets WHERE id = $1', [ticketId])
  return found.rows[0]?.deleted_at !== null && found.rows[0]?.deleted_at !== undefined
}

/** Notes, each its author's. */
const NOTES = {
  id: 1,
  name: 'notes',
  fields: [
    { id: 1, name: 'body', type: 'long-text' as const },
    { id: 2, name: 'created_by', type: 'created-by' as const },
  ],
  permissions: { read: ['member'] as const, create: ['member'] as const },
}

const ARCHIVE_NOTE_STEP = {
  name: 'archiveNote',
  type: 'record' as const,
  operator: 'update' as const,
  props: { table: 'notes', id: '{{trigger.data.noteId}}', data: { body: 'Archived' } },
}

/**
 * Six runs create a customer each and fail while a colleague adds six of his
 * own: the runs' customers go, his stay. Where the database can stop a write in
 * favour of another (PostgreSQL), it stops the first undo, which is run again;
 * SQLite takes one write at a time, and its undos only wait. On both databases.
 */
async function expectUndoneWhileOthersWrite({
  request,
  startServerWithSchema,
  executeQuery,
  mockServer,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'mockServer'> & {
  readonly request: APIRequestContext
}): Promise<void> {
  const failing = Array.from({ length: 6 }, (_, n) => `Verrerie Lambert ${String(n + 1)}`)
  const added = Array.from({ length: 6 }, (_, n) => `Papeterie Morel ${String(n + 1)}`)
  for (const dialect of ['postgres', 'sqlite'] as const) {
    // GIVEN: a desk whose run creates a customer, then fails charging the deposit
    await startServerWithSchema(
      rollbackDesk(mockServer, {
        automation: 'onboard-105',
        tables: [{ ...CUSTOMER_TABLES[0], permissions: { read: 'all', create: 'all' } }],
        steps: [CREATE_CUSTOMER_STEP],
      }),
      { databaseEngine: dialect, freshDatabase: true, mode: 'spawn' }
    )
    await declineCharges(mockServer)

    // GIVEN: on PostgreSQL, the first undo is stopped as the database stops one of two
    // transactions waiting for each other; a sequence keeps its count through a rollback
    if (dialect === 'postgres') {
      await executeQuery('CREATE SEQUENCE spec_undos')
      await executeQuery(
        `CREATE FUNCTION spec_stop_first_undo() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN
           IF nextval('spec_undos') = 1 THEN
             RAISE EXCEPTION 'deadlock detected' USING ERRCODE = '40P01';
           END IF;
           RETURN OLD;
         END $$`
      )
      await executeQuery(
        'CREATE TRIGGER spec_stop_first_undo BEFORE DELETE ON customers FOR EACH ROW EXECUTE FUNCTION spec_stop_first_undo()'
      )
    }

    // WHEN: the six runs fail while a colleague adds six customers
    const [answers] = await Promise.all([
      Promise.all(
        added.map((company) =>
          request.post('/api/tables/customers/records', { data: { fields: { company } } })
        )
      ),
      ...failing.map((company) =>
        request.post('/api/automations/onboard-105/webhook', { data: { company } })
      ),
    ])
    const runs = dialect === 'sqlite' ? 'system_automation_runs' : 'system.automation_runs'
    const undone = async () =>
      (await executeQuery(`SELECT error FROM ${runs} WHERE status = 'failed'`)).rows.filter((run) =>
        JSON.stringify(run).includes('1 record write undone, 0 left as it was')
      ).length

    // THEN: each run says it undid its one write, and left none
    await expect
      .poll(undone, { timeout: 30_000, message: `[${dialect}] runs that undid their write` })
      .toBe(failing.length)

    // THEN: the colleague's customers are all there, and none of the runs'
    expect(
      answers.map((answer) => answer.status()),
      dialect
    ).toEqual(added.map(() => 201))
    const kept = await executeQuery('SELECT company FROM customers ORDER BY company')
    expect(
      kept.rows.map(({ company }) => company),
      dialect
    ).toEqual(added)

    // THEN: on PostgreSQL, seven undos were tried for six writes
    if (dialect === 'postgres') {
      const { rows } = await executeQuery('SELECT last_value::int AS tried FROM spec_undos')
      expect(rows[0]?.tried).toBe(failing.length + 1)
    }
  }
}

test.describe('US-AUTOMATIONS-RETRY-AND-FAILURE-011: Undo Record Writes When a Run Fails', () => {
  test(
    'APP-AUTOMATION-RETRY-063: A run with onFailure rollback that creates an invoice and reserves stock, then fails calling the payment service, ends failed with the invoice gone and the stock as it was, its error counting two writes undone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: the shop undoing a failed run's writes
      await startServerWithSchema(
        shopApp(mockServer, { automation: 'invoice-063', onFailure: 'rollback' })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: an order arrives and the payment service fails
      await request.post('/api/automations/invoice-063/webhook', {
        data: { order: 'ORD-063', total: 120, stockId, quantity: 3 },
      })
      const run = await endedRun(executeQuery, 'invoice-063')

      // THEN: the run failed, and neither write remains
      expect(run.status).toBe('failed')
      expect(await invoiceRefs(executeQuery)).toEqual([])
      expect(await reservedOf(executeQuery, stockId)).toBe(0)
      expect(JSON.stringify(run.error)).toMatch(/2 record writes undone/)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-064: Without onFailure, the same failed run keeps both writes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: the same shop, keeping a failed run's writes (the default)
      await startServerWithSchema(shopApp(mockServer, { automation: 'invoice-064' }))
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: the payment service fails
      await request.post('/api/automations/invoice-064/webhook', {
        data: { order: 'ORD-064', total: 80, stockId, quantity: 2 },
      })
      const run = await endedRun(executeQuery, 'invoice-064')

      // THEN: the run failed and both writes stayed
      expect(run.status).toBe('failed')
      expect(await invoiceRefs(executeQuery)).toEqual(['ORD-064'])
      expect(await reservedOf(executeQuery, stockId)).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-065: A flow/commit step after the invoice keeps the invoice when the run later fails, while the stock written after it is restored',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: the shop keeping the invoice once it is written
      await startServerWithSchema(
        shopApp(mockServer, {
          automation: 'invoice-065',
          onFailure: 'rollback',
          commitAfterInvoice: true,
        })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: the payment service fails
      await request.post('/api/automations/invoice-065/webhook', {
        data: { order: 'ORD-065', total: 45, stockId, quantity: 1 },
      })
      const run = await endedRun(executeQuery, 'invoice-065')

      // THEN: the invoice stays, the reservation is undone
      expect(run.status).toBe('failed')
      expect(await invoiceRefs(executeQuery)).toEqual(['ORD-065'])
      expect(await reservedOf(executeQuery, stockId)).toBe(0)
      expect(JSON.stringify(run.error)).toMatch(/1 record write undone/)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-066: Undoing starts no record trigger: an automation listening for deleted invoices does not run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the shop undoing, and a listener for deleted invoices
      await startServerWithSchema(
        shopApp(mockServer, { automation: 'invoice-066', onFailure: 'rollback' })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: a failed run's invoice is undone
      await request.post('/api/automations/invoice-066/webhook', {
        data: { order: 'ORD-066', total: 60, stockId, quantity: 1 },
      })
      await endedRun(executeQuery, 'invoice-066')
      expect(await invoiceRefs(executeQuery)).toEqual([])

      // THEN: the listener never ran for it
      expect(await countRunsByName(executeQuery, 'invoice-066-on-invoice-deleted')).toBe(0)

      // AND: a deletion by hand does start it (the listener is live)
      await createAuthenticatedAdmin()
      const seeded = await executeQuery(
        `INSERT INTO invoices (order_ref, total) VALUES ('ORD-HAND', 10) RETURNING id`
      )
      const removed = await request.delete(
        `/api/tables/invoices/records/${String(seeded.rows[0]?.id)}`
      )
      expect(removed.ok()).toBeTruthy()
      await expect
        .poll(() => countRunsByName(executeQuery, 'invoice-066-on-invoice-deleted'))
        .toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-067: A field an admin changed while the run waited keeps the admin value, and the run error counts one write left as it was, naming the table and record id',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the shop waiting four seconds before charging
      await startServerWithSchema(
        shopApp(mockServer, {
          automation: 'invoice-067',
          onFailure: 'rollback',
          waitBeforeCharge: true,
        })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)
      await createAuthenticatedAdmin()

      // WHEN: the run reserves 5, the admin corrects the reservation to 7, then the charge fails
      // (the webhook answers once the run ends, so its call is awaited after the correction)
      const posted = request.post('/api/automations/invoice-067/webhook', {
        data: { order: 'ORD-067', total: 300, stockId, quantity: 5 },
      })
      await expect.poll(() => reservedOf(executeQuery, stockId)).toBe(5)
      const corrected = await request.patch(`/api/tables/stock/records/${stockId}`, {
        data: { reserved: 7 },
      })
      expect(corrected.ok()).toBeTruthy()
      await posted
      const run = await endedRun(executeQuery, 'invoice-067')

      // THEN: the admin's 7 stays, the invoice is undone, and the error says what was left
      expect(run.status).toBe('failed')
      expect(await reservedOf(executeQuery, stockId)).toBe(7)
      expect(await invoiceRefs(executeQuery)).toEqual([])
      const said = JSON.stringify(run.error)
      expect(said).toMatch(/1 record write undone/)
      expect(said).toMatch(/1 left as it was/)
      expect(said).toContain(`stock ${stockId}`)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-068: With retry.maxAttempts 2, each failed attempt invoice is undone before the next, so an exhausted run leaves no invoice',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: the shop retrying once, undoing each attempt
      await startServerWithSchema(
        shopApp(mockServer, {
          automation: 'invoice-068',
          onFailure: 'rollback',
          retry: { maxAttempts: 2 },
        })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: both attempts fail at the charge
      await request.post('/api/automations/invoice-068/webhook', {
        data: { order: 'ORD-068', total: 75, stockId, quantity: 4 },
      })
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'invoice-068')).status, {
          timeout: 30_000,
        })
        .toMatch(/^(failed|exhausted)$/)

      // THEN: no invoice is left from either attempt, and nothing is reserved
      expect(await invoiceRefs(executeQuery)).toEqual([])
      expect(await reservedOf(executeQuery, stockId)).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-069: Validate refuses a flow/commit step in an automation without onFailure rollback, naming the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ mockServer }) => {
      // GIVEN: the shop with a commit step, with and without rollback
      const withRollback = shopApp(mockServer, {
        automation: 'invoice-069',
        onFailure: 'rollback',
        commitAfterInvoice: true,
      })
      const withoutRollback = shopApp(mockServer, {
        automation: 'invoice-069',
        commitAfterInvoice: true,
      })
      const goodPath = await createTempConfigFile(JSON.stringify(withRollback), 'json')
      const badPath = await createTempConfigFile(JSON.stringify(withoutRollback), 'json')
      try {
        // WHEN: both are validated
        const good = await captureCliCommand('validate', [goodPath])
        const bad = await captureCliCommand('validate', [badPath])

        // THEN: only the one without rollback is refused, naming the step
        expect(good.exitCode, `${good.stdout}\n${good.stderr}`).toBe(0)
        expect(bad.exitCode).toBe(1)
        const said = `${bad.stdout}\n${bad.stderr}`
        expect(said).toContain('keepInvoice')
        expect(said).toContain('onFailure')
      } finally {
        await cleanupTempConfigFile(goodPath)
        await cleanupTempConfigFile(badPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-RETRY-070: Replaying a rolled-back run runs every step again, so the invoice is created once more',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a failed run whose writes were undone
      await startServerWithSchema(
        shopApp(mockServer, { automation: 'invoice-070', onFailure: 'rollback' })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)
      await request.post('/api/automations/invoice-070/webhook', {
        data: { order: 'ORD-070', total: 90, stockId, quantity: 2 },
      })
      const failed = await endedRun(executeQuery, 'invoice-070')
      expect(await invoiceRefs(executeQuery)).toEqual([])

      // WHEN: the payment service recovers and an admin replays the run
      await mockServer.seedResponse('charge', { charged: true }, 200)
      await createAuthenticatedAdmin()
      const replayed = await request.post(
        `/api/automations/invoice-070/runs/${String(failed.id)}/replay`,
        { data: {} }
      )
      expect(replayed.ok()).toBeTruthy()

      // THEN: the replay ran from the first step: the invoice exists once, the stock is reserved
      await expect.poll(() => invoiceRefs(executeQuery), { timeout: 30_000 }).toEqual(['ORD-070'])
      expect(await reservedOf(executeQuery, stockId)).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-071: Undo reaches a table whose name holds capitals and a space, and a table carrying a count field, so a failed run leaves both as they were',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: a sales desk whose run opens a deal in "Open Deals" and renames a
      // tracked deal (a table counting its activities), then fails at the charge
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'open-deal-071',
          tables: [
            {
              id: 1,
              name: 'Open Deals',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
            },
            {
              id: 2,
              name: 'deals',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'activities',
                  type: 'relationship' as const,
                  relatedTable: 'activities',
                  relationType: 'one-to-many' as const,
                  foreignKey: 'deal',
                },
                {
                  id: 3,
                  name: 'activity_count',
                  type: 'count' as const,
                  relationshipField: 'activities',
                },
              ],
            },
            {
              id: 3,
              name: 'activities',
              fields: [
                { id: 1, name: 'subject', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'deal',
                  type: 'relationship' as const,
                  relatedTable: 'deals',
                  relationType: 'many-to-one' as const,
                },
              ],
            },
          ],
          steps: [
            {
              name: 'openDeal',
              type: 'record' as const,
              operator: 'create' as const,
              props: { table: 'Open Deals', data: { title: '{{trigger.data.title}}' } },
            },
            {
              name: 'renameDeal',
              type: 'record' as const,
              operator: 'update' as const,
              props: {
                table: 'deals',
                id: '{{trigger.data.dealId}}',
                data: { title: '{{trigger.data.title}}' },
              },
            },
          ],
        })
      )
      const seeded = await executeQuery(
        `INSERT INTO deals_base (title) VALUES ('Harbour refit') RETURNING id`
      )
      const dealId = String(seeded.rows[0]?.id)
      await declineCharges(mockServer)

      // WHEN: the run opens and renames, then fails
      await request.post('/api/automations/open-deal-071/webhook', {
        data: { title: 'Harbour refit, phase 2', dealId },
      })
      const run = await endedRun(executeQuery, 'open-deal-071')

      // THEN: no open deal is left, the tracked deal has its name back, and both are counted undone
      expect(run.status).toBe('failed')
      const open = await executeQuery('SELECT COUNT(*)::int AS count FROM open_deals')
      expect(open.rows[0]?.count).toBe(0)
      const deal = await executeQuery('SELECT title FROM deals WHERE id = $1', [dealId])
      expect(deal.rows[0]?.title).toBe('Harbour refit')
      expect(JSON.stringify(run.error)).toMatch(/2 record writes undone, 0 left as it was/)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-072: Undo restores a field a stored formula reads, and the formula follows, so the record is as it was',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: the shop whose stock line computes twice its reservation
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'reserve-072',
          tables: [
            {
              id: 2,
              name: 'stock',
              fields: [
                { id: 1, name: 'item', type: 'single-line-text' as const },
                { id: 2, name: 'reserved', type: 'number' as const },
                {
                  id: 3,
                  name: 'reserved_pairs',
                  type: 'formula' as const,
                  formula: 'reserved * 2',
                  resultType: 'number' as const,
                },
              ],
            },
          ],
          steps: [
            {
              name: 'reserveStock',
              type: 'record' as const,
              operator: 'update' as const,
              props: {
                table: 'stock',
                id: '{{trigger.data.stockId}}',
                data: { reserved: '{{trigger.data.quantity}}' },
              },
            },
          ],
        })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      // WHEN: the run reserves 6, then fails at the charge
      await request.post('/api/automations/reserve-072/webhook', {
        data: { stockId, quantity: 6 },
      })
      const run = await endedRun(executeQuery, 'reserve-072')

      // THEN: the reservation and its computed value are back to nothing, and the write counted undone
      const stock = await executeQuery('SELECT reserved, reserved_pairs FROM stock WHERE id = $1', [
        stockId,
      ])
      expect(Number(stock.rows[0]?.reserved)).toBe(0)
      expect(Number(stock.rows[0]?.reserved_pairs)).toBe(0)
      expect(JSON.stringify(run.error)).toMatch(/1 record write undone, 0 left as it was/)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-073: Undo gives a JSON field back the object it held, not a text copy of it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: a catalogue whose run rewrites a listing's specification, then fails
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'respec-073',
          tables: [
            {
              id: 1,
              name: 'listings',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' as const },
                { id: 2, name: 'spec', type: 'json' as const },
              ],
            },
          ],
          steps: [
            {
              name: 'respec',
              type: 'record' as const,
              operator: 'update' as const,
              props: {
                table: 'listings',
                id: '{{trigger.data.listingId}}',
                data: { spec: { size: 'XL', finish: 'raw' } },
              },
            },
          ],
        })
      )
      const seeded = await executeQuery(
        `INSERT INTO listings (title, spec) VALUES ('Oak shelf', '{"size":"L","finish":"oiled"}') RETURNING id`
      )
      const listingId = String(seeded.rows[0]?.id)
      await declineCharges(mockServer)

      // WHEN: the run rewrites the specification, then fails at the charge
      await request.post('/api/automations/respec-073/webhook', { data: { listingId } })
      const run = await endedRun(executeQuery, 'respec-073')

      // THEN: the specification is the object it was, stored as an object
      expect(JSON.stringify(run.error)).toMatch(/1 record write undone/)
      const listing = await executeQuery(
        `SELECT jsonb_typeof(spec::jsonb) AS kind, spec::jsonb AS spec FROM listings WHERE id = $1`,
        [listingId]
      )
      expect(listing.rows[0]?.kind).toBe('object')
      expect(listing.rows[0]?.spec).toEqual({ size: 'L', finish: 'oiled' })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-074: A record the run created that another record now points to is left, so the other record stays, and the run error names it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: a shop whose run creates a customer and waits before charging;
      // orders belong to a customer and go with it
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'onboard-074',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [{ id: 1, name: 'company', type: 'single-line-text' as const }],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'customer',
                  type: 'relationship' as const,
                  relatedTable: 'customers',
                  relationType: 'many-to-one' as const,
                  onDelete: 'cascade' as const,
                },
              ],
            },
          ],
          steps: [
            {
              name: 'createCustomer',
              type: 'record' as const,
              operator: 'create' as const,
              props: { table: 'customers', data: { company: '{{trigger.data.company}}' } },
            },
          ],
          waitBeforeCharge: '4s',
        })
      )
      await declineCharges(mockServer)
      await createAuthenticatedAdmin()

      // WHEN: the run creates the customer, an admin files an order for it, then the charge fails
      const posted = request.post('/api/automations/onboard-074/webhook', {
        data: { company: 'Lumen Studio' },
      })
      let customerId = ''
      await expect
        .poll(async () => {
          const found = await executeQuery(
            `SELECT id FROM customers WHERE company = 'Lumen Studio'`
          )
          customerId = String(found.rows[0]?.id ?? '')
          return customerId
        })
        .not.toBe('')
      const order = await request.post('/api/tables/orders/records', {
        data: { reference: 'PO-5512', customer: Number(customerId) },
      })
      expect(order.ok()).toBe(true)
      await posted
      const run = await endedRun(executeQuery, 'onboard-074')

      // THEN: the customer and the admin's order both remain, and the error names the customer
      const customers = await executeQuery('SELECT company FROM customers')
      expect(customers.rows).toEqual([{ company: 'Lumen Studio' }])
      const orders = await executeQuery('SELECT reference FROM orders')
      expect(orders.rows).toEqual([{ reference: 'PO-5512' }])
      const said = JSON.stringify(run.error)
      expect(said).toMatch(/0 record writes undone, 1 left as it was/)
      expect(said).toContain(`customers ${customerId}`)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-075: Cancelling a waiting run keeps its writes and deletes what it kept to undo them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: the shop whose run invoices, then waits half a minute before charging
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'invoice-075',
          tables: shopApp(mockServer, { automation: 'unused' }).tables,
          steps: [
            {
              name: 'createInvoice',
              type: 'record' as const,
              operator: 'create' as const,
              props: {
                table: 'invoices',
                data: { order_ref: '{{trigger.data.order}}', total: 70 },
              },
            },
          ],
          waitBeforeCharge: '30s',
        })
      )
      await declineCharges(mockServer)
      await createAuthenticatedAdmin()
      const posted = request
        .post('/api/automations/invoice-075/webhook', { data: { order: 'ORD-075' } })
        .catch(() => undefined)
      await expect.poll(() => invoiceRefs(executeQuery)).toEqual(['ORD-075'])
      const waiting = await getLatestRunByName(executeQuery, 'invoice-075')
      const kept = await executeQuery(
        'SELECT COUNT(*)::int AS count FROM system.automation_run_writes WHERE run_id = $1',
        [waiting.id]
      )
      expect(kept.rows[0]?.count).toBe(1)

      // WHEN: an admin cancels the run while it waits
      const cancelled = await request.post(`/api/automations/runs/${String(waiting.id)}/cancel`)
      expect(cancelled.ok()).toBe(true)

      // THEN: the invoice stays, and nothing the run kept to undo it remains
      await expect
        .poll(async () => (await getLatestRunByName(executeQuery, 'invoice-075')).status)
        .toBe('cancelled')
      expect(await invoiceRefs(executeQuery)).toEqual(['ORD-075'])
      const left = await executeQuery(
        'SELECT COUNT(*)::int AS count FROM system.automation_run_writes WHERE run_id = $1',
        [waiting.id]
      )
      expect(left.rows[0]?.count).toBe(0)
      await posted
    }
  )

  test(
    'APP-AUTOMATION-RETRY-076: A record the run deleted that was then emptied from the trash is not brought back, and the run error names it as left',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      // GIVEN: a support desk whose run deletes a ticket, then waits before charging
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'close-076',
          tables: [
            {
              id: 1,
              name: 'tickets',
              fields: [{ id: 1, name: 'subject', type: 'single-line-text' as const }],
            },
          ],
          steps: [
            {
              name: 'dropTicket',
              type: 'record' as const,
              operator: 'delete' as const,
              props: {
                table: 'tickets',
                filter: {
                  conditions: [
                    {
                      field: 'id',
                      operator: 'equals' as const,
                      value: '{{trigger.data.ticketId}}',
                    },
                  ],
                },
              },
            },
          ],
          waitBeforeCharge: '4s',
        })
      )
      const seeded = await executeQuery(
        `INSERT INTO tickets (subject) VALUES ('Printer jams on tray 2') RETURNING id`
      )
      const ticketId = String(seeded.rows[0]?.id)
      await declineCharges(mockServer)

      // WHEN: the run deletes the ticket, the trash is emptied of it, then the charge fails
      const posted = request.post('/api/automations/close-076/webhook', { data: { ticketId } })
      await expect
        .poll(async () => {
          const found = await executeQuery('SELECT deleted_at FROM tickets WHERE id = $1', [
            ticketId,
          ])
          return found.rows[0]?.deleted_at !== null && found.rows[0]?.deleted_at !== undefined
        })
        .toBe(true)
      // The run keeps what its deletion left just after it: a record emptied in between was
      // never one it could name.
      await expect.poll(() => completedEntriesNaming(executeQuery, 'tickets', ticketId)).toBe(1)
      await executeQuery('DELETE FROM tickets WHERE id = $1', [ticketId])
      await posted
      const run = await endedRun(executeQuery, 'close-076')

      // THEN: the ticket stays gone, and the error says it was left
      const tickets = await executeQuery('SELECT id FROM tickets WHERE id = $1', [ticketId])
      expect(tickets.rows).toHaveLength(0)
      const said = JSON.stringify(run.error)
      expect(said).toMatch(/0 record writes undone, 1 left as it was/)
      expect(said).toContain(`tickets ${ticketId}`)
    }
  )

  test(
    'APP-AUTOMATION-RETRY-077: Erasing an account deletes what a still running run kept to undo its writes to her records, and her record never comes back',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mockServer,
    }) => {
      // GIVEN: Mia's note, which a run archives and then waits before charging
      await startServerWithSchema(
        rollbackDesk(mockServer, {
          automation: 'archive-077',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [
                { id: 1, name: 'body', type: 'long-text' as const },
                { id: 2, name: 'created_by', type: 'created-by' as const },
              ],
              permissions: { read: ['member'] as const, create: ['member'] as const },
            },
          ],
          steps: [
            {
              name: 'archiveNote',
              type: 'record' as const,
              operator: 'update' as const,
              props: { table: 'notes', id: '{{trigger.data.noteId}}', data: { body: 'Archived' } },
            },
          ],
          waitBeforeCharge: '10s',
        })
      )
      await declineCharges(mockServer)
      const mia = await createAuthenticatedMember({
        email: 'mia.ops@corner-shop.example',
        password: 'TestPassword123!',
      })
      const created = await request.post('/api/tables/notes/records', {
        data: { body: 'Call the landlord about the leak' },
      })
      expect(created.status()).toBe(201)
      const noteId = String(((await created.json()) as { id: unknown }).id)
      const posted = request
        .post('/api/automations/archive-077/webhook', { data: { noteId } })
        .catch(() => undefined)
      await expect.poll(() => journalEntriesNaming(executeQuery, 'notes', noteId)).toBe(1)

      // WHEN: Mia's account is erased while the run still waits
      await signIn({ email: 'mia.ops@corner-shop.example', password: 'TestPassword123!' })
      await eraseAccount(request, executeQuery, mia.user.id)

      // THEN: nothing the run kept names her note any more
      expect(await journalEntriesNaming(executeQuery, 'notes', noteId)).toBe(0)

      // AND: once the run fails, her note is still gone
      await posted
      await endedRun(executeQuery, 'archive-077')
      const notes = await executeQuery('SELECT id FROM notes WHERE id = $1', [noteId])
      expect(notes.rows).toHaveLength(0)
    }
  )

  // A run can end with its undo still owed: a sweep closes an interrupted run
  // first and undoes its writes after, so a crash between the two leaves a
  // closed run whose journal survives. How the state is made: a real run writes
  // the customer and journals it, then parks on a ten-minute wait (its journal
  // spans the pause); the spec then closes it as the sweep would have, with no
  // wait left to resume, as -RETRY-084 seeds a run no server holds. The next
  // boot of the server on that database is the observation.
  test(
    'APP-AUTOMATION-RETRY-091: a rollback run found ended with its writes not yet undone has them undone by the next boot, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      test.setTimeout(180_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        const sqlite = dialect === 'sqlite'
        const p = (n: number) => (sqlite ? '?' : `$${String(n)}`)
        const runs = sqlite ? 'system_automation_runs' : 'system.automation_runs'
        const writes = sqlite ? 'system_automation_run_writes' : 'system.automation_run_writes'
        const delayed = sqlite
          ? 'system_automation_delayed_steps'
          : 'system.automation_delayed_steps'
        const definitions = sqlite
          ? 'system_automation_definitions'
          : 'system.automation_definitions'
        const company = `Verrerie Lambert (${dialect})`

        // GIVEN: an onboarding desk whose run creates the customer, then waits
        // ten minutes before charging the deposit, undoing what it wrote on failure
        const app = rollbackDesk(mockServer, {
          automation: 'onboard-091',
          tables: [CUSTOMER_TABLES[0]],
          steps: [CREATE_CUSTOMER_STEP],
          waitBeforeCharge: '10m',
        })
        await startServerWithSchema(app, {
          databaseEngine: dialect,
          freshDatabase: true,
          mode: 'spawn',
        })
        await declineCharges(mockServer)
        void request
          .post('/api/automations/onboard-091/webhook', { data: { company }, timeout: 5000 })
          .catch(() => undefined)
        const customers = async () =>
          Number(
            (
              await executeQuery(
                `SELECT COUNT(*) AS count FROM customers WHERE company = ${p(1)}`,
                [company]
              )
            ).rows[0]?.count
          )
        await expect
          .poll(customers, { message: `[${dialect}] the customer was never created` })
          .toBe(1)
        const runId = async () =>
          (
            await executeQuery(
              `SELECT r.id FROM ${runs} r JOIN ${definitions} d ON d.id = r.automation_id
                WHERE d.name = ${p(1)} AND r.status = ${p(2)}`,
              ['onboard-091', 'waiting-delay']
            )
          ).rows[0]?.id as string | undefined
        await expect
          .poll(runId, { message: `[${dialect}] the run never parked on its wait` })
          .toBeTruthy()
        const parked = (await runId()) as string
        const journalled = async () =>
          Number(
            (
              await executeQuery(`SELECT COUNT(*) AS count FROM ${writes} WHERE run_id = ${p(1)}`, [
                parked,
              ])
            ).rows[0]?.count
          )
        expect(await journalled(), `[${dialect}] the run kept nothing to undo`).toBe(1)

        // AND: the run was closed as interrupted, and the server stopped
        // before undoing its writes: it ended, its journal still there
        await executeQuery(
          `UPDATE ${runs} SET status = 'failed', error = ${p(1)}, completed_at = ${p(2)},
                  resume_at = NULL, resume_cursor = NULL WHERE id = ${p(3)}`,
          [
            'Interrupted: the server stopped during this run',
            sqlite ? Date.now() : new Date().toISOString(),
            parked,
          ]
        )
        await executeQuery(`DELETE FROM ${delayed} WHERE run_id = ${p(1)}`, [parked])

        // WHEN: the server starts again on that database
        await startServerWithSchema(app, { databaseEngine: dialect, mode: 'spawn' })

        // THEN: the customer the run created is gone, and nothing is left to undo
        await expect
          .poll(customers, {
            timeout: 20_000,
            message: `[${dialect}] the ended run's customer is still there after the next boot`,
          })
          .toBe(0)
        expect(await journalled()).toBe(0)
        // AND: the run stays as it was closed
        const closed = await executeQuery(`SELECT status FROM ${runs} WHERE id = ${p(1)}`, [parked])
        expect(closed.rows[0]?.status).toBe('failed')
      }
    }
  )

  // A run that replaces a record's file lets the old one go. Undone, the record
  // names the old one again, so it must still be there; kept, it goes with the
  // run's end, as a replaced file does.
  test(
    'APP-AUTOMATION-RETRY-104: a rollback run that replaces a record’s file keeps the one it replaced until it ends: a failed run gives the record back a file that still downloads, even when another record let it go meanwhile, and a run that succeeds removes it, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)
      const weather = await openHeldService()
      try {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          // GIVEN: an attendee desk whose automation prints a new badge over the old one, asks a
          // service outside, then updates the record it was given last
          await startServerWithSchema(badgeDeskApp(weather.url), {
            databaseEngine: dialect,
            freshDatabase: true,
            mode: 'spawn',
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
          })
          await createAuthenticatedAdmin({ email: 'desk@summit.example' })
          const attendees = '/api/tables/attendees/records'
          const store = async (name: string) => {
            const uploaded = await request.post('/api/buckets/badges/files', {
              multipart: {
                file: {
                  name,
                  mimeType: 'application/pdf',
                  buffer: Buffer.from(`%PDF-1.7 ${name}`),
                },
              },
            })
            expect(uploaded.status(), await uploaded.text()).toBe(201)
            return ((await uploaded.json()) as { readonly key: string }).key
          }
          const attendee = async (name: string, badge: string) => {
            const filed = await request.post(attendees, { data: { fields: { name, badge } } })
            expect(filed.status(), await filed.text()).toBe(201)
            return ((await filed.json()) as { readonly id: string }).id
          }
          /** Run the automation on `id`; `meanwhile` happens once the new badge is on the record. */
          const reprint = async (id: string, last: string, meanwhile: () => Promise<void>) => {
            weather.hold()
            const run = request.post('/api/automations/reprint-badge/webhook', {
              data: { id, last },
            })
            await weather.arrived()
            await meanwhile()
            weather.release()
            await run
          }

          // WHEN: a run that will fail replaces Alice's badge, and while it is under way the desk
          // clears the same badge from Paul's record
          const shared = await store('shared.pdf')
          const alice = await attendee('Alice', shared)
          const paul = await attendee('Paul', shared)
          const during: string[] = []
          await reprint(alice, '999999', async () => {
            during.push(await badgeOf(executeQuery, alice))
            const cleared = await request.patch(`${attendees}/${paul}`, {
              data: { fields: { badge: null } },
            })
            expect(cleared.status()).toBe(200)
          })

          // WHEN: another run that will fail replaces Lea's badge, which she alone names
          const own = await store('own.pdf')
          const lea = await attendee('Lea', own)
          await reprint(lea, '999999', async () => {
            during.push(await badgeOf(executeQuery, lea))
          })

          // WHEN: a run that succeeds replaces Noah's badge
          const old = await store('old.pdf')
          const noah = await attendee('Noah', old)
          await reprint(noah, noah, async () => {
            during.push(await badgeOf(executeQuery, noah))
          })

          // THEN (control): each run had put its new badge on the record when it was stopped
          expect(
            during.map((badge) => badge.includes('badge.png')),
            `[${dialect}] the runs replaced nothing`
          ).toEqual([true, true, true])

          // THEN: the two failed runs gave the badges back, and both still download
          expect(await badgeOf(executeQuery, alice), `[${dialect}] Alice's badge`).toContain(shared)
          expect(await badgeOf(executeQuery, lea), `[${dialect}] Lea's badge`).toContain(own)
          expect(
            { shared: await downloads(request, shared), own: await downloads(request, own) },
            `[${dialect}] the badges given back`
          ).toEqual({ shared: 200, own: 200 })

          // THEN: the run that succeeded removed the badge it replaced
          expect(await badgeOf(executeQuery, noah), `[${dialect}] Noah's badge`).toContain(
            'badge.png'
          )
          await expect
            .poll(() => downloads(request, old), {
              message: `[${dialect}] the replaced badge stays`,
            })
            .toBe(404)
        }
      } finally {
        await weather.close()
      }
    }
  )

  // A run can write a record twice: create it then delete it, or update it then
  // delete it. Undone newest first, the deletion is undone before the earlier
  // write, and that earlier write must still find the record as the run left
  // it: a deletion moves the record's stamp, and taking it out of the trash must
  // not leave the earlier write judging the record "written by someone since".
  test(
    'APP-AUTOMATION-RETRY-092: a failed rollback run that deleted a record it had created or updated earlier in the same run leaves no trace of the record it created and gives back the record it updated as it was before the run, on PostgreSQL and SQLite',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      test.setTimeout(180_000)
      for (const dialect of ['postgres', 'sqlite'] as const) {
        const sqlite = dialect === 'sqlite'
        const p = (n: number) => (sqlite ? '?' : `$${String(n)}`)
        const runs = sqlite ? 'system_automation_runs' : 'system.automation_runs'
        const definitions = sqlite
          ? 'system_automation_definitions'
          : 'system.automation_definitions'

        // GIVEN: a support desk whose run opens a duplicate ticket and withdraws
        // it, escalates an existing ticket and then closes it, then charges the
        // support plan, undoing what it wrote on failure
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'triage-092',
            tables: [TICKETS],
            steps: [
              {
                name: 'openDuplicate',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'tickets', data: { subject: '{{trigger.data.duplicate}}' } },
              },
              {
                name: 'withdrawDuplicate',
                type: 'record' as const,
                operator: 'delete' as const,
                props: {
                  table: 'tickets',
                  filter: {
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals' as const,
                        value: '{{steps.openDuplicate.id}}',
                      },
                    ],
                  },
                },
              },
              {
                name: 'escalate',
                type: 'record' as const,
                operator: 'update' as const,
                props: {
                  table: 'tickets',
                  id: '{{trigger.data.ticketId}}',
                  data: { subject: 'Escalated: printer jams on every tray' },
                },
              },
              DROP_TICKET_STEP,
            ],
          }),
          { databaseEngine: dialect, freshDatabase: true, mode: 'spawn' }
        )
        await declineCharges(mockServer)
        const seeded = await executeQuery(
          `INSERT INTO tickets (subject) VALUES (${p(1)}) RETURNING id`,
          ['Printer jams on tray 2']
        )
        const ticketId = String(seeded.rows[0]?.id)
        const duplicate = `Printer jams on tray 2, again (${dialect})`

        // WHEN: the run writes all four, then the charge fails
        await request.post('/api/automations/triage-092/webhook', {
          data: { ticketId, duplicate },
        })
        const ended = async () =>
          (
            await executeQuery(
              `SELECT r.status, r.error FROM ${runs} r JOIN ${definitions} d ON d.id = r.automation_id
                WHERE d.name = ${p(1)}`,
              ['triage-092']
            )
          ).rows[0] as { status: string; error: unknown } | undefined
        await expect
          .poll(async () => (await ended())?.status, {
            timeout: 30_000,
            message: `[${dialect}] the run never ended`,
          })
          .toMatch(/^(failed|completed)$/)
        const run = (await ended()) as { status: string; error: unknown }
        expect(run.status, `[${dialect}] the run's end`).toBe('failed')

        // THEN: the ticket the run opened and withdrew leaves no trace, live or in the trash
        const opened = await executeQuery(
          `SELECT id, deleted_at FROM tickets WHERE subject = ${p(1)}`,
          [duplicate]
        )
        expect
          .soft(opened.rows, `[${dialect}] the ticket the run created and deleted is still there`)
          .toEqual([])
        // AND: the ticket it escalated and closed is back as it was before the run
        const escalated = await executeQuery(
          `SELECT subject, deleted_at FROM tickets WHERE id = ${p(1)}`,
          [ticketId]
        )
        expect
          .soft(
            escalated.rows[0],
            `[${dialect}] the ticket the run updated and deleted is not as it was before the run`
          )
          .toMatchObject({ subject: 'Printer jams on tray 2', deleted_at: null })
        // AND: the run's error counts its four writes undone and none left as it was
        expect
          .soft(JSON.stringify(run.error), `[${dialect}] the run's error`)
          .toMatch(/4 record writes undone, 0 left as it was/)
      }
    }
  )

  test(
    'APP-AUTOMATION-RETRY-105: runs that fail while others write have each of their writes undone, one whose undo the database stopped in favour of another write included, and nobody else’s write is touched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, mockServer }) => {
      test.setTimeout(120_000)
      // GIVEN: a desk on each database, whose runs create a customer and then fail
      // WHEN: six of them fail while a colleague adds customers of his own
      // THEN: every run's customer is gone, and all of his are kept
      await expectUndoneWhileOthersWrite({
        request,
        startServerWithSchema,
        executeQuery,
        mockServer,
      })
    }
  )

  test(
    'APP-AUTOMATION-RETRY-REGRESSION-11: a failed order leaves the tables as they were, up to what it committed',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      executeQuery,
      mockServer,
    }) => {
      test.setTimeout(180_000)
      await startServerWithSchema(
        shopApp(mockServer, { automation: 'invoice-reg', onFailure: 'rollback' })
      )
      const stockId = await seedStock(executeQuery)
      await declineCharges(mockServer)

      await test.step('APP-AUTOMATION-RETRY-063: a failed run undoes its invoice and reservation', async () => {
        await request.post('/api/automations/invoice-reg/webhook', {
          data: { order: 'ORD-R1', total: 50, stockId, quantity: 3 },
        })
        const run = await endedRun(executeQuery, 'invoice-reg')
        expect(run.status).toBe('failed')
        expect(await invoiceRefs(executeQuery)).toEqual([])
        expect(await reservedOf(executeQuery, stockId)).toBe(0)
      })

      await test.step('APP-AUTOMATION-RETRY-066: the undo started no delete listener', async () => {
        expect(await countRunsByName(executeQuery, 'invoice-reg-on-invoice-deleted')).toBe(0)
      })

      await test.step('APP-AUTOMATION-RETRY-070: replaying the rolled-back run runs every step again', async () => {
        const failed = await getLatestRunByName(executeQuery, 'invoice-reg')
        await mockServer.seedResponse('charge', { charged: true }, 200)
        await createAuthenticatedAdmin()
        const replayed = await request.post(
          `/api/automations/invoice-reg/runs/${String(failed.id)}/replay`,
          { data: {} }
        )
        expect(replayed.ok()).toBeTruthy()
        await expect.poll(() => invoiceRefs(executeQuery), { timeout: 30_000 }).toEqual(['ORD-R1'])
        expect(await reservedOf(executeQuery, stockId)).toBe(3)
      })

      await test.step('APP-AUTOMATION-RETRY-064: without onFailure a failed run keeps its writes', async () => {
        await startServerWithSchema(shopApp(mockServer, { automation: 'invoice-reg-keep' }), {
          freshDatabase: true,
        })
        const keptStock = await seedStock(executeQuery)
        await declineCharges(mockServer)
        await request.post('/api/automations/invoice-reg-keep/webhook', {
          data: { order: 'ORD-R0', total: 15, stockId: keptStock, quantity: 2 },
        })
        await endedRun(executeQuery, 'invoice-reg-keep')
        expect(await invoiceRefs(executeQuery)).toEqual(['ORD-R0'])
      })

      await test.step('APP-AUTOMATION-RETRY-065: a commit keeps the invoice', async () => {
        await startServerWithSchema(
          shopApp(mockServer, {
            automation: 'invoice-reg-commit',
            onFailure: 'rollback',
            commitAfterInvoice: true,
          }),
          { freshDatabase: true }
        )
        const freshStock = await seedStock(executeQuery)
        await declineCharges(mockServer)
        await request.post('/api/automations/invoice-reg-commit/webhook', {
          data: { order: 'ORD-R2', total: 20, stockId: freshStock, quantity: 1 },
        })
        await endedRun(executeQuery, 'invoice-reg-commit')
        expect(await invoiceRefs(executeQuery)).toEqual(['ORD-R2'])
        expect(await reservedOf(executeQuery, freshStock)).toBe(0)
      })

      await test.step('APP-AUTOMATION-RETRY-067: a field an admin changed while the run waited keeps its value', async () => {
        await startServerWithSchema(
          shopApp(mockServer, {
            automation: 'invoice-reg-wait',
            onFailure: 'rollback',
            waitBeforeCharge: true,
          }),
          { freshDatabase: true }
        )
        const waitedStock = await seedStock(executeQuery)
        await declineCharges(mockServer)
        await createAuthenticatedAdmin()
        const posted = request.post('/api/automations/invoice-reg-wait/webhook', {
          data: { order: 'ORD-R3', total: 30, stockId: waitedStock, quantity: 5 },
        })
        await expect.poll(() => reservedOf(executeQuery, waitedStock)).toBe(5)
        const corrected = await request.patch(`/api/tables/stock/records/${waitedStock}`, {
          data: { reserved: 7 },
        })
        expect(corrected.ok()).toBeTruthy()
        await posted
        const run = await endedRun(executeQuery, 'invoice-reg-wait')
        expect(await reservedOf(executeQuery, waitedStock)).toBe(7)
        expect(await invoiceRefs(executeQuery)).toEqual([])
        expect(JSON.stringify(run.error)).toContain(`stock ${waitedStock}`)
      })

      await test.step('APP-AUTOMATION-RETRY-068: each failed attempt is undone, so an exhausted run leaves no invoice', async () => {
        await startServerWithSchema(
          shopApp(mockServer, {
            automation: 'invoice-reg-retry',
            onFailure: 'rollback',
            retry: { maxAttempts: 2 },
          }),
          { freshDatabase: true }
        )
        const retriedStock = await seedStock(executeQuery)
        await declineCharges(mockServer)
        await request.post('/api/automations/invoice-reg-retry/webhook', {
          data: { order: 'ORD-R4', total: 40, stockId: retriedStock, quantity: 4 },
        })
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'invoice-reg-retry')).status, {
            timeout: 30_000,
          })
          .toMatch(/^(failed|exhausted)$/)
        expect(await invoiceRefs(executeQuery)).toEqual([])
        expect(await reservedOf(executeQuery, retriedStock)).toBe(0)
      })

      await test.step('APP-AUTOMATION-RETRY-071: undo reaches a spaced table name and a counted table', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'open-deal-reg',
            tables: SALES_TABLES,
            steps: [
              {
                name: 'openDeal',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'Open Deals', data: { title: '{{trigger.data.title}}' } },
              },
              {
                name: 'renameDeal',
                type: 'record' as const,
                operator: 'update' as const,
                props: {
                  table: 'deals',
                  id: '{{trigger.data.dealId}}',
                  data: { title: '{{trigger.data.title}}' },
                },
              },
            ],
          }),
          { freshDatabase: true }
        )
        const seeded = await executeQuery(
          `INSERT INTO deals_base (title) VALUES ('Harbour refit') RETURNING id`
        )
        const dealId = String(seeded.rows[0]?.id)
        await declineCharges(mockServer)
        await request.post('/api/automations/open-deal-reg/webhook', {
          data: { title: 'Harbour refit, phase 2', dealId },
        })
        const run = await endedRun(executeQuery, 'open-deal-reg')
        const open = await executeQuery('SELECT COUNT(*)::int AS count FROM open_deals')
        expect(open.rows[0]?.count).toBe(0)
        const deal = await executeQuery('SELECT title FROM deals WHERE id = $1', [dealId])
        expect(deal.rows[0]?.title).toBe('Harbour refit')
        expect(JSON.stringify(run.error)).toMatch(/2 record writes undone, 0 left as it was/)
      })

      await test.step('APP-AUTOMATION-RETRY-072: the stored formula follows the restored field', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'reserve-reg',
            tables: [PAIRED_STOCK],
            steps: [RESERVE_STEP],
          }),
          { freshDatabase: true }
        )
        const pairedStock = await seedStock(executeQuery)
        await declineCharges(mockServer)
        await request.post('/api/automations/reserve-reg/webhook', {
          data: { stockId: pairedStock, quantity: 6 },
        })
        const run = await endedRun(executeQuery, 'reserve-reg')
        const stock = await executeQuery(
          'SELECT reserved, reserved_pairs FROM stock WHERE id = $1',
          [pairedStock]
        )
        expect(Number(stock.rows[0]?.reserved)).toBe(0)
        expect(Number(stock.rows[0]?.reserved_pairs)).toBe(0)
        expect(JSON.stringify(run.error)).toMatch(/1 record write undone, 0 left as it was/)
      })

      await test.step('APP-AUTOMATION-RETRY-073: a JSON field gets its object back', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'respec-reg',
            tables: [LISTINGS],
            steps: [RESPEC_STEP],
          }),
          { freshDatabase: true }
        )
        const seeded = await executeQuery(
          `INSERT INTO listings (title, spec) VALUES ('Oak shelf', '{"size":"L","finish":"oiled"}') RETURNING id`
        )
        const listingId = String(seeded.rows[0]?.id)
        await declineCharges(mockServer)
        await request.post('/api/automations/respec-reg/webhook', { data: { listingId } })
        await endedRun(executeQuery, 'respec-reg')
        const listing = await executeQuery(
          `SELECT jsonb_typeof(spec::jsonb) AS kind, spec::jsonb AS spec FROM listings WHERE id = $1`,
          [listingId]
        )
        expect(listing.rows[0]?.kind).toBe('object')
        expect(listing.rows[0]?.spec).toEqual({ size: 'L', finish: 'oiled' })
      })

      await test.step('APP-AUTOMATION-RETRY-074: a created record another record points to is left', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'onboard-reg',
            tables: CUSTOMER_TABLES,
            steps: [CREATE_CUSTOMER_STEP],
            waitBeforeCharge: '4s',
          }),
          { freshDatabase: true }
        )
        await declineCharges(mockServer)
        await createAuthenticatedAdmin()
        const posted = request.post('/api/automations/onboard-reg/webhook', {
          data: { company: 'Lumen Studio' },
        })
        const customerId = await customerIdOf(executeQuery, 'Lumen Studio')
        const order = await request.post('/api/tables/orders/records', {
          data: { reference: 'PO-5512', customer: Number(customerId) },
        })
        expect(order.ok()).toBe(true)
        await posted
        const run = await endedRun(executeQuery, 'onboard-reg')
        const orders = await executeQuery('SELECT reference FROM orders')
        expect(orders.rows).toEqual([{ reference: 'PO-5512' }])
        expect(JSON.stringify(run.error)).toContain(`customers ${customerId}`)
      })

      await test.step('APP-AUTOMATION-RETRY-075: a cancelled run keeps its writes and nothing to undo them', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'invoice-cancel-reg',
            tables: shopApp(mockServer, { automation: 'unused' }).tables,
            steps: [
              {
                name: 'createInvoice',
                type: 'record' as const,
                operator: 'create' as const,
                props: {
                  table: 'invoices',
                  data: { order_ref: '{{trigger.data.order}}', total: 70 },
                },
              },
            ],
            waitBeforeCharge: '30s',
          }),
          { freshDatabase: true }
        )
        await declineCharges(mockServer)
        await createAuthenticatedAdmin()
        const posted = request
          .post('/api/automations/invoice-cancel-reg/webhook', { data: { order: 'ORD-RC' } })
          .catch(() => undefined)
        await expect.poll(() => invoiceRefs(executeQuery)).toEqual(['ORD-RC'])
        const waiting = await getLatestRunByName(executeQuery, 'invoice-cancel-reg')
        const cancelled = await request.post(`/api/automations/runs/${String(waiting.id)}/cancel`)
        expect(cancelled.ok()).toBe(true)
        await expect
          .poll(async () => (await getLatestRunByName(executeQuery, 'invoice-cancel-reg')).status)
          .toBe('cancelled')
        expect(await invoiceRefs(executeQuery)).toEqual(['ORD-RC'])
        const left = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.automation_run_writes WHERE run_id = $1',
          [waiting.id]
        )
        expect(left.rows[0]?.count).toBe(0)
        await posted
      })

      await test.step('APP-AUTOMATION-RETRY-076: a record purged from the trash is not brought back', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'close-reg',
            tables: [TICKETS],
            steps: [DROP_TICKET_STEP],
            waitBeforeCharge: '4s',
          }),
          { freshDatabase: true }
        )
        const seeded = await executeQuery(
          `INSERT INTO tickets (subject) VALUES ('Printer jams on tray 2') RETURNING id`
        )
        const ticketId = String(seeded.rows[0]?.id)
        await declineCharges(mockServer)
        const posted = request.post('/api/automations/close-reg/webhook', { data: { ticketId } })
        await expect.poll(() => isTrashed(executeQuery, ticketId)).toBe(true)
        // The run keeps what its deletion left just after it: a record emptied in between was
        // never one it could name.
        await expect.poll(() => completedEntriesNaming(executeQuery, 'tickets', ticketId)).toBe(1)
        await executeQuery('DELETE FROM tickets WHERE id = $1', [ticketId])
        await posted
        const run = await endedRun(executeQuery, 'close-reg')
        const tickets = await executeQuery('SELECT id FROM tickets WHERE id = $1', [ticketId])
        expect(tickets.rows).toHaveLength(0)
        expect(JSON.stringify(run.error)).toContain(`tickets ${ticketId}`)
      })

      await test.step('APP-AUTOMATION-RETRY-077: an erasure deletes what a running run kept of her record', async () => {
        await startServerWithSchema(
          rollbackDesk(mockServer, {
            automation: 'archive-reg',
            tables: [NOTES],
            steps: [ARCHIVE_NOTE_STEP],
            waitBeforeCharge: '10s',
          }),
          { freshDatabase: true }
        )
        await declineCharges(mockServer)
        const mia = await createAuthenticatedMember({
          email: 'mia.ops@corner-shop.example',
          password: 'TestPassword123!',
        })
        const created = await request.post('/api/tables/notes/records', {
          data: { body: 'Call the landlord about the leak' },
        })
        expect(created.status()).toBe(201)
        const noteId = String(((await created.json()) as { id: unknown }).id)
        const posted = request
          .post('/api/automations/archive-reg/webhook', { data: { noteId } })
          .catch(() => undefined)
        await expect.poll(() => journalEntriesNaming(executeQuery, 'notes', noteId)).toBe(1)
        await signIn({ email: 'mia.ops@corner-shop.example', password: 'TestPassword123!' })
        await eraseAccount(request, executeQuery, mia.user.id)
        expect(await journalEntriesNaming(executeQuery, 'notes', noteId)).toBe(0)
        await posted
        await endedRun(executeQuery, 'archive-reg')
        const notes = await executeQuery('SELECT id FROM notes WHERE id = $1', [noteId])
        expect(notes.rows).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-RETRY-091: a run ended with its undo owed is undone by the next boot', async () => {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          const sqlite = dialect === 'sqlite'
          const p = (n: number) => (sqlite ? '?' : `$${String(n)}`)
          const sys = (table: string) => (sqlite ? `system_${table}` : `system.${table}`)
          const company = `Verrerie Lambert (reg, ${dialect})`
          const app = rollbackDesk(mockServer, {
            automation: 'onboard-reg-091',
            tables: [CUSTOMER_TABLES[0]],
            steps: [CREATE_CUSTOMER_STEP],
            waitBeforeCharge: '10m',
          })
          await startServerWithSchema(app, {
            databaseEngine: dialect,
            freshDatabase: true,
            mode: 'spawn',
          })
          await declineCharges(mockServer)
          void request
            .post('/api/automations/onboard-reg-091/webhook', { data: { company }, timeout: 5000 })
            .catch(() => undefined)
          const customers = async () =>
            Number(
              (
                await executeQuery(
                  `SELECT COUNT(*) AS count FROM customers WHERE company = ${p(1)}`,
                  [company]
                )
              ).rows[0]?.count
            )
          await expect.poll(customers).toBe(1)
          const parkedId = async () =>
            (
              await executeQuery(
                `SELECT r.id FROM ${sys('automation_runs')} r
                   JOIN ${sys('automation_definitions')} d ON d.id = r.automation_id
                  WHERE d.name = ${p(1)} AND r.status = ${p(2)}`,
                ['onboard-reg-091', 'waiting-delay']
              )
            ).rows[0]?.id as string | undefined
          await expect.poll(parkedId).toBeTruthy()
          const parked = (await parkedId()) as string
          const journalled = async () =>
            Number(
              (
                await executeQuery(
                  `SELECT COUNT(*) AS count FROM ${sys('automation_run_writes')} WHERE run_id = ${p(1)}`,
                  [parked]
                )
              ).rows[0]?.count
            )
          expect(await journalled()).toBe(1)
          await executeQuery(
            `UPDATE ${sys('automation_runs')} SET status = 'failed', error = ${p(1)}, completed_at = ${p(2)},
                    resume_at = NULL, resume_cursor = NULL WHERE id = ${p(3)}`,
            [
              'Interrupted: the server stopped during this run',
              sqlite ? Date.now() : new Date().toISOString(),
              parked,
            ]
          )
          await executeQuery(
            `DELETE FROM ${sys('automation_delayed_steps')} WHERE run_id = ${p(1)}`,
            [parked]
          )
          await startServerWithSchema(app, { databaseEngine: dialect, mode: 'spawn' })
          await expect.poll(customers, { timeout: 20_000 }).toBe(0)
          expect(await journalled()).toBe(0)
          const closed = await executeQuery(
            `SELECT status FROM ${sys('automation_runs')} WHERE id = ${p(1)}`,
            [parked]
          )
          expect(closed.rows[0]?.status).toBe('failed')
        }
      })

      await test.step('APP-AUTOMATION-RETRY-092: a record the run wrote twice is given back as it was before the run', async () => {
        for (const dialect of ['postgres', 'sqlite'] as const) {
          const sqlite = dialect === 'sqlite'
          const p = (n: number) => (sqlite ? '?' : `$${String(n)}`)
          const sys = (table: string) => (sqlite ? `system_${table}` : `system.${table}`)
          await startServerWithSchema(
            rollbackDesk(mockServer, {
              automation: 'triage-reg-092',
              tables: [TICKETS],
              steps: [
                {
                  name: 'openDuplicate',
                  type: 'record' as const,
                  operator: 'create' as const,
                  props: { table: 'tickets', data: { subject: '{{trigger.data.duplicate}}' } },
                },
                {
                  name: 'withdrawDuplicate',
                  type: 'record' as const,
                  operator: 'delete' as const,
                  props: {
                    table: 'tickets',
                    filter: {
                      conditions: [
                        {
                          field: 'id',
                          operator: 'equals' as const,
                          value: '{{steps.openDuplicate.id}}',
                        },
                      ],
                    },
                  },
                },
                {
                  name: 'escalate',
                  type: 'record' as const,
                  operator: 'update' as const,
                  props: {
                    table: 'tickets',
                    id: '{{trigger.data.ticketId}}',
                    data: { subject: 'Escalated: scanner skips every other page' },
                  },
                },
                DROP_TICKET_STEP,
              ],
            }),
            { databaseEngine: dialect, freshDatabase: true, mode: 'spawn' }
          )
          await declineCharges(mockServer)
          const seeded = await executeQuery(
            `INSERT INTO tickets (subject) VALUES (${p(1)}) RETURNING id`,
            ['Scanner skips pages']
          )
          const ticketId = String(seeded.rows[0]?.id)
          const duplicate = `Scanner skips pages, again (reg, ${dialect})`
          await request.post('/api/automations/triage-reg-092/webhook', {
            data: { ticketId, duplicate },
          })
          const ended = async () =>
            (
              await executeQuery(
                `SELECT r.status, r.error FROM ${sys('automation_runs')} r
                   JOIN ${sys('automation_definitions')} d ON d.id = r.automation_id
                  WHERE d.name = ${p(1)}`,
                ['triage-reg-092']
              )
            ).rows[0] as { status: string; error: unknown } | undefined
          await expect
            .poll(async () => (await ended())?.status, { timeout: 30_000 })
            .toMatch(/^(failed|completed)$/)
          const run = (await ended()) as { status: string; error: unknown }
          expect(run.status).toBe('failed')
          const opened = await executeQuery(`SELECT id FROM tickets WHERE subject = ${p(1)}`, [
            duplicate,
          ])
          expect(opened.rows).toEqual([])
          const escalated = await executeQuery(
            `SELECT subject, deleted_at FROM tickets WHERE id = ${p(1)}`,
            [ticketId]
          )
          expect(escalated.rows[0]).toMatchObject({
            subject: 'Scanner skips pages',
            deleted_at: null,
          })
          expect(JSON.stringify(run.error)).toMatch(/4 record writes undone, 0 left as it was/)
        }
      })

      await test.step('APP-AUTOMATION-RETRY-104: a replaced file stays until the run ends, then goes with a run that succeeds', async () => {
        const weather = await openHeldService()
        try {
          for (const dialect of ['postgres', 'sqlite'] as const) {
            await startServerWithSchema(badgeDeskApp(weather.url), {
              databaseEngine: dialect,
              freshDatabase: true,
              mode: 'spawn',
              env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
            })
            await createAuthenticatedAdmin({ email: 'desk@summit.example' })
            const attendees = '/api/tables/attendees/records'
            const store = async (name: string) => {
              const buffer = Buffer.from(`%PDF-1.7 ${name}`)
              const uploaded = await request.post('/api/buckets/badges/files', {
                multipart: { file: { name, mimeType: 'application/pdf', buffer } },
              })
              expect(uploaded.status(), await uploaded.text()).toBe(201)
              return ((await uploaded.json()) as { readonly key: string }).key
            }
            const attendee = async (name: string, badge: string) => {
              const filed = await request.post(attendees, { data: { fields: { name, badge } } })
              expect(filed.status(), await filed.text()).toBe(201)
              return ((await filed.json()) as { readonly id: string }).id
            }
            const during: string[] = []
            /** Run the automation on `id`; `meanwhile` happens once its new badge is on the record. */
            const reprint = async (id: string, last: string, meanwhile?: () => Promise<void>) => {
              weather.hold()
              const run = request.post('/api/automations/reprint-badge/webhook', {
                data: { id, last },
              })
              await weather.arrived()
              during.push(await badgeOf(executeQuery, id))
              await meanwhile?.()
              weather.release()
              await run
            }

            // A run that fails, while the desk clears the same badge from another record
            const shared = await store('shared.pdf')
            const alice = await attendee('Alice', shared)
            const paul = await attendee('Paul', shared)
            await reprint(alice, '999999', async () => {
              const cleared = await request.patch(`${attendees}/${paul}`, {
                data: { fields: { badge: null } },
              })
              expect(cleared.status()).toBe(200)
            })
            // A run that succeeds
            const old = await store('old.pdf')
            const noah = await attendee('Noah', old)
            await reprint(noah, noah)

            expect(during).toEqual([
              expect.stringContaining('badge.png'),
              expect.stringContaining('badge.png'),
            ])
            expect(await badgeOf(executeQuery, alice)).toContain(shared)
            expect(await downloads(request, shared)).toBe(200)
            expect(await badgeOf(executeQuery, noah)).toContain('badge.png')
            await expect
              .poll(() => downloads(request, old), { message: `[${dialect}] the old badge stays` })
              .toBe(404)
          }
        } finally {
          await weather.close()
        }
      })

      await test.step('APP-AUTOMATION-RETRY-069: validate refuses a commit step without onFailure rollback', async () => {
        const badPath = await createTempConfigFile(
          JSON.stringify(
            shopApp(mockServer, { automation: 'invoice-reg-bad', commitAfterInvoice: true })
          ),
          'json'
        )
        try {
          const bad = await captureCliCommand('validate', [badPath])
          expect(bad.exitCode).toBe(1)
          expect(`${bad.stdout}\n${bad.stderr}`).toContain('keepInvoice')
        } finally {
          await cleanupTempConfigFile(badPath)
        }
      })

      await test.step('APP-AUTOMATION-RETRY-105: runs that fail while others write have each of their writes undone, one whose undo the database stopped in favour of another write included, and nobody else’s write is touched', async () => {
        await expectUndoneWhileOthersWrite({
          request,
          startServerWithSchema,
          executeQuery,
          mockServer,
        })
      })
    }
  )
})
