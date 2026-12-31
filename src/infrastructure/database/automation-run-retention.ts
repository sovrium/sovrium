/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, lt, notExists, notInArray, or } from 'drizzle-orm'
import { zonedStartOfDayDaysBefore } from '@/domain/kernel/time/zoned-calendar'
import { unkeptRunHour } from '@/domain/models/app/automations/unkept-run-service'
import { parseSovriumAutomationRunRetentionDays } from '@/domain/models/process-env/automations'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { automationRuns as runsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as approvalsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationUnkeptRuns as unkeptPg } from '@/infrastructure/database/drizzle/schema/automation-unkept-runs'
import { automationRuns as runsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as approvalsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { automationUnkeptRuns as unkeptSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-unkept-runs'
import {
  RetentionSweepFailure,
  inReadWriteTransaction,
} from '@/infrastructure/database/read-write-sweep'
import { logInfo } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { holdErasuresOverRequests } from './approval-request-erasure-sweep'
import { holdErasuresOverRuns } from './automation-run-erasure-sweep'
import { dropRunsNoLongerHeld } from './automation-run-held-calls'
import type { RunPeopleApp } from '@/domain/models/app/automations/run-named-people-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The run-history retention EXECUTOR: `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`.
 *
 * Deletes every run that ENDED and was created before the window — midnight,
 * operator timezone, that many days before today — with its steps, references,
 * parked steps and approval requests (all `ON DELETE CASCADE` on the run). A
 * run still queued, running or waiting is never deleted: deleting it would
 * strand an approver or a delayed step. One exception, measured: an approved
 * run resumes as a NEW run row and its paused parent keeps `waiting-approval`
 * for ever, so a `waiting-approval` run whose approval request is no longer
 * pending counts as ended — otherwise every approved run would be kept.
 *
 * Unset, the window is ninety days: a public webhook can start a run per
 * call, so history that grows for ever is a disk an anonymous caller fills.
 * `36500` keeps a century. Batched like the table sweep; the Drizzle
 * builder encodes `created_at` per dialect (`timestamptz` on PostgreSQL, an
 * INTEGER of milliseconds on SQLite). Each batch's delete runs in a
 * transaction opened READ WRITE (`read-write-sweep.ts`), so the sweep keeps
 * freeing space on a managed PostgreSQL that has gone read-only for lack of
 * disk, and the outcome is logged every time, zero included.
 */

const automationRuns = resolveDialectSchema(runsPg, runsSqlite)
const automationApprovalRequests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const automationUnkeptRuns = resolveDialectSchema(unkeptPg, unkeptSqlite)

/** Runs one statement deletes. */
const BATCH_SIZE = 500

/** The statuses of a run that has not ended. */
// A held run is ended by the held-run sweep (`expire-held-runs.ts`), never here.
const UNFINISHED_STATUSES = [
  'pending',
  'queued',
  'running',
  'waiting-approval',
  'waiting-delay',
  'held',
]

/** A run that ended: a final status, or a paused approval parent whose request was answered. */
const hasEnded = (db: PortableDb) =>
  or(
    notInArray(automationRuns.status, UNFINISHED_STATUSES),
    and(
      eq(automationRuns.status, 'waiting-approval'),
      notExists(
        db
          .select({ id: automationApprovalRequests.id })
          .from(automationApprovalRequests)
          .where(
            and(
              eq(automationApprovalRequests.runId, automationRuns.id),
              eq(automationApprovalRequests.status, 'pending')
            )
          )
      )
    )
  )

/** Delete the next batch of ended runs created before `cutoff`; answers how many went. */
const deleteBatch = async (database: DatabaseService, cutoff: Readonly<Date>): Promise<number> => {
  const due = await database.client
    .select({ id: automationRuns.id })
    .from(automationRuns)
    .where(and(lt(automationRuns.createdAt, cutoff), hasEnded(database.client)))
    .limit(BATCH_SIZE)
  if (due.length === 0) return 0
  const deleted = await inReadWriteTransaction(database, (tx) =>
    tx
      .delete(automationRuns)
      .where(
        inArray(
          automationRuns.id,
          due.map((run) => run.id)
        )
      )
      .returning({ id: automationRuns.id })
  ).catch((cause: unknown) => {
    throw new RetentionSweepFailure({
      table: 'system.automation_runs',
      attempted: due.length,
      cause,
    })
  })
  return deleted.length
}

/** Delete batches until one comes back short. */
const deleteAll = async (
  database: DatabaseService,
  cutoff: Readonly<Date>,
  total: number
): Promise<number> => {
  const deleted = await deleteBatch(database, cutoff)
  return deleted < BATCH_SIZE ? total + deleted : deleteAll(database, cutoff, total + deleted)
}

/**
 * Run the run-history sweep once.
 *
 * @param database - the database the runs are read and deleted in.
 * @param env - the environment holding the window (validated at boot).
 * @param now - the reference instant, injected so the sweep is testable.
 * @returns the number of runs deleted.
 */
export async function pruneExpiredAutomationRuns(
  database: DatabaseService,
  env: Readonly<Record<string, string | undefined>> = process.env,
  now: Readonly<Date> = onDevTimeline()
): Promise<number> {
  const days = parseSovriumAutomationRunRetentionDays(env)
  const cutoff = zonedStartOfDayDaysBefore(now, resolveOperatorTimezone(env), days)
  const deleted = await deleteAll(database, cutoff, 0)
  // The runs counted rather than kept go with the history: their hours before the window.
  await inReadWriteTransaction(database, (tx) =>
    tx.delete(automationUnkeptRuns).where(lt(automationUnkeptRuns.hour, unkeptRunHour(cutoff)))
  ).catch((cause: unknown) => {
    throw new RetentionSweepFailure({ table: 'system.automation_unkept_runs', attempted: 0, cause })
  })
  logInfo(
    `[automation-run-retention] Deleted ${String(deleted)} run(s) that ended before ${cutoff.toISOString()}`
  )
  return deleted
}

/**
 * The whole run sweep: delete the runs past the window, and those kept for a
 * held call alone that waits no more (`automation-run-held-calls.ts`), then hold the erasures of accounts and
 * signers over those that stay (`automation-run-erasure-sweep.ts`) and over the
 * approval requests (`approval-request-erasure-sweep.ts`).
 * The window sets how long a run is kept and has no say in the second half,
 * which runs even when the delete is refused; the refusal is then raised.
 *
 * @param app - the app, for its tables and automations; without one only the deletes run.
 * @returns the number of runs deleted.
 */
export async function sweepAutomationRuns(
  database: DatabaseService,
  app: RunPeopleApp | undefined,
  env?: Readonly<Record<string, string | undefined>>
): Promise<number> {
  try {
    const expired = await pruneExpiredAutomationRuns(database, env)
    return expired + (await dropRunsNoLongerHeld(database))
  } finally {
    if (app !== undefined) {
      await holdErasuresOverRequests(database)
      await holdErasuresOverRuns(database, app)
    }
  }
}
