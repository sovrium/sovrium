/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AdminSearchRepository } from '@/application/ports/repositories/admin-search-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { adminSearchFtsBootStatements } from '@/infrastructure/database/lookup/admin-search-fts-ddl'
import { AdminSearchRepositoryLive } from './admin-search-repository-live'
import type { App } from '@/domain/models/app'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const app = {
  name: 'print-shop',
  auth: { organizations: {} },
  tables: [{ name: 'jobs' }],
} as unknown as App

const client = new SqliteDatabase(':memory:')
const orm = drizzle({ client })

beforeAll(() => {
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite') })
  adminSearchFtsBootStatements().forEach((statement) => client.run(statement))
  for (const [id, organization] of [
    ['of-a', 'org-a'],
    ['of-b', 'org-b'],
    ['of-none', null],
  ] as const) {
    client.run(
      `INSERT INTO system__admin_search_index (type, entity_id, title, body, href, updated_at, organization_id) VALUES ('submission', ?, 'Quotation', '', '/', 0, ?)`,
      [id, organization]
    )
  }
})

const as = <A, E>(
  reach: OrganizationReach,
  program: Effect.Effect<A, E, AdminSearchRepository | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide(AdminSearchRepositoryLive),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )

const HERS = reachOfOrganization(app, { id: 'org-b' })

const found = async (reach: OrganizationReach): Promise<readonly string[]> => {
  const hits = await as(
    reach,
    AdminSearchRepository.use((repository) => repository.search('quotation'))
  )
  return hits.map(({ entityId }) => entityId).toSorted()
}

describe('the search of the console', () => {
  test('finds what is of one organisation for a key naming it', async () => {
    expect(await found(HERS)).toEqual(['of-b'])
    expect(await found(reachOfNobody(app))).toEqual([])
  })

  test('finds everything for staff, and in an app without organisations', async () => {
    expect(await found(reachOfStaff(app))).toEqual(['of-a', 'of-b', 'of-none'])
    expect(await found(NEUTRAL_REACH)).toEqual(['of-a', 'of-b', 'of-none'])
  })
})
