/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
/**
 * The run reads a person asks for (`run-reader-methods.ts`), each limited to
 * the caller's organisation: the runs of one automation, a page of them all,
 * and one run by its id. An app serving no organisations gets the statements it
 * always had.
 */

import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm'
import {
  AutomationRunDatabaseError,
  type AutomationRunRepository,
  type PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { RUN_NOT_ENDED_STATUSES } from '@/infrastructure/database/automation-run-lease'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as automationDefinitionsPg,
  automationRuns as automationRunsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import {
  automationDefinitions as automationDefinitionsSqlite,
  automationRuns as automationRunsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  listAllRuns,
  readableByFilters,
  runsWithinReach,
  toRun,
} from './automation-run-list-repository-live'
import type { RunReaderMethods } from '@/application/ports/repositories/automations/run-reader-methods'
import type { RunOwnerShape } from '@/application/ports/services/run-owner'
import type { MembersOverDatabaseWith } from '@/infrastructure/database/drizzle/layer'

const automationDefinitions = resolveDialectSchema(
  automationDefinitionsPg,
  automationDefinitionsSqlite
)
const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

const wrap = makeDbWrap((cause) => new AutomationRunDatabaseError({ cause }))

/** The members of the repository this module implements. */
export const runReaderMembers: Pick<
  MembersOverDatabaseWith<typeof AutomationRunRepository, RunOwnerShape>,
  keyof RunReaderMethods
> = {
  findReadable: (db, dialect) => (id) =>
    withinBoundary(dialect, (limited) =>
      wrap(async (): Promise<PersistedRun | undefined> => {
        const [found] = await db
          .select({ run: automationRuns, definitionName: automationDefinitions.name })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(and(eq(automationRuns.id, id), ...runsWithinReach(limited)))
          .limit(1)
        return found === undefined ? undefined : toRun(found.run, found.definitionName)
      })
    ),

  listByAutomationName: (db, dialect) => (automationName, readableBy) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const rows = await db
          .select({ run: automationRuns, definitionName: automationDefinitions.name })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              eq(automationDefinitions.name, automationName),
              ...readableByFilters(readableBy, limited),
              ...runsWithinReach(limited)
            )
          )
          .orderBy(desc(automationRuns.createdAt))
        return rows.map((row) => toRun(row.run, row.definitionName))
      })
    ),

  listUnended: (db, dialect) => (input) =>
    withinBoundary(dialect, (limited) =>
      wrap(() =>
        db
          .select({
            id: automationRuns.id,
            automationName: automationDefinitions.name,
            triggerName: automationRuns.triggerName,
            status: automationRuns.status,
          })
          .from(automationRuns)
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(
            and(
              inArray(automationRuns.status, [...RUN_NOT_ENDED_STATUSES]),
              ...(input.after === undefined ? [] : [gt(automationRuns.id, input.after)]),
              ...runsWithinReach(limited)
            )
          )
          .orderBy(asc(automationRuns.id))
          .limit(input.limit)
      )
    ),

  listAll: (db, dialect) => (options) =>
    withinBoundary(dialect, (limited) => wrap(() => listAllRuns(db, limited, options))),
}
