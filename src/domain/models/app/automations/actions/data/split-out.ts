/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/** A key a step writes into each item: never a built-in object property. */
const ITEM_KEY = /^(?!(?:__proto__|constructor|prototype)$)[A-Za-z_][A-Za-z0-9_]{0,63}$/

const DOT_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/**
 * Data Split Out Action (type: data, operator: splitOut)
 *
 * Turn each item of a list into one item per element of the list it holds at
 * `field`: an order holding line items becomes one item per line, carrying the
 * order's other fields (n8n's Split Out). At most `maxItems` items come out.
 */
export const DataSplitOutActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('splitOut').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    input: TemplateStringSchema.pipe(
      Schema.annotate({ description: 'Template reference to the list of items to split out' })
    ),
    field: Schema.String.pipe(
      Schema.annotate({
        description:
          'Dot path of the list inside each item (e.g. "lines" or "order.lines"). An absent field or an empty list yields nothing; a single value reads as one element.',
      }),
      Schema.check(Schema.isPattern(DOT_PATH))
    ),
    as: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            "The key each element is written under in its item; omitted, the path's last segment",
        }),
        Schema.check(Schema.isPattern(ITEM_KEY))
      )
    ),
    keep: Schema.optional(
      Schema.Union([
        Schema.Literals(['all', 'none']),
        Schema.Array(Schema.String.pipe(Schema.check(Schema.isPattern(ITEM_KEY)))).pipe(
          Schema.check(Schema.isMinLength(1))
        ),
      ]).pipe(
        Schema.annotate({
          defaultNote: '"all"',
          description:
            "The item's other fields each new item carries: all of them, none, or the names listed",
        })
      )
    ),
    maxItems: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '10000',
          description:
            'The most items the step may produce (1 to 100000). More fails the step, naming the bound.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 100_000 }))
      )
    ),
  }).annotate({
    description: 'The list to split, where the inner list sits, and what each new item carries.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'DataSplitOutAction',
    title: 'Data Split Out Action',
    description: 'Turn each item holding a list into one item per element of that list',
  })
)

/** @public */
export type DataSplitOutAction = Schema.Schema.Type<typeof DataSplitOutActionSchema>
