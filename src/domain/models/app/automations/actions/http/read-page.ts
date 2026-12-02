/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/** The largest page a read step may read, in bytes (5 MiB). */
export const MAX_READ_PAGE_BYTES = 5 * 1024 * 1024

/**
 * HTTP Read Page Action (type: http, operator: readPage)
 *
 * Fetch a web page through the outbound guard and answer its final URL, its
 * status, its title and its readable text. Scripts, styles and markup are
 * dropped; the page's scripts never run.
 */
export const HttpReadPageActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('http').pipe(
    Schema.annotate({
      description: "Constant value 'http' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('readPage').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'http' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    url: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The page to read, a template rendering to an http or https URL. Every redirect is checked before it is followed.',
        examples: ['{{trigger.data.body.link}}'],
      })
    ),
    maxBytes: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '1048576 (1 MiB)',
          description:
            'The largest page read, in bytes (1024 to 5242880). A larger one fails the step before it is turned into text.',
        }),
        Schema.check(
          Schema.isInt(),
          Schema.isBetween({ minimum: 1024, maximum: MAX_READ_PAGE_BYTES })
        )
      )
    ),
    timeout: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '15000',
          description: 'Milliseconds before the read is aborted (1000 to 60000)',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1000, maximum: 60_000 }))
      )
    ),
  }).annotate({
    description: 'The page to read, the size it may reach and how long it may take.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'HttpReadPageAction',
    title: 'HTTP Read Page Action',
    description:
      'Fetch a web page and answer its title and readable text, refusing private addresses, other content types and oversized pages',
  })
)

/** @public */
export type HttpReadPageAction = Schema.Schema.Type<typeof HttpReadPageActionSchema>
