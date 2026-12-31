/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapFormulaChildren, type FormulaNode } from './ast'

const one: FormulaNode = { kind: 'number', value: 1, text: '1' }
const two: FormulaNode = { kind: 'number', value: 2, text: '2' }
const toTwo = (): FormulaNode => two

describe('mapFormulaChildren', () => {
  test('rewrites each direct child of every node kind that has children', () => {
    expect(
      mapFormulaChildren({ kind: 'binary', operator: '+', left: one, right: one }, toTwo)
    ).toEqual({ kind: 'binary', operator: '+', left: two, right: two })
    expect(mapFormulaChildren({ kind: 'unary', operator: '-', operand: one }, toTwo)).toEqual({
      kind: 'unary',
      operator: '-',
      operand: two,
    })
    expect(
      mapFormulaChildren({ kind: 'conditional', test: one, then: one, otherwise: one }, toTwo)
    ).toEqual({ kind: 'conditional', test: two, then: two, otherwise: two })
    expect(mapFormulaChildren({ kind: 'call', name: 'ABS', args: [one] }, toTwo)).toEqual({
      kind: 'call',
      name: 'ABS',
      args: [two],
    })
    expect(mapFormulaChildren({ kind: 'list', items: [one, one] }, toTwo)).toEqual({
      kind: 'list',
      items: [two, two],
    })
  })

  test('returns a leaf as it is', () => {
    const leaf: FormulaNode = { kind: 'field', ref: 'fldA' }
    expect(mapFormulaChildren(leaf, toTwo)).toBe(leaf)
  })
})
