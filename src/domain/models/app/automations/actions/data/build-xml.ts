/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { InMemoryActionBaseFields } from '../base'

/**
 * Data Build-XML Action (type: data, operator: buildXml)
 *
 * Write data as an XML document, output `{ result }` (the XML text), with the
 * conventions `data/parseXml` reads: a key is an element, a list repeats it, a
 * key prefixed `@` is an attribute and `#text` the element's text. Every text
 * and attribute value is escaped, so a value can never close an element or add
 * one; a key that is not an XML name fails the step, naming it.
 */
export const DataBuildXmlActionSchema = Schema.Struct({
  ...InMemoryActionBaseFields,
  type: Schema.Literal('data').pipe(
    Schema.annotate({
      description: "Constant value 'data' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('buildXml').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'data' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    value: Schema.Union([TemplateStringSchema, Schema.Record(Schema.String, Schema.Unknown)]).pipe(
      Schema.annotate({
        description:
          'The data to write: an object, or a template rendering to one (e.g. "{{parseOrder.result.order}}"). Its strings are templates.',
      })
    ),
    root: Schema.String.pipe(
      Schema.annotate({
        description: 'Name of the root element the data is written under (e.g. "invoice")',
      }),
      Schema.check(Schema.isPattern(/^[A-Za-z_][\w.-]*$/))
    ),
    declaration: Schema.optional(
      Schema.Boolean.pipe(
        Schema.annotate({
          defaultNote: 'true',
          description:
            'Whether the document starts with <?xml version="1.0" encoding="UTF-8"?> (default: true)',
        })
      )
    ),
  }).annotate({
    description:
      'The data to write, the root element it goes under, and whether to declare the document.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'DataBuildXmlAction',
    title: 'Data Build XML Action',
    description: 'Write data as an XML document, every value escaped',
  })
)

/** @public */
export type DataBuildXmlAction = Schema.Schema.Type<typeof DataBuildXmlActionSchema>
