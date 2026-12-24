/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, inArray, like, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  FormOpeningDatabaseError,
  FormOpeningRepository,
  type FormSeenState,
  type QueuedOpeningRunInput,
} from '@/application/ports/repositories/forms/form-opening-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { ownedFromNow } from '@/infrastructure/database/automation-run-lease'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { formOpenings as formOpeningsPg } from '@/infrastructure/database/drizzle/schema/form-openings'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { formOpenings as formOpeningsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/form-openings'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/portable-db'

/**
 * Drizzle implementation of the forms' openings ledger, resolved once per
 * dialect (`system.form_openings` on PostgreSQL, `system_form_openings` on
 * SQLite). The claim of an opening is an insert that lands only if its
 * `(form_name, opening_key)` is absent; in the same transaction it writes the
 * opening's runs as `queued` rows, and a mark row per run (`run:<run id>`), so
 * a queued opening run is told apart from any other queued run. No transaction
 * is held across a run: a sweep starts each by compare-and-set.
 */
const formOpenings = resolveDialectSchema(formOpeningsPg, formOpeningsSqlite)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/** The key of the row holding what was last seen of a form. */
const SEEN_KEY = 'seen'

/** The key prefix of the row marking a run an opening queued. */
const RUN_MARK = 'run:'

const wrap = makeDbWrap((cause) => new FormOpeningDatabaseError({ cause }))

/**
 * The ids of the runs an opening queued that no sweep has claimed yet, as a
 * subquery: the boot reaper spares them, since the next sweep starts them.
 */
export const openingMarkedRunIds = (db: PortableDb) => {
  // sql-literal: number -- derived from a module constant
  const idStart = sql.raw(String(RUN_MARK.length + 1))
  return db
    .select({ runId: sql<string>`substr(${formOpenings.openingKey}, ${idStart})` })
    .from(formOpenings)
    .where(like(formOpenings.openingKey, `${RUN_MARK}%`))
}

/** A stored instant as a `Date` (a driver may hand back a string or a number). */
const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

/** A stored boolean (SQLite hands back 0 or 1). */
const asBoolean = (value: unknown): boolean => value === true || value === 1 || value === '1'

/** Row shape of a `seen` row as the drivers hand it back. */
interface SeenRow {
  readonly formName: string
  readonly at: unknown
  readonly isOpen: unknown
}

/** What was last seen of each of `formNames`, in one read. */
const readSeenStates = (db: PortableDb, formNames: readonly string[]) =>
  formNames.length === 0
    ? Effect.succeed(new Map<string, FormSeenState>())
    : wrap(() =>
        db
          .select({
            formName: formOpenings.formName,
            at: formOpenings.at,
            isOpen: formOpenings.isOpen,
          })
          .from(formOpenings)
          .where(
            and(
              eq(formOpenings.openingKey, SEEN_KEY),
              inArray(formOpenings.formName, [...formNames])
            )
          )
      ).pipe(
        Effect.map(
          (rows) =>
            new Map(
              (rows as readonly SeenRow[]).map((row) => [
                row.formName,
                { isOpen: asBoolean(row.isOpen), since: asDate(row.at) },
              ])
            )
        )
      )

/** What one claim names: the form, the opening and its instant. */
interface OpeningClaim {
  readonly formName: string
  readonly openingKey: string
  readonly at: Date
}

/**
 * The claim and its queued runs, in one transaction: nothing is written when
 * the claim was already made, and a failure anywhere writes nothing at all.
 */
const claimAndQueue = (
  db: PortableDb,
  claim: OpeningClaim,
  runs: readonly QueuedOpeningRunInput[]
) =>
  withPromiseTransaction(
    db,
    async (tx) => {
      const landed = await tx
        .insert(formOpenings)
        .values({ ...claim, isOpen: true })
        .onConflictDoNothing()
        .returning({ formName: formOpenings.formName })
      if (landed.length !== 1) return false
      for (const run of runs) {
        const [row] = await tx
          .insert(automationRuns)
          .values({
            automationId: run.automationId,
            status: 'queued',
            triggerData: run.triggerData as object,
            confidential: run.confidential,
            ...(run.triggerName === undefined ? {} : { triggerName: run.triggerName }),
            createdAt: claim.at,
          })
          .returning({ id: automationRuns.id })
        if (row === undefined) throw new Error('A queued opening run was not written')
        await tx
          .insert(formOpenings)
          .values({ formName: claim.formName, openingKey: `${RUN_MARK}${row.id}`, at: claim.at })
      }
      return true
    },
    (cause) => new FormOpeningDatabaseError({ cause })
  )

export const FormOpeningRepositoryLive = Layer.effect(
  FormOpeningRepository,
  Effect.map(Effect.all([Database, RunOwner]), ([{ client: db }, owner]) =>
    FormOpeningRepository.of({
      seenStates: (formNames) => readSeenStates(db, formNames),
      markSeen: (formName, isOpen, at) =>
        wrap(() =>
          db
            .insert(formOpenings)
            .values({ formName, openingKey: SEEN_KEY, at, isOpen })
            .onConflictDoUpdate({
              target: [formOpenings.formName, formOpenings.openingKey],
              set: { at, isOpen },
            })
        ).pipe(Effect.asVoid),
      claimOpening: (formName, openingKey, at, runs) =>
        claimAndQueue(db, { formName, openingKey, at }, runs),
      queuedOpeningRuns: wrap(() =>
        db
          .select({
            formName: formOpenings.formName,
            key: formOpenings.openingKey,
            at: formOpenings.at,
          })
          .from(formOpenings)
          .where(like(formOpenings.openingKey, `${RUN_MARK}%`))
          .orderBy(asc(formOpenings.at))
      ).pipe(
        Effect.map((rows) =>
          (rows as readonly { formName: string; key: string; at: unknown }[]).map((row) => ({
            runId: row.key.slice(RUN_MARK.length),
            formName: row.formName,
            queuedAt: asDate(row.at),
          }))
        )
      ),
      claimQueuedOpeningRun: (runId, at) =>
        wrap(async () => {
          const claimed = await db
            .update(automationRuns)
            .set({ status: 'running', startedAt: at, ...ownedFromNow(owner.name) })
            .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'queued')))
            .returning({ id: automationRuns.id })
          await db.delete(formOpenings).where(eq(formOpenings.openingKey, `${RUN_MARK}${runId}`))
          return claimed.length === 1
        }),
    })
  )
)
