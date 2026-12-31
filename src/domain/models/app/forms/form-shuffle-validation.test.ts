/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormShuffles } from './form-shuffle-validation'

const tables = [
  {
    name: 'responses',
    fields: [
      { name: 'email', type: 'email' },
      { name: 'plan', type: 'single-select' },
    ],
  },
]

const survey = (shuffle: Record<string, unknown>) => ({
  name: 'menu-survey',
  submitTo: { table: 'responses' },
  fields: [
    { kind: 'table-field', column: 'email' },
    { kind: 'table-field', column: 'plan' },
    { kind: 'standalone', name: 'dish', inputType: 'radio' },
    { kind: 'standalone', name: 'comments', inputType: 'long-text' },
  ],
  display: { shuffle },
})

describe('validateFormShuffles', () => {
  test('accepts fields of the form, and choice fields for options', () => {
    expect(
      validateFormShuffles(
        [survey({ questions: true, keepInPlace: ['email'], options: ['dish', 'plan'] })],
        tables
      )
    ).toBeUndefined()
  })

  test('refuses a keepInPlace name the form does not hold, naming form and name', () => {
    const refusal = validateFormShuffles([survey({ keepInPlace: ['emial'] })], tables)
    expect(refusal).toContain('menu-survey')
    expect(refusal).toContain('emial')
  })

  test('refuses an options name the form does not hold', () => {
    expect(validateFormShuffles([survey({ options: ['dessrt'] })], tables)).toContain('dessrt')
  })

  test('refuses options on a field without choices', () => {
    expect(validateFormShuffles([survey({ options: ['comments'] })], tables)).toContain('comments')
    expect(validateFormShuffles([survey({ options: ['email'] })], tables)).toContain('email')
  })

  test('a form without shuffle is left alone', () => {
    expect(validateFormShuffles([{ name: 'plain', fields: [] }], tables)).toBeUndefined()
  })
})
