/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Form Meta
 *
 * How a hosted form travels by link: the text and image a chat or a social
 * network previews it with, and whether search engines index it. Every form
 * page shares a card even without this block (its title, then its description);
 * the block names what the author wants instead.
 *
 * A form page draws no consent banner: it runs no tracker and sets no cookie
 * before a submission, so there is nothing for a banner to gate there.
 */
/**
 * The sharing-image format rule of a page's `openGraph.image`
 * (`pages/meta/sharing-image-validation.ts`), restated here because a form may
 * not import from the pages feature: X, LinkedIn, Slack and iMessage render no
 * AVIF sharing image. Only the URL's path is read, so a query string does not
 * hide the extension.
 */
const sharingImageFormat = (url: string): true | string =>
  (url.split(/[?#]/, 1)[0] ?? url).toLowerCase().endsWith('.avif')
    ? 'meta.image points at an AVIF file, which X, LinkedIn, Slack and iMessage do not render as a sharing image. Use PNG, JPEG or WebP (1200x630 recommended).'
    : true

export const FormMetaSchema = Schema.Struct({
  description: Schema.optional(
    Schema.String.annotate({
      description:
        "Text a shared link to the form previews with, and the page's meta description, at most 160 characters. Accepts a `$t:` key. Without it the form's description is used, then its title.",
    }).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(160)))
  ),
  image: Schema.optional(
    Schema.String.annotate({
      description:
        'Image a shared link to the form previews with: a path on the site (`/images/survey-card.png`) or an `http://` or `https://` address. A path is sent as a full address on the host the request arrived on. PNG, JPEG or WebP; an AVIF file is refused, because social networks do not render it.',
      examples: ['/images/survey-card.png'],
    }).pipe(
      Schema.check(
        Schema.isPattern(/^(\/(?!\/)|https?:\/\/)/, {
          message: 'meta.image must be a path starting with / or an http(s) address',
        }),
        Schema.makeFilter(sharingImageFormat)
      )
    )
  ),
  imageAlt: Schema.optional(
    Schema.String.annotate({
      description:
        'Text describing the sharing image, for people who cannot see it. Accepts a `$t:` key.',
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  noindex: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Keep the form out of search results: its page answers a `noindex, nofollow` robots tag at every address it is served on, its closed page included (default: false, no robots tag).',
    })
  ),
}).annotate({
  identifier: 'FormMeta',
  title: 'Form Meta',
  description:
    'How a shared link to the form previews (text, image) and whether search engines index it.',
})

/** @public */
export type FormMeta = Schema.Schema.Type<typeof FormMetaSchema>
