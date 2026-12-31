/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFormula } from './formula-parser'
import { childrenOf, depthOf, nodesOf, type FormulaNode } from './formula-tree'

const tree = (text: string): FormulaNode => {
  const parsed = parseFormula(text)
  return parsed.ok ? parsed.tree : { kind: 'blank', at: 0 }
}

describe('depthOf', () => {
  test('a leaf is 0 and each call or operator adds one level', () => {
    expect(depthOf(tree('q1'))).toBe(0)
    expect(depthOf(tree('ABS(q1)'))).toBe(1)
    expect(depthOf(tree(`${'ABS('.repeat(65)}q1${')'.repeat(65)}`))).toBe(65)
    expect(depthOf(tree('a + b * c'))).toBe(2)
  })

  test('parentheses add none', () => {
    expect(depthOf(tree('((((a + b))))'))).toBe(1)
  })
})

describe('childrenOf and nodesOf', () => {
  test('read the tree in reading order', () => {
    const node = tree('CASE WHEN a THEN b ELSE c END')
    expect(
      childrenOf(node).map((child) => (child.kind === 'reference' ? child.name : child.kind))
    ).toEqual(['a', 'b', 'c'])
    expect(nodesOf(tree('f(a, g(b))')).map((each) => each.kind)).toEqual([
      'call',
      'reference',
      'call',
      'reference',
    ])
  })
})
