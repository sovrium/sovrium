/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs flood protection holds: the count of an automation's starts in a
 * trailing window (one read of the composite index on `automation_id` and
 * `created_at`, over the runs of one organisation, or of none, in an app
 * serving several), the held runs of an automation oldest first, their claim for
 * a release and their discard (each by compare-and-set on `held`, so a run is
 * released or discarded once), and the page the retention sweep reads (the
 * composite index on `status` and `created_at`, by cursor).
 */

import { and, asc, count, eq, gt, gte, lt, or, sql } from 'drizzle-orm'
import {
  AutomationRunDatabaseError,
  type AutomationRunRepository,
  type HeldRunRow,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { readWithheld, wordOf } from '@/domain/models/app/automations/run-withheld-values-service'
import { ownedFromNow } from '@/infrastructure/database/automation-run-lease'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as approvalsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as approvalsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { hasNoLine } from '@/infrastructure/database/mail-led-runs-lines'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { ownedWhereFiled } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { RunOwnerShape } from '@/application/ports/services/run-owner'
import type { MembersOverDatabaseWith } from '@/infrastructure/database/drizzle/layer'

const runs = resolveDialectSchema(automationRunsPg, automationRunsSqlite)
const requests = resolveDialectSchema(approvalsPg, approvalsSqlite)

const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

/** The status of a run flood protection holds. */
const HELD = 'held'

type Members = MembersOverDatabaseWith<typeof AutomationRunRepository, RunOwnerShape>

const heldColumns = {
  id: runs.id,
  automationId: runs.automationId,
  triggerName: runs.triggerName,
  triggerData: runs.triggerData,
  messageRunId: runs.messageRunId,
  handedValues: runs.handedValues,
  createdAt: runs.createdAt,
}

const toHeldRow = ({
  handedValues,
  ...row
}: {
  readonly id: string
  readonly automationId: string
  readonly triggerName: string | null
  readonly triggerData: unknown
  readonly messageRunId: string | null
  readonly handedValues: unknown
  readonly createdAt: Date
}): HeldRunRow => ({
  ...row,
  word: wordOf(readWithheld(handedValues)),
  createdAt: new Date(row.createdAt),
})

/** The cursor condition: after `after` in (`created_at`, `id`) order. */
const pastCursor = (after: { readonly createdAt: Date; readonly id: string } | undefined) =>
  after === undefined
    ? []
    : [
        or(
          gt(runs.createdAt, after.createdAt),
          and(eq(runs.createdAt, after.createdAt), gt(runs.id, after.id))
        ),
      ]

/**
 * Cancel the pending approval request a burst raised on its first held run
 * `runId`, once that run is released or discarded: it has nothing left to
 * decide. Nothing happens to a request already decided, nor on another run.
 */
const closeBurstRequest = async (
  db: Parameters<Members['claimHeldRun']>[0],
  runId: string
): Promise<void> => {
  await db
    .update(requests)
    .set({ status: 'cancelled', nextReminderAt: null })
    .where(and(eq(requests.runId, runId), eq(requests.status, 'pending')))
}

/** The members of the run repository this module implements. */
export const heldRunMembers: Pick<
  Members,
  'countStartsSince' | 'listHeldRuns' | 'claimHeldRun' | 'discardHeldRun' | 'listHeldBefore'
> = {
  countStartsSince: (db, dialect) => (input) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const rows = await db
          .select({
            started: count(),
            held: sql<number>`COALESCE(SUM(CASE WHEN ${runs.status} = ${HELD} THEN 1 ELSE 0 END), 0)`,
          })
          .from(runs)
          .where(
            and(
              eq(runs.automationId, input.automationId),
              gte(runs.createdAt, input.since),
              ownedWhereFiled(limited, runs.organizationId)
            )
          )
        const row = rows[0]
        return { started: Number(row?.started ?? 0), held: Number(row?.held ?? 0) }
      })
    ),

  listHeldRuns: (db, dialect) => (input) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const rows = await db
          .select(heldColumns)
          .from(runs)
          .where(
            and(
              eq(runs.automationId, input.automationId),
              eq(runs.status, HELD),
              ...(input.runId === undefined ? [] : [eq(runs.id, input.runId)]),
              input.ofOneBurst === true ? ownedWhereFiled(limited, runs.organizationId) : undefined,
              ...pastCursor(input.after)
            )
          )
          .orderBy(asc(runs.createdAt), asc(runs.id))
          .limit(input.limit)
        return rows.map(toHeldRow)
      })
    ),

  claimHeldRun: (db, _dialect, owner) => (id) =>
    wrap(async () => {
      const claimed = await db
        .update(runs)
        .set({ status: 'running', startedAt: new Date(), ...ownedFromNow(owner.name) })
        // One to be deleted with the message that led to it is not released.
        .where(and(eq(runs.id, id), eq(runs.status, HELD), hasNoLine(db, runs.id)))
        .returning({ id: runs.id })
      if (claimed.length === 0) return false
      // Released another way (the shell), the burst's first run leaves its
      // approval request nothing to decide. A decided request is no longer pending.
      await closeBurstRequest(db, id)
      return true
    }),

  discardHeldRun: (db) => (input) =>
    wrap(async () => {
      const discarded = await db
        .update(runs)
        .set({
          status: 'cancelled',
          error: input.error,
          triggerData: null,
          // It never ran, so its error is the engine's own sentence, which says no password.
          handedValues: { follows: true },
          writeMark: null,
          completedAt: new Date(),
        })
        .where(and(eq(runs.id, input.id), eq(runs.status, HELD)))
        .returning({ id: runs.id })
      if (discarded.length === 0) return false
      // The burst's approval request, raised on its first held run, has nothing left to release.
      await closeBurstRequest(db, input.id)
      return true
    }),

  listHeldBefore: (db) => (input) =>
    wrap(async () => {
      const { after } = input
      const rows = await db
        .select(heldColumns)
        .from(runs)
        .where(and(eq(runs.status, HELD), lt(runs.createdAt, input.before), ...pastCursor(after)))
        .orderBy(asc(runs.createdAt), asc(runs.id))
        .limit(input.limit)
      return rows.map(toHeldRow)
    }),
}
