/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record writes a run of an automation with `onFailure: rollback`
 * journals (`system.automation_run_writes`), each read through the unique
 * (`run_id`, `seq`) index, and the undo of one of them on an app table
 * (`automation-run-write-undo.ts`), in one transaction.
 */

import { and, desc, eq, gt, isNull, like, lt, notInArray, or, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  AutomationRunDatabaseError,
  type AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { UNFINISHED_RUN_STATUSES } from '@/domain/models/app/automations/trigger/trigger-history-service'
import {
  fenceRunWriteIn,
  RunNoLongerOwnedError,
} from '@/infrastructure/database/automation-run-lease'
import {
  readCascadeChildren,
  readFaithfulRecord,
  resolveRunWriteRelation,
} from '@/infrastructure/database/automation-run-write-relation'
import { undoRecordWriteIn } from '@/infrastructure/database/automation-run-write-undo'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationRunWrites as runWritesPg } from '@/infrastructure/database/drizzle/schema/automation-run-writes'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationRunWrites as runWritesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-run-writes'
import { settleCommentFiles } from '@/infrastructure/database/record-comments-memory-sql'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { isUniqueConstraintViolation } from '@/infrastructure/database/table-queries/mutation-helpers/create-record-helpers'
import { organizationReadIn } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { logDebug } from '@/infrastructure/logging/logger'
import type {
  RunWriteBounds,
  RunWriteKind,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect, MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'

const writes = resolveDialectSchema(runWritesPg, runWritesSqlite)
const runs = resolveDialectSchema(runsPg, runsSqlite)
const definitions = resolveDialectSchema(definitionsPg, definitionsSqlite)

const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

type Members = MembersOverDatabase<typeof AutomationRunRepository>

/** An entry listing files its write replaced; a value spelling the same text is sorted out by its reader. */
const REPLACING_FILES = '%"filesLetGo":[%'

/** The entries of one run past a position (all of them when absent). */
const ofRun = (runId: string, afterSeq: number | undefined) =>
  and(eq(writes.runId, runId), ...(afterSeq === undefined ? [] : [gt(writes.seq, afterSeq)]))

/**
 * Whether run `runId` is still `owner`'s, read by the journaled writes' own
 * fence as the transaction's first statement (`fenceRunWriteIn`).
 */
const stillOwnedIn = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  run: { readonly runId: string; readonly owner: string }
): Promise<boolean> => {
  try {
    await fenceRunWriteIn(tx, dialect, { ...run, noteLost: () => undefined })
    return true
  } catch (error) {
    if (error instanceof RunNoLongerOwnedError) return false
    throw error
  }
}

/** The kind as stored, read back as one of the three. */
const toKind = (kind: string): RunWriteKind =>
  kind === 'create' || kind === 'delete' ? kind : 'update'

/** What one append writes. */
interface AppendInput {
  readonly runId: string
  readonly tableName: string
  readonly recordId: string | undefined
  readonly kind: RunWriteKind
  readonly previous: string
  readonly bytes: number
  readonly bounds: RunWriteBounds
}

/** How many times an append is tried when a branch running beside it took its position. */
const MAX_APPEND_ATTEMPTS = 5

/**
 * Append one entry in ONE statement: its position is the run's last plus one,
 * read by the insert itself, and the insert happens only while the run holds
 * fewer entries than its bound and the bytes stay within theirs. Answers the
 * entry's id, or `undefined` when a bound refuses it. Two branches appending
 * at once may read the same position: the unique (`run_id`, `seq`) index then
 * refuses one, which tries again (at most {@link MAX_APPEND_ATTEMPTS} times).
 * Each may still pass a bound by one entry, being judged before the other's
 * row is visible.
 */
const appendOnce = async (
  db: Readonly<PortableDb>,
  dialect: Dialect,
  input: AppendInput
): Promise<string | undefined> => {
  const table = dialect.sql.systemTableRef('automation_run_writes')
  const id = crypto.randomUUID()
  const stamp = dialect.sql.nowTimestamp()
  const rows = await executeRawOn(
    dialect.kind,
    db,
    sql`INSERT INTO ${table} (id, run_id, seq, table_name, record_id, kind, previous, bytes, created_at)
        SELECT ${id}, ${input.runId}, COALESCE(MAX(seq), 0) + 1, ${input.tableName},
               ${input.recordId ?? null}, ${input.kind}, ${input.previous},
               CAST(${input.bytes} AS INTEGER), ${stamp}
        FROM ${table} WHERE run_id = ${input.runId}
        HAVING COUNT(*) < CAST(${input.bounds.writes} AS INTEGER)
           AND COALESCE(SUM(bytes), 0) + CAST(${input.bytes} AS INTEGER) <= CAST(${input.bounds.bytes} AS INTEGER)
        RETURNING id`
  )
  return rows[0] === undefined ? undefined : String(rows[0]['id'])
}

/** {@link appendOnce}, tried again when a concurrent branch took the position. */
const appendWithRetry = async (
  db: Readonly<PortableDb>,
  dialect: Dialect,
  input: AppendInput,
  attempts: number
): Promise<string | undefined> => {
  try {
    return await appendOnce(db, dialect, input)
  } catch (error) {
    if (attempts <= 1 || !isUniqueConstraintViolation(error)) throw error
    return appendWithRetry(db, dialect, input, attempts - 1)
  }
}

