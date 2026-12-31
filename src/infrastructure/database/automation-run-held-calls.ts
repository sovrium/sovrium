/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs of a `history: 'none'` trigger kept for the call an agent of theirs
 * holds for approval.
 *
 * Such a run keeps no row once it succeeds. The request its agent raised goes
 * with the run, though, and an erasure finds the request through the run: so the
 * run keeps its row, without data or steps, for as long as somebody has yet to
 * answer. The daily run sweep then deletes it with the request, answered,
 * expired or closed by an erasure, and counts the run like the others.
 *
 * Such a row carries a mark of its own ({@link HELD_ROW_REF}), set as it is kept.
 * The sweep goes by the mark alone: a run recorded under another history stays,
 * whatever its trigger says now, and a marked one goes even if its trigger was
 * switched, renamed or removed since.
 */

import { and, eq, gt, inArray, isNotNull, isNull, notExists, or, type SQL } from 'drizzle-orm'
import { HELD_ROW_REF } from '@/domain/models/app/automations/run-named-people-service'
import {
  unkeptRunDurationMs,
  unkeptRunHour,
} from '@/domain/models/app/automations/unkept-run-service'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as requestsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationRunRefs as refsPg } from '@/infrastructure/database/drizzle/schema/automation-run-refs'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as requestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { automationRunRefs as refsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-run-refs'
import { inReadWriteTransaction } from '@/infrastructure/database/read-write-sweep'
import { countUnkeptRunOn } from '@/infrastructure/database/repositories/automations/automation-unkept-run-repository-live'
import { inTurn } from './sql/statement-slices'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const automationDefinitions = resolveDialectSchema(definitionsPg, definitionsSqlite)
const automationRuns = resolveDialectSchema(runsPg, runsSqlite)
const automationRunRefs = resolveDialectSchema(refsPg, refsSqlite)
const automationApprovalRequests = resolveDialectSchema(requestsPg, requestsSqlite)

/** The runs whose agents raised a request, those meeting `which`. */
const runsAsking = (db: PortableDb, which?: Readonly<SQL>) =>
  db
    .select({ run: automationApprovalRequests.agentRunId })
    .from(automationApprovalRequests)
    .where(and(isNotNull(automationApprovalRequests.agentRunId), which))

/** Whether a request still waits for its answer at `now`. */
const isAwaited = (now: Readonly<Date>) =>
  and(
    eq(automationApprovalRequests.status, 'pending'),
    or(isNull(automationApprovalRequests.expiresAt), gt(automationApprovalRequests.expiresAt, now))
  )

/** The run `runId`, unless one of its agents holds a call that still waits for its answer. */
export const unlessCallHeld = (db: PortableDb, runId: string) =>
  and(
    eq(automationRuns.id, runId),
    notExists(
      runsAsking(db, and(eq(automationApprovalRequests.agentRunId, runId), isAwaited(new Date())))
    )
  )

/** The refs of the run `runId`, unless one of its agents raised a request, which quotes what it read. */
export const refsUnlessAsked = (db: PortableDb, runId: string) =>
  and(
    eq(automationRunRefs.runId, runId),
    notExists(runsAsking(db, eq(automationApprovalRequests.agentRunId, runId)))
  )

/** How many runs one transaction drops. */
const BATCH_SIZE = 200

/** The runs none of whose agents holds a call that still waits for its answer at `now`. */
const awaitsNothing = (db: PortableDb, now: Readonly<Date>) =>
  notExists(
    runsAsking(
      db,
      and(eq(automationApprovalRequests.agentRunId, automationRuns.id), isAwaited(now))
    )
  )

/**
 * Drop the runs kept for a held call alone, once none of their calls waits any
 * more, and count them in their automation's hour.
 *
 * @param now - the instant a request is expired at.
 * @returns how many runs were dropped.
 */
export const dropRunsNoLongerHeld = async (
  database: DatabaseService,
  now: Readonly<Date> = new Date()
): Promise<number> => {
  const { client } = database
  const over = await client
    .select({ id: automationRuns.id, automation: automationDefinitions.name })
    .from(automationRunRefs)
    .innerJoin(automationRuns, eq(automationRuns.id, automationRunRefs.runId))
    .innerJoin(automationDefinitions, eq(automationDefinitions.id, automationRuns.automationId))
    .where(and(eq(automationRunRefs.tableName, HELD_ROW_REF), awaitsNothing(client, now)))
    .limit(BATCH_SIZE)
  if (over.length === 0) return 0
  const names = new Map(over.map((run) => [run.id, run.automation]))
  const gone = await inReadWriteTransaction(database, async (tx) => {
    const dropped = await tx
      .delete(automationRuns)
      .where(and(inArray(automationRuns.id, [...names.keys()]), awaitsNothing(tx, now)))
      .returning({
        id: automationRuns.id,
        startedAt: automationRuns.startedAt,
        completedAt: automationRuns.completedAt,
      })
    await inTurn(dropped, async ({ id, startedAt, completedAt }) => {
      const automationName = names.get(id)
      if (automationName === undefined || startedAt === null || completedAt === null) return
      await countUnkeptRunOn(tx, database.dialect, {
        automationName,
        hour: unkeptRunHour(completedAt),
        durationMs: unkeptRunDurationMs(startedAt, completedAt),
        clientError: false,
      })
    })
    return dropped.length
  })
  return gone === 0 ? 0 : gone + (await dropRunsNoLongerHeld(database, now))
}
