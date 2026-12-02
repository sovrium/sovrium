/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { OTHER_VALUE } from '@/domain/models/app/forms/form-other-choice-service'
import type { ResolvedFormField } from './form-resolved-field'

/** The values an answer holds: a list, or the comma list a prefill or an edit writes. */
const valuesOf = (defaultValue: string | undefined, offered: ReadonlySet<string>) => {
  const text = defaultValue ?? ''
  if (text === '' || offered.has(text)) return text === '' ? [] : [text]
  const parts = text.split(',').map((part) => part.trim())
  // A typed text holding a comma stays whole unless every other part is an option.
  return parts.slice(0, -1).every((part) => offered.has(part)) ? parts : [text]
}

/** The options an answer chose, and the text it typed, which no option offers. */
export const otherAnswerOf = (
  field: ResolvedFormField,
  defaultValue: string | undefined
): { readonly chosen: readonly string[]; readonly typed: string | undefined } => {
  const offered = new Set((field.options ?? []).map((option) => option.value))
  const values = valuesOf(defaultValue, offered)
  return {
    chosen: values.filter((value) => offered.has(value)),
    typed: values.find((value) => value !== OTHER_VALUE && !offered.has(value)),
  }
}
