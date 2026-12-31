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
import { type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { RefinementRequester } from '@/application/ports/contracts/refinement-requester'
import { TriggerSecrets } from '@/application/ports/contracts/trigger-secrets'
import { WebhookOutboxScope } from '@/application/ports/services/record-webhook-dispatcher'
import { accountGoneIn } from '@/domain/errors/account-gone-error'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db-bun'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  beyondOrganizations,
  type TenantDatabase,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { listDueDeliveries, listDueDeliveriesOf } from './webhook-outbox-due-queries'
import { claimDelivery, listClaimableDeliveries, parkDelivery } from './webhook-outbox-leases'
import { tryTransactionWithOutbox, withOutboxTransaction } from './webhook-outbox-queries'
import { deleteSettledBefore } from './webhook-outbox-retention'

/** The SQLite client the queries run on, built from the temp file `DATABASE_URL` names. */
const database = (): DatabaseService => ({ client: getDb(), dialect: dialectOf('sqlite') })

/**
 * The outbox claim on SQLite: one claimant per delivery, and never a delivery
 * parked until later. The lease is taken by {@link claimDelivery} alone — the
 * two listings claim nothing, so a delivery waiting for its webhook's
 * in-flight bound holds no lease that could run out before its first attempt.
 */
describe('webhook outbox claim', () => {
  let tempDir = ''
  let dbPath = ''
  let priorDatabaseUrl: string | undefined

  const insertPending = (id: string, nextAttemptAt: number, webhookName = 'crm') => {
    const client = new Database(dbPath)
    client
      .query(
        `INSERT INTO system_webhook_outbox
           (id, table_name, webhook_name, event, record_id, payload, status, attempt_count,
            next_attempt_at, created_at)
         VALUES (?, 'contacts', ?, 'create', '1', '{"event":"record.create"}', 'pending', 0, ?, ?)`
      )
      .run(id, webhookName, nextAttemptAt, Date.now())
    client.close()
  }

  beforeAll(async () => {
    priorDatabaseUrl = process.env['DATABASE_URL']
    tempDir = mkdtempSync(join(tmpdir(), 'sovrium-webhook-outbox-'))
    dbPath = join(tempDir, 'app.db')
    process.env['DATABASE_URL'] = `file:${dbPath}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path: dbPath }))
  })

  afterAll(() => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    resetDbCache()
    rmSync(tempDir, { recursive: true, force: true })
  })

  test('a due delivery is claimed once: a second claimant gets nothing', async () => {
    insertPending('due-1', Date.now() - 1000)
    const first = await claimDelivery(database(), 'due-1', 30_000)
    expect(first?.id).toBe('due-1')
    expect(first?.payload).toEqual({ event: 'record.create' })
    expect(await claimDelivery(database(), 'due-1', 30_000)).toBeUndefined()
  })

  test('listing claims nothing, and a held delivery is no longer listed', async () => {
    insertPending('due-2', Date.now() - 1000)
    expect((await listClaimableDeliveries(database(), ['due-2'])).map((c) => c.id)).toEqual([
      'due-2',
    ])
    expect((await listClaimableDeliveries(database(), ['due-2'])).map((c) => c.id)).toEqual([
      'due-2',
    ])
    await claimDelivery(database(), 'due-2', 30_000)
    expect(await listClaimableDeliveries(database(), ['due-2'])).toEqual([])
    expect((await listDueDeliveries(database(), 100, 100)).map((c) => c.id)).not.toContain('due-2')
  })

  test('a parked delivery is neither listed nor claimable before its time', async () => {
    insertPending('parked-1', Date.now() - 1000)
    await parkDelivery(database(), 'parked-1', Date.now() + 60_000, {
      attemptCount: 1,
      httpStatus: 500,
      error: 'http_500',
    })
    expect(await listClaimableDeliveries(database(), ['parked-1'])).toEqual([])
    expect((await listDueDeliveries(database(), 100, 100)).map((c) => c.id)).not.toContain(
      'parked-1'
    )
    expect(await claimDelivery(database(), 'parked-1', 30_000)).toBeUndefined()
  })

  test('a sweep takes webhooks in turns, and at most its share of any one', async () => {
    const past = Date.now() - 60_000
    Array.from({ length: 6 }, (_, index) =>
      insertPending(`backlog-${String(index)}`, past + index, 'slow-erp')
    )
    insertPending('mail-1', past + 100, 'mailer')
    const due = (await listDueDeliveries(database(), 4, 2)).filter((c) => c.webhookName !== 'crm')
    expect(due.map((c) => c.id).toSorted()).toEqual(['backlog-0', 'backlog-1', 'mail-1'])
  })

  test('a refill reads one webhook’s due, unclaimed deliveries, oldest first, minus the held ones', async () => {
    const past = Date.now() - 60_000
    insertPending('refill-3', past + 3, 'refill-erp')
    insertPending('refill-1', past + 1, 'refill-erp')
    insertPending('refill-2', past + 2, 'refill-erp')
    insertPending('refill-4', past + 4, 'refill-erp')
    insertPending('refill-5', past + 5, 'refill-erp')
    insertPending('refill-later', Date.now() + 60_000, 'refill-erp')
    insertPending('refill-other', past, 'refill-other')
    await claimDelivery(database(), 'refill-2', 30_000)
    const webhook = { tableName: 'contacts', webhookName: 'refill-erp' }
    const read = await listDueDeliveriesOf(database(), webhook, 3, ['refill-1'])
    expect(read.map((c) => c.id)).toEqual(['refill-3', 'refill-4', 'refill-5'])
    expect(read.every((c) => c.webhookName === 'refill-erp')).toBe(true)
    expect((await listDueDeliveriesOf(database(), webhook, 10, [])).map((c) => c.id)).toEqual([
      'refill-1',
      'refill-3',
      'refill-4',
      'refill-5',
    ])
    expect(await listDueDeliveriesOf(database(), webhook, 0, [])).toEqual([])
  })

  test('on PostgreSQL the refill read binds every value and orders by due instant', async () => {
    const queries: SQL[] = []
    const client = {
      execute: async (query: SQL) => {
        queries.push(query)
        return []
      },
    }
    const pg = { client, dialect: dialectOf('postgres') } as unknown as DatabaseService
    await listDueDeliveriesOf(pg, { tableName: 'orders', webhookName: "x'; --" }, 7, ['a', 'b'])
    const compiled = new PgDialect().sqlToQuery(queries[0]!)
    const text = compiled.sql.replaceAll(/\s+/g, ' ')
    expect(text).toContain('FROM system."webhook_outbox"')
    expect(text).toContain('table_name = $1 AND webhook_name = $2')
    expect(text).toContain('AND id NOT IN ($5, $6)')
    expect(text).toContain('ORDER BY next_attempt_at, created_at, id LIMIT $7')
    expect(text).not.toContain("x'")
    expect(compiled.params).toEqual([
      'orders',
      "x'; --",
      expect.any(String),
      expect.any(String),
      'a',
      'b',
      7,
    ])
  })

  test('retention deletes a week-old delivery with its log row, and orphan log rows by age', async () => {
    const day = 24 * 60 * 60 * 1000
    const now = Date.now()
    const client = new Database(dbPath)
    client.run(`CREATE TABLE IF NOT EXISTS _webhook_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL,
      created_at INTEGER NOT NULL, delivery_id TEXT)`)
    const settle = client.query(
      `INSERT INTO system_webhook_outbox
         (id, table_name, webhook_name, event, record_id, payload, status, attempt_count,
          next_attempt_at, created_at, settled_at)
       VALUES (?, 'contacts', 'crm', 'create', '1', '{}', 'delivered', 1, ?, ?, ?)`
    )
    settle.run('old-1', now - 8 * day, now - 8 * day, now - 8 * day)
    settle.run('recent-1', now - 6 * day, now - 6 * day, now - 6 * day)
    const log = client.query(
      'INSERT INTO _webhook_deliveries (payload, created_at, delivery_id) VALUES (?, ?, ?)'
    )
    log.run('old-delivery', now - 8 * day, 'old-1')
    log.run('recent-delivery', now - 6 * day, 'recent-1')
    log.run('old-orphan', now - 9 * day, null)
    log.run('recent-orphan', now - 2 * day, null)
    log.run('gone-delivery', now - 8 * day, 'long-gone')
    client.close()

    expect(await deleteSettledBefore(database(), now - 7 * day)).toBe(1)

    const reader = new Database(dbPath)
    const kept = reader
      .query('SELECT payload FROM _webhook_deliveries ORDER BY payload')
      .all()
      .map((row) => (row as { payload: string }).payload)
    const outboxIds = reader
      .query("SELECT id FROM system_webhook_outbox WHERE id IN ('old-1', 'recent-1')")
      .all()
      .map((row) => (row as { id: string }).id)
    reader.close()
    expect(kept).toEqual(['recent-delivery', 'recent-orphan'])
    expect(outboxIds).toEqual(['recent-1'])
  })

  test('retention deletes a delivery naming an account that is gone, whatever its state', async () => {
    const now = Date.now()
    insertPending('names-lea', now + 60_000)
    insertPending('names-mia', now + 60_000)
    const client = new Database(dbPath)
    client.run(
      'CREATE TABLE IF NOT EXISTS _webhook_deliveries (delivery_id TEXT, created_at INTEGER)'
    )
    client.run(
      `INSERT INTO auth_user(id, name, email, email_verified, type, created_at, updated_at)
       VALUES ('mia', 'Mia', 'mia@canal.example', 1, 'user', 0, 0)`
    )
    client.run(
      `INSERT INTO system_webhook_outbox_subjects (outbox_id, user_id)
       VALUES ('names-lea', 'lea'), ('names-lea', 'mia'), ('names-mia', 'mia')`
    )
    client.close()

    await deleteSettledBefore(database(), 0)

    const reader = new Database(dbPath)
    const left = reader
      .query('SELECT outbox_id AS id FROM system_webhook_outbox_subjects')
      .all()
      .map((row) => (row as { id: string }).id)
    const outboxIds = reader
      .query("SELECT id FROM system_webhook_outbox WHERE id LIKE 'names-%'")
      .all()
      .map((row) => (row as { id: string }).id)
    reader.close()
    expect(left).toEqual(['names-mia'])
    expect(outboxIds).toEqual(['names-mia'])
  })
})

/** A PostgreSQL database whose one transaction keeps every statement it runs, each answering what `answer` says. */
const recordingDatabase = (
  answer: (text: string) => readonly Readonly<Record<string, unknown>>[] = () => []
) => {
  const statements: SQL[] = []
  const tx = {
    execute: (query: SQL) => {
      statements.push(query)
      return answer(new PgDialect().sqlToQuery(query).sql)
    },
  }
  const service = {
    client: { transaction: (body: (handle: typeof tx) => unknown) => body(tx) },
    dialect: beyondOrganizations(dialectOf('postgres')),
  } as unknown as TenantDatabase
  return { statements, service }
}

/** The statements that set settings from bound arrays. */
const stamped = (statements: readonly SQL[]) =>
  statements
    .map((statement) => new PgDialect().sqlToQuery(statement))
    .filter((query) => query.sql.includes('unnest('))

const promiseWrite = (service: TenantDatabase, author?: string) =>
  tryTransactionWithOutbox({
    author,
    database: service,
    transaction: async () => 'written',
    changesOf: () => [],
    catch: (error) => error,
  })

const effectWrite = (service: TenantDatabase, author?: string) =>
  withOutboxTransaction<string>(service, author, () => [])(
    () => Effect.succeed('written'),
    (error) => error
  )

describe('the author of a write', () => {
  test('is held by the first statement, before the secrets, on a road that finds no account', async () => {
    for (const write of [promiseWrite, effectWrite]) {
      const { statements, service } = recordingDatabase()
      const failure = await Effect.runPromise(Effect.flip(write(service, 'mia')))
      expect(accountGoneIn(failure)).toBe(true)
      const [held, ...rest] = statements.map((each) => new PgDialect().sqlToQuery(each))
      expect(held?.sql).toContain('FOR KEY SHARE')
      expect(held?.params).toEqual(['mia'])
      expect(rest).toEqual([])
    }
  })

  test('is held, and named as who asked, in the one statement that opens the write', async () => {
    for (const write of [promiseWrite, effectWrite]) {
      const { statements, service } = recordingDatabase(() => [{ account: 'mia' }])
      const asked = Effect.provideService(write(service, 'mia'), RefinementRequester, 'mia')
      expect(await Effect.runPromise(asked)).toBe('written')
      const [opening, ...rest] = statements.map((each) => new PgDialect().sqlToQuery(each))
      expect(opening?.sql).toContain('set_config(')
      expect(opening?.sql).toContain('FOR KEY SHARE')
      expect(opening?.params).toEqual(['sovrium.requester_id', 'mia', 'mia'])
      expect(rest).toEqual([])
    }
  })

  test('is not asked for when nobody wrote it: who asked is named alone', async () => {
    for (const write of [promiseWrite, effectWrite]) {
      const { statements, service } = recordingDatabase()
      const asked = Effect.provideService(write(service, 'guest'), RefinementRequester, 'mia')
      expect(await Effect.runPromise(asked)).toBe('written')
      const [stamp, ...rest] = statements.map((each) => new PgDialect().sqlToQuery(each))
      expect(stamp?.sql).not.toContain('KEY SHARE')
      expect(stamp?.params).toEqual(['sovrium.requester_id', 'mia'])
      expect(rest).toEqual([])
    }
  })
})

/** A write owing one delivery that names Mia, on a database answering as `answer` says. */
const deliveriesRecorded = async (
  answer: (text: string) => readonly Readonly<Record<string, unknown>>[]
) => {
  const { statements, service } = recordingDatabase(answer)
  const recorded: string[] = []
  const write = tryTransactionWithOutbox({
    author: undefined,
    database: service,
    transaction: async () => 'written',
    changesOf: () => [{ tableName: 'visits', recordId: '1', event: 'insert', row: { id: 1 } }],
    catch: (error) => error,
  })
  await Effect.runPromise(
    Effect.provideService(write, WebhookOutboxScope, {
      active: true,
      plan: () => [
        {
          ...{ id: 'd1', tableName: 'visits', webhookName: 'crm', recordId: '1' },
          ...{ event: 'create', payload: {}, subjects: ['mia'] },
        },
      ],
      recorded: ({ deliveryIds }) => void recorded.push(...deliveryIds),
    })
  )
  const texts = statements.map((each) => new PgDialect().sqlToQuery(each).sql)
  return { recorded, withdrawn: texts.some((text) => text.startsWith('DELETE FROM')) }
}

/** Mia has an account another transaction had taken; `then` is what the next two reads find. */
const answers =
  (then: { readonly announced: boolean; readonly thereAfter: boolean }) => (text: string) => {
    if (text.startsWith('WITH named')) return [{ id: 'mia' }]
    if (text.includes('pg_try_advisory')) return [{ n: '1', announced: then.announced }]
    return text.includes('RETURNING user_id') && then.thereAfter ? [{ user_id: 'mia' }] : []
  }

/** The real locks are walked by `webhook-outbox-subjects.pg.test.ts`. */
describe('a delivery naming someone another transaction had taken', () => {
  test('stays when she still has an account', async () => {
    expect(await deliveriesRecorded(answers({ announced: true, thereAfter: true }))).toEqual({
      recorded: ['d1'],
      withdrawn: false,
    })
  })

  test.each([
    ['before she could be announced', { announced: false, thereAfter: false }],
    ['right after she was', { announced: true, thereAfter: false }],
  ])('is withdrawn when her erasure committed %s', async (_when, then) => {
    expect(await deliveriesRecorded(answers(then))).toEqual({ recorded: [], withdrawn: true })
  })
})

/**
 * The trigger secrets a records route handed a write: stamped at the head of
 * its transaction, names and values bound, by both wrappers; nothing at all
 * when the write was handed none.
 */
describe('the trigger secrets of a write', () => {
  const SEAL = [{ setting: 'sovrium_secret.seal_key', value: 'crr_seal_key' }] as const

  test('stamps one statement with bound arrays when the route handed secrets', async () => {
    for (const write of [promiseWrite, effectWrite]) {
      const { statements, service } = recordingDatabase()
      await Effect.runPromise(Effect.provideService(write(service), TriggerSecrets, SEAL))
      const [stamp, ...rest] = stamped(statements)
      expect(rest).toHaveLength(0)
      expect(stamp?.params).toEqual([['sovrium_secret.seal_key'], ['crr_seal_key']])
      expect(stamp?.sql).not.toContain('crr_seal_key')
    }
  })

  test('stamps nothing when the write was handed none', async () => {
    for (const write of [promiseWrite, effectWrite]) {
      const { statements, service } = recordingDatabase()
      await Effect.runPromise(write(service))
      expect(stamped(statements)).toHaveLength(0)
    }
  })
})
