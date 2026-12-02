/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'

/** @public Read by the sheet operations route and the page's spreadsheet. */
export { SHEET_DEFAULT_MAX_BYTES, SHEET_DEFAULT_MAX_CELLS } from './sheet-ceilings'

/** The highest `maxCells` a field may declare. */
const SHEET_MAX_CELLS_CEILING = 200_000

/** The highest `maxBytes` a field may declare. */
const SHEET_MAX_BYTES_CEILING = 10 * 1024 * 1024

/** The lowest `maxBytes` a field may declare: an empty document of one sheet fits well under it. */
const SHEET_MIN_BYTES = 1024

/**
 * Sheet Field
 *
 * A record field holding a spreadsheet document: several sheets of free cells,
 * each holding a value or a formula. The document is written only through the
 * sheet operations endpoint, by batches of operations sent with the version
 * they were made on; the records API reads it, and a list of records reads a
 * summary of it (sheet names and sizes), never the cells.
 *
 * The document's shape and the operations are in `./sheet-field-document.ts`
 * and `./sheet-field-operations.ts`.
 *
 * @example
 * ```typescript
 * const field = { id: 2, name: 'workbook', type: 'sheet', maxCells: 50000 }
 * ```
 */
export const SheetFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('sheet').pipe(
      Schema.annotate({
        description: "Constant value 'sheet' for type discrimination in discriminated unions",
      })
    ),
    maxCells: Schema.optional(
      Schema.Int.pipe(
        Schema.annotate({
          description:
            'Most cells holding a value or a formula one document may have, across its sheets (default 50000, at most 200000). A batch that would exceed it is refused whole.',
        }),
        Schema.check(
          Schema.isGreaterThanOrEqualTo(1),
          Schema.isLessThanOrEqualTo(SHEET_MAX_CELLS_CEILING)
        )
      )
    ),
    maxBytes: Schema.optional(
      Schema.Int.pipe(
        Schema.annotate({
          description:
            'Most bytes one stored document may weigh (default 5242880, that is 5 MB; at most 10485760). A batch that would exceed it is refused whole.',
        }),
        Schema.check(
          Schema.isGreaterThanOrEqualTo(SHEET_MIN_BYTES),
          Schema.isLessThanOrEqualTo(SHEET_MAX_BYTES_CEILING)
        )
      )
    ),
  }),
  Schema.annotate({
    title: 'Sheet Field',
    description:
      'A spreadsheet document of several sheets, each a grid of free cells holding values or formulas, edited on a page by the sheet component.',
    examples: [{ id: 2, name: 'workbook', type: 'sheet', maxCells: 50_000 }],
  })
)

/** @public */
export type SheetField = Schema.Schema.Type<typeof SheetFieldSchema>
