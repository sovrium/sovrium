/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import type { ResolvedFormField } from './form-resolved-field'
import type { Languages } from '@/domain/models/app/languages'

/**
 * A colour question (a standalone `inputType: color`, or a table field bound
 * to a `color` column) as a form draws it: a text box named by its label,
 * holding `#rrggbb` and empty while unanswered, with the browser's colour
 * picker beside it, unnamed so it posts nothing, named « {label}, colour
 * picker » (`form.colourPicker`). The picker fills the box; without a script
 * the box alone answers, so an untouched optional colour stores nothing and a
 * required one left empty is refused as any required question is.
 */
export const colourOverlay = (
  isColour: boolean,
  label: string,
  page: { readonly languages: Languages | undefined; readonly activeLang: string | undefined }
): Partial<Pick<ResolvedFormField, 'inputElement' | 'htmlInputType' | 'colourPicker'>> => {
  if (!isColour) return {}
  const lang = resolveDocumentLang(page.languages, page.activeLang)
  const words = resolveInterpreterString('form.colourPicker', lang, page.languages)
  return {
    inputElement: 'text',
    htmlInputType: 'text',
    colourPicker: fillPlaceholders(words, { label }),
  }
}
