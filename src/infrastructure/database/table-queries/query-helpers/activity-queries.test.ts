/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '../statement/tenant-relation'
import { getRecordHistory } from './activity-queries'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  return { client, db: orm as unknown as PortableDb }
}

/** One history entry of plan 7, written at `at` (ms), with the id given. */
const insertEntry = (client: SqliteDatabase, id: string, at: number, title: string): void => {
  client.run(
    `INSERT INTO system_activity_logs (id, created_at, action, table_name, record_id, changes) VALUES (?, ?, 'update', 'plans', '7', ?)`,
    [id, at, JSON.stringify({ after: { title } })]
  )
}

const historyOf = (db: PortableDb, sortOrder: 'asc' | 'desc') =>
  Effect.runPromise(
    getRecordHistory(db, beyondOrganizations(dialectOf('sqlite')), {
      session: {} as Session,
      tableName: 'plans',
      recordId: '7',
      sortOrder,
    })
  )

describe('getRecordHistory: the order entries were written in', () => {
  test('two entries written in one millisecond keep their order, whatever their ids', async () => {
    const { client, db } = migratedDatabase()
    const at = Date.now()
    // Ids that sort the other way: only the written order can tell them apart.
    insertEntry(client, 'ffff-first', at, 'Draft')
    insertEntry(client, '0000-second', at, 'Reviewed')
    insertEntry(client, '8888-third', at, 'Approved')
    const oldestFirst = await historyOf(db, 'asc')
    expect(oldestFirst.entries.map((entry) => entry.id)).toEqual([
      'ffff-first',
      '0000-second',
      '8888-third',
    ])
    const newestFirst = await historyOf(db, 'desc')
    expect(newestFirst.entries.map((entry) => entry.id)).toEqual([
      '8888-third',
      '0000-second',
      'ffff-first',
    ])
  })

  // Entries copied or numbered after they were written (a history carried
  // from SQLite to PostgreSQL, rows numbered when the column arrived) still
  // read in the order of the changes they record.
  test('entries listed by time first, the written order breaking only a tie', async () => {
    const { client, db } = migratedDatabase()
    const monday = Date.UTC(2026, 10, 9, 9, 0, 0)
    const tuesday = Date.UTC(2026, 10, 10, 9, 0, 0)
    const wednesday = Date.UTC(2026, 10, 11, 9, 0, 0)
    // Written in another order than the changes were made.
    insertEntry(client, 'wednesday-approved', wednesday, 'Approved')
    insertEntry(client, 'monday-draft', monday, 'Draft')
    insertEntry(client, 'tuesday-reviewed', tuesday, 'Reviewed')
    insertEntry(client, 'tuesday-reviewed-again', tuesday, 'Reviewed twice')
    const oldestFirst = await historyOf(db, 'asc')
    expect(oldestFirst.entries.map((entry) => entry.id)).toEqual([
      'monday-draft',
      'tuesday-reviewed',
      'tuesday-reviewed-again',
      'wednesday-approved',
    ])
    const newestFirst = await historyOf(db, 'desc')
    expect(newestFirst.entries.map((entry) => entry.id)).toEqual([
      'wednesday-approved',
      'tuesday-reviewed-again',
      'tuesday-reviewed',
      'monday-draft',
    ])
  })
})

/** Every statement of the PostgreSQL migrations that adds `seq` to the history. */
const historySeqStatements = (): readonly string[] => {
  const folder = join(import.meta.dir, '../../../../../drizzle')
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'sqlite')
    .map((entry) => join(folder, entry.name, 'migration.sql'))
    .filter((path) => existsSync(path))
    .flatMap((path) => readFileSync(path, 'utf8').split('--> statement-breakpoint'))
    .filter((statement) => /"activity_logs"/.test(statement) && /"seq"/.test(statement))
}

describe('the upgrade that numbers the history', () => {
  // A column added with an identity or a default is filled row by row under
  // a lock held for as long as the history is large.
  test('adds `seq` without filling the rows already stored', () => {
    const added = historySeqStatements().filter((statement) => /ADD COLUMN/i.test(statement))
    expect(added.length).toBeGreaterThan(0)
    for (const statement of added) {
      expect(statement).not.toMatch(/GENERATED|DEFAULT|NOT NULL/i)
    }
  })
})
