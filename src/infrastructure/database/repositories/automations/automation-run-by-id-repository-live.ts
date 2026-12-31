/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The run repository's reads by id: one run or its steps, and several at once
 * (`run-by-id-methods.ts`), each of them one statement.
 */

import { asc, eq, inArray } from 'drizzle-orm'
import {
  AutomationRunDatabaseError,
  type AutomationRunRepository,
  type PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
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
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { toRun, toStep } from './automation-run-list-repository-live'
import type { RunByIdMethods } from '@/application/ports/repositories/automations/run-by-id-methods'
import type { RunOwnerShape } from '@/application/ports/services/run-owner'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { MembersOverDatabaseWith } from '@/infrastructure/database/drizzle/layer'

const definitions = resolveDialectSchema(definitionsPg, definitionsSqlite)
const runs = resolveDialectSchema(runsPg, runsSqlite)
const steps = resolveDialectSchema(stepsPg, stepsSqlite)

const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

type Members = MembersOverDatabaseWith<typeof AutomationRunRepository, RunOwnerShape>

const findRunsByIds = async (
  db: PortableDb,
  ids: readonly string[]
): Promise<readonly PersistedRun[]> => {
  if (ids.length === 0) return []
  const rows = await db
    .select({ run: runs, definitionName: definitions.name })
    .from(runs)
    .innerJoin(definitions, eq(definitions.id, runs.automationId))
    .where(inArray(runs.id, [...ids]))
  return rows.map((row) => toRun(row.run, row.definitionName))
}

/** The run `id`, `undefined` once it left the history. */
export const findRunById = async (db: PortableDb, id: string): Promise<PersistedRun | undefined> =>
  (await findRunsByIds(db, [id]))[0]

const findSteps = async (db: PortableDb, runIds: readonly string[]) => {
  if (runIds.length === 0) return []
  const rows = await db
    .select()
    .from(steps)
    .where(inArray(steps.runId, [...runIds]))
    .orderBy(asc(steps.runId), asc(steps.stepIndex))
  return rows.map(toStep)
}

export const runByIdMembers: Pick<Members, keyof RunByIdMethods> = {
  findById: (db) => (id) => wrap(() => findRunById(db, id)),
  findRunsByIds: (db) => (ids) => wrap(() => findRunsByIds(db, ids)),
  findStepsByRunId: (db) => (runId) => wrap(() => findSteps(db, [runId])),
  findStepsByRunIds: (db) => (runIds) => wrap(() => findSteps(db, runIds)),
}
