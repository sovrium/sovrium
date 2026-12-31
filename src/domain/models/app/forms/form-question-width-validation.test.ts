/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuestionWidths } from './form-question-width-validation'

const halves = [
  { kind: 'table-field', column: 'first_name', width: 'half' },
  { kind: 'standalone', name: 'nickname', width: 'half' },
] as const

describe('validateFormQuestionWidths', () => {
  test('accepts widths on a single-page form with labels on top', () => {
    expect(validateFormQuestionWidths([{ name: 'delivery', fields: halves }])).toBeUndefined()
    expect(
      validateFormQuestionWidths([{ name: 'delivery', labelPlacement: 'top', fields: halves }])
    ).toBeUndefined()
  })

  test('accepts full width anywhere', () => {
    expect(
      validateFormQuestionWidths([
        {
          name: 'delivery',
          layout: 'one-question',
          labelPlacement: 'side',
          fields: [{ kind: 'table-field', column: 'street', width: 'full' }],
        },
      ])
    ).toBeUndefined()
  })

  test('refuses a width on a one-question form, naming the first question by its column', () => {
    expect(
      validateFormQuestionWidths([{ name: 'delivery', layout: 'one-question', fields: halves }])
    ).toBe(
      "Form 'delivery': question 'first_name' sets width, but a one-question form shows one question per screen; remove width"
    )
  })

  test('refuses a width beside side labels, naming a standalone question by its name', () => {
    expect(
      validateFormQuestionWidths([
        { name: 'delivery', labelPlacement: 'side', fields: [halves[1]] },
      ])
    ).toBe(
      "Form 'delivery': question 'nickname' sets width, but labels beside their fields (labelPlacement: side) leave room for one question per row; remove width or set labelPlacement: top"
    )
  })

  test('refuses a width on a question of a repeating group, naming the group', () => {
    expect(
      validateFormQuestionWidths([
        {
          name: 'order',
          fields: [
            { kind: 'table-field', column: 'email' },
            {
              kind: 'repeat',
              name: 'items',
              fields: [
                { kind: 'table-field', column: 'loaf', width: 'third' },
                { kind: 'table-field', column: 'quantity' },
              ],
            },
          ],
        },
      ])
    ).toBe(
      "Form 'order': question 'loaf' of the repeating group 'items' sets width; the questions of a repeating group take a row each"
    )
  })

  test('reports the first form at fault', () => {
    expect(
      validateFormQuestionWidths([
        { name: 'fine', fields: halves },
        { name: 'steps', layout: 'one-question', fields: halves },
      ])
    ).toContain("Form 'steps'")
  })
})
