/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { EmailDeliverabilityRepository } from '@/application/ports/repositories/automations/email-deliverability-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { EmailDeliverabilityRepositoryLive } from './email-deliverability-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory database, served as a server serves it. */
const database = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  const db = makeSerializedSqliteClient(client, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { client, db }
}

type Repo = EmailDeliverabilityRepository['Service']

const withRepo = <A>(db: PortableDb, body: (repo: Repo) => Effect.Effect<A, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* body(yield* EmailDeliverabilityRepository)
    }).pipe(
      Effect.provide(EmailDeliverabilityRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

/** The `category:reason` entries kept for an address, sorted. */
const entriesOf = (client: SqliteDatabase, address: string): readonly string[] =>
  (
    client
      .query('SELECT category, reason FROM system_email_suppressions WHERE address = ?')
      .all(address) as ReadonlyArray<{ category: string | null; reason: string }>
  )
    .map((row) => `${row.category ?? '*'}:${row.reason}`)
    .toSorted()

/** Nora left the newsletter and the digest; her address also bounced once. */
const seedNora = (db: PortableDb, withBounce: boolean) =>
  withRepo(db, (repo) =>
    Effect.gen(function* () {
      yield* repo.suppress({
        address: 'nora@club.example',
        reason: 'unsubscribe',
        category: 'newsletter',
      })
      yield* repo.suppress({
        address: 'nora@club.example',
        reason: 'unsubscribe',
        category: 'digest',
      })
      if (withBounce) yield* repo.suppress({ address: 'nora@club.example', reason: 'bounce' })
    })
  )

describe('EmailDeliverabilityRepository.unsuppress', () => {
  test('with a category, lifts that entry only, comparing the address without case', async () => {
    const { client, db } = database()
    await seedNora(db, true)
    const outcome = await withRepo(db, (repo) =>
      repo.unsuppress({ address: 'Nora@Club.example', category: 'newsletter', force: false })
    )
    expect(outcome).toEqual({ kind: 'lifted', lifted: 1, reasons: ['unsubscribe'] })
    expect(entriesOf(client, 'nora@club.example')).toEqual(['*:bounce', 'digest:unsubscribe'])
  })

  test('without a category, refuses a lift touching a bounce and lifts nothing', async () => {
    const { client, db } = database()
    await seedNora(db, true)
    const outcome = await withRepo(db, (repo) =>
      repo.unsuppress({ address: 'nora@club.example', force: false })
    )
    expect(outcome).toEqual({ kind: 'refused', reason: 'bounce' })
    expect(entriesOf(client, 'nora@club.example')).toHaveLength(3)
  })

  test('with force, lifts every entry of the address, the every-category one included', async () => {
    const { client, db } = database()
    await seedNora(db, true)
    const outcome = await withRepo(db, (repo) =>
      repo.unsuppress({ address: 'nora@club.example', force: true })
    )
    expect(outcome).toMatchObject({ kind: 'lifted', lifted: 3 })
    expect(outcome.kind === 'lifted' ? outcome.reasons.toSorted() : []).toEqual([
      'bounce',
      'unsubscribe',
    ])
    expect(entriesOf(client, 'nora@club.example')).toEqual([])
  })

  test('a category that names no entry leaves the every-category one and lifts nothing', async () => {
    const { client, db } = database()
    await withRepo(db, (repo) =>
      repo.suppress({ address: 'omar@club.example', reason: 'complaint' })
    )
    const outcome = await withRepo(db, (repo) =>
      repo.unsuppress({ address: 'omar@club.example', category: 'digest', force: false })
    )
    expect(outcome).toEqual({ kind: 'lifted', lifted: 0, reasons: [] })
    expect(entriesOf(client, 'omar@club.example')).toEqual(['*:complaint'])
  })
})
