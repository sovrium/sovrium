/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'

/** The most results one search step keeps. */
export const MAX_SEARCH_RESULTS = 20

/**
 * HTTP Search Action (type: http, operator: search)
 *
 * Query the search service the operator names in `SOVRIUM_SEARCH_URL`, a
 * SearXNG-compatible endpoint, and answer its results as `{ title, url,
 * snippet }`. No search vendor is built in.
 */
export const HttpSearchActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('http').pipe(
    Schema.annotate({
      description: "Constant value 'http' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('search').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'http' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    query: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'What to search for, a template rendering to 1 to 400 characters. A control character fails the step.',
        examples: ['{{trigger.record.company}} official site'],
      })
    ),
    limit: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '5',
          description: 'How many results to keep, 1 to 20, in the order the service ranks them',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_SEARCH_RESULTS }))
      )
    ),
    language: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            'A language tag passed to the search service, such as "en" or "fr-FR"; omitted, the service chooses',
        }),
        Schema.check(Schema.isPattern(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/))
      )
    ),
  }).annotate({
    description: 'The query, how many results to keep and the language to search in.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'HttpSearchAction',
    title: 'HTTP Search Action',
    description:
      'Search the web through the search service the operator configures (SOVRIUM_SEARCH_URL), answering titles, links and snippets',
  })
)

/** @public */
export type HttpSearchAction = Schema.Schema.Type<typeof HttpSearchActionSchema>
