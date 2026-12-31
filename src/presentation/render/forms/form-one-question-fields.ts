/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a one-question form reads each question: which ones are a set of
 * checkboxes, move on by themselves or keep the form's own control, and the
 * `select` questions it asks as radio cards. Pure helpers of
 * `form-renderer-one-question.tsx`, which draws the questions.
 */

import {
  prefillValueToString,
  type PrefillValue,
  type ResolvedFormField,
} from './form-resolved-field'

/** Whether a one-question form asks this field as a set of checkboxes. */
export function isChecklistQuestion(field: ResolvedFormField): boolean {
  return (
    (field.column?.type === 'multi-select' || field.multiChoice === true) &&
    (field.options ?? []).length > 0
  )
}

/** A choice of one moves on once picked; every other question waits for OK or Enter. */
export function movesOnByItself(field: ResolvedFormField): boolean {
  return field.inputElement === 'radio' && !field.hidden
}

/**
 * Whether a question keeps the control the form draws everywhere: a locked
 * prefill (the hidden input that carries it), and a picture choice, whose
 * cards are the browser's radios and checkboxes, which the layout reads as any.
 */
export function keepsOwnControl(
  field: ResolvedFormField,
  prefillValue: PrefillValue | undefined,
  lockPrefill: boolean
): boolean {
  if (field.pictureChoice === true) return true
  return lockPrefill && field.prefillEditable !== true && prefillValue !== undefined
}

/** A prefill as the options it ticks: an array as is, a string split on its commas. */
export function prefillValuesOf(value: PrefillValue | undefined): readonly string[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value.map(String) : prefillValueToString(value).split(',')
}

/**
 * Rewrites `select` standalone fields to `radio` inside a one-question
 * layout so the runtime's per-option-label auto-advance UX
 * works (a `<select>` dropdown does not surface stable per-option labels).
 *
 * `htmlInputType` is left untouched — `RadioInput` hardcodes
 * `<input type="radio">` and never reads `htmlInputType` for the radio
 * variant. Preserving the original value reduces the surface area for
 * future bugs if a richer renderer ever consumes `htmlInputType` on radio.
 */
export function rewriteSelectAsRadio(
  fields: ReadonlyArray<ResolvedFormField>
): ReadonlyArray<ResolvedFormField> {
  return fields.map((field) =>
    field.inputElement === 'select' &&
    field.options !== undefined &&
    field.options.length > 0 &&
    !isChecklistQuestion(field)
      ? { ...field, inputElement: 'radio' }
      : field
  )
}
