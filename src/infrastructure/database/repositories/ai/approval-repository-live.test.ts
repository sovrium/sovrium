/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { ApprovalRepositoryLive } from './approval-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const app = { auth: { organizations: {} }, tables: [{ name: 'projects' }] }

const migrated = () => {
  const sqlite = new SqliteDatabase(':memory:')
  const orm = drizzle({ client: sqlite })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  sqlite.run(
    `INSERT INTO auth_organization (id, name, slug, created_at) VALUES ('org-feldspar', 'org-feldspar', 'org-feldspar', 0)`
  )
  return orm as unknown as PortableDb
}

const as = <A, E>(
  client: PortableDb,
  reach: OrganizationReach,
  program: Effect.Effect<A, E, ApprovalRepository | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide(ApprovalRepositoryLive),
      Effect.provideService(Database, { client, dialect: dialectOf('sqlite') })
    )
  )

/** A call held for a person, asked by nobody in particular. */
const HELD = {
  id: 'ask-1',
  status: 'pending',
  agentName: 'quote-clerk',
  actionPayload: { action: 'record.create' },
  actionExecuted: false,
  timeoutSeconds: 60,
  escalated: false,
  executedAs: undefined,
  escalatedTo: undefined,
  expiresAtMs: 60_000,
  requestedById: undefined,
} as const

test('a held call is kept with its organisation, and read there and by staff alone', async () => {
  const client = migrated()
  const hers = reachOfOrganization(app, { id: 'org-feldspar' })
  await as(
    client,
    hers,
    Effect.flatMap(ApprovalRepository, (rows) =>
      rows.insertApprovalRow({ ...HELD, organizationId: 'org-feldspar' })
    )
  )
  const read = Effect.gen(function* () {
    const rows = yield* ApprovalRepository
    const found = yield* rows.findAgentApprovalRow('ask-1')
    return [found?.organizationId, (yield* rows.listAgentApprovalRows('quote-clerk')).length]
  })
  expect(await as(client, hers, read)).toEqual(['org-feldspar', 1])
  expect(await as(client, reachOfStaff(app), read)).toEqual(['org-feldspar', 1])
  const theirs = reachOfOrganization(app, { id: 'org-quartzite' })
  expect(await as(client, theirs, read)).toEqual([undefined, 0])
})

test('a held call keeps that staff were behind it, and says nothing when they were not', async () => {
  const client = migrated()
  const chat = { kind: 'chat' } as const
  const kept = await as(
    client,
    reachOfStaff(app),
    Effect.gen(function* () {
      const rows = yield* ApprovalRepository
      yield* rows.insertApprovalRow({ ...HELD, origin: { ...chat, asStaff: true } })
      yield* rows.insertApprovalRow({ ...HELD, id: 'ask-2', origin: chat })
      const [first, second] = [
        yield* rows.findAgentApprovalRow('ask-1'),
        yield* rows.findAgentApprovalRow('ask-2'),
      ]
      return [first?.origin, second?.origin]
    })
  )
  expect(kept).toEqual([{ ...chat, asStaff: true }, chat])
})

test('a call is held in an open organisation, for somebody who still has an account', async () => {
  const client = migrated()
  await executeRawOn('sqlite', client, sql`PRAGMA foreign_keys = ON`)
  const hold = (id: string, requestedById?: string) =>
    as(
      client,
      reachOfStaff(app),
      ApprovalRepository.use((rows) =>
        rows.insertApprovalRow({ ...HELD, id, requestedById, organizationId: 'org-feldspar' })
      ).pipe(Effect.orElseSucceed(() => 'refused' as const))
    )
  expect(await hold('open')).toBe('kept')
  expect(await hold('nobody-left', 'marc')).toBe('asker-gone')
  await executeRawOn('sqlite', client, sql`UPDATE auth_organization SET erasing_since = 1`)
  expect(await hold('being-erased')).toBe('refused')
})
