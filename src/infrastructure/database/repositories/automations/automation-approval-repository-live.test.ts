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
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { scrubRuns } from '@/infrastructure/database/account-purge-run-scrub'
import { withholdRunInTransaction } from '@/infrastructure/database/automation-run-withhold'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { ApprovalRepositoryLive } from '@/infrastructure/database/repositories/ai/approval-repository-live'
import {
  AutomationApprovalRepositoryLive,
  expiredPendingCondition,
  pendingClaimCondition,
  pendingQuorumCondition,
} from './automation-approval-repository-live'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

/**
 * The two predicates the approval timeout rests on, compiled through drizzle's
 * own dialect so both the SQL text AND the bound parameters are asserted.
 *
 * `pendingClaimCondition` is what makes a resolution a compare-and-set: a
 * person, the minute sweep, the on-demand route and a second server can all
 * reach one request at once, and only the UPDATE whose WHERE still sees
 * `pending` may resume or end its run. Losing the `status` half would let two
 * of them each resume the run — nothing else in the suite would notice.
 *
 * `expiredPendingCondition` carries the sweep's cursor. Without it a page is
 * always the OLDEST expired rows, and the requests a sweep leaves open
 * (`onTimeout: escalate`, no `onTimeout`) are exactly those, so enough of them
 * would starve every newer timeout.
 */
const compile = (condition: SQL | undefined): { sql: string; params: unknown[] } => {
  if (condition === undefined) throw new Error('condition is undefined')
  const { sql, params } = new PgDialect().sqlToQuery(condition)
  // Drop the table qualifier: it names the PostgreSQL or the SQLite table,
  // whichever dialect this process resolved first. The parentheses stay — the
  // cursor's `or` must be grouped under the `and`s, or it would match every
  // row past the cursor whatever its status.
  return { sql: sql.replaceAll(/"[a-z_.]+"\./g, ''), params }
}

describe('pendingClaimCondition', () => {
  test('matches the one request, and only while it is still pending', () => {
    const { sql, params } = compile(pendingClaimCondition('req-1'))
    expect(sql).toBe('(("id" = $1) and ("status" = $2))')
    expect(params).toEqual(['req-1', 'pending'])
  })
})

describe('expiredPendingCondition', () => {
  const now = new Date('2026-09-27T12:00:00.000Z')

  test('without a cursor: pending, linked to a run, deadline at or before now', () => {
    const { sql, params } = compile(expiredPendingCondition({ now }))
    expect(sql).toBe('(("status" = $1) and (("run_id" is not null)) and ("expires_at" <= $2))')
    expect(params[0]).toBe('pending')
    expect(params).toHaveLength(2)
  })

  test('with a cursor: only the rows after it in (expiresAt, id) order', () => {
    const after = { expiresAt: new Date('2026-09-27T11:00:00.000Z'), id: 'req-9' }
    const { sql, params } = compile(expiredPendingCondition({ now, after }))
    expect(sql).toBe(
      '(("status" = $1) and (("run_id" is not null)) and ("expires_at" <= $2) and ' +
        '((("expires_at" > $3) or ((("expires_at" = $4) and ("id" > $5))))))'
    )
    expect(params).toHaveLength(5)
    expect(params[4]).toBe('req-9')
    // The cursor's instant is bound twice, never inlined.
    expect(params[2]).toEqual(params[3])
    expect(sql).not.toContain('req-9')
  })
})

const DUE = new Date('2026-09-27T12:00:00.000Z').getTime()

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  // The writers below take a transaction; a bare client stands for one here.
  return { client, db: orm as unknown as PortableDb, tx: orm as unknown as PortableTx }
}

/** A run waiting on one pending request whose reminder is due. */
const insertPending = (client: SqliteDatabase, id: string, runId: string) => {
  client.run(
    `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES (?, 'a1', 'waiting-approval', ?)`,
    [runId, DUE]
  )
  client.run(
    `INSERT INTO system_automation_approval_requests (id, run_id, step_index, status, created_at, next_reminder_at) VALUES (?, ?, 0, 'pending', ?, ?)`,
    [id, runId, DUE, DUE]
  )
}

