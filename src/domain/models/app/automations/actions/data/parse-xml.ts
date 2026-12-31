/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/** The largest document `maxBytes` may allow: 10 MiB. */
const MAX_XML_BYTES = 10 * 1024 * 1024

/**
 * Data Parse-XML Action (type: data, operator: parseXml)
 *
 * Read an XML document into data, output `{ result }`: an element is a key, a
 * repeated element a list, an attribute a key prefixed `@`, and the text of an
 * element that also carries attributes `#text`. Text stays text. A document
 * holding a DOCTYPE is refused whatever it declares, so no entity is ever
 * expanded or fetched; so is one above `maxBytes` or nested deeper than 100
 * levels. The input is untrusted: a webhook body, a partner's file, a feed.
 */
export const DataParseXmlActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('parseXml').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    xml: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The XML document to read, usually a template (e.g. "{{trigger.data.body}}"). A document holding a DOCTYPE is refused.',
      })
    ),
    arrayPaths: Schema.optional(
      Schema.Array(
        Schema.String.pipe(Schema.check(Schema.isPattern(/^[^.\s]+(\.[^.\s]+)*$/)))
      ).pipe(
        Schema.annotate({
          description:
            'Dot paths of the elements always read as lists, even when the document holds one (e.g. "order.item")',
        })
      )
    ),
    maxBytes: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '1048576 (1 MiB)',
          description:
            'The largest document read, in bytes (1 to 10485760). A larger one fails the step before it is read.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_XML_BYTES }))
      )
    ),
  }).annotate({
    description:
      'The document to read, the elements always read as lists, and the size it may reach.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'DataParseXmlAction',
    title: 'Data Parse XML Action',
    description:
      'Read an XML document into data, refusing a DOCTYPE, an oversized or an over-deep document',
  })
)

/** @public */
export type DataParseXmlAction = Schema.Schema.Type<typeof DataParseXmlActionSchema>
