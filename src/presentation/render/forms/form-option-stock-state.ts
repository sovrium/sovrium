/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Options that run out (an option's `limit`), as the page draws them: what
 * each has left (« 3 left », with `showRemaining`) and, once none is left,
 * « Sold out » beside its label with its control disabled. A list control (a
 * Select, a set of choices) leaves a sold-out option out instead. The counts
 * are read for this render (`withOptionStock`); the server refuses a sold-out
 * choice whatever the page drew.
 */

import { optionStockCarried } from '@/domain/models/app/forms/form-option-limit-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { ResolvedFormField } from './form-resolved-field'
import type { Languages } from '@/domain/models/app/languages'

/** The controls that draw each option with its own label, where a note can stand beside it. */
const LABELLED_OPTION_ELEMENTS: ReadonlySet<string> = new Set(['radio', 'checkboxes'])

/** Each field's options with their stock as served: a note, and sold out when none is left. */
export function withOptionStockState(
  form: object,
  fields: ReadonlyArray<ResolvedFormField>,
  lang: string,
  languages: Languages | undefined
): ReadonlyArray<ResolvedFormField> {
  const stock = optionStockCarried(form)
  if (stock.length === 0) return fields
  const soldOut = resolveInterpreterString('form.optionSoldOut', lang, languages)
  const remaining = resolveInterpreterString('form.optionRemaining', lang, languages)
  return fields.map((field) => {
    const own = stock.filter((entry) => entry.name === field.name)
    if (own.length === 0 || field.options === undefined) return field
    const labelled = LABELLED_OPTION_ELEMENTS.has(field.inputElement)
    return {
      ...field,
      options: field.options.map((option) => {
        const entry = own.find((candidate) => candidate.value === option.value)
        if (entry === undefined) return option
        if (entry.remaining === 0) {
          return labelled
            ? { ...option, soldOut: true as const, stockNote: soldOut }
            : { ...option, withdrawn: true as const }
        }
        return entry.showRemaining && labelled
          ? { ...option, stockNote: remaining.replace('{count}', String(entry.remaining)) }
          : option
      }),
    }
  })
}