/** The request's stored next reminder. */
const nextReminderOf = (client: SqliteDatabase, id: string): unknown =>
  client
    .query<{ next_reminder_at: unknown }, [string]>(
      'SELECT next_reminder_at FROM system_automation_approval_requests WHERE id = ?'
    )
    .get(id)?.next_reminder_at

/**
 * Every move off `pending` empties the request's next reminder, so the
 * reminder sweep's due read never meets a decided request — a real SQLite
 * database, migrated by the shipped migrations, so the column and the index
 * are the ones a server runs on.
 */
describe('a decided request has no reminder left to fall due', () => {
  test.each(['approved', 'rejected', 'cancelled'])('resolved %s', async (status) => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-1', 'run-1')
    const resolved = await Effect.runPromise(
      Effect.gen(function* () {
        const approvals = yield* AutomationApprovalRepository
        return yield* approvals.resolvePending({ id: 'req-1', status })
      }).pipe(
        Effect.provide(AutomationApprovalRepositoryLive),
        Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
      )
    )
    expect(resolved).toBe(status)
    expect(nextReminderOf(client, 'req-1')).toBeNull()
  })

  test('rejected by an account erasure', async () => {
    const { client, tx } = migratedDatabase()
    insertPending(client, 'req-2', 'run-2')
    await scrubRuns({ tx, dialect: dialectOf('sqlite') }, ['run-2'])
    const row = client
      .query<{ status: string }, []>('SELECT status FROM system_automation_approval_requests')
      .get()
    expect(row?.status).toBe('rejected')
    expect(nextReminderOf(client, 'req-2')).toBeNull()
  })

  test('withheld with its confidential run', async () => {
    const { client, tx } = migratedDatabase()
    insertPending(client, 'req-3', 'run-3')
    await withholdRunInTransaction(tx, { runId: 'run-3', note: 'withheld', onlyIfMarked: false })
    expect(nextReminderOf(client, 'req-3')).toBeNull()
  })

  test('an agent approval moved off pending', async () => {
    const { client, db } = migratedDatabase()
    client.run(
      `INSERT INTO system_automation_approval_requests (id, step_index, agent_name, action_payload, status, created_at, next_reminder_at) VALUES ('req-4', 0, 'triage', '{}', 'pending', ?, ?)`,
      [DUE, DUE]
    )
    await Effect.runPromise(
      Effect.gen(function* () {
        const approvals = yield* ApprovalRepository
        yield* approvals.updateApprovalRow({
          id: 'req-4',
          status: 'approved',
          agentName: 'triage',
          actionPayload: {},
          actionExecuted: true,
          timeoutSeconds: 60,
          escalated: false,
          executedAs: undefined,
          escalatedTo: undefined,
          expiresAtMs: DUE,
          requestedById: undefined,
        })
      }).pipe(
        Effect.provide(ApprovalRepositoryLive),
        Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
      )
    )
    expect(nextReminderOf(client, 'req-4')).toBeNull()
  })
})

/** Reschedule request `req-5`'s next reminder through the live repository. */
const reschedule = (db: PortableDb, input: { remindersSent: number; next: Date | null }) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const approvals = yield* AutomationApprovalRepository
      yield* approvals.rescheduleReminder({ id: 'req-5', ...input })
    }).pipe(
      Effect.provide(AutomationApprovalRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

describe('rescheduleReminder', () => {
  test('stores the new due time, or none once the plan is spent', async () => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-5', 'run-5')
    await reschedule(db, { remindersSent: 0, next: new Date(DUE + 3_600_000) })
    expect(nextReminderOf(client, 'req-5')).toBe(DUE + 3_600_000)
    await reschedule(db, { remindersSent: 0, next: null })
    expect(nextReminderOf(client, 'req-5')).toBeNull()
  })

  test('leaves a request alone once a reminder was claimed meanwhile', async () => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-5', 'run-5')
    await reschedule(db, { remindersSent: 1, next: null })
    expect(nextReminderOf(client, 'req-5')).toBe(DUE)
  })
})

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

