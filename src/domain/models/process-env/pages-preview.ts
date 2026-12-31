/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Serving the draft languages of pages, for a preview instance.
 *
 * Env var: PAGES_PREVIEW_DRAFT_LANGUAGES. A page listing `languages` is
 * published in those alone; each other declared language is a draft, which
 * answers as an address that does not exist. Set to `true` on an instance that
 * is not the published site (the author's own running copy, a staging
 * instance), every draft language of every page is served there, each answer
 * marked not to be indexed or kept, and still left out of the sitemap, the
 * `hreflang` links and `llms.txt`.
 *
 * ## Why env and NOT AppSchema
 *
 * The same configuration runs on the preview and on the published site; a
 * config key would serve the drafts on both. Which instance previews is a fact
 * about the deployment. Read once at start: a reload keeps the value the
 * process started with.
 */
export const PagesPreviewEnvSchema = Schema.Struct({
  draftLanguages: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'Serve the draft languages of pages, for a preview instance (PAGES_PREVIEW_DRAFT_LANGUAGES). `true` serves them, marked not to be indexed or kept; unset, or any other value, serves them to nobody.',
        examples: ['true'],
      })
    )
  ),
})

export type PagesPreviewEnvConfig = Schema.Schema.Type<typeof PagesPreviewEnvSchema>

/** Read the preview configuration from an env snapshot. Pure. */
export const parsePagesPreviewEnv = (
  processEnv: Readonly<Record<string, string | undefined>>
): PagesPreviewEnvConfig =>
  Schema.decodeSync(PagesPreviewEnvSchema)({
    draftLanguages: processEnv['PAGES_PREVIEW_DRAFT_LANGUAGES'],
  })

/** Whether draft languages are served: only `true`, in any letter case, around any spaces. */
export const areDraftLanguagesServed = (config: PagesPreviewEnvConfig): boolean =>
  config.draftLanguages?.trim().toLowerCase() === 'true'

/** The line a start prints once when draft languages are served. */
export const DRAFT_LANGUAGES_BANNER_LINE =
  'Draft languages are served (PAGES_PREVIEW_DRAFT_LANGUAGES=true): this instance is a preview, never the published site.'
