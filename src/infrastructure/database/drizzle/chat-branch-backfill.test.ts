/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `ai_messages.parent_id` backfill, run on existing conversations.
 *
 * A fresh install and the upgrade-path suite both apply the migration to an
 * EMPTY table, where any backfill passes. These run the shipped statement on
 * populated rows:
 *
 *  - each thread becomes one chain, oldest first, its first message unparented;
 *  - a turn written before 0.22 (question and answer at the SAME instant) keeps
 *    its question first — ordering by the random id alone would make the answer
 *    the question's parent about half the time;
 *  - running it again changes nothing.
 *
 * PostgreSQL is opt-in, like the upgrade-path suite: `RUN_PG_MIGRATION_TESTS=1`
 * plus a reachable Docker socket.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { postgresContainerGate, startPostgresTestContainer } from './postgres-test-container'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const ROOT = join(import.meta.dir, '..', '..', '..', '..')

/** The backfill statement of a dialect's branch migration (its second statement). */
const backfillOf = (folder: string): string => {
  const text = readFileSync(join(ROOT, folder, 'migration.sql'), 'utf8')
  const statement = text.split('--> statement-breakpoint')[1]
  if (statement === undefined) throw new Error(`${folder}: no backfill statement`)
  return statement
}

/** `[conversation, id, role, instant ms]`, in insertion order. */
const SEED: ReadonlyArray<readonly [string, string, 'user' | 'assistant', number]> = [
  // Before 0.22: question and answer share one instant, and the answer's id sorts first.
  ['tied', 'q2', 'user', 1000],
  ['tied', 'a1', 'assistant', 1000],
  ['tied', 'q4', 'user', 2000],
  ['tied', 'a3', 'assistant', 2000],
  // Since 0.22: the answer one millisecond after its question.
  ['apart', 'z1', 'user', 1000],
  ['apart', 'y2', 'assistant', 1001],
  ['apart', 'x3', 'user', 5000],
  ['apart', 'w4', 'assistant', 5001],
]

/** Every message and the one it follows. */
const EXPECTED = [
  { id: 'q2', parentId: null },
  { id: 'a1', parentId: 'q2' },
  { id: 'q4', parentId: 'a1' },
  { id: 'a3', parentId: 'q4' },
  { id: 'z1', parentId: null },
  { id: 'y2', parentId: 'z1' },
  { id: 'x3', parentId: 'y2' },
  { id: 'w4', parentId: 'x3' },
].toSorted((a, b) => a.id.localeCompare(b.id))

/** An in-memory SQLite table holding {@link SEED}, unbackfilled. */
const seededSqlite = (): BunSqlite => {
  const db = new BunSqlite(':memory:')
  db.exec(
    'CREATE TABLE `system_ai_messages` (`id` text PRIMARY KEY, `conversation_id` text NOT NULL, `parent_id` text, `role` text NOT NULL, `content` text NOT NULL, `created_at` integer NOT NULL)'
  )
  SEED.forEach(([conversation, id, role, at]) => {
    db.query(
      'INSERT INTO `system_ai_messages` (id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, conversation, role, id, at)
  })
  return db
}

/** Every message and its parent, by id. */
const sqliteParents = (db: BunSqlite) =>
  db
    .query('SELECT id, parent_id AS parentId FROM `system_ai_messages`')
    .all()
    .toSorted((a, b) => String((a as { id: string }).id).localeCompare((b as { id: string }).id))

describe('SQLite conversation branch backfill', () => {
  const backfill = backfillOf('drizzle/sqlite/20261013162747_chat_message_branches')

  test('chains each thread oldest first, a question before its answer at the same instant', () => {
    const db = seededSqlite()
    db.exec(backfill)
    expect(sqliteParents(db)).toEqual(EXPECTED)
    db.close()
  })

  test('running it again changes nothing', () => {
    const db = seededSqlite()
    db.exec(backfill)
    db.exec(backfill)
    expect(sqliteParents(db)).toEqual(EXPECTED)
    db.close()
  })
})

const dockerReachable = postgresContainerGate(
  'chat-branch-backfill',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('PostgreSQL conversation branch backfill', () => {
  const backfill = backfillOf('drizzle/20261013162745_chat_message_branches')
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri())
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  const seed = async (): Promise<void> => {
    await client.unsafe(`DROP SCHEMA IF EXISTS "system" CASCADE`)
    await client.unsafe(`CREATE SCHEMA "system"`)
    await client.unsafe(
      `CREATE TABLE "system"."ai_messages" ("id" text PRIMARY KEY, "conversation_id" text NOT NULL, "parent_id" text, "role" text NOT NULL, "content" text NOT NULL, "created_at" timestamp with time zone NOT NULL)`
    )
    for (const [conversation, id, role, at] of SEED) {
      await client.unsafe(
        `INSERT INTO "system"."ai_messages" (id, conversation_id, role, content, created_at) VALUES ($1, $2, $3, $4, $5)`,
        [id, conversation, role, id, new Date(at)]
      )
    }
  }

  const parents = async (): Promise<ReadonlyArray<{ id: string; parentId: string | null }>> =>
    (
      (await client.unsafe(
        `SELECT id, parent_id AS "parentId" FROM "system"."ai_messages"`
      )) as ReadonlyArray<{ id: string; parentId: string | null }>
    )
      .map((row) => ({ ...row }))
      .toSorted((a, b) => a.id.localeCompare(b.id))

  test('chains each thread oldest first, a question before its answer at the same instant', async () => {
    await seed()
    await client.unsafe(backfill)
    expect(await parents()).toEqual(EXPECTED)
  }, 60_000)

  test('running it again changes nothing', async () => {
    await seed()
    await client.unsafe(backfill)
    await client.unsafe(backfill)
    expect(await parents()).toEqual(EXPECTED)
  }, 60_000)
})
