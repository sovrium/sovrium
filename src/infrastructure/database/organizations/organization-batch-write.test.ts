/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { AdminSearchRepository } from '@/application/ports/repositories/admin-search-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { reachOfStaff } from '@/domain/models/app/auth/organization-reach-service'
import { resetDbCache } from '@/infrastructure/database/drizzle/db'
import { Database, unownedDatabase } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { adminSearchContentTableRef } from '../repositories/admin-search-query'
import { AdminSearchRepositoryLive } from '../repositories/admin-search-repository-live'
import { executeRawOn } from '../sql/dialect-execute'
import { writeRowsStillOpen } from './organization-batch-write'
import { markErasing } from './organization-hold'
import type { App } from '@/domain/models/app'

/**
 * A batch written for every organisation at once, whichever way it is written:
 * the rows of one being erased stay out, the others are there. A row whose
 * own source is gone stays out as well.
 */

const app = { name: 'studio', auth: { organizations: {} }, tables: [] } as unknown as App
const AT = new Date('2026-12-25T18:00:00.000Z')

const rows = (statement: ReturnType<typeof sql>) => {
  const { client, dialect } = unownedDatabase()
  return executeRawOn(dialect.kind, client, statement)
}

const addOrganizations = async (...ids: readonly string[]): Promise<void> => {
  const { dialect } = unownedDatabase()
  const at = dialect.sql.bindInstant(AT)
  for (const id of ids)
    await rows(
      sql`INSERT INTO ${dialect.sql.authTableRef('organization')} (id, name, slug, created_at)
          VALUES (${id}, ${id}, ${id}, ${at})`
    )
}

const entry = (entityId: string, organizationId?: string) => ({
  ...{ type: 'connection' as const, entityId, title: 'Quotation', body: '', href: '/' },
  updatedAt: AT,
  ...(organizationId === undefined ? {} : { organizationId }),
})

const scenes = () => {
  beforeAll(async () => {
    await rows(sql`CREATE TABLE notes (name text, organization_id text)`)
    await addOrganizations('leaving', 'staying')
    await markErasing(unownedDatabase(), 'leaving', AT)
  })

  test('its rows are written but those of an organisation being erased', async () => {
    const batch = [
      { name: 'one', organizationId: 'leaving' },
      { name: 'two', organizationId: 'staying' },
      { name: 'three', organizationId: undefined },
    ]
    const write = writeRowsStillOpen(
      unownedDatabase(),
      batch,
      async (db, kept) => {
        for (const { name, organizationId } of kept)
          await executeRawOn(
            unownedDatabase().dialect.kind,
            db,
            sql`INSERT INTO notes VALUES (${name}, ${organizationId ?? null})`
          )
      },
      (cause) => cause
    )
    await Effect.runPromise(write)
    const kept = await rows(sql`SELECT name FROM notes ORDER BY name`)
    expect(kept.map(({ name }) => name)).toEqual(['three', 'two'])
  })

  test('the search of the console is built without them', async () => {
    const built = [entry('one', 'leaving'), entry('two', 'staying'), entry('three')]
    const rebuild = AdminSearchRepository.use((repository) =>
      repository.rebuildIndex({
        ...{
          extraRows: built,
          formTitles: {},
          producedKinds: ['connection'],
          configKinds: ['connection'],
        },
      })
    )
    await Effect.runPromise(
      rebuild.pipe(
        withinReach(reachOfStaff(app)),
        Effect.provide(AdminSearchRepositoryLive),
        Effect.provideService(Database, unownedDatabase())
      )
    )
    const found = await rows(
      sql`SELECT entity_id, organization_id
          FROM ${adminSearchContentTableRef(unownedDatabase().dialect.kind)}
          ORDER BY entity_id`
    )
    expect(found.map((row) => [row['entity_id'], row['organization_id']])).toEqual([
      ['three', null],
      ['two', 'staying'],
    ])
  })

  test('a file is found while it is there and its organisation is open', async () => {
    const { dialect } = unownedDatabase()
    const files = dialect.sql.systemTableRef('file_storage_metadata')
    for (const organization of ['leaving', 'staying'])
      await rows(
        sql`INSERT INTO ${files}
              (id, key, filename, mime_type, size, storage_provider, organization_id, created_at)
            VALUES (${`plan-${organization}`}, ${`${organization}.pdf`}, ${`${organization}.pdf`},
              'application/pdf', 1, 'database', ${organization}, ${dialect.sql.bindInstantIso(AT)})`
      )
    const gone = { ...entry('plan-deleted', 'staying'), type: 'file' as const }
    await Effect.runPromise(
      AdminSearchRepository.use((repository) =>
        repository.rebuildIndex({
          ...{ extraRows: [gone], formTitles: {}, producedKinds: ['file'], configKinds: [] },
        })
      ).pipe(
        withinReach(reachOfStaff(app)),
        Effect.provide(AdminSearchRepositoryLive),
        Effect.provideService(Database, unownedDatabase())
      )
    )
    const found = await rows(
      sql`SELECT entity_id, organization_id FROM ${adminSearchContentTableRef(dialect.kind)}
          WHERE type = 'file'`
    )
    expect(found.map((row) => [row['entity_id'], row['organization_id']])).toEqual([
      ['plan-staying', 'staying'],
    ])
  })
}

const saved = process.env.DATABASE_URL
const restoreDatabase = () => {
  if (saved === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = saved
  resetDbCache()
}

describe('a batch serving several organisations, on SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-batch-'))
  const path = join(dir, 'batch.db')

  beforeAll(async () => {
    process.env.DATABASE_URL = `file:${path}`
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
  })

  afterAll(() => {
    restoreDatabase()
    rmSync(dir, { recursive: true, force: true })
  })

  scenes()
})

const dockerReachable = postgresContainerGate(
  'organization-batch-write',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)('a batch serving several organisations, on PostgreSQL', () => {
  let container: Awaited<ReturnType<typeof startPostgresTestContainer>>

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    process.env.DATABASE_URL = databaseUrl
    resetDbCache()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
  }, 180_000)

  afterAll(async () => {
    restoreDatabase()
    await container?.stop()
  })

  scenes()
})
