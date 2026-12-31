/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run belonging to no customer organisation, written after the erasure of one
 * it read has begun: it keeps nothing it read, as the runs the erasure found
 * already ended (`account-purge-run-scrub.ts`).
 *
 * The write of the run's row says so itself, in what it returns, so asking costs
 * no statement. It holds each organisation it names until the transaction
 * ends (`organizations/organization-hold.ts`). So either the run is stored first,
 * and the erasure waits for it, then finds it by its index; or it finds the mark
 * of the erasure, and is emptied before anybody reads it.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  EVERY_ORGANIZATION,
  ORGANIZATION_REF,
} from '@/domain/models/app/automations/run-named-people-service'
import { logInfo } from '@/infrastructure/logging/logger'
import { discardHeldRuns } from './account-purge-held-runs'
import { scrubRuns } from './account-purge-run-scrub'
import { organizationStillOpen } from './organizations/organization-hold'
import { inList } from './sql/statement-slices'
import type { PortableDb } from './drizzle/db'
import type { Dialect, TransactionOn } from './drizzle/layer'
import type { RunRefsToIndex } from '@/application/ports/repositories/automations/automation-run-refs'

/**
 * How far apart two servers' clocks may be. The instant a run began and the one
 * an erasure ended can come from two of them: closer than this, the run counts
 * as begun before the end. One machine writes a SQLite file: it has one clock.
 */
const CLOCKS_APART_MS = { postgres: 5000, sqlite: 0 } as const

/** Whether the run index entry `id` stands for every organisation (`everyOrganizationSince`). */
export const namesEveryone = (id: Readonly<SQL>): SQL => sql`${id} LIKE ${`${EVERY_ORGANIZATION}%`}`

/**
 * Whether an erasure took something of a run whose entry `id` stands for every
 * organisation: one still under way, that stopped halfway included, or one that
 * ended after the instant the entry holds.
 */
const erasedSince = ({ kind, sql: names }: Dialect, id: Readonly<SQL>): SQL => {
  // sql-literal: number -- CLOCKS_APART_MS, a module constant: no caller value reaches it
  const ms = sql`(CAST(SUBSTR(${id}, 2) AS BIGINT) - ${sql.raw(String(CLOCKS_APART_MS[kind]))})`
  const since = names.byEngine({ postgres: sql`TO_TIMESTAMP(${ms} / 1000.0)`, sqlite: ms })
  return sql`(EXISTS (SELECT 1 FROM ${names.authTableRef('organization')} WHERE erasing_since IS NOT NULL)
    OR EXISTS (SELECT 1 FROM ${names.systemTableRef('organization_closures')} WHERE erased_at >= ${since}))`
}

/** `one` for an entry naming an organisation, {@link erasedSince} for one standing for them all. */
export const isGone = (dialect: Dialect, id: Readonly<SQL>, one: Readonly<SQL>): SQL =>
  sql`CASE WHEN ${namesEveryone(id)} THEN ${erasedSince(dialect, id)} ELSE ${one} END`

/**
 * Whether the organisation `id` a run read is no longer open, held until the
 * transaction ends when it is. Nothing is held for a run that read them all: the
 * erasure waits for its end another way (`organizations/organization-erasure-wait.ts`).
 */
export const isErased = (dialect: Dialect, id: Readonly<SQL>): SQL =>
  isGone(dialect, id, sql`NOT EXISTS (${organizationStillOpen(dialect, id)})`)

/**
 * Whether an organisation the run being written read is no longer open: one its
 * own reads name now, or one its index, or that of a run it called, already
 * names. A value to return beside the run's own columns.
 */
const readOneErased = (dialect: Dialect, input: RunRefsToIndex): SQL<unknown> => {
  const runs = dialect.sql.systemTableRef('automation_runs')
  const called = input.refsFromRuns ?? []
  const own = (input.refs ?? []).filter((ref) => ref.table === ORGANIZATION_REF)
  const written = sql`(i.run_id = ${runs}.id${called.length === 0 ? sql`` : sql` OR i.run_id IN (${inList(called)})`})`
  const read = sql.join(
    [
      sql`SELECT i.record_id AS id FROM ${dialect.sql.systemTableRef('automation_run_refs')} AS i
          WHERE i.table_name = ${ORGANIZATION_REF} AND ${written}`,
      ...own.map((ref) => sql`SELECT CAST(${ref.record} AS TEXT)`),
    ],
    sql` UNION ALL `
  )
  return sql`EXISTS (SELECT 1 FROM (${read}) AS seen WHERE ${isErased(dialect, sql`seen.id`)})`
}

/** What writes a run: the client alone, or a transaction, the only one that may empty what it wrote. */
export interface RunWriteOn {
  readonly db: PortableDb
  readonly within?: TransactionOn
}

/** The columns a write of a run returns, and whether {@link readOneErased}, in an app serving organisations. */
export const returningWhetherErased = <C extends object>(
  columns: C,
  { within }: RunWriteOn,
  input: RunRefsToIndex
): C & { readonly oneErased?: SQL<unknown> } =>
  input.forgetsErased === true && within !== undefined
    ? { ...columns, oneErased: readOneErased(within.dialect, input) }
    : columns

/** What a run's row holds that an erasure empties. */
interface EmptiedColumns {
  readonly id: string
  readonly status: string
  readonly triggerData: unknown
  readonly error: string | null
}

/** One log line for the run `id` being emptied, and `why`: neither a value nor an organisation's name. */
export const tellEmptied = (id: string, why: string): void =>
  logInfo(`[automation-run-erasures] Emptied the run ${id}: ${why}`)

/** The run just written, emptied when its write said that one it read is erased. */
export const emptiedWhenErased = async <R extends EmptiedColumns>(
  { within }: RunWriteOn,
  { oneErased, ...run }: R & { readonly oneErased?: unknown }
): Promise<Omit<R, 'oneErased'>> => {
  // SQLite answers a condition as 0 or 1.
  if (within === undefined || (oneErased !== true && oneErased !== 1)) return run
  await (run.status === 'held' ? discardHeldRuns : scrubRuns)(within, [run.id])
  tellEmptied(run.id, 'it read a customer organisation that is erased or being erased')
  return { ...run, triggerData: null, error: null }
}
