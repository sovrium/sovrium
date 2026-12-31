/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateViewColors } from './view-colors-validation'

const fields = [
  { name: 'company', type: 'single-line-text' },
  { name: 'amount', type: 'integer' },
  { name: 'stage', type: 'single-select' },
  { name: 'note', type: 'single-line-text' },
]

const rule = (field: string, target?: string) => ({
  when: { field, operator: 'equals', value: 'x' },
  color: '#16a34a',
  ...(target !== undefined && { target }),
})

const view = (extra: Record<string, unknown>) => ({
  id: 'pipeline',
  name: 'Pipeline',
  fields: ['company', 'amount', 'stage'],
  ...extra,
})

const refusal = (extra: Record<string, unknown>) =>
  validateViewColors('deals', [view(extra)], fields)?.message

/** A scale on the amount, its ends set. */
const scale = (from: number, to: number) => ({
  colors: [{ target: 'amount', scale: { min: '#ffffff', max: '#ff0000', from, to } }],
})

describe('validateViewColors', () => {
  test('a view with no colours, or valid ones, passes', () => {
    expect(refusal({})).toBeUndefined()
    expect(refusal({ colors: [rule('note'), rule('stage', 'amount'), rule('id')] })).toBeUndefined()
  })

  test('a view written as a query carries no colours', () => {
    expect(refusal({ query: 'SELECT * FROM deals', colors: [rule('stage')] })).toBe(
      'View "pipeline" of table "deals": colors apply to a view described by filters, sorts and fields, not to a view written as a query'
    )
    expect(refusal({ query: 'SELECT * FROM deals', colors: [] })).toBeUndefined()
  })

  test('a rule reading an undeclared field is refused, at any depth', () => {
    expect(refusal({ colors: [{ ...rule('stage'), when: { or: [rule('margin').when] } }] })).toBe(
      'View "pipeline" of table "deals": a color rule reads "margin", which the table does not declare'
    )
  })

  test('a rule colouring a field the view does not show is refused', () => {
    expect(refusal({ colors: [rule('stage', 'note')] })).toBe(
      'View "pipeline" of table "deals": a color rule colours "note", which the view does not show'
    )
    expect(refusal({ fields: undefined, colors: [rule('stage', 'note')] })).toBeUndefined()
    expect(refusal({ colors: [rule('stage', 'row')] })).toBeUndefined()
  })

  test('a scale on a field that is not a number is refused', () => {
    expect(
      refusal({ colors: [{ target: 'company', scale: { min: '#ffffff', max: '#ff0000' } }] })
    ).toBe(
      'View "pipeline" of table "deals": a color scale reads "company", which is not a number, an integer, a decimal, a currency, a percentage, a duration or a rating'
    )
    expect(
      refusal({ colors: [{ target: 'amount', scale: { min: '#ffffff', max: '#ff0000' } }] })
    ).toBeUndefined()
  })

  test("a scale's from must be lower than its to", () => {
    expect(refusal(scale(100, 50))).toBe(
      'View "pipeline" of table "deals": a color scale\'s from must be lower than its to'
    )
    expect(refusal(scale(50, 50))).toBeDefined()
    expect(refusal(scale(0, 100))).toBeUndefined()
  })
})
