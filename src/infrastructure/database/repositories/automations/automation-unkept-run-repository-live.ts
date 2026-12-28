/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { asc, gte, sql } from 'drizzle-orm'
import {
  AutomationUnkeptRunDatabaseError,
  AutomationUnkeptRunRepository,
  type UnkeptRun,
} from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationUnkeptRuns as unkeptPg } from '@/infrastructure/database/drizzle/schema/automation-unkept-runs'
import { automationUnkeptRuns as unkeptSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-unkept-runs'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { UnkeptRunHourTally } from '@/domain/models/app/automations/unkept-run-service'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The table of the engine the layer speaks, chosen from the layer's own
 * dialect rather than once at import, so one process can hold both engines.
 */
const unkeptOn = (dialect: Dialect): typeof unkeptPg =>
  dialect.sql.schemaTable(unkeptPg, unkeptSqlite)

/** Wrap a DB promise, adapting failures to AutomationUnkeptRunDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationUnkeptRunDatabaseError({ cause }))

/**
 * Count one run in its automation's hour. One statement: the hour's row is
 * created with this run, or this run is added to it by the database, so
 * concurrent runs never lose one. The slowest duration is kept with a CASE both
 * engines read alike.
 */
export const countUnkeptRunOn = async (
  db: PortableDb,
  dialect: Dialect,
  { automationName, hour, durationMs, clientError }: UnkeptRun
): Promise<void> => {
  const unkept = unkeptOn(dialect)
  const errors = clientError ? 1 : 0
  await db
    .insert(unkept)
    .values({
      automationName,
      hour,
      runs: 1,
      clientErrors: errors,
      totalMs: durationMs,
      slowestMs: durationMs,
    })
    .onConflictDoUpdate({
      target: [unkept.automationName, unkept.hour],
      set: {
        runs: sql`${unkept.runs} + 1`,
        clientErrors: sql`${unkept.clientErrors} + ${errors}`,
        totalMs: sql`${unkept.totalMs} + ${durationMs}`,
        slowestMs: sql`CASE WHEN ${unkept.slowestMs} < ${durationMs} THEN ${durationMs} ELSE ${unkept.slowestMs} END`,
      },
    })
}

const members: MembersOverDatabase<typeof AutomationUnkeptRunRepository> = {
  count: (db, dialect) => (run) => wrap(() => countUnkeptRunOn(db, dialect, run)),

  listSince: (db, dialect) => (hour) =>
    wrap(async (): Promise<readonly UnkeptRunHourTally[]> => {
      const unkept = unkeptOn(dialect)
      const rows = await db
        .select()
        .from(unkept)
        .where(gte(unkept.hour, hour))
        .orderBy(asc(unkept.hour))
      return rows.map((row) => ({
        automationName: row.automationName,
        hour: row.hour,
        runs: Number(row.runs),
        clientErrors: Number(row.clientErrors),
        totalMs: Number(row.totalMs),
        slowestMs: Number(row.slowestMs),
      }))
    }),
}

/**
 * Automation Unkept Run Repository Implementation (Drizzle), over
 * `system.automation_unkept_runs` on both dialects.
 */
export const AutomationUnkeptRunRepositoryLive = layerOverDatabase(
  AutomationUnkeptRunRepository,
  members
)
