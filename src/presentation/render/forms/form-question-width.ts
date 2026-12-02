/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A question's share of a row (`width`) as the page draws it: carried on the
 * resolved field, and written on the question's wrapper as `data-width`, which
 * the grid of `QuestionColumns` reads.
 */

import type { FormQuestionWidth } from '@/domain/models/app/forms/form-field-props'

/** The widths that share a row; `full` is the default and needs no mark. */
export type SharedRowWidth = Exclude<FormQuestionWidth, 'full'>

/**
 * A question's place in a row: its `width` unless it is the whole row, or it
 * carries media, which takes a row of its own.
 */
export function questionWidthOf(field: {
  readonly width?: FormQuestionWidth
  readonly media?: unknown
}): { readonly width?: SharedRowWidth } {
  const { width } = field
  if (width === undefined || width === 'full' || field.media !== undefined) return {}
  return { width }
}

/** The attribute a question's wrapper carries for its width, nothing at full width. */
export function questionWidthAttribute(field: { readonly width?: SharedRowWidth | undefined }): {
  readonly 'data-width'?: SharedRowWidth
} {
  return field.width === undefined ? {} : { 'data-width': field.width }
}
