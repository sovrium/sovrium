/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a subscription that hears every committed change of the rows it
 * may read, whichever door wrote them (US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010,
 * DEC-243).
 *
 * The single-record routes, the AI write-back, a batch, an upsert, a restore from the trash, a form
 * submission, an automation step and a cascade all announce their changes, so a live grid never
 * drifts from the table. The contract: every write announces one `change` event per row, of the
 * same shape as the single-record routes' and judged per subscriber exactly as they are (row-level
 * read rule, filter, readable columns); and a write that changes more rows of a table than
 * `maxChangeEventsPerWrite` (100) announces a single `resync` instead, so a thousand-row import is
 * one frame per subscriber.
 *
 * Each spec opens the stream as a member in the page, then signs the page in as
 * the admin who writes; the open stream keeps the member's identity.
 */

/** Open an SSE subscription in the page and record every byte it carries. */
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
}

const sseEvents = (page: Page) =>
  page.evaluate(() => (window as unknown as { sseEvents: string }).sseEvents)

interface WireMessage {
  readonly type: string
  readonly event?: 'insert' | 'update' | 'delete'
  readonly recordId?: string
  readonly table?: string
  readonly reason?: string
  readonly record?: { readonly id: string; readonly fields: Record<string, unknown> }
}

/** Every `data:` frame the stream has carried so far, parsed. */
const sseMessages = async (page: Page): Promise<readonly WireMessage[]> =>
  (await sseEvents(page))
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length).trim()) as WireMessage)

/** The `change` frames of one kind, as `recordId → fields` pairs sorted by id. */
const changesOf = async (page: Page, kind: 'insert' | 'update' | 'delete') =>
  (await sseMessages(page))
    .filter((message) => message.type === 'change' && message.event === kind)
    .map((message) => ({ recordId: message.recordId, fields: message.record?.fields }))
    .sort((a, b) => String(a.recordId).localeCompare(String(b.recordId), 'en', { numeric: true }))

const ADMIN = { email: 'dispatch.lead@freight.example', password: 'Admin123!' }
const MEMBER = { email: 'mila@freight.example', password: 'Pass123!', name: 'Mila Tracker' }

const shipmentsTable = {
  id: 1,
  name: 'shipments',
  fields: [
    { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'status', type: 'single-line-text' as const },
    { id: 3, name: 'deleted_at', type: 'deleted-at' as const },
  ],
  permissions: { read: ['admin', 'member'] },
}

const freightApp = {
  name: 'freight-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [shipmentsTable],
}

/** The drivers of the desk, and the rounds they are put on: a round counts its drivers. */
const driversTable = {
  id: 5,
  name: 'drivers',
  fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
  permissions: { read: ['admin', 'member'] },
}

const roundsTable = {
  id: 6,
  name: 'rounds',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'drivers',
      type: 'relationship' as const,
      relatedTable: 'drivers',
      relationType: 'many-to-many' as const,
    },
    { id: 3, name: 'driver_count', type: 'count' as const, relationshipField: 'drivers' },
  ],
  permissions: { read: ['admin', 'member'] },
}

/** Two drivers, and the Lille morning round with the first of them on it. */
const ROUNDS_SEED = [
  "INSERT INTO drivers (id, name) VALUES (1, 'Anouk Vasseur'), (2, 'Bilal Haddad')",
  "INSERT INTO rounds (id, name) VALUES (1, 'Lille morning round')",
  'INSERT INTO rounds_drivers (round_id, driver_id) VALUES (1, 1)',
]

/**
 * APP-REALTIME-132: the dispatch lead puts a second driver on the round, an
 * update naming its drivers and no other field; Mila's stream on `rounds`
 * (open in `page`) carries it.
 */
