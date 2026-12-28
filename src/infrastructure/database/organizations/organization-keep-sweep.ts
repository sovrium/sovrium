/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The end of a legal keep: the records an erased organisation left behind,
 * deleted once their years are over. Part of the daily retention sweep, so
 * nothing else has to remember them. A record another kept one still links to
 * waits for that one; its files go once no kept record names them.
 */

import { sql, type SQL } from 'drizzle-orm'
import { zonedIsoDate, zonedStartOfDayYearsBefore } from '@/domain/kernel/time/zoned-calendar'
import {
  keptLinksTo,
  organizationErasurePlan,
  type ErasedTable,
  type LegalKeepPlan,
} from '@/domain/models/app/auth/organization-erasure-service'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { logInfo } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import { announceErasedTableNames } from '../account-purge-generations'
import { executeRawOn } from '../sql/dialect-execute'
import { inTurn } from '../sql/statement-slices'
import { ORGANIZATION_ERASURE_BATCH } from './organization-erasure-coverage'
import { eraseFilesOf } from './organization-erasure-files'
import { deleteRecordsById, physicalRelationOf } from './organization-erasure-records'
import { asErasure } from './organization-erasure-rows'
import type { DatabaseService, Dialect } from '../drizzle/layer'
import type { App } from '@/domain/models/app'

type KeptTable = ErasedTable & { readonly keep: LegalKeepPlan }

/** Whether the app has a table whose records outlive their organisation. */
export const declaresLegalKeep = (app: App): boolean =>
  organizationErasurePlan(app).some(({ keep }) => keep !== undefined)

/** A record's years are over: counted from its own date, or from the closing when it has none. */
const isOver = (
  dialect: Dialect,
  { years, column, compare }: LegalKeepPlan,
  now: Readonly<Date>
): SQL => {
  const zone = resolveOperatorTimezone(process.env)
  const start = zonedStartOfDayYearsBefore(now, zone, years)
  const instant = start.toISOString()
  const sqlite = dialect.kind === 'sqlite'
  const closed = sqlite
    ? sql`closing.closed_at < ${start.getTime()}`
    : sql`closing.closed_at < CAST(${instant} AS timestamptz)`
  if (column === undefined) return closed
  const field = sql`kept.${sql.identifier(column)}`
  const day = zonedIsoDate(start, zone)
  const dayOver = sqlite ? sql`date(${field}) < ${day}` : sql`${field} < CAST(${day} AS date)`
  const instantOver = sqlite
    ? sql`julianday(${field}) < julianday(${instant})`
    : sql`${field} < CAST(${instant} AS timestamptz)`
  // SQLite keeps a cleared date as an empty string on some roads: it is no date.
  const absent = sqlite ? sql`(${field} IS NULL OR ${field} = '')` : sql`${field} IS NULL`
  return sql`((NOT ${absent} AND ${compare === 'day' ? dayOver : instantOver}) OR (${absent} AND ${closed}))`
}

/** No other kept record links to this one. */
const isFree = (app: App, tableName: string): SQL =>
  sql.join(
    [
      sql`1 = 1`,
      ...keptLinksTo(app, tableName).map(({ table, column }) => {
        const other = table === tableName ? sql`AND linking.id <> kept.id` : sql``
        return sql`NOT EXISTS (
          SELECT 1 FROM ${sql.identifier(physicalRelationOf(app, table))} AS linking
          WHERE linking.${sql.identifier(column)} = kept.id ${other})`
      }),
    ],
    sql` AND `
  )

/** Delete one batch of what is over; answers whose they were. */
const sweepBatch = (
  database: DatabaseService,
  app: App,
  table: KeptTable,
  now: Readonly<Date>
): Promise<readonly string[]> =>
  asErasure(database, async ({ tx, dialect }) => {
    const organization = sql.identifier(ORGANIZATION_COLUMN)
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT kept.id AS id, kept.${organization} AS owner
          FROM ${sql.identifier(physicalRelationOf(app, table.name))} AS kept
          JOIN ${dialect.sql.systemTableRef('organization_closures')} AS closing
            ON closing.organization_id = kept.${organization}
          WHERE closing.erased_at IS NOT NULL
            AND ${isOver(dialect, table.keep, now)} AND ${isFree(app, table.name)}
          ORDER BY kept.id LIMIT ${ORGANIZATION_ERASURE_BATCH}`
    )
    const owners = rows.map((row) => String(row['owner']))
    await deleteRecordsById({ tx, dialect }, app, table, {
      ids: rows.map((row) => row['id']),
      owners: [...new Set(owners)],
    })
    return owners
  })

interface Swept {
  readonly deleted: number
  readonly owners: ReadonlySet<string>
}

const sweepTable = async (
  batch: () => Promise<readonly string[]>,
  before: Swept = { deleted: 0, owners: new Set() }
): Promise<Swept> => {
  const owners = await batch()
  const swept = {
    deleted: before.deleted + owners.length,
    owners: new Set([...before.owners, ...owners]),
  }
  return owners.length < ORGANIZATION_ERASURE_BATCH ? swept : sweepTable(batch, swept)
}

/**
 * Delete the kept records whose years are over, table by table, each before
 * the ones it links to, then the files nothing kept names any more. Answers
 * the records deleted per table; an app keeping none runs no statement.
 */
export const sweepLegalKeeps = async (
  database: DatabaseService,
  app: App,
  now: Readonly<Date>
): Promise<Readonly<Record<string, number>>> => {
  const kept = organizationErasurePlan(app).filter(
    (table): table is KeptTable => table.keep !== undefined
  )
  if (kept.length === 0) return {}
  const swept = await inTurn(kept, async (table) => {
    const { deleted, owners } = await sweepTable(() => sweepBatch(database, app, table, now))
    if (deleted > 0) {
      logInfo(`[table-retention] ${table.name}: deleted ${String(deleted)} kept past their years`)
    }
    return { name: table.name, deleted, owners }
  })
  const owners = new Set(swept.flatMap((table) => [...table.owners]))
  await inTurn([...owners], (owner) => eraseFilesOf(database, app, owner))
  announceErasedTableNames(
    app.name,
    swept.filter(({ deleted }) => deleted > 0).map(({ name }) => name)
  )
  return Object.fromEntries(swept.map(({ name, deleted }) => [name, deleted]))
}
