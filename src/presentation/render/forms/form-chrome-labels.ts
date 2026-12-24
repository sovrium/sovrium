/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveText } from './form-field-resolver'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The words around a form's fields, in the page language. */
export interface FormChromeLabels {
  readonly submitLabel: string
  /** The line explaining `*`; absent when the form marks its optional fields instead. */
  readonly requiredLegend?: string
  readonly reviewAnswersLabel: string
  /** The word after each optional field's label, when the form marks those (`display.requiredMark`). */
  readonly optionalWord?: string
}

/**
 * The submit label, the required-fields legend (or, for a form marking its
 * optional fields, the word it writes after them) and the review-answers label,
 * in `lang`.
 */
export const chromeLabelsOf = (
  form: Form,
  lang: string,
  languages: App['languages'],
  activeLang: string | undefined
): FormChromeLabels => ({
  submitLabel: resolveText(
    form.display?.submitLabel,
    languages,
    resolveInterpreterString('form.submit', lang, languages),
    activeLang
  ),
  ...(form.display?.requiredMark === 'optional'
    ? { optionalWord: resolveInterpreterString('form.optional', lang, languages) }
    : { requiredLegend: resolveInterpreterString('form.requiredLegend', lang, languages) }),
  reviewAnswersLabel: resolveInterpreterString('form.reviewAnswers', lang, languages),
})
