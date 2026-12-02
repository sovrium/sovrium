/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A standalone question's answer checked against its own `inputType` when the
 * form is sent, as a table column's answer is checked against the column: a
 * `number` reads as a number, an `email` and a `url` are well formed, and a
 * `date` is a real calendar day written `YYYY-MM-DD`. The rules are the
 * columns' own (`column-bounds-validation`, `column-formats-validation`,
 * `filter-value-fit-service`), never a second copy. An empty answer is left to
 * the required check.
 */

import { findColumnBoundRefusal } from '@/domain/models/app/tables/column-bounds-validation'
import { findColumnFormatViolations } from '@/domain/models/app/tables/column-formats-validation'
import { columnHoldsText } from '@/domain/models/app/tables/filter-value-fit-service'

/** The catalogue sentence a mistyped answer is refused with, naming its question by `{label}`. */
export type TypedAnswerKey =
  | 'form.invalidNumberNamed'
  | 'form.invalidEmailNamed'
  | 'form.invalidUrlNamed'
  | 'form.invalidDateNamed'

/** A question as this check reads it. */
export interface TypedQuestionField {
  readonly kind: string
  readonly name?: string
  readonly inputType?: string
}

/** A refused answer: the question it answers and the sentence it is refused with. */
export interface TypedAnswerRefusal {
  readonly name: string
  readonly key: TypedAnswerKey
}

const FORMAT_KEYS: Readonly<Record<'email' | 'url', TypedAnswerKey>> = {
  email: 'form.invalidEmailNamed',
  url: 'form.invalidUrlNamed',
}

/** Why one answer is refused against its question's type, if it is. */
const faultOf = (inputType: string, name: string, value: unknown): TypedAnswerKey | undefined => {
  if (inputType === 'number') {
    return findColumnBoundRefusal([{ name, type: 'number' }], { [name]: value })?.key ===
      'form.invalidNumberNamed'
      ? 'form.invalidNumberNamed'
      : undefined
  }
  if (inputType === 'email' || inputType === 'url') {
    const broken = findColumnFormatViolations([{ name, type: inputType }], { [name]: value })
    return broken.length === 0 ? undefined : FORMAT_KEYS[inputType]
  }
  if (inputType === 'date') {
    return typeof value === 'string' && columnHoldsText('date', value)
      ? undefined
      : 'form.invalidDateNamed'
  }
  return undefined
}

/**
 * The first standalone question, in the form's order, whose answer its type
 * refuses; `undefined` when every answered one holds.
 */
export const findTypedAnswerRefusal = (
  fields: ReadonlyArray<TypedQuestionField>,
  values: Readonly<Record<string, unknown>>
): TypedAnswerRefusal | undefined =>
  fields
    .flatMap((field) => {
      const { name, inputType } = field
      if (field.kind !== 'standalone' || name === undefined || inputType === undefined) return []
      const value = values[name]
      if (value === undefined || value === null || value === '') return []
      const key = faultOf(inputType, name, value)
      return key === undefined ? [] : [{ name, key }]
    })
    .at(0)