/** Three accounts a committee request reaches. */
const seedAccounts = (client: SqliteDatabase) => {
  for (const id of ['u-alice', 'u-bob', 'u-carol']) {
    client.run(
      `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`,
      [id, id, `${id}@committee.test`, DUE, DUE]
    )
  }
}

const raise = (db: PortableDb, required: number) =>
  withApprovals(db, (approvals) =>
    approvals.insertPending({
      message: 'Approve the purchase?',
      stepIndex: 0,
      runId: undefined,
      timeoutSeconds: undefined,
      expiresAt: undefined,
      approvers: undefined,
      quorum: { required, electorate: ['u-alice', 'u-bob', 'u-carol'] },
    })
  )
const vote = (
  db: PortableDb,
  requestId: string,
  userId: string,
  { approved, cannotAnswer = new Set() }: { approved: boolean; cannotAnswer?: ReadonlySet<string> }
) =>
  withApprovals(db, (approvals) =>
    approvals.castVote({
      requestId,
      userId,
      decision: approved ? 'approved' : 'rejected',
      cannotAnswer,
    })
  )

/**
 * A request requiring a quorum, raised with its electorate, then answered: each
 * account once, the votes counted, and the request decided by the answer that
 * reaches the quorum or leaves too few to reach it.
 */
describe('a quorum of approvers', () => {
  test('counts each account once and decides at the quorum', async () => {
    const { client, db } = migratedDatabase()
    seedAccounts(client)
    const id = String(await raise(db, 2))
    expect(await vote(db, id, 'u-alice', { approved: true })).toEqual({
      kind: 'counted',
      tally: { approvals: 1, rejections: 0, required: 2 },
    })
    expect(await vote(db, id, 'u-alice', { approved: false })).toEqual({
      kind: 'already-answered',
      held: 'approved',
    })
    expect(await vote(db, id, 'u-dave', { approved: true })).toEqual({ kind: 'not-an-approver' })
    expect(await vote(db, id, 'u-bob', { approved: true })).toEqual({
      kind: 'counted',
      tally: { approvals: 2, rejections: 0, required: 2 },
      decided: 'approved',
    })
    expect(await vote(db, id, 'u-carol', { approved: true })).toEqual({
      kind: 'closed',
      status: 'approved',
    })
    expect(await vote(db, id, 'u-alice', { approved: true })).toEqual({
      kind: 'closed',
      status: 'approved',
      held: 'approved',
    })
    expect(await withApprovals(db, (approvals) => approvals.listAnsweredVoters(id))).toEqual(
      new Set(['u-alice', 'u-bob'])
    )
  })

  test('rejects once too few are left, an erased approver leaving the count it could reach', async () => {
    const { client, db } = migratedDatabase()
    seedAccounts(client)
    const id = String(await raise(db, 3))
    await vote(db, id, 'u-alice', { approved: true })
    client.run('PRAGMA foreign_keys = ON')
    client.run(`DELETE FROM auth_user WHERE id = 'u-carol'`)
    expect(await vote(db, id, 'u-bob', { approved: true })).toEqual({
      kind: 'counted',
      tally: { approvals: 2, rejections: 0, required: 3 },
      decided: 'rejected',
    })
    expect(await withApprovals(db, (approvals) => approvals.tallyVotes(id))).toEqual({
      approvals: 2,
      rejections: 0,
      required: 3,
    })
  })

  test('an approver who can no longer answer leaves the count, and judging again rejects with nobody stamped', async () => {
    const { client, db } = migratedDatabase()
    seedAccounts(client)
    const id = String(await raise(db, 3))
    await vote(db, id, 'u-alice', { approved: true })
    const rejudge = (cannotAnswer: ReadonlySet<string>) =>
      withApprovals(db, (approvals) => approvals.rejudgeQuorum({ requestId: id, cannotAnswer }))
    expect(await rejudge(new Set())).toBeUndefined()
    expect(await rejudge(new Set(['u-carol']))).toBe('rejected')
    expect(await rejudge(new Set(['u-carol']))).toBeUndefined()
    const row = client
      .query('SELECT status, approved_by_id FROM system_automation_approval_requests WHERE id = ?')
      .get(id)
    expect(row).toEqual({ status: 'rejected', approved_by_id: null })
    expect(await withApprovals(db, (approvals) => approvals.listVoters(id))).toEqual(
      expect.arrayContaining([
        { userId: 'u-alice', decision: 'approved' },
        { userId: 'u-carol', decision: null },
      ])
    )
  })

  test('an approval that decides nothing but leaves the count out of reach rejects, stamping nobody', async () => {
    const { client, db } = migratedDatabase()
    seedAccounts(client)
    const id = String(await raise(db, 3))
    expect(
      await vote(db, id, 'u-alice', { approved: true, cannotAnswer: new Set(['u-bob']) })
    ).toEqual({
      kind: 'counted',
      tally: { approvals: 1, rejections: 0, required: 3 },
      decided: 'rejected',
    })
    const row = client
      .query('SELECT approved_by_id FROM system_automation_approval_requests WHERE id = ?')
      .get(id)
    expect(row).toEqual({ approved_by_id: null })
  })

  test('a request the first answer decides has no tally', async () => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-any', 'run-any')
    expect(await withApprovals(db, (approvals) => approvals.tallyVotes('req-any'))).toBeUndefined()
  })
})

