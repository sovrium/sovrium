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
import { AdminFormsRepository } from '@/application/ports/repositories/forms/admin-forms-repository'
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
import { AdminFormsRepositoryLive } from './admin-forms-repository-live'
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
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  for (const [id, organization] of [
    ['of-a', 'org-a'],
    ['of-b', 'org-b'],
    ['of-none', null],
  ] as const) {
    client.run(
      `INSERT INTO system_form_submissions (id, form_name, status, data, submitted_at, organization_id) VALUES (?, 'bill', 'received', '{}', 1000, ?)`,
      [id, organization]
    )
  }
})

const as = <A, E>(
  reach: OrganizationReach,
  program: Effect.Effect<A, E, AdminFormsRepository | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide(AdminFormsRepositoryLive),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )

const HERS = reachOfOrganization(app, { id: 'org-b' })
const ALL = ['of-a', 'of-b', 'of-none']

const idsOf = (rows: ReadonlyArray<{ readonly id: string }>): readonly string[] =>
  rows.map(({ id }) => id).toSorted()

/** The ids each read of the port answers, and what the counts say, for one caller. */
const everyRead = Effect.gen(function* () {
  const repository = yield* AdminFormsRepository
  const list = { formName: 'bill', limit: 10, includeDeleted: false }
  const details = yield* Effect.forEach(ALL, (id) => repository.findSubmissionDetail('bill', id))
  return {
    lists: [
      idsOf(yield* repository.listSubmissions(list)),
      idsOf(yield* repository.findSubmissionsByIds('bill', ALL)),
      idsOf(yield* repository.listSubmissionsWithData('bill', 10)),
      idsOf(yield* repository.findSubmissionTriage(ALL)),
      idsOf(yield* repository.listSubmissionsSince('bill', new Date(0))),
      idsOf(details.filter((row) => row !== undefined)),
    ],
    counts: [
      yield* repository.countSubmissions(list),
      Number((yield* repository.aggregateForForm('bill')).submissionCount),
    ],
  }
})

describe('the answers of a form, in the console', () => {
  test('are those of one organisation for a key naming it, in every read and count', async () => {
    const read = await as(HERS, everyRead)
    expect(read.lists).toEqual(read.lists.map(() => ['of-b']))
    expect(read.counts).toEqual([1, 1])
  })

  test('are all of them for staff, and in an app without organisations', async () => {
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      const read = await as(reach, everyRead)
      expect(read.lists).toEqual(read.lists.map(() => ALL))
      expect(read.counts).toEqual([3, 3])
    }
  })

  test('are none for a key whose organisation is no longer its own', async () => {
    const read = await as(reachOfNobody(app), everyRead)
    expect(read.lists.flat()).toEqual([])
    expect(read.counts).toEqual([0, 0])
  })
})
