/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  SHEET_MAX_OPERATIONS,
  SheetCellSchema,
  SheetOperationSchema,
} from '@/domain/models/app/tables/fields/field-types/advanced'

/**
 * `POST /api/tables/{table}/records/{id}/sheets/{field}/operations`: one batch
 * of operations, sent with the version of the document it was made on.
 *
 * @public Awaiting the sheet operations route.
 */
export const sheetOperationsRequestSchema = Schema.Struct({
  version: Schema.Int.annotate({
    description: 'The version of the document the batch was made on',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  operations: Schema.Array(SheetOperationSchema)
    .annotate({
      description: 'The operations, applied in order, all or none: at least one, at most 5000',
    })
    .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(SHEET_MAX_OPERATIONS))),
}).annotate({ identifier: 'SheetOperationsRequest' })

/** @public */
export type SheetOperationsRequest = Schema.Schema.Type<typeof sheetOperationsRequestSchema>

/**
 * `200`: the batch is stored. `cells` holds every cell the batch reached, as
 * stored after it (a cell it emptied is `null`), so the editor can show what
 * the server computed without reading the whole document again.
 *
 * @public Awaiting the sheet operations route.
 */
export const sheetOperationsResponseSchema = Schema.Struct({
  version: Schema.Int.annotate({ description: 'The version the document now has' }),
  rebased: Schema.Boolean.annotate({
    description:
      'True when another batch had landed since the version the batch was made on, and the batch was applied on top of it',
  }),
  cells: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.NullOr(SheetCellSchema))
  ).annotate({
    description:
      'The cells the batch reached, by sheet id then A1 address, as stored after it; null for a cell it emptied',
  }),
}).annotate({ identifier: 'SheetOperationsResponse' })

/** @public */
export type SheetOperationsResponse = Schema.Schema.Type<typeof sheetOperationsResponseSchema>

/**
 * `409`: the batch was not applied. Another batch had moved the cells it
 * touches, or it holds a structural operation and was made on an older
 * version. Nothing was stored; `version` is the document's current version,
 * which the editor reads again before replaying its edits.
 *
 * @public Awaiting the sheet operations route.
 */
export const sheetOperationsConflictSchema = Schema.Struct({
  success: Schema.Literal(false).annotate({ description: 'Operation failed' }),
  code: Schema.Literal('CONFLICT').annotate({ description: 'Error type code' }),
  message: Schema.String.annotate({ description: 'Human-readable error message' }),
  version: Schema.Int.annotate({ description: 'The document’s current version' }),
}).annotate({ identifier: 'SheetOperationsConflict' })

/**
 * The code naming why a batch was refused whole, carried in the `code` of the
 * validation error's single entry: a ceiling it would have crossed, an
 * operation that cannot apply, a sheet name it may not use, or a formula
 * ceiling. Every code the server refuses a batch with is listed, in the
 * order the manual gives them.
 *
 * @public Awaiting the sheet operations route.
 */
export const sheetCeilingCodeSchema = Schema.Literals([
  'sheet-max-operations',
  'sheet-max-work',
  'sheet-max-cells',
  'sheet-max-bytes',
  'sheet-max-sheets',
  'sheet-off-grid',
  'sheet-outside',
  'sheet-not-a-range',
  'sheet-keeps-one-line',
  'sheet-keeps-one-sheet',
  'sheet-id-taken',
  'sheet-name-taken',
  'sheet-not-found',
  'sheet-name-characters',
  'sheet-name-spaces',
  'sheet-formula-references',
  'sheet-formula-length',
  'sheet-formula-depth',
  'sheet-formula-range',
  'sheet-max-steps',
  'sheet-split-one-column',
  'sheet-split-columns',
  'sheet-range-holds-formula',
  'sheet-split-over-formula',
  'sheet-definition-name',
  'sheet-definition-taken',
  'sheet-function-parse',
  'sheet-function-reference',
  'sheet-freeze-cuts-merge',
  'sheet-hide-all',
  'sheet-group-overlap',
  'sheet-group-depth',
  'sheet-range-holds-merge',
  'sheet-max-merges',
  'sheet-max-spans',
  'sheet-find-pattern',
  'sheet-merge-single',
  'sheet-merge-overlap',
  'sheet-merged-cell',
  'sheet-group-not-found',
  'sheet-move-cuts-merge',
  'sheet-move-cuts-group',
  'sheet-goal-alone',
  'sheet-goal-set',
  'sheet-goal-changing',
  'sheet-goal-not-found',
]).annotate({
  description:
    'Why the batch was refused whole: a ceiling (5000 operations, 500000 cells reached, the field’s maxCells or maxBytes, 200 sheets), an operation that cannot apply (a filled cell pushed off the grid, a cell outside the sheet, an address not in A1 notation, the last row, column or sheet, an id or name already taken, a sheet that does not exist), a sheet name holding a character it may not hold or a space at either end, a structural operation while the document holds a formula, a formula ceiling (8192 characters, 64 levels, 100000 cells per range, 1000000 steps per batch), or a clean-up that cannot apply (a split over more than one column, a cell splitting into more pieces than the columns named, a split whose pieces would replace a formula, duplicates removed or rows shuffled in a range holding a formula), or a definition that cannot be kept (a named range or function named like a cell, an R1C1 reference, TRUE, FALSE or a built-in function, two definitions sharing a name, a function formula that cannot be read or that reads a cell), a layout change that cannot apply (a freeze line or a move cutting a merge, every row or column hidden, a group cutting another or a ninth level of groups, duplicates removed or rows shuffled in a range holding a merge, more than 5000 merges or 1000 spans of one kind, a merge of a single cell or cutting another, a write into a merged cell, a group that does not exist, a move cutting a group), a find pattern that cannot be used, or a goal seek that cannot apply (sent beside another operation, a set cell holding no formula, a changing cell holding a formula, a text or a boolean, no value found within its tries)',
})
