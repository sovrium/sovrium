/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveText } from './form-field-text'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A form's classification label and its sentence, in the page language. */
export interface FormClassificationView {
  /** The region's accessible name (`form.classificationRegion`). */
  readonly region: string
  readonly label: string
  readonly description?: string
}

/** The classification a form draws, worded in the page language; none for an unlabelled form. */
export const formClassificationOf = (
  form: Readonly<Form>,
  languages: App['languages'],
  page: { readonly lang: string; readonly activeLang: string | undefined }
): { readonly classification?: FormClassificationView } => {
  const declared = form.classification
  if (declared === undefined) return {}
  const text = (value: string) => resolveText(value, languages, value, page.activeLang)
  return {
    classification: {
      region: resolveInterpreterString('form.classificationRegion', page.lang, languages),
      label: text(declared.label),
      ...(declared.description === undefined ? {} : { description: text(declared.description) }),
    },
  }
}
