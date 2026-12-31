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
import { AutomationRepository } from '@/application/ports/repositories/automations/automation-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { AutomationRepositoryLive, withDefinitionMemo } from './automation-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * An automation has one definition row, whatever the number of its first runs
 * started at once: each inserts, one row lands, and the others read it back.
 */

const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  return { client, db: db as unknown as PortableDb }
}

const createAll = (db: PortableDb, times: number) =>
  Effect.runPromise(
    Effect.flatMap(AutomationRepository, (repo) =>
      Effect.all(
        Array.from({ length: times }, () =>
          repo.create({
            name: 'order-intake',
            trigger: { type: 'webhook', method: 'POST' } as never,
            actions: [],
          })
        ),
        { concurrency: 'unbounded' }
      )
    ).pipe(
      Effect.provide(AutomationRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

describe('AutomationRepository.create', () => {
  test('twelve simultaneous first creations leave one row, and all twelve get its id', async () => {
    const { client, db } = migratedDatabase()
    const rows = await createAll(db, 12)
    const ids = new Set(rows.map((row) => row['id']))
    expect(ids.size).toBe(1)
    expect(
      (
        client.query('SELECT COUNT(*) AS n FROM system_automation_definitions').get() as {
          n: number
        }
      ).n
    ).toBe(1)
  })

  test('a creation after the first reads the existing row back', async () => {
    const { db } = migratedDatabase()
    const [first] = await createAll(db, 1)
    const [second] = await createAll(db, 1)
    expect(second?.['id']).toBe(first?.['id'])
    expect(second?.['name']).toBe('order-intake')
  })
})

/** A definitions repository over `rows`, counting how often each member reaches the table. */
const countingRepository = (rows: Map<string, Record<string, unknown>>) => {
  const reads = { findByName: 0 }
  const repository: AutomationRepository['Service'] = {
    findById: (id) => Effect.succeed([...rows.values()].find((row) => row['id'] === id)),
    findByName: (name) =>
      Effect.sync(() => {
        reads.findByName += 1
        return rows.get(name)
      }),
    list: Effect.sync(() => [...rows.values()]),
    create: (definition) =>
      Effect.sync(() => {
        const row = { id: `id-${definition.name}`, name: definition.name }
        rows.set(definition.name, row)
        return row
      }),
    update: (id, data) => Effect.succeed({ id, ...data }),
    delete: (id) =>
      Effect.sync(() => {
        ;[...rows].forEach(([name, row]) => {
          if (row['id'] === id) rows.delete(name)
        })
      }),
    forgetName: () => Effect.void,
  }
  return { reads, repository }
}

describe('withDefinitionMemo', () => {
  test('looks a definition up once, then hands the same row back without reading', async () => {
    const { reads, repository } = countingRepository(
      new Map([['order-intake', { id: 'd-1', name: 'order-intake' }]])
    )
    const memo = withDefinitionMemo(repository)
    const rows = await Effect.runPromise(
      Effect.all([memo.findByName('order-intake'), memo.findByName('order-intake')])
    )
    expect(rows.map((row) => row?.['id'])).toEqual(['d-1', 'd-1'])
    expect(reads.findByName).toBe(1)
  })

  test('a created definition is known at once, and a missing one is read again next time', async () => {
    const { reads, repository } = countingRepository(new Map())
    const memo = withDefinitionMemo(repository)
    const missing = await Effect.runPromise(memo.findByName('nightly-digest'))
    await Effect.runPromise(
      memo.create({ name: 'nightly-digest', trigger: { type: 'webhook' } as never, actions: [] })
    )
    const found = await Effect.runPromise(memo.findByName('nightly-digest'))
    expect(missing).toBeUndefined()
    expect(found?.['id']).toBe('id-nightly-digest')
    expect(reads.findByName).toBe(1)
  })

  test('a deleted definition is forgotten, so the next lookup reads the table', async () => {
    const { reads, repository } = countingRepository(
      new Map([['order-intake', { id: 'd-1', name: 'order-intake' }]])
    )
    const memo = withDefinitionMemo(repository)
    await Effect.runPromise(memo.findByName('order-intake'))
    await Effect.runPromise(memo.delete('d-1'))
    const after = await Effect.runPromise(memo.findByName('order-intake'))
    expect(after).toBeUndefined()
    expect(reads.findByName).toBe(2)
  })

  test('a definition deleted outside the engine is read again once its name is forgotten', async () => {
    const rows = new Map([['order-intake', { id: 'd-1', name: 'order-intake' }]])
    const { reads, repository } = countingRepository(rows)
    const memo = withDefinitionMemo(repository)
    await Effect.runPromise(memo.findByName('order-intake'))
    // A restore replaced the row under the running server: the memo still holds `d-1`.
    rows.set('order-intake', { id: 'd-2', name: 'order-intake' })
    const stale = await Effect.runPromise(memo.findByName('order-intake'))
    await Effect.runPromise(memo.forgetName('order-intake'))
    const fresh = await Effect.runPromise(memo.findByName('order-intake'))
    expect(stale?.['id']).toBe('d-1')
    expect(fresh?.['id']).toBe('d-2')
    expect(reads.findByName).toBe(2)
  })
})
