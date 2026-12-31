/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The value rules every record write obeys, as the step the write
 * orchestrations run before anything else: `rich-text` values cleaned, `email`
 * and `url` values refused when they are not one, a fraction refused for
 * a whole-number column, and a `date` written as its day in the operator
 * timezone (`ProcessEnv`'s `SOVRIUM_TIMEZONE`). The rule and the reason it
 * runs here rather than at each door are `record-write-values-validation.ts`'s.
 *
 * It runs first — before the business rules (which judge the row as it will be
 * stored, so they see the cleaned values) and before any read or write, so a
 * refused write touches nothing.
 *
 * A value for one of the record's own dates is dropped here, on every road
 * (`withoutEngineDateValues`): the engine stamps those dates. A road where the
 * caller typed the value refuses it with 400 before this; every other road (an
 * automation, a hosted form, a booking link, a date dependency, a restore, a
 * signature, the AI chat) writes the rest of the record.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'
import { FieldFormatViolationError } from '@/domain/errors/field-format-violation-error'
import {
  blockedValueMessage,
  blockedValuesOf,
  maskedEditMessage,
  type BlockedValue,
} from '@/domain/models/app/tables/data-protection-service'
import { withoutEngineDateValues } from '@/domain/models/app/tables/engine-date-name-service'
import {
  withoutWriterMaskedEchoes,
  writerMaskedEdits,
} from '@/domain/models/app/tables/field-read-filter-service'
import {
  checkRecordWriteRows,
  checkRecordWriteValues,
  findRowValueViolations,
  violationStatus,
} from '@/domain/models/app/tables/record-write-values-validation'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import type { App } from '@/domain/models/app'

/** A write's values: column name → value. */
type WriteValues = Readonly<Record<string, unknown>>

const fieldsOf = (app: App, tableName: string) =>
  app.tables?.find((table) => table.name === tableName)?.fields ?? []

/** The field types PostgreSQL stores in a plain 32-bit `integer` column. */
const INT32_FIELD_TYPES: ReadonlySet<string> = new Set([
  'integer',
  'rating',
  'progress',
  'duration',
])

/**
 * A table's fields as a write is judged: on PostgreSQL, one stored in a plain
 * 32-bit column (no type declared for it under `postgres.columns`) is held to
 * that column's range. A declared type is PostgreSQL's to judge.
 */
const judgedFieldsOf = (app: App, tableName: string) =>
  Effect.map(ProcessEnv, (env) => {
    const fields = fieldsOf(app, tableName)
    if (parseDatabaseDialectConfig(env).dialect !== 'postgres') return fields
    const declared = app.postgres?.columns ?? {}
    return fields.map((field) =>
      INT32_FIELD_TYPES.has(field.type) && declared[`${tableName}.${field.name}`] === undefined
        ? { ...field, int32: true }
        : field
    )
  })

const tableOf = (app: App, tableName: string) =>
  app.tables?.find((table) => table.name === tableName)

/** The refusal of the values a `block` data-protection rule recognised: field and detector only. */
const blockedRefusal = (blocked: readonly BlockedValue[]): Readonly<DataProtectionBlockedError> =>
  new DataProtectionBlockedError(
    blocked.map((entry) => ({ ...entry, message: blockedValueMessage(entry) }))
  )

/**
 * The table's `block` rules over one write's values: refused before anything
 * is read or written, on every road that converges on the write
 * orchestrations (records API, forms, import, MCP, AI chat, automations).
 */
const refuseBlockedValues = (
  app: App,
  tableName: string,
  rows: readonly WriteValues[]
): Effect.Effect<void, DataProtectionBlockedError> => {
  const table = tableOf(app, tableName)
  const blocked = rows.flatMap((row, index) =>
    blockedValuesOf(table, row).map((entry) => (rows.length > 1 ? { ...entry, index } : entry))
  )
  return blocked.length > 0 ? Effect.fail(blockedRefusal(blocked)) : Effect.void
}

/** One write's values, cleaned — or the refusal naming every value its column refuses. */
export const checkedWriteValues = (
  app: App,
  tableName: string,
  values: WriteValues
): Effect.Effect<WriteValues, FieldFormatViolationError | DataProtectionBlockedError> => {
  const judged = Effect.gen(function* () {
    const fields = yield* judgedFieldsOf(app, tableName)
    const written = withoutEngineDateValues(app.tables, tableName, values)
    const checked = checkRecordWriteValues(fields, written, instanceZoneId(yield* ProcessEnv))
    if (checked.violations.length > 0) {
      const status = violationStatus(fields, checked.violations)
      return yield* Effect.fail(new FieldFormatViolationError(checked.violations, status))
    }
    yield* refuseBlockedValues(app, tableName, [checked.values])
    return checked.values
  })
  return judged.pipe(Effect.withSpan('tables.check-write-values', { attributes: { tableName } }))
}

/** Rows as a write would store them, with nothing refused: for an import to compare them with the records. */
export const rowsAsStored = (
  app: App,
  tableName: string,
  rows: readonly WriteValues[]
): Effect.Effect<readonly WriteValues[]> =>
  Effect.map(
    ProcessEnv,
    (env) => checkRecordWriteRows(fieldsOf(app, tableName), rows, instanceZoneId(env)).rows
  ).pipe(Effect.withSpan('tables.rows-as-stored', { attributes: { tableName } }))

/** One value of a bulk write that its field or a data-protection rule refuses. */
export interface RefusedValue {
  /** Position of the row in the write. */
  readonly index: number
  readonly field: string
}

/** Every value {@link checkedWriteRows} would refuse of `rows`, told without refusing: nothing is written. */
export const refusedWriteValues = (
  app: App,
  tableName: string,
  rows: readonly WriteValues[]
): Effect.Effect<readonly RefusedValue[]> =>
  Effect.gen(function* () {
    const fields = yield* judgedFieldsOf(app, tableName)
    const zone = instanceZoneId(yield* ProcessEnv)
    const written = rows.map((row) => withoutEngineDateValues(app.tables, tableName, row))
    const blocked = written.flatMap((row, index) =>
      blockedValuesOf(tableOf(app, tableName), row).map(({ field }) => ({ index, field }))
    )
    return [...findRowValueViolations(fields, written, zone), ...blocked]
  }).pipe(
    Effect.withSpan('tables.refused-write-values', { attributes: { tableName, rows: rows.length } })
  )

/** A bulk write's rows, each cleaned — or one refusal for the whole batch. */
export const checkedWriteRows = (
  app: App,
  tableName: string,
  rows: readonly WriteValues[]
): Effect.Effect<
  readonly WriteValues[],
  FieldFormatViolationError | DataProtectionBlockedError
> => {
  const judged = Effect.gen(function* () {
    const fields = yield* judgedFieldsOf(app, tableName)
    const written = rows.map((row) => withoutEngineDateValues(app.tables, tableName, row))
    const checked = checkRecordWriteRows(fields, written, instanceZoneId(yield* ProcessEnv))
    if (checked.violations.length > 0) {
      const status = violationStatus(fields, checked.violations)
      return yield* Effect.fail(new FieldFormatViolationError(checked.violations, status))
    }
    yield* refuseBlockedValues(app, tableName, checked.rows)
    return checked.rows
  })
  return judged.pipe(
    Effect.withSpan('tables.check-write-rows', {
      attributes: { tableName, rows: rows.length },
    })
  )
}

/**
 * An update's fields as its writer meant them against the stored row: a masked
 * field sent back as she reads it is left out (the stored value is kept), and
 * one she edited from its masked text is refused with 400, naming the field,
 * before anything is written.
 */
export const writerMaskedChange = (
  write: Parameters<typeof withoutWriterMaskedEchoes>[0],
  stored: Readonly<Record<string, unknown>> | undefined
): Effect.Effect<Readonly<Record<string, unknown>>, DataProtectionBlockedError> => {
  const edited = writerMaskedEdits(write, stored)
  const judged =
    edited.length > 0
      ? Effect.fail(
          new DataProtectionBlockedError(
            edited.map((entry) => ({ ...entry, message: maskedEditMessage(entry.field) }))
          )
        )
      : Effect.succeed(withoutWriterMaskedEchoes(write, stored))
  return judged.pipe(
    Effect.withSpan('tables.writer-masked-change', { attributes: { tableName: write.tableName } })
  )
}
