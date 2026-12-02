/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'

/** A fill colour, `#rrggbb`. */
const hexColorSchema = Schema.String.pipe(
  Schema.annotate({ description: 'A fill colour, #rrggbb', examples: ['#fde68a'] }),
  Schema.check(
    Schema.isPattern(/^#[0-9A-Fa-f]{6}$/, {
      message: 'a cell colour is a #rrggbb hexadecimal colour, such as #fde68a',
    })
  )
)

/**
 * The colours a view resolved for one record: its row's fill and each cell's,
 * a matching rule first, then a scale, then a colour set by hand. Only the
 * fields the reader may read unmasked appear.
 */
export const recordColorsSchema = Schema.Struct({
  row: optionalField(hexColorSchema.annotate({ description: "The row's fill" })),
  cells: optionalField(
    Schema.Record(Schema.String, hexColorSchema).annotate({
      description: "Each coloured cell's fill, keyed by field name",
    })
  ),
}).annotate({
  identifier: 'RecordColors',
  description: "The fills a view's colour rules and scales gave this record",
})

/** The colours set by hand on a record's cells, as a reader reads them. */
export const cellColorsSchema = Schema.Record(Schema.String, hexColorSchema).annotate({
  identifier: 'CellColors',
  description: 'Colours set by hand on the cells of this record, keyed by field name',
})

/** The colours a write sets by hand: a colour per field, or null to clear it. */
export const cellColorsWriteSchema = Schema.Record(
  Schema.String,
  Schema.Union([hexColorSchema, Schema.Null])
).annotate({
  description:
    'Colours to set by hand on cells of this record, keyed by field name: #rrggbb, or null to clear. Only on a table that keeps cell colours',
})

/**
 * The text colours set by hand on a record's cells, beside the fills of
 * {@link cellColorsSchema}: read as `_cellTextColors`, holding only the fields
 * the reader may read unmasked.
 */
export const cellTextColorsSchema = Schema.Record(Schema.String, hexColorSchema).annotate({
  identifier: 'CellTextColors',
  description: 'Text colours set by hand on the cells of this record, keyed by field name',
})

/**
 * What a writer sends to colour a cell's text by hand, beside `cellColors`:
 * `#rrggbb`, or `null` to clear the text colour and keep the fill.
 */
export const cellTextColorsWriteSchema = Schema.Record(
  Schema.String,
  Schema.Union([hexColorSchema, Schema.Null])
).annotate({
  description:
    'Text colours to set by hand on cells of this record, keyed by field name: #rrggbb, or null to clear. Only on a table that keeps cell colours',
})
