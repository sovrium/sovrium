/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import {
  describeMissingTableAccessMethod,
  parseTableAccessMethod,
} from '@/domain/models/process-env/database/table-access-method'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { executeBlockDdl, refuseBoot } from '../sql/single-statement-execution'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { mapFieldTypeToPostgres } from '../sql/sql-generators'
import { POSTGRES_COLUMN_TYPE, postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import {
  forgetPostgresObject,
  recordPostgresObject,
  recordedOfKind,
  type PostgresObjectRow,
} from './postgres-objects-record'
import type { Table } from '@/domain/models/app/tables'

type Field = Table['fields'][number]

/** A field without its declared column type: the column the field keeps by itself. */
const ownColumnType = (field: Field): string => {
  const { [POSTGRES_COLUMN_TYPE]: _declared, ...own } = field as Field & {
    readonly [POSTGRES_COLUMN_TYPE]?: unknown
  }
  return mapFieldTypeToPostgres(own as Field)
}

/** Whether the live column already holds `type`, compared by the type PostgreSQL resolves. */
const columnHoldsType = (
  tx: TransactionLike,
  relation: string,
  column: string,
  type: string
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT 1 FROM pg_attribute a
      WHERE a.attrelid = to_regclass($1) AND a.attname = $2 AND a.atttypid = to_regtype($3)`,
    [`public.${quoteSqlIdentifier(relation)}`, column, type]
  ).pipe(Effect.map((rows) => rows.length > 0))

/**
 * Convert one column to `type`, keeping each value's text form: every type the
 * block may name reads its own text form, and every field kind's own type does.
 */
const convertColumn = (
  tx: TransactionLike,
  relation: string,
  column: string,
  type: string
): Effect.Effect<void, SQLExecutionError> => {
  const name = quoteSqlIdentifier(column)
  return executeBlockDdl(
    tx,
    `ALTER TABLE ${quoteSqlIdentifier(relation)} ALTER COLUMN ${name} TYPE ${type} USING (${name})::text::${type}`
  )
}

/** Bring one field's column to the type it should hold, and record or forget it. */
const reconcileColumn = (
  tx: TransactionLike,
  input: {
    readonly table: Table
    readonly field: Field
    readonly applied: ReadonlyMap<string, string | null>
  }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { table, field, applied } = input
    const key = `${table.name}.${field.name}`
    const declared = postgresColumnTypeOf(field)?.type
    const before = applied.get(key)
    if (declared === undefined && before === undefined) return
    const relation = getPhysicalTableName(table)
    const target = declared ?? ownColumnType(field)
    const current =
      before === declared && (yield* columnHoldsType(tx, relation, field.name, target))
    if (!current) yield* convertColumn(tx, relation, field.name, target)
    yield* declared === undefined
      ? forgetPostgresObject(tx, 'column', key)
      : recordPostgresObject(tx, { kind: 'column', name: key, detail: declared })
  })

/**
 * Bring every column the block types (and every column it typed before) to
 * the type it should hold now: the declared one, or, for a field the block no
 * longer names, the field's own. Runs after the tables are created or
 * migrated and before the views, in the migration's transaction.
 */
export const reconcileColumnTypes = (
  tx: TransactionLike,
  tables: readonly Table[],
  recorded: readonly PostgresObjectRow[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const applied = recordedOfKind(recorded, 'column')
    for (const table of tables) {
      for (const field of table.fields) yield* reconcileColumn(tx, { table, field, applied })
    }
    // A recorded column whose table or field is gone went with them.
    const live = new Set(
      tables.flatMap((table) => table.fields.map((f) => `${table.name}.${f.name}`))
    )
    for (const key of [...applied.keys()].filter((name) => !live.has(name))) {
      yield* forgetPostgresObject(tx, 'column', key)
    }
  })

/** The table access methods the server provides. */
const providedAccessMethods = (
  tx: TransactionLike
): Effect.Effect<ReadonlySet<string>, SQLExecutionError> =>
  executeSQL(tx, `SELECT amname FROM pg_am WHERE amtype = 't'`).pipe(
    Effect.map(
      (rows) =>
        new Set((rows as ReadonlyArray<{ readonly amname: string }>).map((row) => row.amname))
    )
  )

/**
 * Refuse, before any table is created, the operator's table access method
 * (`DATABASE_TABLE_ACCESS_METHOD`) when the server does not provide it.
 * PostgreSQL only: its one caller runs it on a PostgreSQL migration alone.
 */
export const preflightOperatorAccessMethod = (
  tx: TransactionLike
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const method = parseTableAccessMethod(yield* ProcessEnv)
    if (method === undefined || (yield* providedAccessMethods(tx)).has(method)) return
    return yield* refuseBoot(describeMissingTableAccessMethod(method))
  })
