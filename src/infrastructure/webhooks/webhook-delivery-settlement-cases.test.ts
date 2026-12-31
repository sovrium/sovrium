/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an erasure meets when a delivery about the person is under way: the delivery
 * comes to nothing more, whichever of the two is first.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { App } from '@/domain/models/app'
import type { Webhook } from '@/domain/models/app/tables/webhooks'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const attempt = { attemptCount: 1, httpStatus: 200, error: undefined }

const line = (deliveryId: string, responseBody = 'ok') => ({
  webhookName: 'calendar',
  tableName: 'walks',
  event: 'record.create',
  url: 'https://calendar.example',
  payload: { event: 'record.create', table: 'walks', timestamp: '', data: { record: {} } },
  requestHeaders: {},
  status: 'success' as const,
  httpStatus: 200,
  error: undefined,
  responseBody,
  durationMs: 1,
  requestedAt: new Date(1000).toISOString(),
  completedAt: new Date(1000).toISOString(),
  deliveryId,
})

export const deliverySettlementCases = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>) =>
    executeRawOn(databaseOf().dialect.kind, databaseOf().client, query)
  const outbox = () => databaseOf().dialect.sql.systemTableRef('webhook_outbox')
  const subjects = () => databaseOf().dialect.sql.systemTableRef('webhook_outbox_subjects')
  const at = (ms: number) => databaseOf().dialect.sql.bindInstantIso(new Date(ms))

  const owe = async (id: string, userId: string) => {
    await run(
      sql`INSERT INTO ${outbox()} (id, table_name, webhook_name, event, record_id, payload, status, attempt_count, next_attempt_at, created_at)
          VALUES (${id}, 'walks', 'calendar', 'create', '1', ${databaseOf().dialect.sql.bindJsonText('{"event":"record.create"}')}, 'pending', 0, ${at(1000)}, ${at(1000)})`
    )
    await run(sql`INSERT INTO ${subjects()} (outbox_id, user_id) VALUES (${id}, ${userId})`)
  }

  const erase = async (userId: string) => {
    const { scrubWhatErasureReaches } =
      await import('@/infrastructure/database/account-purge-webhooks')
    const { client, dialect } = databaseOf()
    await client.transaction(async (tx) => {
      await scrubWhatErasureReaches({ tx, dialect }, { userId, address: undefined }, new Map())
    })
  }

  const organizations = () => databaseOf().dialect.sql.authTableRef('organization')
  /** Three organisations: one open, one whose erasure has begun, and one that is gone. */
  const openAndErasing = async () => {
    await run(sql`DELETE FROM ${organizations()}`)
    for (const id of ['open', 'erasing'])
      await run(
        sql`INSERT INTO ${organizations()} (id, name, slug, created_at) VALUES (${id}, ${id}, ${id}, ${at(1)})`
      )
    await run(sql`UPDATE ${organizations()} SET erasing_since = ${at(2)} WHERE id = 'erasing'`)
  }
  const oweAbout = async (id: string, organization: string | undefined) => {
    await owe(id, 'nora')
    await run(
      sql`UPDATE ${outbox()} SET organization_id = ${organization ?? null} WHERE id = ${id}`
    )
  }

  const settle = async (id: string, log = line(id)) => {
    const { settleAndLogDelivery } = await import('./webhook-delivery-settlement')
    return settleAndLogDelivery(databaseOf(), { id, status: 'delivered', attempt, log })
  }

  const logged = async () =>
    (await run(sql`SELECT delivery_id FROM _webhook_deliveries ORDER BY delivery_id`)).map((row) =>
      String(row['delivery_id'])
    )
  const statusOf = async (id: string) =>
    (await run(sql`SELECT status FROM ${outbox()} WHERE id = ${id}`))[0]?.['status']

  const priorOutbound = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  beforeAll(async () => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
    const { ensureWebhookDeliveriesTable } =
      await import('@/infrastructure/database/schema/webhook-deliveries-table')
    await Effect.runPromise(
      ensureWebhookDeliveriesTable({
        unsafe: (text: string) => run(sql.raw(text)),
        dialect: databaseOf().dialect.kind,
      })
    )
  })
  afterAll(() => {
    if (priorOutbound === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = priorOutbound
  })
  beforeEach(async () => {
    await run(sql`DELETE FROM _webhook_deliveries`)
    await run(sql`DELETE FROM ${subjects()}`)
    await run(sql`DELETE FROM ${outbox()}`)
  })

  test('a delivery that ends is settled with its log line; one erased meanwhile leaves neither', async () => {
    await owe('noras', 'nora')
    await owe('pauls', 'paul')
    await erase('nora')
    expect(await settle('noras')).toBe(false)
    expect(await settle('pauls')).toBe(true)
    expect(await logged()).toEqual(['pauls'])
    expect(await statusOf('noras')).toBeUndefined()
  })

  test('an erasure and a settlement at the same moment leave nothing, whichever comes first', async () => {
    for (const round of Array.from({ length: 20 }, (_, index) => `race-${String(index)}`)) {
      await owe(round, 'nora')
      const both = [() => settle(round), () => erase('nora')]
      await Promise.all(
        (Number(round.slice(5)) % 2 === 0 ? both : both.toReversed()).map((f) => f())
      )
      expect(await logged(), round).toEqual([])
      expect(await statusOf(round), round).toBeUndefined()
    }
  })

  test('an erasure asked for while a settlement holds the row deletes the line it writes', async () => {
    const { settleDelivery } = await import('./webhook-outbox-leases')
    const { logDelivery } = await import('./table-webhook-dispatch')
    await owe('held', 'nora')
    const { client, dialect } = databaseOf()
    let erasing: Promise<void> | undefined
    await client.transaction(async (tx) => {
      await settleDelivery({ client: tx, dialect }, 'held', 'delivered', attempt)
      erasing = erase('nora')
      // Long enough for the erasure to be waiting for the row, on the engine where it can be.
      if (dialect.kind === 'postgres') await executeRawOn('postgres', tx, sql`SELECT pg_sleep(1)`)
      await logDelivery({ client: tx, dialect }, line('held'))
    })
    await erasing
    expect(await logged()).toEqual([])
    expect(await statusOf('held')).toBeUndefined()
  })

  test('each write answers whether the row was there, one another server took over included', async () => {
    const { extendLease, parkDelivery } = await import('./webhook-outbox-leases')
    await owe('taken', 'paul')
    // Another server holds it now: the row is there, so this is no erasure.
    await run(sql`UPDATE ${outbox()} SET locked_until = ${at(Date.now() + 60_000)}`)
    expect(await extendLease(databaseOf(), 'taken', Date.now())).toBe(true)
    expect(await parkDelivery(databaseOf(), 'taken', Date.now(), attempt)).toBe(true)
    expect(await extendLease(databaseOf(), 'gone', Date.now())).toBe(false)
    expect(await parkDelivery(databaseOf(), 'gone', Date.now(), attempt)).toBe(false)
  })

  test('a delivery about an organisation being erased is not claimed, listed nor sent again', async () => {
    const { claimDelivery, extendLease, listClaimableDeliveries } =
      await import('./webhook-outbox-leases')
    const { listDueDeliveries, listDueDeliveriesOf } = await import('./webhook-outbox-due-queries')
    const ids = ['of-erasing', 'of-nobody', 'of-open']
    await openAndErasing()
    await oweAbout('of-erasing', 'erasing')
    await oweAbout('of-nobody', undefined)
    await oweAbout('of-open', 'open')
    const serving = { ...databaseOf(), servesOrganizations: true }
    const webhook = { tableName: 'walks', webhookName: 'calendar' }
    const listed = async (on: typeof serving) =>
      [
        await listClaimableDeliveries(on, ids),
        await listDueDeliveries(on, 100, 100),
        await listDueDeliveriesOf(on, webhook, 100, []),
      ].map((rows) => rows.map(({ id }) => id).toSorted())
    const left = ['of-nobody', 'of-open']
    expect(await listed(serving)).toEqual([left, left, left])
    // The same rows are all owed in an app that serves none: nothing is asked there.
    expect(await listed({ ...serving, servesOrganizations: false })).toEqual([ids, ids, ids])
    expect(await claimDelivery(serving, 'of-erasing', 1000)).toBeUndefined()
    expect(await claimDelivery(serving, 'of-open', 1000)).toBeDefined()
    expect(await extendLease(serving, 'of-erasing', Date.now())).toBe(false)
    expect(await extendLease(serving, 'of-open', Date.now())).toBe(true)
  })

  test('a delivery sent once more is logged while its organisation is open, and not after', async () => {
    const { deliverAndLog } = await import('./webhook-delivery-resend')
    const { getDelivery } = await import('./delivery-log-queries')
    await openAndErasing()
    const receiver = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('ok') })
    try {
      const url = `http://127.0.0.1:${String(receiver.port)}/`
      const webhook = { name: 'calendar', url, events: ['create'] } as unknown as Webhook
      const again = async (organization: string | undefined, outboxDeliveryId?: string) => {
        const payload = {
          ...line('').payload,
          ...(organization === undefined ? {} : { organization }),
        }
        const sent = { webhook, tableName: 'walks', payload, appEnv: undefined, outboxDeliveryId }
        return (await deliverAndLog(databaseOf(), sent)).deliveryId
      }
      // One of before the queue existed settles no row of it: the organisation is held instead.
      const kept = await again('open')
      expect(kept).toBeDefined()
      expect(await again(undefined)).toBeDefined()
      expect(await again('erasing')).toBeUndefined()
      expect(await again('gone')).toBeUndefined()
      expect(await again('erasing', 'withdrawn')).toBeUndefined()
      expect(await logged()).toHaveLength(2)

      const address = { tableName: 'walks', webhookName: 'calendar', deliveryId: kept! }
      const { client, dialect } = databaseOf()
      const on = { client, dialect: withinReachOf(dialect, NEUTRAL_REACH) }
      expect(await getDelivery(on, address, { toResend: true })).toBeDefined()
      await run(sql`UPDATE ${organizations()} SET erasing_since = ${at(3)}`)
      expect(await getDelivery(on, address, { toResend: true })).toBeUndefined()
      expect(await getDelivery(on, address)).toBeDefined()
    } finally {
      await receiver.stop(true)
    }
  })

  test('a log line the database refuses still settles the delivery, and is said', async () => {
    await owe('unloggable', 'paul')
    const refused = { ...line('unloggable'), url: undefined as unknown as string }
    await expect(settle('unloggable', refused)).rejects.toThrow()
    expect(await statusOf('unloggable')).toBe('delivered')
    expect(await logged()).toEqual([])
  })

  test('a failed attempt is not made again, nor logged, once the person it names is erased', async () => {
    const { claimDelivery } = await import('./webhook-outbox-leases')
    const { runSeries } = await import('./webhook-delivery-series')
    const seen: string[] = []
    const receiver = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const id = request.headers.get('X-Sovrium-Delivery-Id') ?? ''
        seen.push(id)
        if (id === 'noras') await erase('nora')
        return new Response('busy', { status: 500 })
      },
    })
    try {
      const webhook = {
        name: 'calendar',
        url: `http://127.0.0.1:${String(receiver.port)}/`,
        events: ['create'],
        retry: { maxAttempts: 1 },
      }
      const app = { name: 'walks', tables: [{ name: 'walks', webhooks: [webhook] }] }
      const deliver = async (id: string, userId: string) => {
        await owe(id, userId)
        const row = await claimDelivery(databaseOf(), id, 30_000)
        return Effect.runPromise(runSeries(databaseOf(), app as unknown as App, row!))
      }
      expect(await deliver('noras', 'nora')).toBeUndefined()
      expect(await deliver('pauls', 'paul')).toBe('dead')
      expect(seen).toEqual(['noras', 'pauls', 'pauls'])
      expect(await logged()).toEqual(['pauls'])
    } finally {
      await receiver.stop(true)
    }
  })
}
