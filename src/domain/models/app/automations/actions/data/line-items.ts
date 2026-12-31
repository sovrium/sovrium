/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/** A line-item key: `set`'s field-name rule, never a built-in object property. */
const LINE_ITEM_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const RESERVED_KEYS: ReadonlySet<string> = new Set([
  'result',
  '__proto__',
  'constructor',
  'prototype',
])

/** The `fields` names that break the naming rule, in authored order. */
const invalidKeys = (fields: Readonly<Record<string, unknown>>): readonly string[] =>
  Object.keys(fields).filter((name) => !LINE_ITEM_KEY.test(name) || RESERVED_KEYS.has(name))

/**
 * Data Line Items Action (type: data, operator: lineItems)
 *
 * Zip parallel lists into one object per position (Zapier's line items): each
 * field is a list, or text split on `separator`. The result is as long as the
 * longest list, a missing position read as empty text; at most 10000 positions.
 *
 * The naming rule lives on the props rather than on the record's key schema,
 * as `data/set`'s does: a `Schema.Record` silently drops a key its key schema
 * refuses, so the author would get a green `validate` and a missing field.
 */
export const DataLineItemsActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('lineItems').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    fields: Schema.Record(Schema.String, TemplateStringSchema).pipe(
      Schema.annotate({
        description:
          'The values of each line item, by name: each a template rendering to a list, or to text split on `separator`. A name starts with a letter or an underscore, holds only letters, digits and underscores, and is not `result`.',
        examples: [{ sku: '{{trigger.data.body.skus}}', qty: '{{trigger.data.body.quantities}}' }],
      })
    ),
    separator: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          defaultNote: '","',
          description: 'What separates the values of a field given as text (1 to 4 characters)',
        }),
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(4))
      )
    ),
  })
    .annotate({
      description: 'The values to zip into line items, by name, and what separates them in text.',
    })
    .pipe(
      Schema.check(
        Schema.makeFilter((props) => {
          if (Object.keys(props.fields).length === 0) {
            return 'data/lineItems `fields` needs at least one field'
          }
          const invalid = invalidKeys(props.fields)
          return invalid.length === 0
            ? true
            : `data/lineItems field names start with a letter or an underscore, hold only letters, digits and underscores, and \`result\`, \`__proto__\`, \`constructor\` and \`prototype\` are reserved; refused: ${invalid.map((name) => `\`${name}\``).join(', ')}`
        })
      )
    ),
}).pipe(
  Schema.annotate({
    identifier: 'DataLineItemsAction',
    title: 'Data Line Items Action',
    description: 'Zip parallel lists, or separated text, into one object per position',
  })
)

/** @public */
export type DataLineItemsAction = Schema.Schema.Type<typeof DataLineItemsActionSchema>
