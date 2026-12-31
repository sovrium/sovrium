/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { SheetIdSchema } from '@/domain/models/app/tables/fields/field-types/advanced'

/**
 * How a list of records shows a sheet field: the document's version, its
 * size and its sheets' names, never a cell.
 *
 * @public Awaiting the records list's sheet projection.
 */
export const sheetSummarySchema = Schema.Struct({
  version: Schema.Int.annotate({ description: 'The document’s version' }),
  cells: Schema.Int.annotate({ description: 'Cells holding a value or a formula, all sheets' }),
  bytes: Schema.Int.annotate({ description: 'The stored document’s weight, in bytes' }),
  sheets: Schema.Array(
    Schema.Struct({
      id: SheetIdSchema,
      name: Schema.String.annotate({ description: 'The sheet’s name' }),
      cells: Schema.Int.annotate({ description: 'Cells of this sheet holding something' }),
    })
  ).annotate({ description: 'The document’s sheets, in tab order' }),
}).annotate({ identifier: 'SheetSummary' })

/** @public */
export type SheetSummary = Schema.Schema.Type<typeof sheetSummarySchema>
