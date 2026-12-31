/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuestionShapes } from './form-question-shape-validation'

const tables = [
  {
    name: 'responses',
    fields: [
      { name: 'ease', type: 'integer' },
      { name: 'comments', type: 'long-text' },
      { name: 'ratings', type: 'json' },
      { name: 'priorities', type: 'multi-select' },
    ],
  },
]

const survey = (fields: ReadonlyArray<Record<string, unknown>>) => [
  { name: 'customer-pulse', submitTo: { table: 'responses' }, fields: fields as never },
]

describe('validateFormQuestionShapes', () => {
  test('accepts a scale on an integer column and the nps preset alone', () => {
    expect(
      validateFormQuestionShapes(
        survey([
          { kind: 'table-field', column: 'ease', scale: { min: 1, max: 5 } },
          { kind: 'standalone', name: 'recommend', scale: { preset: 'nps' } },
        ]),
        tables
      )
    ).toBeUndefined()
  })

  test('refuses a scale on a column that is not integer, naming it', () => {
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'table-field', column: 'comments', scale: { min: 1, max: 5 } }]),
        tables
      )
    ).toContain("'comments'")
  })

  test('refuses min or max beside the nps preset, naming the field', () => {
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'standalone', name: 'recommend', scale: { preset: 'nps', max: 5 } }]),
        tables
      )
    ).toContain("'recommend'")
  })

  const grid = {
    rows: [{ value: 'speed' }, { value: 'staff' }],
    columns: [{ value: 'poor' }, { value: 'good' }],
  }

  test('accepts a matrix on a json column, refuses one on any other', () => {
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'table-field', column: 'ratings', matrix: grid }]),
        tables
      )
    ).toBeUndefined()
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'table-field', column: 'comments', matrix: grid }]),
        tables
      )
    ).toContain("'comments'")
  })

  test('refuses a matrix listing a row or a column value twice', () => {
    const twice = { ...grid, rows: [...grid.rows, { value: 'speed' }] }
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'standalone', name: 'visit', matrix: twice }]),
        tables
      )
    ).toContain("'speed'")
    const columnTwice = { ...grid, columns: [...grid.columns, { value: 'good' }] }
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'standalone', name: 'visit', matrix: columnTwice }]),
        tables
      )
    ).toContain("'good'")
  })

  test('a ranking draws a multi-select column and orders at least two options', () => {
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'table-field', column: 'priorities', ranking: true }]),
        tables
      )
    ).toBeUndefined()
    expect(
      validateFormQuestionShapes(
        survey([{ kind: 'table-field', column: 'ease', ranking: true }]),
        tables
      )
    ).toContain("'ease'")
    expect(
      validateFormQuestionShapes(
        survey([
          { kind: 'standalone', name: 'top', inputType: 'ranking', options: [{ value: 'a' }] },
        ]),
        tables
      )
    ).toContain("'top'")
  })
})
