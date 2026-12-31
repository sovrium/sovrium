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
import { ViewStateRepository } from '@/application/ports/repositories/tables/view-state-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { ViewStateRepositoryLive } from './view-state-repository-live'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const DRIZZLE = join(import.meta.dir, '../../../../../drizzle')

/** Run one use of the store over `db`. */
const runOn =
  (db: PortableDb, kind: DatabaseDialect, reach: OrganizationReach = NEUTRAL_REACH) =>
  <A>(
    use: (
      repo: typeof ViewStateRepository.Service
    ) => Effect.Effect<A, unknown, OrganizationBoundary>
  ): Promise<A> =>
    Effect.runPromise(
      Effect.gen(function* () {
        return yield* use(yield* ViewStateRepository)
      }).pipe(
        withinReach(reach),
        Effect.provide(ViewStateRepositoryLive),
        Effect.provideService(Database, { client: db, dialect: dialectOf(kind) })
      )
    )

type Run = ReturnType<typeof runOn>

const KEY = '/tasks#task-grid'
const STATE = { sort: [{ field: 'due', direction: 'desc' }], columnVisibility: { budget: false } }

/**
 * The store's contract, on SQLite. The table a repository addresses is chosen
 * once per process from `DATABASE_URL`, so the PostgreSQL store is held by the
 * end-to-end criteria, which run on PostgreSQL.
 */
const contract = (run: () => Run) => {
  test('stores an arrangement and reads it back as stored, for its reader only', async () => {
    const stored = await run()((repo) => repo.store('alice', KEY, STATE))
    expect(stored.key).toBe(KEY)
    const read = await run()((repo) => repo.read('alice', KEY))
    expect(read?.state).toEqual(STATE)
    expect(read?.updatedAt).toBeInstanceOf(Date)
    expect(await run()((repo) => repo.read('bob', KEY))).toBeUndefined()
  })

  test('replaces the arrangement kept before: one row per reader and grid', async () => {
    await run()((repo) => repo.store('alice', KEY, { pageSize: 50 }))
    const many = await run()((repo) => repo.readMany('alice', [KEY, '/archive#archive-grid']))
    expect(many.map((row) => row.state)).toEqual([{ pageSize: 50 }])
  })

  test('forgets an arrangement once, and reads nothing for no keys', async () => {
    expect(await run()((repo) => repo.forget('alice', KEY))).toBe(true)
    expect(await run()((repo) => repo.forget('alice', KEY))).toBe(false)
    expect(await run()((repo) => repo.readMany('alice', []))).toEqual([])
  })
}

describe('ViewStateRepositoryLive on SQLite', () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), { migrationsFolder: join(DRIZZLE, 'sqlite') })
  const insert = client.query(
    'INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, 0, 0)'
  )
  insert.run('alice', 'Alice', 'alice@example.com')
  insert.run('bob', 'Bob', 'bob@example.com')
  const db = makeSerializedSqliteClient(client, { logQuery: () => undefined })
  contract(() => runOn(db as unknown as PortableDb, 'sqlite'))

  test('reads her arrangements alone, with no role, when the app keeps no assignments', async () => {
    const run = runOn(db as unknown as PortableDb, 'sqlite')
    await run((repo) => repo.store('alice', '/deals#deals@1', { pageSize: 25 }))
    client.run('ALTER TABLE system_user_access RENAME TO system_user_access_aside')
    try {
      const facts = await run((repo) =>
        repo.readManyWithAccessRoles('alice', ['/deals#deals@1', '/other#x'])
      )
      expect(facts).toEqual({
        roles: [],
        kept: [{ key: '/deals#deals@1', state: { pageSize: 25 } }],
      })
    } finally {
      client.run('ALTER TABLE system_user_access_aside RENAME TO system_user_access')
    }
  })

  test('reads her assignment roles and her arrangements in one statement', async () => {
    const grant = client.query(
      `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at) VALUES (?, ?, 'deals', '[]', ?, 0)`
    )
    grant.run('1', 'alice', 'engineer')
    grant.run('2', 'alice', 'engineer')
    grant.run('3', 'bob', 'auditor')
    const statements: string[] = []
    const counted = makeSerializedSqliteClient(client, {
      logQuery: (query) => void statements.push(query),
    })
    const run = runOn(counted as unknown as PortableDb, 'sqlite')
    const facts = await run((repo) => repo.readManyWithAccessRoles('alice', ['/deals#deals@1']))
    expect(facts).toEqual({
      roles: ['engineer'],
      kept: [{ key: '/deals#deals@1', state: { pageSize: 25 } }],
    })
    expect(statements).toHaveLength(1)
    const none = await run((repo) => repo.readManyWithAccessRoles('bob', []))
    expect(none).toEqual({ roles: ['auditor'], kept: [] })
  })

  test('reads the roles she holds in the organisation she works in, and none of another', async () => {
    client.run(
      `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at, organization_id)
       VALUES ('4', 'bob', 'deals', '[]', 'closer', 0, 'org-a'),
              ('5', 'bob', 'deals', '["d1"]', 'reviewer', 0, NULL),
              ('6', 'bob', 'guides', '["g1"]', 'reader', 0, NULL)`
    )
    client.run(`CREATE TABLE deals (id TEXT PRIMARY KEY, organization_id TEXT)`)
    client.run(`INSERT INTO deals VALUES ('d1', 'org-b')`)
    const app = {
      auth: { scopeTables: ['deals', 'guides'], organizations: { sharedTables: ['guides'] } },
      tables: [{ name: 'deals' }, { name: 'guides' }],
    }
    const rolesIn = async (id: string) => {
      const run = runOn(db as unknown as PortableDb, 'sqlite', reachOfOrganization(app, { id }))
      return (await run((repo) => repo.readManyWithAccessRoles('bob', []))).roles.toSorted()
    }
    // One that names no organisation counts where its record is, or everywhere on a
    // shared table; the auditor's names no record of any, so it counts in neither.
    expect(await rolesIn('org-a')).toEqual(['closer', 'reader'])
    expect(await rolesIn('org-b')).toEqual(['reader', 'reviewer'])
  })

  test('is erased with its reader (the foreign key cascades)', async () => {
    await runOn(db as unknown as PortableDb, 'sqlite')((repo) => repo.store('bob', KEY, {}))
    client.run('PRAGMA foreign_keys = ON')
    client.run(`DELETE FROM auth_user WHERE id = 'bob'`)
    const left = client
      .query(`SELECT count(*) AS n FROM system_user_view_state WHERE user_id = 'bob'`)
      .get() as {
      readonly n: number
    }
    expect(left.n).toBe(0)
  })
})
