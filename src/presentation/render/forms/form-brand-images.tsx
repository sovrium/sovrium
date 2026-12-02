/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveText } from './form-field-text'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/**
 * A hosted form's brand, drawn at the top of its own page above the title: the
 * cover image across the page, then the logo. Both addresses were checked when
 * the config was read (a path on this site or an `https://` address), and both
 * sit above the fold, so they load at once rather than lazily. The cover fills a
 * fixed 3:1 frame, cropped from its centre, so its box is known from the first
 * paint and nothing under it moves as it arrives; it is asked for first. A form placed in
 * a page with `formRef` never reaches this: the host page has its own header.
 */
export function FormBrandImages({
  form,
  languages,
  activeLang,
}: {
  readonly form: Form
  readonly languages: Languages | undefined
  readonly activeLang: string | undefined
}) {
  const cover = form.display?.coverImage
  const logo = form.display?.logo
  if (cover === undefined && logo === undefined) return undefined
  return (
    <div
      className="mb-4 flex flex-col gap-4"
      data-form-brand=""
    >
      {cover !== undefined && (
        <img
          src={cover.src}
          alt={resolveText(cover.alt, languages, '', activeLang)}
          decoding="async"
          fetchPriority="high"
          className="aspect-3/1 w-full rounded-lg object-cover"
          data-form-cover=""
        />
      )}
      {logo !== undefined && (
        <img
          src={logo.src}
          alt={resolveText(logo.alt, languages, '', activeLang)}
          decoding="async"
          className="h-12 w-fit object-contain"
          data-form-logo=""
        />
      )}
    </div>
  )
}