/** The members of the run repository this module implements. */
export const runWriteJournalMembers: Pick<
  Members,
  | 'endedRunsOwingUndo'
  | 'runWriteTotals'
  | 'appendRunWrite'
  | 'completeRunWrite'
  | 'dropRunWrite'
  | 'listRunWrites'
  | 'clearRunWrites'
  | 'readStoredRecord'
  | 'readCascadeChildren'
  | 'undoRecordWrite'
> = {
  // One statement, whose cost follows the journal, never the run history: only runs
  // under way or paused keep entries. On PostgreSQL, a sequential scan of the journal,
  // each entry's run found by its primary key (memoised per run).
  endedRunsOwingUndo: (db) => (input) =>
    wrap(async () => {
      const closedBefore = input?.closedBefore
      const rows = await db
        .selectDistinct({ id: runs.id, automationName: definitions.name, status: runs.status })
        .from(writes)
        .innerJoin(runs, eq(runs.id, writes.runId))
        .innerJoin(definitions, eq(definitions.id, runs.automationId))
        .where(
          and(
            notInArray(runs.status, [...UNFINISHED_RUN_STATUSES]),
            closedBefore === undefined
              ? undefined
              : or(isNull(runs.completedAt), lt(runs.completedAt, closedBefore))
          )
        )
      return rows
    }),

  runWriteTotals: (db) => (runId) =>
    wrap(async () => {
      const rows = await db
        .select({
          entries: sql<number>`COUNT(*)`,
          bytes: sql<number>`COALESCE(SUM(${writes.bytes}), 0)`,
          lastSeq: sql<number>`COALESCE(MAX(${writes.seq}), 0)`,
        })
        .from(writes)
        .where(eq(writes.runId, runId))
      const row = rows[0]
      return {
        entries: Number(row?.entries ?? 0),
        bytes: Number(row?.bytes ?? 0),
        lastSeq: Number(row?.lastSeq ?? 0),
      }
    }),

  appendRunWrite: (db, dialect) => (input) =>
    wrap(() => appendWithRetry(db, dialect, input, MAX_APPEND_ATTEMPTS)),

  completeRunWrite: (db) => (input) =>
    wrap(async () => {
      await db
        .update(writes)
        .set({ recordId: input.recordId, previous: input.previous, bytes: input.bytes })
        .where(eq(writes.id, input.id))
    }),

  dropRunWrite: (db) => (id) =>
    wrap(async () => {
      await db.delete(writes).where(eq(writes.id, id))
    }),

  listRunWrites: (db) => (input) =>
    wrap(async () => {
      const rows = await db
        .select({
          id: writes.id,
          seq: writes.seq,
          tableName: writes.tableName,
          recordId: writes.recordId,
          kind: writes.kind,
          previous: writes.previous,
        })
        .from(writes)
        .where(
          and(
            ofRun(input.runId, input.afterSeq),
            input.replacingFiles === true ? like(writes.previous, REPLACING_FILES) : undefined
          )
        )
        .orderBy(desc(writes.seq))
      return rows.map((row) => ({
        ...row,
        recordId: row.recordId ?? undefined,
        kind: toKind(row.kind),
      }))
    }),

  clearRunWrites: (db, dialect) => (input) => {
    const { owner } = input
    if (owner === undefined)
      return wrap(async () => {
        await db.delete(writes).where(ofRun(input.runId, input.afterSeq))
      })
    return withPromiseTransaction(
      db,
      async (tx) => {
        if (!(await stillOwnedIn(tx, dialect, { runId: input.runId, owner }))) {
          // Kept on purpose: the road that took the run undoes it, or a later sweep does.
          logDebug('[automation] write journal kept: this server no longer owns the run', {
            'automation.run.id': input.runId,
          })
          return
        }
        await tx.delete(writes).where(ofRun(input.runId, input.afterSeq))
      },
      (cause) => new AutomationRunDatabaseError({ cause })
    )
  },

  readStoredRecord: (db, dialect) => (input) =>
    wrap(async () => {
      const relation = resolveRunWriteRelation(input.tables, input.tableName)
      if (relation === undefined) return undefined
      const row = await readFaithfulRecord(db, dialect, relation, input.recordId)
      if (row === undefined || input.organizationId === undefined) return row
      const { organizationId } = organizationReadIn(row)
      return organizationId === undefined || organizationId === input.organizationId
        ? row
        : undefined
    }),

  readCascadeChildren: (db, dialect) => (input) =>
    wrap(() =>
      readCascadeChildren(db, dialect, input.tables, {
        tableName: input.tableName,
        recordId: input.recordId,
      })
    ),

  undoRecordWrite: (db, dialect) => (input) =>
    Effect.gen(function* () {
      const { commentFiles = [], ...result } = yield* withPromiseTransaction(
        db,
        (tx) => undoRecordWriteIn(tx, dialect, input),
        (cause) => new AutomationRunDatabaseError({ cause })
      )
      yield* settleCommentFiles({ client: db, dialect }, commentFiles)
      return result
    }),
}
