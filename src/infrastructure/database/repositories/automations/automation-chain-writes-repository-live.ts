/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq, sql } from 'drizzle-orm'
import {
  AutomationChainWritesDatabaseError,
  AutomationChainWritesRepository,
} from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationRuns as runsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationRuns as runsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

const runs = resolveDialectSchema(runsPg, runsSqlite)

const wrap = makeDbWrap((cause) => new AutomationChainWritesDatabaseError({ cause }))

/**
 * A key as the column keeps it: `[table, id]`. A key joins the two with a
 * NUL, which PostgreSQL's `jsonb` refuses, so the column holds the pair.
 */
const storedPair = (key: string): readonly [string, string] => {
  const at = key.indexOf('\u0000')
  return at < 0 ? [key, ''] : [key.slice(0, at), key.slice(at + 1)]
}

/** The keys a stored value holds, whatever the driver handed back for the JSON column. */
const keysOf = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((pair: unknown) =>
    Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string'
      ? [`${pair[0]}\u0000${pair[1]}`]
      : []
  )
}

/**
 * The root's set with `keys` added, written by one UPDATE: the database
 * serialises writers on the row, so two runs of one chain appending at once
 * both land. Past `bound` keys the row is left as it is.
 */
const appendStatement = (dialect: Dialect, keys: string, bound: number) =>
  dialect.sql.byEngine({
    postgres: () => ({
      value: sql`COALESCE(${runsPg.chainWrites}, '[]'::jsonb) || ${dialect.sql.bindJsonText(keys)}`,
      within: sql`COALESCE(jsonb_array_length(${runsPg.chainWrites}), 0) <= ${bound}`,
    }),
    sqlite: () => ({
      value: sql`(SELECT json_group_array(json(value)) FROM (SELECT value FROM json_each(COALESCE(${runsSqlite.chainWrites}, '[]')) UNION ALL SELECT value FROM json_each(${keys})))`,
      within: sql`json_array_length(COALESCE(${runsSqlite.chainWrites}, '[]')) <= ${bound}`,
    }),
  })()

const members: MembersOverDatabase<typeof AutomationChainWritesRepository> = {
  append:
    (db, dialect) =>
    ({ rootRunId, keys, bound }) =>
      wrap(async () => {
        if (keys.length === 0) return
        const statement = appendStatement(dialect, JSON.stringify(keys.map(storedPair)), bound)
        await db
          .update(runs)
          .set({ chainWrites: statement.value as never })
          .where(sql`${runs.id} = ${rootRunId} AND ${statement.within}`)
      }),

  read: (db) => (rootRunId) =>
    wrap(async () => {
      const rows = await db
        .select({ chainWrites: runs.chainWrites })
        .from(runs)
        .where(eq(runs.id, rootRunId))
        .limit(1)
      return [...new Set(keysOf(rows[0]?.chainWrites))]
    }),
}

export const AutomationChainWritesRepositoryLive = layerOverDatabase(
  AutomationChainWritesRepository,
  members
)
