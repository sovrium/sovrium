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

/**
 * The table of the engine the layer speaks, chosen from the layer's own
 * dialect rather than once at import, so one process can hold both engines.
 */
const unkeptOn = (dialect: Dialect): typeof unkeptPg =>
  // eslint-disable-next-line sovrium/no-double-assertion -- the SQLite mirror declares every column of the PostgreSQL table with the same JS type (resolveDialectSchema's own claim), and the queries read only those columns
  dialect.kind === 'sqlite' ? (unkeptSqlite as unknown as typeof unkeptPg) : unkeptPg

/** Wrap a DB promise, adapting failures to AutomationUnkeptRunDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationUnkeptRunDatabaseError({ cause }))

const members: MembersOverDatabase<typeof AutomationUnkeptRunRepository> = {
  // One statement: the hour's row is created with this run, or this run is
  // added to it by the database, so concurrent runs never lose one. The
  // slowest duration is kept with a CASE both engines read alike.
  count:
    (db, dialect) =>
    ({ automationName, hour, durationMs, clientError }) =>
      wrap((): Promise<void> => {
        const unkept = unkeptOn(dialect)
        const errors = clientError ? 1 : 0
        return db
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
          .then(() => undefined)
      }),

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
