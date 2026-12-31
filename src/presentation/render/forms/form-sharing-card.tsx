/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only head tags
   co-located with the pure helper that resolves them; never participates in
   client-side HMR. Mirrors form-renderer.tsx. */

import { markdownToText } from '@/domain/kernel/markdown/markdown-to-text'
import { textBlocksToPlain } from '@/domain/kernel/markdown/text-blocks'
import { resolveText } from './form-field-text'
import type { Form } from '@/domain/models/app/forms'
import type { FormMeta } from '@/domain/models/app/forms/meta'
import type { Languages } from '@/domain/models/app/languages'

/**
 * The sharing card of a form page, resolved for one request: what a chat or a
 * social network previews a link to the form with, and whether search engines
 * may index it.
 */
export interface FormSharingCard {
  readonly title: string
  readonly description: string
  /** The image as a full address, when the form names one. */
  readonly image?: string
  readonly imageAlt?: string
  readonly noindex: boolean
}

/**
 * An image address a network can fetch with no page around it: a site path is
 * put on the host the request arrived on (`sharing-image-address.ts` does the
 * same for a page); an `http(s)` address, or a path with no request origin (a
 * static render), is kept as written.
 */
const sharingImageAddress = (image: string, origin: string | undefined): string => {
  if (origin === undefined || !/^https?:\/\/[^"<>\s]+$/.test(origin)) return image
  return /^\/(?!\/)/.test(image) ? `${origin.replace(/\/+$/, '')}${image}` : image
}

/**
 * Resolve a form's sharing card: the title is the form's; the description is
 * `meta.description`, else the form's description, else its title.
 */
export const resolveFormSharingCard = (input: {
  readonly title: string
  readonly description: string
  readonly meta: FormMeta | undefined
  readonly languages: Languages | undefined
  readonly activeLang: string | undefined
  readonly origin: string | undefined
}): FormSharingCard => {
  const { title, meta, languages, activeLang, origin } = input
  const text = (value: string | undefined): string =>
    resolveText(value, languages, '', activeLang).trim()
  const description = text(meta?.description) || input.description.trim() || title
  const imageAlt = text(meta?.imageAlt)
  return {
    title,
    description,
    ...(meta?.image === undefined ? {} : { image: sharingImageAddress(meta.image, origin) }),
    ...(imageAlt === '' ? {} : { imageAlt }),
    noindex: meta?.noindex === true,
  }
}

/**
 * A form page's head text for one request: its title, its description (inline
 * markdown on the page, its words only in a search result or a link preview:
 * no list marker, no `++`, a list's items joined by a space),
 * and the sharing card built from both.
 */
export const resolveFormPageHead = (
  form: Readonly<Form>,
  context: {
    readonly languages: Languages | undefined
    readonly activeLang: string | undefined
    readonly origin: string | undefined
  }
): {
  readonly title: string
  readonly description: string
  readonly sharing: FormSharingCard
} => {
  const { languages, activeLang, origin } = context
  const title = resolveText(form.title, languages, form.name, activeLang)
  const description = markdownToText(
    textBlocksToPlain(resolveText(form.description, languages, '', activeLang))
  )
  return {
    title,
    description,
    sharing: resolveFormSharingCard({
      title,
      description,
      meta: form.meta,
      languages,
      activeLang,
      origin,
    }),
  }
}

/** The robots tag of a form kept out of search results, or nothing. */
export function FormRobotsTag({ noindex }: { readonly noindex: boolean }) {
  if (!noindex) return undefined
  return (
    <meta
      name="robots"
      content="noindex, nofollow"
    />
  )
}

/**
 * The Open Graph and Twitter tags of a form page. With an image the Twitter
 * card is the large-image one; without, a `summary` card and no image tag.
 */
export function FormSharingCardTags({ card }: { readonly card: FormSharingCard }) {
  const { image, imageAlt } = card
  return (
    <>
      <meta
        property="og:title"
        content={card.title}
      />
      <meta
        property="og:description"
        content={card.description}
      />
      <meta
        property="og:type"
        content="website"
      />
      {image !== undefined && (
        <meta
          property="og:image"
          content={image}
        />
      )}
      {image !== undefined && imageAlt !== undefined && (
        <meta
          property="og:image:alt"
          content={imageAlt}
        />
      )}
      <meta
        name="twitter:card"
        content={image === undefined ? 'summary' : 'summary_large_image'}
      />
      {image !== undefined && (
        <meta
          name="twitter:image"
          content={image}
        />
      )}
      <FormRobotsTag noindex={card.noindex} />
    </>
  )
}