describe('the quorum sweep pages through every pending request', () => {
  test('without a cursor: pending, requiring a quorum, linked to a run', () => {
    const { sql, params } = compile(pendingQuorumCondition())
    expect(sql).toBe(
      '(("status" = $1) and (("required_approvals" is not null)) and (("run_id" is not null)))'
    )
    expect(params).toEqual(['pending'])
  })

  test('with a cursor: only the rows after it in (createdAt, id) order', () => {
    const { sql, params } = compile(
      pendingQuorumCondition({ createdAt: new Date(DUE), id: 'req-9' })
    )
    expect(sql).toContain('(("created_at" > $2) or ((("created_at" = $3) and ("id" > $4))))')
    expect(params.at(-1)).toBe('req-9')
  })

  test('reads a page, then the page past it, until none is left', async () => {
    const { client, db } = migratedDatabase()
    seedAccounts(client)
    const raised = await Promise.all(
      ['run-q1', 'run-q2', 'run-q3'].map(async (runId) => {
        client.run(
          `INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES (?, 'a1', 'waiting-approval', ?)`,
          [runId, DUE]
        )
        return String(
          await withApprovals(db, (approvals) =>
            approvals.insertPending({
              message: 'Approve the purchase?',
              stepIndex: 0,
              runId,
              timeoutSeconds: undefined,
              expiresAt: undefined,
              approvers: undefined,
              quorum: { required: 2, electorate: ['u-alice', 'u-bob'] },
            })
          )
        )
      })
    )
    const first = await withApprovals(db, (approvals) => approvals.listPendingQuorum({ limit: 2 }))
    const last = first.at(-1)
    if (last === undefined) throw new Error('no first page')
    const second = await withApprovals(db, (approvals) =>
      approvals.listPendingQuorum({
        limit: 2,
        after: { createdAt: last.createdAt, id: last.id },
      })
    )
    expect(first).toHaveLength(2)
    expect([...first, ...second].map((row) => row.id).toSorted()).toEqual(raised.toSorted())
  })
})
