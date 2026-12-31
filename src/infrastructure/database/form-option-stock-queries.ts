/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import {
  andOwned,
  ownedTowardsLimit,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { TenantDialect } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * The SQL that counts the units of an option that runs out: the counted rows
 * of a form's submission ledger whose answer under `key` is the option's
 * value, or a list holding it. The key and the value are bound parameters.
 */

/** One limited option as the ledger stores its answer. */
export interface ChosenOption {
  readonly key: string
  readonly value: string
}

/** Comma-separated SQL fragment of bound status literals for an `IN (...)` list. */
export const statusListFragment = (statuses: readonly string[]): SQL =>
  statuses.length > 0
    ? sql.join(
        statuses.map((status) => sql`${status}`),
        sql.raw(', ')
      )
    : sql.raw(`''`)

/**
 * True for a ledger row (its `data` column at `data`) whose answer under the
 * option's key names its value: the value itself, or a list holding it.
 */
export const namesOption = (dialect: Dialect, data: SQL, option: ChosenOption): SQL => {
  if (dialect.kind === 'sqlite') {
    // `json_each` over a path to a scalar yields the scalar itself, and over a
    // list each of its entries, so one test covers both; a missing key yields nothing.
    const path = `$."${option.key.replaceAll('"', '')}"`
    return sql`EXISTS (SELECT 1 FROM json_each(${data}, ${path}) AS chosen WHERE chosen.value = ${option.value})`
  }
  return sql`((${data} -> ${option.key}::text) = to_jsonb(${option.value}::text) OR (${data} -> ${option.key}::text) @> jsonb_build_array(${option.value}::text))`
}

/** Which rows of a form's ledger count towards a limit, whoever's the limit is. */
export interface CountedRows {
  readonly formName: string
  readonly statuses: readonly string[]
  /** The table the form files into, if any. */
  readonly table?: string | undefined
}

/** The counted rows of a form (the ledger aliased `alias`), as a WHERE fragment. */
const countedRows = (dialect: TenantDialect, alias: SQL, counted: CountedRows): SQL => {
  const owned = ownedTowardsLimit(dialect, counted.table, sql`${alias}.organization_id`)
  return sql`${alias}.form_name = ${counted.formName}
      AND ${alias}.status IN (${statusListFragment(counted.statuses)})
      AND ${alias}.deleted_at IS NULL${andOwned(owned)}`
}

/**
 * The guard an accepting insert carries for each limited option it chooses:
 * fewer counted rows name the option than its limit. `1 = 1` with none.
 */
export const optionLimitsGuard = (
  dialect: TenantDialect,
  input: {
    readonly formName: string
    readonly countStatuses: readonly string[]
    readonly linkedRecordTable?: string
    readonly optionLimits?: ReadonlyArray<ChosenOption & { readonly limit: number }>
  }
): SQL => {
  const limits = input.optionLimits ?? []
  if (limits.length === 0) return sql.raw('1 = 1')
  const ledger = dialect.sql.systemTableRef('form_submissions')
  const alias = sql.raw('taken_units')
  const { formName, countStatuses: statuses, linkedRecordTable: table } = input
  return sql.join(
    limits.map(
      (option) => sql`(
          SELECT COUNT(*) FROM ${ledger} AS ${alias}
          WHERE ${countedRows(dialect, alias, { formName, statuses, table })}
            AND ${namesOption(dialect, sql`${alias}.data`, option)}
        ) < ${option.limit}`
    ),
    sql.raw(' AND ')
  )
}

/**
 * One read of how many counted rows of `formName` name each option, in the
 * order given: a column per option, `c0`, `c1`, and so on.
 */
export const chosenOptionsCountSql = (
  dialect: TenantDialect,
  input: CountedRows & { readonly options: ReadonlyArray<ChosenOption> }
): SQL => {
  const ledger = dialect.sql.systemTableRef('form_submissions')
  const alias = sql.raw('ledger_rows')
  const columns = sql.join(
    input.options.map(
      (option, index) =>
        // sql-literal: identifier -- the column alias is `c` and the option's position, a number
        sql`COALESCE(SUM(CASE WHEN ${namesOption(dialect, sql`${alias}.data`, option)} THEN 1 ELSE 0 END), 0) AS ${sql.raw(`c${index}`)}`
    ),
    sql.raw(', ')
  )
  return sql`SELECT ${columns} FROM ${ledger} AS ${alias}
    WHERE ${countedRows(dialect, alias, input)}`
}
