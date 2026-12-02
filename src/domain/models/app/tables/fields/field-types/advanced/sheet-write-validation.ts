/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One road for a sheet's writes.
 *
 * A `sheet` field is written only by the sheet operations use-case, which
 * hands the record update a document carrying the engine's mark
 * ({@link markedSheetWrite}). The mark is a symbol: no request body, JSON or
 * form, can carry it. Every other write naming the field (the records API's
 * create and update, a batch, an upsert, an import, a form mapping, an
 * automation step) is refused, naming the field ({@link clientSheetWriteRefusal}),
 * so the ceilings, the version and the history kept as batches cannot be
 * bypassed.
 *
 * The mark also carries what the write is conditioned on and what its history
 * entry records: the stored version the batch was computed from (the update
 * holds only while the column still holds it), the batch's operations with
 * the versions before and after, never the document, and the document's
 * summary, recorded beside it by the same update.
 *
 * Pure: no I/O, no Effect.
 */

import { ValidationError } from '@/domain/errors'
import type { SheetSummaryValue, StoredSheetDocument } from './sheet-document-service'

/** What a marked sheet write is conditioned on, and what its history entry holds. */
export interface SheetWriteMark {
  /** The version the stored document must still have for the write to hold. */
  readonly expectedVersion: number
  /** The history entry's record of the batch: its operations and versions. */
  readonly history: Readonly<Record<string, unknown>>
  /** The document's summary, recorded beside it by the same update. */
  readonly summary: SheetSummaryValue
  /** The key the summary is recorded under: the field's id, as text. */
  readonly summaryKey: string
  /** The keys of every sheet field the table declares: the update drops any other entry. */
  readonly summaryKeys: readonly string[]
  /** The document as the JSON text the update stores, serialised once by the batch. */
  readonly serialized: string
}

/** The engine's mark on a sheet document it computed. Never serialised: it is a symbol. */
const SHEET_WRITE: unique symbol = Symbol('sovrium/tables/sheet-write')

/** A stored document the operations use-case computed, carrying its mark. */
export type MarkedSheetDocument = StoredSheetDocument & { readonly [SHEET_WRITE]: SheetWriteMark }

/** `document` marked as computed by the engine, conditioned and recorded as `mark` says. */
export const markedSheetWrite = (
  document: StoredSheetDocument,
  mark: SheetWriteMark
): MarkedSheetDocument => ({ ...document, [SHEET_WRITE]: mark })

/** The mark a written value carries, or `undefined` for any value the engine did not compute. */
export const sheetWriteMarkOf = (value: unknown): SheetWriteMark | undefined =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, SHEET_WRITE)
    ? (value as MarkedSheetDocument)[SHEET_WRITE]
    : undefined

/** The refusal of a value a client wrote into a `sheet` field. */
export const clientSheetWriteRefusal = (field: string, record = 0): Readonly<ValidationError> =>
  new ValidationError(
    `${field} is a sheet, written only through its sheet operations endpoint, never by a record write`,
    [{ record, field, error: 'A sheet is written by batches of operations only' }]
  )

/**
 * The first write naming a `sheet` field with a value the engine did not
 * compute, as the refusal naming it; `undefined` when every write is clear.
 */
export const firstClientSheetWrite = (
  fields: readonly { readonly name: string; readonly type: string }[],
  writes: readonly Readonly<Record<string, unknown>>[]
): Readonly<ValidationError> | undefined => {
  const sheets = fields.filter((field) => field.type === 'sheet').map((field) => field.name)
  if (sheets.length === 0) return undefined
  const refused = writes.flatMap((write, index) => {
    const field = sheets.find(
      (name) =>
        Object.hasOwn(write, name) &&
        write[name] !== undefined &&
        sheetWriteMarkOf(write[name]) === undefined
    )
    return field === undefined ? [] : [clientSheetWriteRefusal(field, index)]
  })
  return refused[0]
}