const expectLinksOnlyUpdateAnnounced = async (
  page: Page,
  request: APIRequestContext
): Promise<void> => {
  // WHEN: the lead adds Bilal to the round, naming nothing but its drivers
  const linked = await request.patch('/api/tables/rounds/records/1', {
    data: { fields: { drivers: [2] } },
  })
  expect(linked.status(), await linked.text()).toBe(200)

  // THEN: her stream carries one update of the round, with the number of
  // drivers it counts after the change and its name as it was
  await expect
    .poll(async () =>
      (await changesOf(page, 'update')).map((change) => [
        change.recordId,
        change.fields?.['name'],
        Number(change.fields?.['driver_count']),
      ])
    )
    .toEqual([['1', 'Lille morning round', 2]])
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-010: every write a subscriber could see reaches the subscription', () => {
  test(
    'APP-REALTIME-073: a batch create announces one insert per created row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Mila, a member, listening to the shipments stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead creates three shipments in one batch
      await signIn(ADMIN)
      const batch = await request.post('/api/tables/shipments/records/batch', {
        data: {
          records: [
            { fields: { reference: 'FR-LIL-0412', status: 'booked' } },
            { fields: { reference: 'FR-LYS-0413', status: 'booked' } },
            { fields: { reference: 'FR-MRS-0414', status: 'booked' } },
          ],
        },
      })
      expect(batch.status()).toBe(201)

      // THEN: her stream carries one insert per shipment, each with its fields
      await expect
        .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
        .toEqual(['FR-LIL-0412', 'FR-LYS-0413', 'FR-MRS-0414'])
    }
  )

  test(
    'APP-REALTIME-074: a batch update announces one update per changed row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: two booked shipments, and Mila listening to the stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery(
        "INSERT INTO shipments (id, reference, status) VALUES (1, 'FR-LIL-0412', 'booked'), (2, 'FR-LYS-0413', 'booked')"
      )
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead marks both as in transit in one batch
      await signIn(ADMIN)
      const batch = await request.patch('/api/tables/shipments/records/batch', {
        data: {
          records: [
            { id: 1, fields: { status: 'in-transit' } },
            { id: 2, fields: { status: 'in-transit' } },
          ],
        },
      })
      expect(batch.status()).toBe(200)

      // THEN: her stream carries one update per shipment, with its new status
      await expect
        .poll(async () =>
          (await changesOf(page, 'update')).map((c) => [c.recordId, c.fields?.['status']])
        )
        .toEqual([
          ['1', 'in-transit'],
          ['2', 'in-transit'],
        ])
    }
  )

  test(
    'APP-REALTIME-075: a batch delete announces one delete per removed row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: three shipments, and Mila listening to the stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery(
        "INSERT INTO shipments (id, reference, status) VALUES (1, 'FR-LIL-0412', 'cancelled'), (2, 'FR-LYS-0413', 'cancelled'), (3, 'FR-MRS-0414', 'booked')"
      )
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead deletes the two cancelled shipments in one batch
      await signIn(ADMIN)
      const batch = await request.delete('/api/tables/shipments/records/batch', {
        data: { ids: [1, 2] },
      })
      expect(batch.status()).toBe(200)

      // THEN: her stream carries a delete of each, and none of the shipment left in place
      await expect
        .poll(async () => (await changesOf(page, 'delete')).map((c) => c.recordId))
        .toEqual(['1', '2'])
    }
  )

  test(
    'APP-REALTIME-076: restoring a record from the trash announces it as an insert',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a shipment in the trash, and Mila listening to the stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery(
        "INSERT INTO shipments (id, reference, status, deleted_at) VALUES (7, 'FR-NTE-0419', 'booked', NOW())"
      )
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead restores it
      await signIn(ADMIN)
      const restore = await request.post('/api/tables/shipments/records/7/restore')
      expect(restore.status()).toBe(200)

      // THEN: it reappears in her stream as an insert, with its fields
      await expect
        .poll(async () => await changesOf(page, 'insert'))
        .toEqual([{ recordId: '7', fields: expect.objectContaining({ reference: 'FR-NTE-0419' }) }])
    }
  )

  test(
    'APP-REALTIME-077: an upsert announces an insert for each new row and an update for each matched row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: one booked shipment, and Mila listening to the stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery(
        "INSERT INTO shipments (reference, status) VALUES ('FR-LIL-0412', 'booked')"
      )
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the carrier's feed is upserted on the reference: one known shipment, one new
      await signIn(ADMIN)
      const upsert = await request.post('/api/tables/shipments/records/upsert', {
        data: {
          records: [
            { fields: { reference: 'FR-LIL-0412', status: 'delivered' } },
            { fields: { reference: 'FR-BOD-0420', status: 'booked' } },
          ],
          matchFields: ['reference'],
        },
      })
      expect(upsert.ok()).toBe(true)

      // THEN: the known shipment arrives as an update, the new one as an insert
      await expect
        .poll(async () => (await changesOf(page, 'update')).map((c) => c.fields?.['status']))
        .toEqual(['delivered'])
      expect((await changesOf(page, 'insert')).map((c) => c.fields?.['reference'])).toEqual([
        'FR-BOD-0420',
      ])
    }
  )

  test(
    'APP-REALTIME-078: a form submission announces the row it creates',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a public pickup-request form writing into the shipments table,
      // and Mila listening to the stream
      await startServerWithSchema({
        ...freightApp,
        forms: [
          {
            id: 1,
            name: 'pickup-request',
            title: 'Request a pickup',
            submitTo: { table: 'shipments' },
            fields: [{ kind: 'table-field', column: 'reference', label: 'Your order number' }],
          },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: a customer submits the form
      const submission = await request.post('/api/forms/pickup-request/submissions', {
        data: { reference: 'CUST-88213' },
      })
      expect(submission.ok()).toBe(true)

      // THEN: the new shipment reaches her stream as an insert
      await expect
        .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
        .toEqual(['CUST-88213'])
    }
  )

  test(
    'APP-REALTIME-079: a row an automation step writes is announced like any other',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an automation that books a shipment when the carrier's webhook calls,
      // and Mila listening to the stream
      await startServerWithSchema({
        ...freightApp,
        automations: [
          {
            name: 'carrier-booking',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'bookShipment',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'shipments',
                  data: { reference: '{{trigger.data.reference}}', status: 'booked' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the carrier's webhook fires
      const hook = await request.post('/api/automations/carrier-booking/webhook', {
        data: { reference: 'DHL-5530271' },
      })
      expect(hook.status()).toBe(200)

      // THEN: the booked shipment reaches her stream as an insert
      await expect
        .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
        .toEqual(['DHL-5530271'])
    }
  )

  test(
    'APP-REALTIME-080: rows a cascading delete removes are announced on their own table',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: tours whose stops are deleted with them, and Mila listening to the stops stream
      await startServerWithSchema({
        name: 'freight-tours',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [
          {
            id: 2,
            name: 'tours',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' as const },
              { id: 2, name: 'deleted_at', type: 'deleted-at' as const },
            ],
          },
          {
            id: 3,
            name: 'stops',
            fields: [
              { id: 1, name: 'address', type: 'single-line-text' as const },
              {
                id: 2,
                name: 'tour_id',
                type: 'relationship' as const,
                relatedTable: 'tours',
                onDelete: 'cascade' as const,
              },
              { id: 3, name: 'deleted_at', type: 'deleted-at' as const },
            ],
            permissions: { read: ['admin', 'member'] },
          },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery([
        "INSERT INTO tours (id, name) VALUES (1, 'Lille north loop'), (2, 'Lille south loop')",
        "INSERT INTO stops (id, address, tour_id) VALUES (1, '12 rue du Hibou Pressé', 1), (2, '4 place du Théâtre des Puces', 1), (3, '9 rue du Biscuit Perdu', 2)",
      ])
      await page.goto('/')
      await openSseSink(page, 'stops')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead deletes the north loop
      await signIn(ADMIN)
      const removal = await request.delete('/api/tables/tours/records/1')
      expect(removal.status()).toBe(204)

      // THEN: the two stops that went with it are announced as deleted on the stops stream,
      // and the south loop's stop is not
      await expect
        .poll(async () => (await changesOf(page, 'delete')).map((c) => c.recordId))
        .toEqual(['1', '2'])
    }
  )

  test(
    'APP-REALTIME-081: each row of a batch is judged against the subscriber’s row-level read rule',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a dispatch desk whose members read northern notes only, and Olivia,
      // a member, listening to the notes stream
      await startServerWithSchema({
        name: 'dispatch-batch',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [
          {
            id: 4,
            name: 'dispatch_notes',
            fields: [
              { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'region', type: 'single-line-text' as const },
            ],
            permissions: { read: ['admin', 'member'], create: ['admin'] },
            rowLevelPermissions: {
              read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
            },
          },
        ],
      })
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser({
        email: 'olivia@dispatch.example',
        password: 'Pass123!',
        name: 'Olivia Dispatcher',
      })
      await page.goto('/')
      await openSseSink(page, 'dispatch_notes')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the lead posts two southern and two northern notes in one batch
      await signIn(ADMIN)
      const batch = await request.post('/api/tables/dispatch_notes/records/batch', {
        data: {
          records: [
            { fields: { summary: 'Marseille dock closed for inspection', region: 'south' } },
            { fields: { summary: 'Truck 12 leaves Lille at 06:00', region: 'north' } },
            { fields: { summary: 'Toulon customs strike on Thursday', region: 'south' } },
            { fields: { summary: 'Calais ferry delayed two hours', region: 'north' } },
          ],
        },
      })
      expect(batch.status()).toBe(201)

      // THEN: her stream carries the two northern notes
      await expect
        .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['summary']))
        .toEqual(['Truck 12 leaves Lille at 06:00', 'Calais ferry delayed two hours'])

      // AND: neither southern note, in any frame
      const wire = await sseEvents(page)
      expect(wire).not.toContain('Marseille dock closed for inspection')
      expect(wire).not.toContain('Toulon customs strike on Thursday')
    }
  )

  test(
    'APP-REALTIME-082: a write of more than one hundred rows is announced as a single resync',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: Mila listening to the shipments stream
      await startServerWithSchema(freightApp)
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await page.goto('/')
      await openSseSink(page, 'shipments')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead imports the week's 120 bookings in one batch
      await signIn(ADMIN)
      const bookings = Array.from({ length: 120 }, (_, index) => ({
        fields: { reference: `FR-WK40-${String(index + 1).padStart(4, '0')}`, status: 'booked' },
      }))
      const batch = await request.post('/api/tables/shipments/records/batch', {
        data: { records: bookings },
      })
      expect(batch.status()).toBe(201)

      // THEN: her stream carries one resync notice for the table
      await expect
        .poll(async () => (await sseMessages(page)).filter((m) => m.type === 'resync'))
        .toEqual([
          expect.objectContaining({ type: 'resync', table: 'shipments', reason: 'bulk-change' }),
        ])

      // AND: not one per-row change event
      expect((await sseMessages(page)).filter((m) => m.type === 'change')).toEqual([])
    }
  )

  test(
    'APP-REALTIME-132: an update that changes only a record’s many-to-many links announces one update of that record, carrying the values it computes from its links as they stand after',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a round with one driver on it, and Mila listening to the rounds
      await startServerWithSchema({
        name: 'freight-rounds',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [driversTable, roundsTable],
      })
      await createAuthenticatedAdmin(ADMIN)
      await createAuthenticatedUser(MEMBER)
      await executeQuery(ROUNDS_SEED)
      await page.goto('/')
      await openSseSink(page, 'rounds')
      await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')

      // WHEN: the dispatch lead puts a second driver on the round
      // THEN: her stream carries the round's update with its two drivers counted
      await signIn(ADMIN)
      await expectLinksOnlyUpdateAnnounced(page, request)
    }
  )

  test(
    'APP-REALTIME-REGRESSION-4: every write a subscriber could see reaches the subscription',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      test.setTimeout(180_000)

      /** Sign the page in as Mila and open a fresh stream on the table. */
      const listenAsMila = async (table: string) => {
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        await page.goto('/')
        await openSseSink(page, table)
        await expect.poll(() => sseEvents(page)).toContain('"type":"subscribed"')
        await signIn(ADMIN)
      }

      await test.step('Setup: one freight desk carrying every write door', async () => {
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          {
            name: 'freight-desk-full',
            auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
            tables: [
              shipmentsTable,
              driversTable,
              roundsTable,
              {
                id: 2,
                name: 'tours',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' as const },
                  { id: 2, name: 'deleted_at', type: 'deleted-at' as const },
                ],
              },
              {
                id: 3,
                name: 'stops',
                fields: [
                  { id: 1, name: 'address', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'tour_id',
                    type: 'relationship' as const,
                    relatedTable: 'tours',
                    onDelete: 'cascade' as const,
                  },
                  { id: 3, name: 'deleted_at', type: 'deleted-at' as const },
                ],
                permissions: { read: ['admin', 'member'] },
              },
              {
                id: 4,
                name: 'dispatch_notes',
                fields: [
                  { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'region', type: 'single-line-text' as const },
                ],
                permissions: { read: ['admin', 'member'], create: ['admin'] },
                rowLevelPermissions: {
                  read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
                },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'pickup-request',
                title: 'Request a pickup',
                submitTo: { table: 'shipments' },
                fields: [{ kind: 'table-field', column: 'reference', label: 'Your order number' }],
              },
            ],
            automations: [
              {
                name: 'carrier-booking',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'bookShipment',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'shipments',
                      data: { reference: '{{trigger.data.reference}}', status: 'booked' },
                    },
                  },
                ],
              },
            ],
          },
          // Short rate-limit window: every step signs in twice (the subscriber
          // opens a fresh stream, the lead writes), so the rollup's ~22 sign-ins
          // would otherwise trip the 20-per-window sign-in limit.
          { rateLimitWindowSeconds: 1 }
        )
        await createAuthenticatedAdmin(ADMIN)
        await createAuthenticatedUser(MEMBER)
      })

      await test.step('APP-REALTIME-073: a batch create announces one insert per row', async () => {
        await listenAsMila('shipments')
        const batch = await request.post('/api/tables/shipments/records/batch', {
          data: {
            records: [
              { fields: { reference: 'FR-LIL-0412', status: 'booked' } },
              { fields: { reference: 'FR-LYS-0413', status: 'booked' } },
              { fields: { reference: 'FR-MRS-0414', status: 'booked' } },
            ],
          },
        })
        expect(batch.status()).toBe(201)
        await expect
          .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
          .toEqual(['FR-LIL-0412', 'FR-LYS-0413', 'FR-MRS-0414'])
      })

      await test.step('APP-REALTIME-074: a batch update announces one update per row', async () => {
        await executeQuery(
          "INSERT INTO shipments (id, reference, status) VALUES (901, 'FR-CAL-0901', 'booked'), (902, 'FR-DUN-0902', 'booked')"
        )
        await listenAsMila('shipments')
        const batch = await request.patch('/api/tables/shipments/records/batch', {
          data: {
            records: [
              { id: 901, fields: { status: 'in-transit' } },
              { id: 902, fields: { status: 'in-transit' } },
            ],
          },
        })
        expect(batch.status()).toBe(200)
        await expect
          .poll(async () =>
            (await changesOf(page, 'update')).map((c) => [c.recordId, c.fields?.['status']])
          )
          .toEqual([
            ['901', 'in-transit'],
            ['902', 'in-transit'],
          ])
      })

      await test.step('APP-REALTIME-075: a batch delete announces one delete per row', async () => {
        await listenAsMila('shipments')
        const batch = await request.delete('/api/tables/shipments/records/batch', {
          data: { ids: [901, 902] },
        })
        expect(batch.status()).toBe(200)
        await expect
          .poll(async () => (await changesOf(page, 'delete')).map((c) => c.recordId))
          .toEqual(['901', '902'])
      })

      await test.step('APP-REALTIME-076: a restore from the trash announces an insert', async () => {
        await executeQuery(
          "INSERT INTO shipments (id, reference, status, deleted_at) VALUES (907, 'FR-NTE-0419', 'booked', NOW())"
        )
        await listenAsMila('shipments')
        const restore = await request.post('/api/tables/shipments/records/907/restore')
        expect(restore.status()).toBe(200)
        await expect
          .poll(async () => await changesOf(page, 'insert'))
          .toEqual([
            { recordId: '907', fields: expect.objectContaining({ reference: 'FR-NTE-0419' }) },
          ])
      })

      await test.step('APP-REALTIME-077: an upsert announces inserts and updates', async () => {
        await listenAsMila('shipments')
        const upsert = await request.post('/api/tables/shipments/records/upsert', {
          data: {
            records: [
              { fields: { reference: 'FR-LIL-0412', status: 'delivered' } },
              { fields: { reference: 'FR-BOD-0420', status: 'booked' } },
            ],
            matchFields: ['reference'],
          },
        })
        expect(upsert.ok()).toBe(true)
        await expect
          .poll(async () => (await changesOf(page, 'update')).map((c) => c.fields?.['status']))
          .toEqual(['delivered'])
        expect((await changesOf(page, 'insert')).map((c) => c.fields?.['reference'])).toEqual([
          'FR-BOD-0420',
        ])
      })

      await test.step('APP-REALTIME-078: a form submission announces its row', async () => {
        await listenAsMila('shipments')
        const submission = await request.post('/api/forms/pickup-request/submissions', {
          data: { reference: 'CUST-88213' },
        })
        expect(submission.ok()).toBe(true)
        await expect
          .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
          .toEqual(['CUST-88213'])
      })

      await test.step('APP-REALTIME-079: an automation step’s row is announced', async () => {
        await listenAsMila('shipments')
        const hook = await request.post('/api/automations/carrier-booking/webhook', {
          data: { reference: 'DHL-5530271' },
        })
        expect(hook.status()).toBe(200)
        await expect
          .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['reference']))
          .toEqual(['DHL-5530271'])
      })

      await test.step('APP-REALTIME-080: a cascading delete announces the removed children', async () => {
        await executeQuery([
          "INSERT INTO tours (id, name) VALUES (1, 'Lille north loop'), (2, 'Lille south loop')",
          "INSERT INTO stops (id, address, tour_id) VALUES (1, '12 rue du Hibou Pressé', 1), (2, '4 place du Théâtre des Puces', 1), (3, '9 rue du Biscuit Perdu', 2)",
        ])
        await listenAsMila('stops')
        const removal = await request.delete('/api/tables/tours/records/1')
        expect(removal.status()).toBe(204)
        await expect
          .poll(async () => (await changesOf(page, 'delete')).map((c) => c.recordId))
          .toEqual(['1', '2'])
      })

      await test.step('APP-REALTIME-081: each batch row is judged against the row-level rule', async () => {
        await listenAsMila('dispatch_notes')
        const batch = await request.post('/api/tables/dispatch_notes/records/batch', {
          data: {
            records: [
              { fields: { summary: 'Marseille dock closed for inspection', region: 'south' } },
              { fields: { summary: 'Truck 12 leaves Lille at 06:00', region: 'north' } },
              { fields: { summary: 'Toulon customs strike on Thursday', region: 'south' } },
              { fields: { summary: 'Calais ferry delayed two hours', region: 'north' } },
            ],
          },
        })
        expect(batch.status()).toBe(201)
        await expect
          .poll(async () => (await changesOf(page, 'insert')).map((c) => c.fields?.['summary']))
          .toEqual(['Truck 12 leaves Lille at 06:00', 'Calais ferry delayed two hours'])
        const wire = await sseEvents(page)
        expect(wire).not.toContain('Marseille dock closed for inspection')
        expect(wire).not.toContain('Toulon customs strike on Thursday')
      })

      await test.step('APP-REALTIME-132: a links-only update announces the record with what it counts after', async () => {
        await executeQuery(ROUNDS_SEED)
        await listenAsMila('rounds')
        await expectLinksOnlyUpdateAnnounced(page, request)
      })

      await test.step('APP-REALTIME-082: a write of more than one hundred rows is one resync', async () => {
        await listenAsMila('shipments')
        const bookings = Array.from({ length: 120 }, (_, index) => ({
          fields: { reference: `FR-WK40-${String(index + 1).padStart(4, '0')}`, status: 'booked' },
        }))
        const batch = await request.post('/api/tables/shipments/records/batch', {
          data: { records: bookings },
        })
        expect(batch.status()).toBe(201)
        await expect
          .poll(async () => (await sseMessages(page)).filter((m) => m.type === 'resync'))
          .toEqual([
            expect.objectContaining({ type: 'resync', table: 'shipments', reason: 'bulk-change' }),
          ])
        expect((await sseMessages(page)).filter((m) => m.type === 'change')).toEqual([])
      })
    }
  )
})
