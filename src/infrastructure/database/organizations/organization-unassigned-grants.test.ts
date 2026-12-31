/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { initializeSchema } from '../schema/schema-initializer'
import { executeRawOn } from '../sql/dialect-execute'
import { readUserAccessRowsOf, toRecordIdList, userAccessTableSql } from '../sql/user-access-rows'
import { withinReachOf } from '../table-queries/statement/tenant-relation'
import { markErasing } from './organization-hold'
import { assignRecordsTo } from './organization-unassigned-records'
import type { App } from '@/domain/models/app'

/**
 * The access grants that name no organisation: where each counts, and which
 * organisation it is filed under once the operator assigns the older records.
 * On real databases; PostgreSQL runs in a testcontainer with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

const app = {
  name: 'audit-desk',
  auth: {
    roles: [{ name: 'accountant' }],
    scopeTables: ['cases', 'guides', 'retired'],
    organizations: { sharedTables: ['guides'] },
  },
  tables: [
    { name: 'cases', fields: [{ name: 'title', type: 'single-line-text' }] },
    { name: 'guides', fields: [{ name: 'title', type: 'single-line-text' }] },
  ],
} as unknown as App

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}

/** A case of `organization`, or of none; its id. */
const addCase = async (organization: string | null): Promise<string> => {
  const [row] = await rows(
    sql`INSERT INTO cases (title, organization_id) VALUES ('Audit', ${organization}) RETURNING id`
  )
  return String(row?.['id'])
}

/** A grant to `userId` naming no organisation unless one is given. */
const grant = async (
  userId: string,
  tableSlug: string,
  recordIds: readonly string[],
  organization: string | null = null
): Promise<void> => {
  const { dialect } = unownedDatabase()
  const list = sql.join(
    recordIds.map((id) => sql`${id}`),
    sql`, `
  )
  const ids = dialect.kind === 'sqlite' ? sql`json_array(${list})` : sql`ARRAY[${list}]::text[]`
  const now = dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`now()`
  await rows(
    sql`INSERT INTO ${userAccessTableSql(dialect)}
          (id, user_id, table_slug, record_ids, role, created_at, organization_id)
        VALUES (${crypto.randomUUID()}, ${userId}, ${tableSlug}, ${ids}, 'accountant',
                ${now}, ${organization})`
  )
}

/** How many grants of `userId` a caller of `reach` counts. */
const counted = async (userId: string, reach: OrganizationReach): Promise<number> => {
  const { client, dialect } = unownedDatabase()
  const read = await readUserAccessRowsOf(
    { runner: client, dialect: withinReachOf(dialect, reach) },
    [userId],
    undefined
  )
  return read.length
}

/** Each grant of `userId`: the organisation it is filed under, and the records it names. */
const filed = async (userId: string) => {
  const { dialect } = unownedDatabase()
  const held = await rows(
    sql`SELECT organization_id, record_ids FROM ${userAccessTableSql(dialect)}
        WHERE user_id = ${userId}`
  )
  return held
    .map((row) => [row['organization_id'], toRecordIdList(row['record_ids'])] as const)
    .toSorted(([one], [other]) => String(one).localeCompare(String(other)))
}

/** An account for each of `ids`: a grant is copied only for one that exists. */
const addAccounts = async (...ids: readonly string[]): Promise<void> => {
  const { dialect } = unownedDatabase()
  const now = dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`now()`
  const verified = dialect.kind === 'sqlite' ? sql`1` : sql`true`
  for (const id of ids)
    await rows(
      sql`INSERT INTO ${dialect.sql.authTableRef('user')}
            (id, name, email, email_verified, created_at, updated_at)
          VALUES (${id}, ${id}, ${`${id}@audit.example`}, ${verified}, ${now}, ${now})`
    )
}

/** The organisations 'a' and 'b', open. */
const addOrganizations = async (): Promise<void> => {
  const { dialect } = unownedDatabase()
  const now = dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`now()`
  await rows(sql`DELETE FROM ${dialect.sql.authTableRef('organization')}`)
  for (const id of ['a', 'b'])
    await rows(
      sql`INSERT INTO ${dialect.sql.authTableRef('organization')} (id, name, slug, created_at)
          VALUES (${id}, ${id}, ${id}, ${now})`
    )
}

const [inA, inB] = ['a', 'b'].map((id) => reachOfOrganization(app, { id })) as [
  OrganizationReach,
  OrganizationReach,
]
const GONE = '99999999'

