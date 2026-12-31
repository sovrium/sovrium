/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

const MAX_CSV_BYTES = 10 * 1024 * 1024
const MAX_CSV_ROWS = 100_000

/**
 * Data Parse CSV Action (type: data, operator: parseCsv)
 *
 * Read CSV text (RFC 4180) into a list: one object per row keyed by the header,
 * or one list of values per row without one. Every value stays text. The text
 * is untrusted input, so an unclosed quote, a row longer than its header, a bad
 * header name, a control character, too many bytes, rows or columns each fail
 * the step, naming the row or column and the bound, never a value.
 */
export const DataParseCsvActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('parseCsv').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    csv: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The CSV text to read, usually a template (e.g. "{{trigger.data.body.export}}"). Every value is kept as text.',
      })
    ),
    header: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'true',
          description:
            'Whether the first row names the columns: each row is then an object keyed by those names, otherwise a list of values',
        })
      )
    ),
    delimiter: Schema.optional(
      Schema.Literals([',', ';', '\t', '|']).pipe(
        Schema.annotate({
          defaultNote: '","',
          description: 'The character between values: a comma, a semicolon, a tab or a bar',
        })
      )
    ),
    maxBytes: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '1048576 (1 MiB)',
          description:
            'The largest text read, in bytes (1 to 10485760). Larger text fails the step before it is read.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_CSV_BYTES }))
      )
    ),
    maxRows: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '10000',
          description:
            'The most rows read, the header aside (1 to 100000). More fails the step, counted as the text is read.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_CSV_ROWS }))
      )
    ),
  }).annotate({
    description: 'The text to read, whether it has a header, its delimiter, and its bounds.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'DataParseCsvAction',
    title: 'Data Parse CSV Action',
    description:
      'Read CSV text into a list of rows, keeping every value as text and refusing malformed or oversized input',
  })
)

/** @public */
export type DataParseCsvAction = Schema.Schema.Type<typeof DataParseCsvActionSchema>
