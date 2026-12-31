/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { foldMatrixAnswer, matrixFault, matrixQuestionOf } from './form-matrix-answer-service'

const grid = {
  rows: [{ value: 'speed' }, { value: 'staff' }],
  columns: [{ value: 'poor' }, { value: 'good' }],
}
const single = matrixQuestionOf('last_visit', grid, false)
const several = matrixQuestionOf('last_visit', { ...grid, multiple: true }, false)
const required = matrixQuestionOf('last_visit', grid, true)

describe('foldMatrixAnswer', () => {
  test('folds the page keys of each row into one object', () => {
    expect(
      foldMatrixAnswer(single, { email: 'a@example.org', 'last_visit[speed]': 'good' })
    ).toEqual({ email: 'a@example.org', last_visit: { speed: 'good' } })
  })

  test('a matrix taking several answers stores a list per row', () => {
    expect(
      foldMatrixAnswer(several, {
        'last_visit[speed]': ['poor', 'good'],
        'last_visit[staff]': 'good',
      })
    ).toEqual({ last_visit: { speed: ['poor', 'good'], staff: ['good'] } })
  })

  test('leaves a body that already holds the object alone', () => {
    const body = { last_visit: { speed: 'good' } }
    expect(foldMatrixAnswer(single, body)).toBe(body)
  })
})

describe('matrixFault', () => {
  test('accepts listed rows and columns, a row left out', () => {
    expect(matrixFault(single, { speed: 'good' })).toBeUndefined()
    expect(matrixFault(several, { staff: ['poor', 'good'] })).toBeUndefined()
  })

  test.each([
    ['an unknown row', { parking: 'good' }, 'row it does not ask'],
    ['an unknown column', { speed: 'superb' }, 'speed'],
    ['a list to a single-answer grid', { speed: ['good'] }, 'speed'],
    ['not an object', 'good', 'object'],
  ])('refuses %s', (_case, value, word) => {
    expect(matrixFault(single, value)).toContain(word)
  })

  test('never echoes a row key the client wrote', () => {
    expect(matrixFault(single, { '<img src=x onerror=alert(1)>': 'good' })).not.toContain('<img')
    expect(matrixFault(single, { ['__proto__']: 'good' })).toBe('names a row it does not ask')
  })

  test('refuses a column repeated in one row of a multiple-answer grid', () => {
    expect(matrixFault(several, { staff: ['good', 'good'] })).toContain('staff')
  })

  test('a required matrix needs every row', () => {
    expect(matrixFault(required, { speed: 'good' })).toContain('staff')
    expect(matrixFault(required, { speed: 'good', staff: 'poor' })).toBeUndefined()
  })
})
