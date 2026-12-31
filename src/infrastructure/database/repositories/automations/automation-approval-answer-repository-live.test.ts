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
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AutomationApprovalRepositoryLive } from './automation-approval-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const AT = new Date('2026-11-11T09:00:00.000Z').getTime()

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  return { client, db: orm as unknown as PortableDb }
}

/** Run one repository call against a migrated database. */
const withApprovals = <A>(
  db: PortableDb,
  call: (
    approvals: typeof AutomationApprovalRepository.Service
  ) => Effect.Effect<A, unknown, OrganizationBoundary>
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* call(yield* AutomationApprovalRepository)
    }).pipe(
      withinReach(NEUTRAL_REACH),
      Effect.provide(AutomationApprovalRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

/** Two approvers, the purchase automation and two runs of it waiting on a request. */
const seed = (client: SqliteDatabase) => {
  for (const id of ['u-alice', 'u-bob']) {
    client.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
      [id, id, `${id}@committee.test`, AT, AT]
    )
  }
  client.run(
    `INSERT INTO system_automation_definitions (id, name, "trigger", actions, created_at, updated_at) VALUES ('def-1', 'approve-purchase', '{}', '[]', ?, ?)`,
    [AT, AT]
  )
  for (const runId of ['run-1', 'run-2']) {
    client.run(
      `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES (?, 'def-1', 'waiting-approval', ?)`,
      [runId, AT]
    )
  }
}

describe("a person's approval answers, for her account export", () => {
  test('lists her quorum votes and the requests her answer decided, never an agent approval or another approver', async () => {
    const { client, db } = migratedDatabase()
    seed(client)
    const committee = String(
      await withApprovals(db, (approvals) =>
        approvals.insertPending({
          message: 'Approve the purchase?',
          stepIndex: 0,
          runId: 'run-1',
          timeoutSeconds: undefined,
          expiresAt: undefined,
          approvers: undefined,
          quorum: { required: 2, electorate: ['u-alice', 'u-bob'] },
        })
      )
    )
    const single = String(
      await withApprovals(db, (approvals) =>
        approvals.insertPending({
          message: 'Approve the refund?',
          stepIndex: 0,
          runId: 'run-2',
          timeoutSeconds: undefined,
          expiresAt: undefined,
          approvers: undefined,
        })
      )
    )
    await withApprovals(db, (approvals) =>
      approvals.castVote({
        requestId: committee,
        userId: 'u-alice',
        decision: 'rejected',
        cannotAnswer: new Set(),
      })
    )
    await withApprovals(db, (approvals) =>
      approvals.castVote({
        requestId: committee,
        userId: 'u-bob',
        decision: 'approved',
        cannotAnswer: new Set(),
      })
    )
    await withApprovals(db, (approvals) =>
      approvals.resolvePending({ id: single, status: 'approved', approvedById: 'u-alice' })
    )
    // An agent's approval records no answerer: it is nobody's answer.
    client.run(
      `INSERT INTO system_automation_approval_requests (id, step_index, status, created_at, responded_at) VALUES ('agent-1', 0, 'approved', ?, ?)`,
      [AT, AT]
    )

    const answers = await withApprovals(db, (approvals) => approvals.listAnswersOf('u-alice'))

    expect(
      answers.map(({ requestId, automation, answer }) => ({ requestId, automation, answer }))
    ).toEqual(
      expect.arrayContaining([
        { requestId: committee, automation: 'approve-purchase', answer: 'reject' },
        { requestId: single, automation: 'approve-purchase', answer: 'approve' },
      ])
    )
    expect(answers).toHaveLength(2)
    expect(answers.every((answer) => answer.answeredAt instanceof Date)).toBe(true)
    expect(answers.map((answer) => answer.answeredAt.getTime()).toSorted((a, b) => b - a)).toEqual(
      answers.map((answer) => answer.answeredAt.getTime())
    )
  })
})
