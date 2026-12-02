/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { LanguageCodeSchema } from '../languages/language'

/**
 * The languages a page is published in.
 *
 * A page with no `languages` is published in every language the app declares,
 * as before. A page that lists them is published in those alone: each other
 * declared language is a draft of the page, kept in the configuration and
 * served to nobody. The default language is always among them. Which codes
 * are accepted, and the refusals, are checked against `languages.supported`
 * by the app's load-time validation.
 */
export const PageLanguagesSchema = Schema.Array(LanguageCodeSchema).pipe(
  Schema.annotate({
    identifier: 'PageLanguages',
    title: 'Page Languages',
    description:
      'The languages this page is published in, from `languages.supported`, the default language always among them. Each other declared language is a draft of the page: it answers 404 there, and leaves the sitemap, the `hreflang` links, the language switcher, `llms.txt` and the Markdown twin, until it is listed. Leave the key out to publish the page in every language.',
    examples: [['en', 'fr']],
  }),
  Schema.check(
    Schema.isMinLength(1),
    Schema.makeFilter((codes: readonly string[]) =>
      new Set(codes).size === codes.length
        ? undefined
        : 'Each language is listed once in a page’s languages'
    )
  )
)

/** @public */
export type PageLanguages = Schema.Schema.Type<typeof PageLanguagesSchema>
