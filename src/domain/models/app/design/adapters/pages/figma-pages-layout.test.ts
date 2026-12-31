/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COUNTER_AXIS_OF_ALIGN,
  cssLengthInPx,
  effectiveLayoutAt,
  figmaVariableName,
  inverted,
  tokenOfFigmaVariable,
} from './figma-pages-layout'

describe('cssLengthInPx', () => {
  test('a rem length is drawn at a 16px root, a px length as it is', () => {
    expect(cssLengthInPx('1rem')).toBe(16)
    expect(cssLengthInPx('1.5rem')).toBe(24)
    expect(cssLengthInPx('12px')).toBe(12)
    expect(cssLengthInPx('0')).toBe(0)
  })

  test('a relative length has no px', () => {
    expect(cssLengthInPx('100%')).toBeUndefined()
    expect(cssLengthInPx('auto')).toBeUndefined()
    expect(cssLengthInPx('4')).toBeUndefined()
  })
})

describe('Figma variable names', () => {
  test('a token path and its Figma name are the same name, `/` for `.`', () => {
    expect(figmaVariableName('spacing.4')).toBe('spacing/4')
    expect(tokenOfFigmaVariable('spacing/4')).toBe('spacing.4')
  })
})

describe('inverted', () => {
  test('reads a table the other way round', () => {
    expect(inverted(COUNTER_AXIS_OF_ALIGN)['CENTER']).toBe('center')
  })
})

describe('effectiveLayoutAt', () => {
  const node = {
    layout: { gap: { value: '1rem', token: 'spacing.4' }, padding: { value: '1.5rem' } },
    responsive: {
      md: { gap: { value: '2rem', token: 'spacing.8' } },
      lg: { padding: { value: '3rem' } },
    },
  }

  test('the base is the node layout alone', () => {
    expect(effectiveLayoutAt(node, 'base', ['md', 'lg'])).toEqual(node.layout)
  })

  test('a breakpoint applies every breakpoint up to it, smallest first', () => {
    expect(effectiveLayoutAt(node, 'md', ['md', 'lg'])).toEqual({
      gap: { value: '2rem', token: 'spacing.8' },
      padding: { value: '1.5rem' },
    })
    expect(effectiveLayoutAt(node, 'lg', ['md', 'lg'])).toEqual({
      gap: { value: '2rem', token: 'spacing.8' },
      padding: { value: '3rem' },
    })
  })

  test('a node setting nothing has no layout', () => {
    expect(effectiveLayoutAt({}, 'md', ['md'])).toBeUndefined()
  })
})
