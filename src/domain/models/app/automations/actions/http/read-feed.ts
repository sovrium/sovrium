/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { MAX_READ_PAGE_BYTES } from './read-page'

/** The most items one feed read answers. */
export const MAX_FEED_ITEMS = 1000

/**
 * HTTP Read Feed Action (type: http, operator: readFeed)
 *
 * Fetch an RSS or Atom feed through the outbound guard and answer its title,
 * its link and its items in one shape whatever the format: an id, a title, a
 * link, the dates and a summary as text. A feed is untrusted XML: a DOCTYPE is
 * refused and nothing in it is expanded or fetched.
 */
export const HttpReadFeedActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('http').pipe(
    Schema.annotate({
      description: "Constant value 'http' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('readFeed').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'http' action family; it decides which props the step takes",
    })
  ),
  props: Schema.Struct({
    url: TemplateStringSchema.pipe(
      Schema.annotate({
        description:
          'The feed to read, a template rendering to an http or https URL. Every redirect is checked before it is followed.',
        examples: ['https://www.example.org/feed.xml'],
      })
    ),
    maxItems: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '100',
          description:
            'The most items answered (1 to 1000), the first ones in the order the feed lists them; the output then says the feed was cut.',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_FEED_ITEMS }))
      )
    ),
    maxBytes: Schema.optional(
      Schema.Finite.pipe(
        Schema.annotate({
          defaultNote: '1048576 (1 MiB)',
          description:
            'The largest feed read, in bytes (1024 to 5242880). A larger one fails the step before it is parsed.',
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
          description:
            'Milliseconds before the read is aborted, redirects included (1000 to 60000)',
        }),
        Schema.check(Schema.isInt(), Schema.isBetween({ minimum: 1000, maximum: 60_000 }))
      )
    ),
  }).annotate({
    description: 'The feed to read, how many items to answer, its size and how long it may take.',
  }),
}).pipe(
  Schema.annotate({
    identifier: 'HttpReadFeedAction',
    title: 'HTTP Read Feed Action',
    description:
      'Fetch an RSS or Atom feed and answer its items in one shape, refusing private addresses, documents that are not feeds, a DOCTYPE and oversized feeds',
  })
)

/** @public */
export type HttpReadFeedAction = Schema.Schema.Type<typeof HttpReadFeedActionSchema>
