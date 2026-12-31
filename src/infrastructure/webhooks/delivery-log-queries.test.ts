/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { ensureWebhookDeliveriesTable } from '@/infrastructure/database/schema/webhook-deliveries-table'
import { sqliteTransactionLike } from '@/infrastructure/database/sql/dialect-ddl'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { getDelivery, getDeliveryOutboxId, listDeliveries } from './delivery-log-queries'
import { logDelivery } from './table-webhook-dispatch'

/** The service the delivery log reads and writes through. */
const database = (reach: OrganizationReach = NEUTRAL_REACH) => ({
  client: getDb(),
  dialect: withinReachOf(dialectOf('sqlite'), reach),
})

/** Write one delivery-log row, as a settled delivery does. */
const logOne = (
  status: 'success' | 'failed',
  deliveryId: string,
  { tableName = 'contacts', organization }: { tableName?: string; organization?: string } = {}
) =>
  logDelivery(database(), {
    webhookName: 'crm',
    tableName,
    event: 'record.create',
    url: 'https://receiver.example/hook',
    payload: {
      event: 'record.create',
      table: tableName,
      timestamp: 'now',
      ...(organization === undefined ? {} : { organization }),
      data: { record: {} },
    },
    requestHeaders: { 'Content-Type': 'application/json' },
    status,
    httpStatus: status === 'success' ? 200 : 500,
    error: status === 'success' ? undefined : 'http_500',
    responseBody: undefined,
    durationMs: 12,
    requestedAt: '2026-10-08T10:00:00.000Z',
    completedAt: '2026-10-08T10:00:01.000Z',
    deliveryId,
  })

/**
 * The delivery log reads on SQLite: `bun:sqlite`'s Drizzle client has no
 * `.execute()`, so a read that called it would throw on the default engine
 * while the write beside it succeeds.
 */
describe('delivery log on SQLite', () => {
  let tempDir = ''
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-delivery-log-'))
    const dbPath = join(tempDir, 'app.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    const client = new Database(dbPath)
    await Effect.runPromise(ensureWebhookDeliveriesTable(sqliteTransactionLike(client)))
    client.close()
    await logOne('success', 'delivery-1')
    await logOne('failed', 'delivery-2')
  })

  afterAll(() => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('lists a webhook’s deliveries newest first, with its total', async () => {
    const page = await listDeliveries(database(), {
      tableName: 'contacts',
      webhookName: 'crm',
      limit: 10,
      cursor: undefined,
      status: undefined,
    })
    expect(page.totalCount).toBe(2)
    expect(page.deliveries.map((delivery) => delivery.status)).toEqual(['failed', 'success'])
    expect(page.nextCursor).toBeUndefined()
  })

  test('filters by status and pages by cursor', async () => {
    const failed = await listDeliveries(database(), {
      tableName: 'contacts',
      webhookName: 'crm',
      limit: 10,
      cursor: undefined,
      status: 'failed',
    })
    expect(failed.totalCount).toBe(1)
    const first = await listDeliveries(database(), {
      tableName: 'contacts',
      webhookName: 'crm',
      limit: 1,
      cursor: undefined,
      status: undefined,
    })
    expect(first.nextCursor).toBe(first.deliveries[0]?.id)
  })

  test('reads one delivery, and its outbox id, by its log id', async () => {
    const page = await listDeliveries(database(), {
      tableName: 'contacts',
      webhookName: 'crm',
      limit: 10,
      cursor: undefined,
      status: 'success',
    })
    const id = Number(page.deliveries[0]?.id)
    const delivery = await getDelivery(database(), {
      tableName: 'contacts',
      webhookName: 'crm',
      deliveryId: id,
    })
    expect(delivery?.httpStatus).toBe(200)
    // The stored header set reads back as an object, so the routes can redact it by name.
    expect(delivery?.requestHeaders).toEqual({ 'Content-Type': 'application/json' })
    expect(delivery?.requestedAt).toBe('2026-10-08T10:00:00.000Z')
    expect(await getDeliveryOutboxId(database(), id)).toBe('delivery-1')
  })

  test('answers undefined for a delivery of another webhook', async () => {
    expect(
      await getDelivery(database(), {
        tableName: 'contacts',
        webhookName: 'billing',
        deliveryId: 1,
      })
    ).toBeUndefined()
  })
  test('reads the deliveries of one organisation and of none, never of another', async () => {
    const app = { auth: { organizations: {} }, tables: [{ name: 'orders' }] }
    const inA = database(reachOfOrganization(app, { id: 'org-a' }))
    await logOne('success', 'of-a', { tableName: 'orders', organization: 'org-a' })
    await logOne('success', 'of-b', { tableName: 'orders', organization: 'org-b' })
    await logOne('success', 'a-test', { tableName: 'orders' })
    const orders = { tableName: 'orders', webhookName: 'crm' }
    const all = { ...orders, limit: 10, cursor: undefined, status: undefined }
    const every = await listDeliveries(database(reachOfStaff(app)), all)
    expect(every.totalCount).toBe(3)
    const page = await listDeliveries(inA, all)
    expect(page.totalCount).toBe(2)
    const [, ofB, ofA] = every.deliveries.map(({ id }) => Number(id))
    expect(page.deliveries.map(({ id }) => Number(id))).not.toContain(ofB)
    expect(await getDelivery(inA, { ...orders, deliveryId: ofA! })).toBeDefined()
    expect(await getDelivery(inA, { ...orders, deliveryId: ofB! })).toBeUndefined()
  })
})
