/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A shaped question (a numbered scale, a matrix, a ranking) resolved to what
 * the form draws: the control it takes, its numbers, rows and columns, and its
 * words in the page language. A standalone question and a table field
 * declaring the same shape resolve alike.
 */

import {
  isRanking,
  matrixOf,
  scaleBoundsOf,
  scaleOf,
  type QuestionField,
} from '@/domain/models/app/forms/form-question-answers-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveDocumentLang } from './form-document-lang'
import { resolveText } from './form-field-text'
import type { ResolvedFormField } from './form-resolved-field'
import type { Languages } from '@/domain/models/app/languages'

/** The authored words of a shaped question, beside the shape the answers service reads. */
type ScaleField = QuestionField & {
  readonly scale?: { readonly minLabel?: string; readonly maxLabel?: string }
  readonly matrix?: {
    readonly rows: ReadonlyArray<{ readonly value: string; readonly label?: string }>
    readonly columns: ReadonlyArray<{ readonly value: string; readonly label?: string }>
  }
}

/** Each entry's label translated, its value when it has none. */
const labelled = (
  entries: ReadonlyArray<{ readonly value: string; readonly label?: string }>,
  languages: Languages | undefined,
  activeLang: string | undefined
): ReadonlyArray<{ readonly value: string; readonly label: string }> =>
  entries.map((entry) => ({
    value: entry.value,
    label: resolveText(entry.label, languages, entry.value, activeLang),
  }))

/**
 * The words under a scale's two ends: the authored ones, translated, else the
 * preset's built-in pair in the page language, else none.
 */
const scaleEndWords = (
  field: ScaleField,
  languages: Languages | undefined,
  activeLang: string | undefined
): { readonly minLabel: string; readonly maxLabel: string } => {
  const lang = resolveDocumentLang(languages, activeLang)
  const nps = field.scale?.preset === 'nps'
  const builtIn = (key: string): string =>
    nps ? resolveInterpreterString(key, lang, languages) : ''
  return {
    minLabel: resolveText(
      field.scale?.minLabel,
      languages,
      builtIn('form.npsMinLabel'),
      activeLang
    ),
    maxLabel: resolveText(
      field.scale?.maxLabel,
      languages,
      builtIn('form.npsMaxLabel'),
      activeLang
    ),
  }
}

/** The control and shape a field takes when it is a shaped question; nothing otherwise. */
export const questionShapeOverlay = (
  field: ScaleField,
  languages: Languages | undefined,
  activeLang: string | undefined
): Partial<
  Pick<ResolvedFormField, 'inputElement' | 'htmlInputType' | 'scale' | 'matrix' | 'ranking'>
> => {
  if (isRanking(field)) {
    const lang = resolveDocumentLang(languages, activeLang)
    return {
      inputElement: 'ranking',
      htmlInputType: 'ranking',
      ranking: {
        moveUp: resolveInterpreterString('form.moveUp', lang, languages),
        moveDown: resolveInterpreterString('form.moveDown', lang, languages),
        moved: resolveInterpreterString('form.rankingMoved', lang, languages),
        keepOrder: resolveInterpreterString('form.rankingKeepOrder', lang, languages),
      },
    }
  }
  const scale = scaleOf(field)
  const matrix = matrixOf(field)
  if (scale === undefined && matrix !== undefined && field.matrix !== undefined) {
    return {
      inputElement: 'matrix',
      htmlInputType: 'matrix',
      matrix: {
        rows: labelled(field.matrix.rows, languages, activeLang),
        columns: labelled(field.matrix.columns, languages, activeLang),
        multiple: matrix.multiple === true,
      },
    }
  }
  if (scale === undefined) return {}
  return {
    inputElement: 'scale',
    htmlInputType: 'scale',
    scale: { ...scaleBoundsOf(scale), ...scaleEndWords(field, languages, activeLang) },
  }
}
