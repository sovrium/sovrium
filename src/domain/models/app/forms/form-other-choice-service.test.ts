/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { otherAnswersAsDrawn, readOtherAnswers } from './form-other-choice-service'

const reason = {
  kind: 'standalone',
  name: 'reason',
  inputType: 'radio',
  options: [
    { value: 'menu', label: 'The menu' },
    { value: 'prices', label: 'The prices' },
  ],
  other: {},
}
const wishes = {
  kind: 'standalone',
  name: 'wishes',
  inputType: 'multi-select',
  options: [{ value: 'vegan' }, { value: 'desserts' }],
  other: { maxLength: 10 },
}
const fields = [reason, wishes]

describe('readOtherAnswers', () => {
  test('reads a page post: the typed text is the answer, and the box is taken out', () => {
    expect(
      readOtherAnswers(fields, {
        reason: '__other__',
        'reason.other': '  The terrace ',
        wishes: ['desserts', '__other__', 'vegan'],
        'wishes.other': 'Chai',
      })
    ).toEqual({
      kind: 'read',
      body: { reason: 'The terrace', wishes: ['vegan', 'desserts', 'Chai'] },
    })
  })

  test('reads a JSON client sending its own words, and an option named by its label', () => {
    expect(readOtherAnswers(fields, { reason: 'the prices', wishes: ['Chai'] })).toEqual({
      kind: 'read',
      body: { reason: 'prices', wishes: ['Chai'] },
    })
  })

  test('refuses Other with an empty box, and a text longer than the box takes', () => {
    expect(readOtherAnswers(fields, { reason: '__other__', 'reason.other': ' ' })).toMatchObject({
      kind: 'refused',
      refusal: { name: 'reason', reason: 'empty' },
    })
    expect(readOtherAnswers(fields, { wishes: ['A breakfast menu'] })).toMatchObject({
      kind: 'refused',
      refusal: { name: 'wishes', reason: 'too-long', maxLength: 10 },
    })
  })

  test('refuses two values no option offers on a multi-select, and keeps one beside the offered ones', () => {
    expect(readOtherAnswers(fields, { wishes: ['desserts', 'Chai', 'Matcha'] })).toMatchObject({
      kind: 'refused',
      refusal: { name: 'wishes', reason: 'many' },
    })
    expect(
      readOtherAnswers(fields, { wishes: ['__other__', 'Chai'], 'wishes.other': 'Matcha' })
    ).toMatchObject({ kind: 'refused', refusal: { reason: 'many' } })
    expect(readOtherAnswers(fields, { wishes: ['desserts', 'Chai'] })).toEqual({
      kind: 'read',
      body: { wishes: ['desserts', 'Chai'] },
    })
  })

  test('leaves a question without other as posted', () => {
    const plain = [{ ...reason, other: undefined }]
    expect(readOtherAnswers(plain, { reason: '__other__' })).toEqual({
      kind: 'read',
      body: { reason: '__other__' },
    })
  })
})

describe('otherAnswersAsDrawn', () => {
  test('keeps the answers as written when an Other answer is not yet acceptable', () => {
    const kept = { reason: '__other__', 'reason.other': '' }
    expect(otherAnswersAsDrawn(fields, kept)).toBe(kept)
  })
})
