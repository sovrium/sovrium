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
import { AccountRepository } from '@/application/ports/repositories/auth/account-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AccountRepositoryLive } from './account-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** Jobs of two organisations: Nadia wrote one in each, and one says she handles it. */
const seeded = (): PortableDb => {
  const client = new SqliteDatabase(':memory:')
  client.run(
    'CREATE TABLE jobs (id INTEGER PRIMARY KEY, organization_id TEXT, author TEXT, handler TEXT)'
  )
  client.run(`INSERT INTO jobs VALUES (1, 'first', 'nadia', NULL), (2, 'second', 'nadia', NULL),
    (3, 'second', 'omar', 'nadia'), (4, 'first', 'omar', 'omar'), (5, NULL, 'nadia', NULL)`)
  return drizzle({ client }) as unknown as PortableDb
}

/** The ids of the jobs an export of Nadia's holds, read within `organizations`. */
const exported = (organizations?: readonly string[]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const repo = yield* AccountRepository
      const candidate = {
        tableName: 'jobs',
        columns: ['created_by', 'author', 'handler'],
        ...(organizations === undefined ? {} : { organizations }),
      }
      const tables = yield* repo.tablesWithCreatedBy([candidate])
      const rows = yield* Effect.forEach(tables, (table) =>
        repo.readAuthoredRecords(table, 'nadia')
      )
      return rows.flat().map((row) => row['id'])
    }).pipe(
      Effect.provide(AccountRepositoryLive),
      Effect.provideService(Database, { client: seeded(), dialect: dialectOf('sqlite') })
    )
  )

describe('the records a person wrote', () => {
  test('are read whole without organisations to keep to', async () => {
    expect(await exported()).toEqual([1, 2, 3, 5])
  })

  test('are read in the organisations named alone, whichever column names her', async () => {
    expect(await exported(['second'])).toEqual([2, 3])
    expect(await exported(['first', 'second'])).toEqual([1, 2, 3])
  })

  test('are none when she belongs to no organisation any more', async () => {
    expect(await exported([])).toEqual([])
  })
})

/** Files Nadia sent: one a record of each organisation names, one shown in a text, one loose in each. */
const withFiles = (): PortableDb => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
     VALUES ('nadia', 'Nadia', 'nadia@example.test', 0, 0, 0)`
  )
  client.run('CREATE TABLE contracts (organization_id TEXT, document TEXT, terms TEXT)')
  client.run(`INSERT INTO contracts VALUES ('first', 'first.pdf', NULL), ('second', 'second.pdf', NULL),
    ('first', 'before.pdf', '<img src="/api/buckets/docs/files/plan.png">')`)
  for (const [key, organization] of [
    ['first.pdf', 'first'],
    ['plan.png', 'first'],
    ['loose.txt', 'first'],
    ['second.pdf', 'second'],
    ['before.pdf', null],
    ['old-loose.txt', null],
  ] as const) {
    client.run(
      `INSERT INTO system_file_storage_metadata
         (id, key, filename, mime_type, size, storage_provider, uploaded_by_id, organization_id, created_at)
       VALUES (?, ?, ?, 'text/plain', 5, 'local', 'nadia', ?, 0)`,
      [key, key, key, organization]
    )
  }
  return orm as unknown as PortableDb
}

/** The files Nadia's export lists while she belongs to `organizations`; staff's without them. */
const filesListed = (organizations?: readonly string[]) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const files = { attachments: ['document'], texts: ['terms'] }
      const { files: listed } = yield* (yield* AccountRepository).loadEngineRows(
        'nadia',
        'nadia@example.test',
        organizations && { organizations, tables: [{ name: 'contracts', files }] }
      )
      return listed.map(({ name }) => name).toSorted()
    }).pipe(
      Effect.provide(AccountRepositoryLive),
      Effect.provideService(Database, { client: withFiles(), dialect: dialectOf('sqlite') })
    )
  )

describe('the files a person sent', () => {
  const ALL = ['before.pdf', 'first.pdf', 'loose.txt', 'old-loose.txt', 'plan.png', 'second.pdf']

  test('are all listed for staff, and while she belongs to both organisations', async () => {
    expect(await filesListed()).toEqual(ALL)
    expect(await filesListed(['first', 'second'])).toEqual(ALL)
  })

  test('leave out those a record names where she no longer belongs, and no loose one', async () => {
    expect(await filesListed(['second'])).toEqual(['loose.txt', 'old-loose.txt', 'second.pdf'])
    expect(await filesListed([])).toEqual(['loose.txt', 'old-loose.txt'])
  })
})
