/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The translation step's memory on SQLite, migrated by the shipped migrations:
 * hashes in, hashes out, a second write replacing the first, and a record
 * removed for good taking its rows with it.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Data, Effect, Layer } from 'effect'
import { RecordTranslationMemoryRepository } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import { Database, dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { forgetRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import { runInOneTransaction } from '../tables/record-write-unit-repository-live'
import { RecordTranslationMemoryRepositoryLive } from './record-translation-memory-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const KEY = { tableName: 'products', recordId: '1' }

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = (): { readonly sqlite: SqliteDatabase; readonly db: PortableDb } => {
  const sqlite = new SqliteDatabase(':memory:')
  const orm = drizzle({ client: sqlite })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  return { sqlite, db: orm as unknown as PortableDb }
}

/** Run `use` against the live repository over `db`. */
const withRepository = <A, E>(
  db: PortableDb,
  use: (repo: typeof RecordTranslationMemoryRepository.Service) => Effect.Effect<A, E>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(RecordTranslationMemoryRepository, use).pipe(
      Effect.provide(RecordTranslationMemoryRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const row = (fieldName: string, valueHash: string) => ({
  fieldName,
  language: 'fr',
  sourceHash: 'source',
  settingsHash: 'settings',
  valueHash,
})

describe('the record translation memory on SQLite', () => {
  test('remembers hashes per field and language, and a second write replaces the first', async () => {
    const { db } = migratedDatabase()
    await withRepository(db, (repo) =>
      repo.remember(KEY, [row('name', 'first'), row('description', 'kept')])
    )
    await withRepository(db, (repo) => repo.remember(KEY, [row('name', 'second')]))
    const remembered = await withRepository(db, (repo) => repo.read(KEY))
    expect([...remembered].sort((a, b) => a.fieldName.localeCompare(b.fieldName))).toEqual([
      row('description', 'kept'),
      row('name', 'second'),
    ])
    expect(await withRepository(db, (repo) => repo.read({ ...KEY, recordId: '2' }))).toEqual([])
  })

  test('holds no column of text and no app name: only the record key and three hashes', () => {
    const { sqlite } = migratedDatabase()
    const columns = sqlite
      .query("SELECT name FROM pragma_table_info('system_record_translations') ORDER BY cid")
      .all() as readonly { readonly name: string }[]
    expect(columns.map((column) => column.name)).toEqual([
      'table_name',
      'record_id',
      'field_name',
      'language',
      'source_hash',
      'settings_hash',
      'value_hash',
    ])
  })

  test('a record removed for good takes its rows with it', async () => {
    const { sqlite, db } = migratedDatabase()
    await withRepository(db, (repo) => repo.remember(KEY, [row('name', 'value')]))
    await withRepository(db, (repo) =>
      repo.remember({ ...KEY, recordId: '2' }, [row('name', 'other')])
    )
    await forgetRecordTranslations(
      db as never,
      dialectOf('sqlite'),
      { tableName: KEY.tableName },
      [1]
    )
    const left = sqlite.query('SELECT record_id FROM system_record_translations').all()
    expect(left).toEqual([{ record_id: '2' }])
  })
})

class TranslationsRefused extends Data.TaggedError('TranslationsRefused')<{
  readonly step: string
}> {}

/** The memory repository bound to a handle, built anew as the record write unit builds it. */
const memoryOver = (database: DatabaseService) =>
  RecordTranslationMemoryRepositoryLive.pipe(
    Layer.provide(Layer.succeed(Database, database)),
    Layer.fresh
  )

/** The migrated database behind the serialized client the server runs SQLite through. */
const servedDatabase = (): PortableDb =>
  makeSerializedSqliteClient(migratedDatabase().sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb

describe('the memory is written with the translations, as one', () => {
  test('a write unit that fails after the memory is written stores no memory', async () => {
    const db = servedDatabase()
    const database = { client: db, dialect: dialectOf('sqlite') }
    const unit = runInOneTransaction(database, memoryOver)
    const exit = await Effect.runPromiseExit(
      unit(
        undefined,
        Effect.gen(function* () {
          yield* (yield* RecordTranslationMemoryRepository).remember(KEY, [row('name', 'value')])
          return yield* new TranslationsRefused({ step: 'translateProduct' })
        })
        // The pool-bound repository outside: inside the unit, the one bound to its transaction wins.
      ).pipe(Effect.provide(memoryOver(database)))
    )
    expect(exit._tag).toBe('Failure')
    expect(await withRepository(db, (repo) => repo.read(KEY))).toEqual([])
  })

  test('a write unit that completes stores the memory with what it wrote', async () => {
    const db = servedDatabase()
    const database = { client: db, dialect: dialectOf('sqlite') }
    const unit = runInOneTransaction(database, memoryOver)
    await Effect.runPromise(
      unit(
        undefined,
        Effect.flatMap(RecordTranslationMemoryRepository, (repo) =>
          repo.remember(KEY, [row('name', 'value')])
        )
      ).pipe(Effect.provide(memoryOver(database)))
    )
    expect(await withRepository(db, (repo) => repo.read(KEY))).toEqual([row('name', 'value')])
  })
})
