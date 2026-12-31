/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The review page and the mailed copy of the answers list the same questions,
 * from one source (`listedQuestionsOf`): this test resolves a tasting form
 * through the real resolver and fails the day the two listings drift apart.
 */

import { describe, expect, test } from 'bun:test'
import { resolveAllFields } from './form-field-resolver'
import { formReviewConfig, listedQuestionsOf } from './form-review-config'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const tasting = {
  id: 1,
  name: 'tasting-feedback',
  title: 'How was the tasting?',
  layout: 'multi-step',
  review: { enabled: true },
  submitTo: { table: 'tasting_feedback' },
  steps: [
    { id: 'you', title: 'About you', fields: ['guest_name', 'table_number', 'menu'] },
    { id: 'tasting', title: 'The tasting', fields: ['dish_seasoning', 'pairing', 'agreement'] },
  ],
  fields: [
    { kind: 'table-field', column: 'guest_name', label: 'Your name' },
    { kind: 'table-field', column: 'table_number', hidden: true, defaultValue: 'Table 12' },
    { kind: 'standalone', name: 'menu', inputType: 'attachment', label: 'Menu' },
    {
      kind: 'standalone',
      name: 'dish_seasoning',
      label: 'How was each dish seasoned?',
      inputType: 'matrix',
      matrix: {
        rows: [
          { value: 'tagine', label: 'Lamb tagine' },
          { value: 'salad', label: 'Orange salad' },
        ],
        columns: [
          { value: 'right', label: 'Just right' },
          { value: 'sweet', label: 'Too sweet' },
        ],
      },
    },
    {
      kind: 'standalone',
      name: 'pairing',
      label: 'Wine pairing',
      inputType: 'single-select',
      options: [
        { value: 'red', label: 'Red' },
        { value: 'white', label: 'White' },
      ],
    },
    { kind: 'signature', name: 'agreement', label: 'Sign here' },
  ],
}

const app = {
  name: 'tasting-club',
  tables: [
    {
      id: 1,
      name: 'tasting_feedback',
      fields: [
        { id: 1, name: 'guest_name', type: 'single-line-text' },
        { id: 2, name: 'table_number', type: 'single-line-text' },
      ],
    },
  ],
  forms: [tasting],
} as unknown as App

const form = tasting as unknown as Form

describe('listedQuestionsOf', () => {
  test('lists exactly what the review page lists, in its order', () => {
    const fields = resolveAllFields(app, form)
    const review = formReviewConfig(form, fields, {
      lang: 'en',
      activeLang: undefined,
      languages: undefined,
      submitLabel: 'Submit',
    })
    expect(review).toBeDefined()
    expect(listedQuestionsOf(form, fields)).toEqual(
      review?.steps.flatMap((step) => step.questions) ?? []
    )
  })

  test('names a matrix by its rows and columns, a file and a signature, and never a hidden field', () => {
    const listed = listedQuestionsOf(form, resolveAllFields(app, form))
    expect(listed.map((question) => question.name)).toEqual([
      'guest_name',
      'menu',
      'dish_seasoning',
      'pairing',
      'agreement',
    ])
    const matrix = listed.find((question) => question.name === 'dish_seasoning')
    expect(matrix?.rows).toEqual({ tagine: 'Lamb tagine', salad: 'Orange salad' })
    expect(matrix?.choices).toEqual({ right: 'Just right', sweet: 'Too sweet' })
    expect(listed.find((question) => question.name === 'menu')?.file).toBe(true)
    expect(listed.find((question) => question.name === 'agreement')?.signature).toBe(true)
  })

  test('a single-page form lists its questions in written order', () => {
    const { steps: _steps, layout: _layout, review: _review, ...single } = tasting
    const page = single as unknown as Form
    expect(
      listedQuestionsOf(page, resolveAllFields(app, page)).map((question) => question.name)
    ).toEqual(['guest_name', 'menu', 'dish_seasoning', 'pairing', 'agreement'])
  })
})
