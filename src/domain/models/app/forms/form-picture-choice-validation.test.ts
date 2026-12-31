/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormPictureChoices } from './form-picture-choice-validation'

const DISHES = [
  { value: 'tagine', image: '/menu/tagine.avif' },
  { value: 'curry', image: '/menu/curry.avif' },
]

/** The survey asking `question`. */
const survey = (question: Record<string, unknown>) => [
  { name: 'customer-pulse', fields: [question] as never },
]

describe('validateFormPictureChoices', () => {
  test('accepts pictures on every option of a radio, a multi-select and a table field', () => {
    for (const question of [
      { kind: 'standalone', name: 'dish', inputType: 'radio', options: DISHES },
      { kind: 'standalone', name: 'dish', inputType: 'multi-select', options: DISHES },
      { kind: 'table-field', column: 'priorities', options: DISHES },
    ]) {
      expect(validateFormPictureChoices(survey(question))).toBeUndefined()
    }
  })

  test('refuses pictures on a select or a ranking, naming the form and the field', () => {
    for (const inputType of ['select', 'ranking']) {
      const refused = validateFormPictureChoices(
        survey({ kind: 'standalone', name: 'dish', inputType, options: DISHES })
      )
      expect(refused).toContain("forms 'customer-pulse' field 'dish'")
    }
  })

  test('refuses pictures on some options only', () => {
    expect(
      validateFormPictureChoices(
        survey({
          kind: 'standalone',
          name: 'dish',
          inputType: 'radio',
          options: [...DISHES, { value: 'risotto' }],
        })
      )
    ).toContain('2 of its 3 options')
  })
})
