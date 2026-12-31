/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormChoiceExtras } from './form-choice-extras-validation'

const formWith = (field: Record<string, unknown>) => ({
  forms: [{ name: 'pulse', fields: [{ kind: 'standalone', name: 'why', ...field }] }],
})

/** A form whose `why` question with Other is mapped onto a `reason` column of `type`. */
const mapped = (type: string) =>
  validateFormChoiceExtras({
    tables: [{ name: 'answers', fields: [{ name: 'reason', type }] }],
    forms: [
      {
        name: 'pulse',
        submitTo: { table: 'answers', mapping: { why: 'reason' } },
        fields: [
          {
            kind: 'standalone',
            name: 'why',
            inputType: 'radio',
            options: [{ value: 'a' }],
            other: {},
          },
        ],
      },
    ],
  })

describe('validateFormChoiceExtras', () => {
  test('accepts other on a radio or multi-select with written options, and rating on a rating', () => {
    expect(
      validateFormChoiceExtras(
        formWith({ inputType: 'radio', options: [{ value: 'a' }], other: {} })
      )
    ).toEqual([])
    expect(validateFormChoiceExtras(formWith({ inputType: 'rating', rating: { max: 7 } }))).toEqual(
      []
    )
  })

  test('refuses other on a select, beside optionsSource or pictures, naming the form and the field', () => {
    for (const field of [
      { inputType: 'select', options: [{ value: 'a' }], other: {} },
      { inputType: 'ranking', options: [{ value: 'a' }], other: {} },
      { inputType: 'radio', optionsSource: { table: 't' }, other: {} },
      { inputType: 'radio', options: [{ value: 'a', image: '/a.avif' }], other: {} },
    ]) {
      const [refusal] = validateFormChoiceExtras(formWith(field))
      expect(refusal).toContain('"pulse"')
      expect(refusal).toContain('"why"')
      expect(refusal).toContain('other')
    }
  })

  test('refuses rating on a question that is not a rating', () => {
    expect(
      validateFormChoiceExtras(formWith({ inputType: 'short-text', rating: { max: 7 } }))[0]
    ).toContain('rating')
  })

  test('refuses other on a question the mapping writes into a choice column, naming the column', () => {
    expect(mapped('single-select')[0]).toContain('"reason"')
    expect(mapped('multi-select')[0]).toContain('"why"')
    expect(mapped('single-line-text')).toEqual([])
  })
})
