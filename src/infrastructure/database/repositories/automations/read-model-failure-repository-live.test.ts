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
import {
  ReadModelFailureRepository,
  type ReadModelFailure,
} from '@/application/ports/repositories/automations/read-model-failure-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { ReadModelFailureRepositoryLive } from './read-model-failure-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory database, served as a server serves it. */
const freshDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  client.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('org-a', 'org-a', 'org-a', 0), ('org-b', 'org-b', 'org-b', 0)`
  )
  const db = makeSerializedSqliteClient(client, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { client, db }
}

const keep = (db: PortableDb, failure: ReadModelFailure) =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* (yield* ReadModelFailureRepository).keep(failure)
    }).pipe(
      Effect.provide(ReadModelFailureRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const failure = (failureKey: string): ReadModelFailure => ({
  name: 'broken-scoring',
  failureKey,
  startedAt: new Date('2026-11-27T09:00:00Z'),
  completedAt: new Date('2026-11-27T09:00:01Z'),
  durationMs: 1000,
  error: "read model 'broken-scoring': the scoring rule divides by zero",
})

const rows = (client: SqliteDatabase, sql: string): readonly Record<string, unknown>[] =>
  client.query(sql).all() as Record<string, unknown>[]

describe('ReadModelFailureRepositoryLive', () => {
  test('makes one registry row and keeps one run whatever the number of first failures at once', async () => {
    const { client, db } = freshDatabase()
    await Promise.all(Array.from({ length: 5 }, () => keep(db, failure('threw|2026-11-27T09'))))
    expect(
      rows(client, "SELECT id FROM system_automation_definitions WHERE name = 'broken-scoring'")
    ).toHaveLength(1)
    expect(rows(client, 'SELECT occurrences FROM system_automation_runs')).toEqual([
      { occurrences: 5 },
    ])
    expect(rows(client, 'SELECT step_index FROM system_automation_run_steps')).toHaveLength(1)
  })

  test('keeps a failure of another kind, or of another hour, on its own', async () => {
    const { client, db } = freshDatabase()
    await keep(db, failure('threw|2026-11-27T09'))
    await keep(db, failure('limit:record-reads|2026-11-27T09'))
    await keep(db, failure('threw|2026-11-27T10'))
    expect(
      rows(
        client,
        'SELECT failure_key, occurrences FROM system_automation_runs ORDER BY failure_key'
      )
    ).toEqual([
      { failure_key: 'limit:record-reads|2026-11-27T09', occurrences: 1 },
      { failure_key: 'threw|2026-11-27T09', occurrences: 1 },
      { failure_key: 'threw|2026-11-27T10', occurrences: 1 },
    ])
  })

  test('keeps the failure of each organisation apart, filed under it', async () => {
    const { client, db } = freshDatabase()
    const read = failure('threw|2026-11-27T09')
    await keep(db, { ...read, organizationId: 'org-a', error: 'No date on Alder' })
    await keep(db, { ...read, organizationId: 'org-b', error: 'No date on Birch' })
    await keep(db, { ...read, organizationId: 'org-a', error: 'No date on Alder' })
    await keep(db, read)
    expect(
      rows(
        client,
        `SELECT failure_key, organization_id, occurrences, error FROM system_automation_runs
         WHERE organization_id IS NOT NULL ORDER BY organization_id`
      )
    ).toEqual([
      {
        failure_key: 'threw|2026-11-27T09|org-a',
        organization_id: 'org-a',
        occurrences: 2,
        error: 'No date on Alder',
      },
      {
        failure_key: 'threw|2026-11-27T09|org-b',
        organization_id: 'org-b',
        occurrences: 1,
        error: 'No date on Birch',
      },
    ])
    expect(
      rows(
        client,
        'SELECT failure_key, occurrences FROM system_automation_runs WHERE organization_id IS NULL'
      )
    ).toEqual([{ failure_key: 'threw|2026-11-27T09', occurrences: 1 }])
  })

  test('says it holds no password, so its error is read as it is stored', async () => {
    const { client, db } = freshDatabase()
    await keep(db, failure('threw|2026-11-27T09'))
    expect(rows(client, 'SELECT handed_values FROM system_automation_runs')).toEqual([
      { handed_values: '{"follows":true}' },
    ])
  })

  test('a uniqueness the database holds: a second kept run of one kind and hour is refused', () => {
    const { client } = freshDatabase()
    client.run(
      "INSERT INTO system_automation_definitions (id, name, trigger, actions, created_at, updated_at) VALUES ('d1', 'rm', '{}', '[]', 0, 0)"
    )
    const insert = () =>
      client.run(
        "INSERT INTO system_automation_runs (id, automation_id, status, failure_key, created_at) VALUES (lower(hex(randomblob(8))), 'd1', 'failed', 'threw|h', 0)"
      )
    insert()
    expect(insert).toThrow(/UNIQUE/)
  })
})
