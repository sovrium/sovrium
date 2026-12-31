/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The authors of the decisions on the activity feed, read from the accounts of
 * a real database: today's name, nobody once the account is gone, one query for
 * a whole feed, and a failure when the accounts cannot be read.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Context, Effect, Layer, Result } from 'effect'
import {
  ApprovalDatabaseError,
  ApprovalRepository,
} from '@/application/ports/repositories/ai/approval-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { ApprovalRepositoryLive } from '@/infrastructure/database/repositories/ai/approval-repository-live'
import { withDecisionAuthors } from './decision-authors'
import type { ActivityEntry } from '@/application/ports/services/agent-approval-store'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const sqlite = new SqliteDatabase(':memory:')
migrate(drizzle({ client: sqlite }), {
  migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite'),
})
const statements: string[] = []
const client = makeSerializedSqliteClient(sqlite, {
  logQuery: (query: string) => {
    statements.push(query)
  },
}) as unknown as PortableDb

afterAll(() => sqlite.close())

const rows = Context.get(
  Effect.runSync(
    Effect.scoped(
      Layer.build(
        ApprovalRepositoryLive.pipe(
          Layer.provide(Layer.succeed(Database, { client, dialect: dialectOf('sqlite') }))
        )
      )
    )
  ),
  ApprovalRepository
)

const authored = (entries: ReadonlyArray<ActivityEntry>, repo = rows) =>
  Effect.runPromise(
    Effect.result(
      withDecisionAuthors(entries).pipe(Effect.provideService(ApprovalRepository, repo))
    )
  )

const open = (id: string, name: string) =>
  sqlite.run(
    'INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
    [id, name, `${id}@desk.example`]
  )

const decision = (id: string, decidedById: string): ActivityEntry => ({
  id,
  action: 'approval.approved',
  approvalId: `call-${id}`,
  agentName: 'refund-clerk',
  decidedById,
  runStartedById: 'omar',
  createdAt: '2026-12-25T09:00:00.000Z',
})

const agentAction: ActivityEntry = {
  id: 'act',
  action: 'record.read',
  agentName: 'refund-clerk',
  actor: { type: 'agent', name: 'refund-clerk' },
  targetTable: 'refunds',
  recordId: undefined,
  runStartedById: 'omar',
  createdAt: '2026-12-25T09:00:00.000Z',
}

const actorsOf = async (entries: ReadonlyArray<ActivityEntry>) =>
  Result.getOrThrow(await authored(entries)).map((entry) => entry.actor)

describe('withDecisionAuthors', () => {
  test('names each author as her account reads now, the entries in their order', async () => {
    open('ines', 'Inès Garnier')
    open('mia', 'Mia Laurent')
    const feed = [decision('1', 'mia'), agentAction, decision('2', 'ines')]
    expect(await actorsOf(feed)).toEqual([
      { id: 'mia', name: 'Mia Laurent', email: 'mia@desk.example' },
      { type: 'agent', name: 'refund-clerk' },
      { id: 'ines', name: 'Inès Garnier', email: 'ines@desk.example' },
    ])

    sqlite.run("UPDATE auth_user SET name = 'Mia Haddad' WHERE id = 'mia'")
    expect((await actorsOf(feed))[0]).toMatchObject({ name: 'Mia Haddad' })
  })

  test('names nobody once the account is gone, and keeps no id of hers', async () => {
    open('lea', 'Léa Fontaine')
    const feed = [decision('3', 'lea')]
    expect(await actorsOf(feed)).toEqual([expect.objectContaining({ id: 'lea' })])
    sqlite.run("DELETE FROM auth_user WHERE id = 'lea'")
    const [entry] = Result.getOrThrow(await authored(feed))
    expect(entry).toMatchObject({ approvalId: 'call-3', actor: null })
    expect(JSON.stringify(entry)).not.toContain('lea')
  })

  test('reads the accounts of a whole feed in one query, and none for a feed with no decision', async () => {
    const feed = Array.from({ length: 40 }, (_, at) =>
      decision(`many-${at}`, at % 2 === 0 ? 'mia' : 'ines')
    )
    const before = statements.length
    await authored(feed)
    expect(statements.length - before).toBe(1)
    await authored([agentAction])
    await authored([])
    expect(statements.length - before).toBe(1)
  })

  test('fails when the accounts cannot be read, rather than naming nobody', async () => {
    const answer = await authored([decision('4', 'mia')], {
      ...rows,
      lookupUserIdentities: () => Effect.fail(new ApprovalDatabaseError({ cause: 'reset' })),
    })
    expect(Result.isFailure(answer)).toBe(true)
  })
})
