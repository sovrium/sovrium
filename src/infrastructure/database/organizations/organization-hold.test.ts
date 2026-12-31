/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect, Layer } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { organizationErasingIn } from '@/domain/errors/organization-erasing-error'
import { reachOfOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { writeWhileOrganizationOpen } from '../account-hold'
import { runInOneTransaction } from '../repositories/tables/record-write-unit-repository-live'
import { batchCreateRecords } from '../table-queries/batch/batch-create'
import { batchDeleteRecords } from '../table-queries/batch/batch-delete'
import { createRecord, updateRecord } from '../table-queries/crud/crud-write'
import { beyondOrganizations, withinReachOf } from '../table-queries/statement/tenant-relation'
import { markErasing } from './organization-hold'
import type { TenantDialect } from '../table-queries/statement/tenant-relation'
import type { AdmittedReferences } from '@/application/ports/repositories/tables/record-write-references'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The organisation a write files in, on a real SQLite file of a design studio
 * serving two customers. The locks PostgreSQL takes are walked by
 * `organization-hold.pg.test.ts`.
 */
const app = {
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as Parameters<typeof reachOfOrganization>[0]

const PLAIN = {
  encrypted: NO_ENCRYPTED_COLUMNS,
  references: [] as unknown as AdmittedReferences,
}
const AT = new Date('2026-12-25T18:00:00.000Z')
const mia = { userId: 'mia' } as unknown as Readonly<Session>
/** A job of the engine's own, which no account stands behind. */
const job = { userId: 'system' } as unknown as Readonly<Session>

const of = (id: string): TenantDialect =>
  withinReachOf(dialectOf('sqlite'), reachOfOrganization(app, { id }))

/** Whether `write` failed because its organisation is being erased. */
const refusal = async (write: Effect.Effect<unknown, unknown>) =>
  organizationErasingIn(await Effect.runPromise(Effect.flip(write)))

describe('the organisation a write files in', () => {
  let file: BunSqlite
  let asked: string[]
  let client: PortableDb

  beforeEach(async () => {
    file = new BunSqlite(':memory:')
    migrate(drizzle({ client: file }), {
      migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite'),
    })
    file.run(
      'CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, created_by TEXT, organization_id TEXT)'
    )
    file.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('mia', 'Mia', 'mia@studio.example', 1, 0, 0)`
    )
    for (const id of ['bakery', 'florist']) {
      file.run(
        `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('${id}', '${id}', '${id}', 0)`
      )
    }
    asked = []
    client = makeSerializedSqliteClient(file, {
      logQuery: (query: string) => void asked.push(query),
    }) as unknown as PortableDb
  })

  afterEach(() => file.close())

  const create = (dialect: TenantDialect, who = mia) =>
    createRecord(client, dialect)(who, 'projects', { name: 'Sign' }, PLAIN)
  const filed = () =>
    file.query('SELECT organization_id FROM projects').values().flat() as readonly string[]
  const holds = () => asked.filter((query) => query.includes('erasing_since'))

  test('is held by the statement that opens the write, with its author', async () => {
    await Effect.runPromise(create(of('bakery')))
    expect(filed()).toEqual(['bakery'])
    expect(holds()).toHaveLength(1)
    expect(holds()[0]).toMatch(/AS account,\s*\(SELECT id FROM "?auth_organization/)
    expect(asked.filter((query) => /auth_user/.test(query))).toHaveLength(1)
  })

  test('is asked of nobody in an app serving none', async () => {
    await Effect.runPromise(create(beyondOrganizations(dialectOf('sqlite'))))
    expect(holds()).toEqual([])
    expect(asked[0]).toMatch(/^SELECT id FROM "?auth_user"? WHERE id = \?$/)
  })

  test('takes nothing on any road once its erasure has begun, and the other goes on', async () => {
    file.run(`INSERT INTO projects (id, name, organization_id) VALUES (1, 'Shop', 'bakery')`)
    await markErasing({ client, dialect: dialectOf('sqlite') }, 'bakery', AT)
    const bakery = of('bakery')
    const written = { encrypted: NO_ENCRYPTED_COLUMNS }
    const roads: readonly Effect.Effect<unknown, unknown>[] = [
      create(bakery),
      create(bakery, job),
      updateRecord(client, bakery)(mia, 'projects', '1', { ...written, fields: { name: 'X' } }),
      batchCreateRecords(client, bakery)(mia, 'projects', [{ name: 'X' }], written),
      batchDeleteRecords(client, bakery)(mia, 'projects', ['1'], {
        appId: 'studio',
        tables: [] as never,
      }),
      writeWhileOrganizationOpen(
        { client, dialect: bakery },
        async () => 'written',
        (cause) => cause
      ),
    ]
    for (const road of roads) expect(await refusal(road)).toBe(true)
    await Effect.runPromise(create(of('florist')))
    expect(filed()).toEqual(['bakery', 'florist'])
    expect(file.query('SELECT name FROM projects WHERE id = 1').values()).toEqual([['Shop']])
  })

  test('is gone with its row once it is erased', async () => {
    file.run("DELETE FROM auth_organization WHERE id = 'bakery'")
    expect(await refusal(create(of('bakery')))).toBe(true)
  })

  test('is held once by a unit of several writes', async () => {
    const inBakery = of('bakery')
    const program = runInOneTransaction({ client, dialect: inBakery }, (bound) =>
      Layer.succeed(Database, bound)
    )(
      'mia',
      Effect.flatMap(Database, ({ client: tx }) =>
        Effect.forEach(['One', 'Two'], (name) =>
          createRecord(tx, inBakery)(mia, 'projects', { name }, PLAIN)
        )
      )
    ).pipe(
      withinReach(reachOfOrganization(app, { id: 'bakery' })),
      Effect.provideService(Database, { client, dialect: inBakery })
    )
    await Effect.runPromise(program)
    expect(filed()).toEqual(['bakery', 'bakery'])
    expect(holds()).toHaveLength(1)
  })
})