const scenes = () => {
  beforeEach(async () => {
    await rows(sql`DELETE FROM ${userAccessTableSql(unownedDatabase().dialect)}`)
    await rows(sql`DELETE FROM cases`)
    await rows(sql`DELETE FROM ${unownedDatabase().dialect.sql.authTableRef('user')}`)
    await addOrganizations()
  })

  test('a grant naming no organisation counts where its records are, and nowhere without one', async () => {
    const [ofA, ofB, ofNone] = [await addCase('a'), await addCase('b'), await addCase(null)]
    await grant('ada', 'cases', [ofA])
    await grant('both', 'cases', [GONE, ofA, ofB])
    await grant('none', 'cases', [ofNone])
    await grant('gone', 'cases', [GONE])
    const where = async (userId: string) => [await counted(userId, inA), await counted(userId, inB)]
    expect(await where('ada')).toEqual([1, 0])
    expect(await where('both')).toEqual([1, 1])
    expect(await where('none')).toEqual([0, 0])
    expect(await where('gone')).toEqual([0, 0])
    expect(await counted('ada', reachOfNobody(app))).toBe(0)
    expect(await counted('ada', reachOfStaff(app))).toBe(1)
  })

  test('a grant on a shared table counts everywhere, and a filed one where it is filed', async () => {
    await grant('guide', 'guides', ['1'])
    await grant('filed', 'cases', [GONE], 'a')
    for (const reach of [inA, inB, reachOfNobody(app)])
      expect(await counted('guide', reach)).toBe(1)
    expect([await counted('filed', inA), await counted('filed', inB)]).toEqual([1, 0])
  })

  test('assigning files each one with its records, and with the one given when they are gone', async () => {
    await addAccounts('older', 'gone', 'theirs', 'two', 'guide', 'filed', 'held')
    const [ofNone, ofB] = [await addCase(null), await addCase('b')]
    await grant('older', 'cases', [ofNone])
    await grant('gone', 'cases', [GONE])
    await grant('theirs', 'cases', [ofB, GONE])
    await grant('two', 'cases', [ofB, ofNone, GONE])
    await grant('guide', 'guides', ['1'])
    await grant('filed', 'cases', [ofNone], 'b')
    await grant('held', 'cases', [GONE], 'a')
    await grant('held', 'cases', [ofNone, ofB])

    await assignRecordsTo(unownedDatabase(), app, 'a')
    const expected: Record<string, (readonly [unknown, readonly string[]])[]> = {
      older: [['a', [ofNone]]],
      gone: [['a', [GONE]]],
      theirs: [['b', [ofB, GONE]]],
      two: [
        ['a', [ofNone]],
        ['b', [ofB, GONE]],
      ],
      guide: [[null, ['1']]],
      filed: [['b', [ofNone]]],
      held: [
        ['a', [GONE, ofNone]],
        ['b', [ofB]],
      ],
    }
    const found = async () =>
      Object.fromEntries(
        await Promise.all(Object.keys(expected).map(async (id) => [id, await filed(id)] as const))
      )
    expect(await found()).toEqual(expected)

    // Assigning again to another moves nothing.
    await assignRecordsTo(unownedDatabase(), app, 'b')
    expect(await found()).toEqual(expected)
  })

  test('a grant whose account is gone is copied into no other organisation', async () => {
    await addAccounts('here')
    const [ofNone, ofB] = [await addCase(null), await addCase('b')]
    await grant('here', 'cases', [ofNone, ofB])
    await grant('erased', 'cases', [ofNone, ofB])
    await assignRecordsTo(unownedDatabase(), app, 'a')
    expect(await filed('here')).toEqual([
      ['a', [ofNone]],
      ['b', [ofB]],
    ])
    expect(await filed('erased')).toEqual([['a', [ofNone]]])
  })

  test('a record of an organisation being erased counts as gone: its grant stays with the one given', async () => {
    await addAccounts('two')
    const [ofNone, ofB] = [await addCase(null), await addCase('b')]
    await grant('two', 'cases', [ofNone, ofB])
    await markErasing(unownedDatabase(), 'b', new Date())
    await assignRecordsTo(unownedDatabase(), app, 'a')
    expect(await filed('two')).toEqual([['a', [ofNone, ofB]]])
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('the grants of no organisation, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-grants-'))
  const path = join(dir, 'grants.db')

  beforeAll(async () => {
    process.env.DATABASE_URL = `file:${path}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    await Effect.runPromise(initializeSchema(app))
  })

  afterAll(() => {
    restoreDatabase()
    rmSync(dir, { recursive: true, force: true })
  })

  scenes()
})

const dockerReachable = postgresContainerGate(
  'organization-unassigned-grants',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('the grants of no organisation, on PostgreSQL', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
    await Effect.runPromise(initializeSchema(app))
  }, 180_000)

  afterAll(async () => {
    restoreDatabase()
    await container?.stop()
  })

  scenes()
})
