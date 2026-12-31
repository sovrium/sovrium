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
import { AdminAgentConversationsRepository } from '@/application/ports/repositories/agents/admin-agent-conversations-repository'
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
import { AdminAgentConversationsRepositoryLive } from './admin-agent-conversations-repository-live'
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
  client.run(
    `INSERT INTO auth_user (id, name, email, created_at, updated_at) VALUES ('nadia', 'Nadia', 'nadia@example.com', 0, 0)`
  )
  for (const [id, organization] of [
    ['of-a', 'org-a'],
    ['of-b', 'org-b'],
    ['of-none', null],
  ] as const) {
    client.run(
      `INSERT INTO system_ai_conversations (id, user_id, agent_name, created_at, updated_at, organization_id) VALUES (?, 'nadia', 'front-desk', 0, 0, ?)`,
      [id, organization]
    )
  }
})

const as = <A, E>(
  reach: OrganizationReach,
  program: Effect.Effect<A, E, AdminAgentConversationsRepository | OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      withinReach(reach),
      Effect.provide(AdminAgentConversationsRepositoryLive),
      Effect.provideService(Database, {
        client: orm as unknown as PortableDb,
        dialect: dialectOf('sqlite'),
      })
    )
  )

const HERS = reachOfOrganization(app, { id: 'org-b' })
const ALL = ['of-a', 'of-b', 'of-none']

/** The conversations one caller is listed, those she opens, and how many she is told of. */
const everyRead = Effect.gen(function* () {
  const repository = yield* AdminAgentConversationsRepository
  const listed = yield* repository.listConversations({ agentName: 'front-desk', limit: 10 })
  const opened = yield* Effect.forEach(ALL, (id) => repository.getConversation('front-desk', id))
  return {
    listed: listed.map(({ id }) => id).toSorted(),
    opened: opened.flatMap((row) => (row === undefined ? [] : [row.id])),
    counted: yield* repository.countConversations('front-desk'),
  }
})

describe('the conversations with an assistant, in the console', () => {
  test('are those of one organisation for a key naming it', async () => {
    expect(await as(HERS, everyRead)).toEqual({ listed: ['of-b'], opened: ['of-b'], counted: 1 })
  })

  test('are all of them for staff, and in an app without organisations', async () => {
    for (const reach of [reachOfStaff(app), NEUTRAL_REACH]) {
      expect(await as(reach, everyRead)).toEqual({ listed: ALL, opened: ALL, counted: 3 })
    }
  })

  test('are none for a key whose organisation is no longer its own', async () => {
    expect(await as(reachOfNobody(app), everyRead)).toEqual({ listed: [], opened: [], counted: 0 })
  })
})
