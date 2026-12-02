/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The value rules every record write obeys, as the step the write
 * orchestrations run before anything else: `rich-text` values cleaned, `email`
 * and `url` values refused when they are not one, and a fraction refused for
 * a whole-number column. The rule and the reason it
 * runs here rather than at each door are `record-write-values-validation.ts`'s.
 *
 * It runs first — before the business rules (which judge the row as it will be
 * stored, so they see the cleaned values) and before any read or write, so a
 * refused write touches nothing.
 */

import { Effect } from 'effect'
import { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'
import { FieldFormatViolationError } from '@/domain/errors/field-format-violation-error'
import {
  blockedValueMessage,
  blockedValuesOf,
  maskedEditMessage,
  type BlockedValue,
} from '@/domain/models/app/tables/data-protection-service'
import {
  withoutWriterMaskedEchoes,
  writerMaskedEdits,
} from '@/domain/models/app/tables/field-read-filter-service'
import {
  checkRecordWriteRows,
  checkRecordWriteValues,
  violationStatus,
} from '@/domain/models/app/tables/record-write-values-validation'
import type { App } from '@/domain/models/app'

/** A write's values: column name → value. */
type WriteValues = Readonly<Record<string, unknown>>

const fieldsOf = (app: App, tableName: string) =>
  app.tables?.find((table) => table.name === tableName)?.fields ?? []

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
  const fields = fieldsOf(app, tableName)
  const checked = checkRecordWriteValues(fields, values)
  const judged: Effect.Effect<WriteValues, FieldFormatViolationError | DataProtectionBlockedError> =
    checked.violations.length > 0
      ? Effect.fail(
          new FieldFormatViolationError(
            checked.violations,
            violationStatus(fields, checked.violations)
          )
        )
      : Effect.as(refuseBlockedValues(app, tableName, [checked.values]), checked.values)
  return judged.pipe(Effect.withSpan('tables.check-write-values', { attributes: { tableName } }))
}

/** A bulk write's rows, each cleaned — or one refusal for the whole batch. */
export const checkedWriteRows = (
  app: App,
  tableName: string,
  rows: readonly WriteValues[]
): Effect.Effect<
  readonly WriteValues[],
  FieldFormatViolationError | DataProtectionBlockedError
> => {
  const fields = fieldsOf(app, tableName)
  const checked = checkRecordWriteRows(fields, rows)
  const judged: Effect.Effect<
    readonly WriteValues[],
    FieldFormatViolationError | DataProtectionBlockedError
  > =
    checked.violations.length > 0
      ? Effect.fail(
          new FieldFormatViolationError(
            checked.violations,
            violationStatus(fields, checked.violations)
          )
        )
      : Effect.as(refuseBlockedValues(app, tableName, checked.rows), checked.rows)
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
