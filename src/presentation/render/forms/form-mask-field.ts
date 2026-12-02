/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A masked field (`mask`) and a field open on a condition (`enabledWhen`), as
 * the page draws them: the mask's format printed in the field's description
 * (`form.maskFormat`, read with the control through `aria-describedby`), and
 * the control's own attributes: a keypad for a mask of digits, the length of a
 * filled mask, and the `pattern` a page without JavaScript holds the answer to.
 * The format is written into the description as text, escaped: a mask's `*`
 * and `#` are never read as markdown.
 */

import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { fieldSubmitIdentifier } from '@/domain/models/app/forms/form-field-helpers'
import {
  maskLength,
  maskPattern,
  maskTakesDigitsOnly,
} from '@/domain/models/app/forms/form-mask-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/** Each masked field with its mask, and its format added to its description. */
export function withMasks(
  fields: ReadonlyArray<ResolvedFormField>,
  form: Readonly<Form>,
  lang: string,
  languages: Languages | undefined
): ReadonlyArray<ResolvedFormField> {
  const masks = new Map(
    form.fields.flatMap((field) => {
      const { mask } = field as { readonly mask?: string }
      const name = fieldSubmitIdentifier(field)
      return mask === undefined || name === undefined ? [] : [[name, mask] as const]
    })
  )
  if (masks.size === 0) return fields
  const words = resolveInterpreterString('form.maskFormat', lang, languages)
  return fields.map((field) => {
    const mask = masks.get(field.name)
    if (mask === undefined) return field
    const format = escapeHtmlText(words.split('{mask}').join(mask))
    const html = field.helpTextHtml ?? ''
    return { ...field, mask, helpTextHtml: html === '' ? format : `${html}<br>${format}` }
  })
}

/** The attributes a masked text control carries; nothing for any other. */
export function maskAttributesOf(
  field: ResolvedFormField
): Readonly<Record<string, string | number>> {
  const { mask } = field
  if (mask === undefined) return NO_MASK
  return {
    'data-mask': mask,
    pattern: maskPattern(mask),
    maxLength: maskLength(mask),
    ...(maskTakesDigitsOnly(mask) ? { inputMode: 'numeric' } : {}),
  }
}
const NO_MASK = {} as const
