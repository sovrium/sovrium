/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, desc, eq, ne, notInArray, or } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  ConfigApplyRepository,
  type QueuedConfigAppliedRunInput,
} from '@/application/ports/repositories/automations/config-apply-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { DatabaseError } from '@/domain/errors'
import { ownedFromNow } from '@/infrastructure/database/automation-run-lease'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import {
  configApplies as configAppliesPg,
  configApplyRuns as configApplyRunsPg,
} from '@/infrastructure/database/drizzle/schema/config-applies'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import {
  configApplies as configAppliesSqlite,
  configApplyRuns as configApplyRunsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/config-applies'
import { openingMarkedRunIds } from '@/infrastructure/database/repositories/forms/form-opening-repository-live'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type {
  ConfigApplyClaim,
  DigestMap,
  RecordedConfigApply,
} from '@/domain/models/app/automations/trigger/config-applied-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/portable-db'

/**
 * The configurations a database recorded, on whichever dialect is live
 * (`system.config_applies` on PostgreSQL, `system_config_applies` on SQLite),
 * and the runs their applies queued (`config_apply_runs`). The unique index on
 * `version` is the guard: a second record of one configuration inserts
 * nothing, whether it races the first in another process or comes long after
 * it, and then queues nothing either.
 */
const configApplies = resolveDialectSchema(configAppliesPg, configAppliesSqlite)
const configApplyRuns = resolveDialectSchema(configApplyRunsPg, configApplyRunsSqlite)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

/**
 * The ids of the runs applies queued that no process has claimed yet, as a
 * subquery: the boot reaper spares them, since the next start begins them.
 */
export const configApplyMarkedRunIds = (db: PortableDb) =>
  db.select({ runId: configApplyRuns.runId }).from(configApplyRuns)

/**
 * The runs the boot reaper may close: any run that is not queued, or a queued
 * one no ledger marks. A queued run an opening or a configuration apply still
 * marks is spared, since the next sweep or start begins it.
 */
export const awaitsNoStart = (db: PortableDb) =>
  or(
    ne(automationRuns.status, 'queued'),
    and(
      notInArray(automationRuns.id, openingMarkedRunIds(db)),
      notInArray(automationRuns.id, configApplyMarkedRunIds(db))
    )
  )

const wrap = makeDbWrap((cause) => new DatabaseError('Config apply ledger failed', cause))

/** A stored digest map: an object of strings, or nothing usable. */
const decodeDigests = (value: unknown): DigestMap | undefined => {
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )
}

const decodeRow = (row: Readonly<Record<string, unknown>>): RecordedConfigApply => ({
  version: String(row['version'] ?? ''),
  previousVersion: String(row['previousVersion'] ?? ''),
  generation: Number(row['generation'] ?? 0),
  pageHashes: decodeDigests(row['pageHashes']) ?? {},
  fileHashes: decodeDigests(row['fileHashes']),
})

/** A stored instant as a `Date` (a driver may hand back a string or a number). */
const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

/**
 * The apply's row and its queued runs, in one transaction: nothing is written
 * when the version was recorded before, and a failure anywhere writes nothing.
 */
const recordAndQueue = (
  db: PortableDb,
  apply: ConfigApplyClaim,
  runs: readonly QueuedConfigAppliedRunInput[]
) =>
  withPromiseTransaction(
    db,
    async (tx) => {
      const landed = await tx
        .insert(configApplies)
        .values({
          version: apply.version,
          previousVersion: apply.previousVersion,
          generation: apply.generation,
          source: apply.source,
          appliedAt: apply.appliedAt,
          pageHashes: apply.pageHashes,
          fileHashes: apply.fileHashes ?? null,
        })
        .onConflictDoNothing()
        .returning({ version: configApplies.version })
      if (landed.length !== 1) return undefined
      // Sequential on purpose: one transaction, one connection.
      return runs.reduce<Promise<readonly string[]>>(async (done, run) => {
        const ids = await done
        const [row] = await tx
          .insert(automationRuns)
          .values({
            automationId: run.automationId,
            status: 'queued',
            triggerData: run.triggerData as object,
            confidential: run.confidential,
            ...(run.triggerName === undefined ? {} : { triggerName: run.triggerName }),
            createdAt: apply.appliedAt,
          })
          .returning({ id: automationRuns.id })
        if (row === undefined) throw new Error('A queued config-applied run was not written')
        await tx
          .insert(configApplyRuns)
          .values({ runId: row.id, version: apply.version, queuedAt: apply.appliedAt })
        return [...ids, row.id]
      }, Promise.resolve([]))
    },
    (cause) => new DatabaseError('Config apply ledger failed', cause)
  )

export const ConfigApplyRepositoryLive = Layer.effect(
  ConfigApplyRepository,
  Effect.map(Effect.all([Database, RunOwner]), ([{ client: db }, owner]) =>
    ConfigApplyRepository.of({
      latest: wrap(() =>
        db
          .select()
          .from(configApplies)
          .orderBy(desc(configApplies.generation), desc(configApplies.appliedAt))
          .limit(1)
      ).pipe(
        Effect.map((rows) =>
          rows[0] === undefined ? undefined : decodeRow(rows[0] as Record<string, unknown>)
        )
      ),
      recordAndQueue: (apply, runs) => recordAndQueue(db, apply, runs),
      queuedRuns: wrap(() =>
        db
          .select({
            runId: configApplyRuns.runId,
            version: configApplyRuns.version,
            queuedAt: configApplyRuns.queuedAt,
          })
          .from(configApplyRuns)
          .orderBy(asc(configApplyRuns.queuedAt))
      ).pipe(
        Effect.map((rows) =>
          (rows as readonly { runId: string; version: string; queuedAt: unknown }[]).map((row) => ({
            runId: row.runId,
            version: row.version,
            queuedAt: asDate(row.queuedAt),
          }))
        )
      ),
      claimQueuedRun: (runId, at) =>
        wrap(async () => {
          const claimed = await db
            .update(automationRuns)
            .set({ status: 'running', startedAt: at, ...ownedFromNow(owner.name) })
            .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'queued')))
            .returning({ id: automationRuns.id })
          await db.delete(configApplyRuns).where(eq(configApplyRuns.runId, runId))
          return claimed.length === 1
        }),
    })
  )
)
