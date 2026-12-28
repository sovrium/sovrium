/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq, sql } from 'drizzle-orm'
import {
  ReadModelFailureDatabaseError,
  ReadModelFailureRepository,
  type ReadModelFailure,
} from '@/application/ports/repositories/automations/read-model-failure-repository'
import { holdAuthor } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
  automationRunSteps as stepsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
  automationRunSteps as stepsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationDefinitions = resolveDialectSchema(definitionsPg, definitionsSqlite)
const automationRuns = resolveDialectSchema(runsPg, runsSqlite)
const automationRunSteps = resolveDialectSchema(stepsPg, stepsSqlite)

/** The id of a read model's registry row when none was made before: one per name. */
const registryIdOf = (name: string): string => `read-model:${name}`

/** The id of the definition row a name has, if any. */
const definitionIdByName = async (db: PortableDb, name: string): Promise<string | undefined> => {
  const [row] = await db
    .select({ id: automationDefinitions.id })
    .from(automationDefinitions)
    .where(eq(automationDefinitions.name, name))
    .limit(1)
  return row?.id
}

/**
 * The registry row a read model's runs are listed under: the one its name
 * already has, else the one made now. The name is unique, so two first
 * failures at once make one row, never two: the one whose insert lands
 * returns it, the other reads it back.
 */
const registryRowOf = async (db: PortableDb, name: string): Promise<string> => {
  const existing = await definitionIdByName(db, name)
  if (existing !== undefined) return existing
  const [made] = await db
    .insert(automationDefinitions)
    .values({
      id: registryIdOf(name),
      name,
      trigger: { type: 'manual' },
      actions: [],
      enabled: true,
    })
    .onConflictDoNothing()
    .returning({ id: automationDefinitions.id })
  // Else made at the same instant by another first failure, or by the automation of that name.
  return made?.id ?? (await definitionIdByName(db, name)) ?? registryIdOf(name)
}

/** What makes a kept run one: a failure read for an organisation is never counted into another's. */
const keptUnder = ({ failureKey, organizationId }: ReadModelFailure): string =>
  organizationId === undefined ? failureKey : `${failureKey}|${organizationId}`

/** Keep the failure, or add it to the run its kind kept this hour; its step only with a new run. */
const keepFailure = async (db: PortableDb, failure: ReadModelFailure): Promise<void> => {
  const automationId = await registryRowOf(db, failure.name)
  const [kept] = await db
    .insert(automationRuns)
    .values({
      automationId,
      status: 'failed',
      startedAt: failure.startedAt,
      completedAt: failure.completedAt,
      durationMs: failure.durationMs,
      error: failure.error,
      // A read model opens no account, so what it failed on holds no password and is read as stored.
      handedValues: { follows: true },
      failureKey: keptUnder(failure),
      occurrences: 1,
      ...(failure.readerId === undefined ? {} : { triggeredByUserId: failure.readerId }),
      ...(failure.organizationId === undefined ? {} : { organizationId: failure.organizationId }),
    })
    .onConflictDoUpdate({
      target: [automationRuns.automationId, automationRuns.failureKey],
      set: {
        occurrences: sql`${automationRuns.occurrences} + 1`,
        completedAt: failure.completedAt,
      },
    })
    .returning({ id: automationRuns.id, occurrences: automationRuns.occurrences })
  if (kept === undefined || kept.occurrences !== 1) return
  await db.insert(automationRunSteps).values({
    runId: kept.id,
    actionName: 'code',
    stepIndex: 0,
    status: 'failed',
    startedAt: failure.startedAt,
    completedAt: failure.completedAt,
    durationMs: failure.durationMs,
    error: failure.error,
  })
}

const members: MembersOverDatabase<typeof ReadModelFailureRepository> = {
  keep: (db, dialect) => (failure) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        const { organizationId: organization } = failure
        await holdAuthor({ tx, dialect }, { author: undefined, organization })
        return keepFailure(tx, failure)
      },
      (cause) => new ReadModelFailureDatabaseError({ cause })
    ),
}

/**
 * The run history of `code` read models' failures, over
 * `system.automation_definitions` and `system.automation_runs`: one kept run
 * per read model, kind of failure, hour and organisation, its repeats counted in it.
 */
export const ReadModelFailureRepositoryLive = layerOverDatabase(ReadModelFailureRepository, members)
