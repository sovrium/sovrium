/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  colorAsCssLiteral,
  colorAsHex,
  colorAsHexWithAlpha,
  dimensionAsCss,
  dimensionInPx,
  durationInSeconds,
  firstFontFamily,
  fontFamilyStack,
  hexComponents,
  jsonFileContent,
} from './adapter-export-values'

describe('adapter export values', () => {
  test('rem converts to px at a 16px base; px is kept', () => {
    expect(dimensionInPx({ value: 0.625, unit: 'rem' })).toBe(10)
    expect(dimensionInPx({ value: 1, unit: 'rem' })).toBe(16)
    expect(dimensionInPx({ value: 0.375, unit: 'rem' })).toBe(6)
    expect(dimensionInPx({ value: 768, unit: 'px' })).toBe(768)
  })

  test('ms converts to seconds without binary noise; seconds are kept', () => {
    expect(durationInSeconds({ value: 150, unit: 'ms' })).toBe(0.15)
    expect(durationInSeconds({ value: 260, unit: 'ms' })).toBe(0.26)
    expect(durationInSeconds({ value: 0.3, unit: 's' })).toBe(0.3)
  })

  test('a dimension prints in its own unit, zero unitless', () => {
    expect(dimensionAsCss({ value: 1, unit: 'rem' })).toBe('1rem')
    expect(dimensionAsCss({ value: 0, unit: 'px' })).toBe('0')
  })

  test('a colour literal is its hex, or its own colour function, never a reference', () => {
    expect(colorAsCssLiteral({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#1D4ED8' })).toBe(
      '#1d4ed8'
    )
    expect(
      colorAsCssLiteral({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#000000', alpha: 0.5 })
    ).toBe('#00000080')
    expect(colorAsCssLiteral({ colorSpace: 'oklch', components: [0.145, 0, 0] })).toBe(
      'oklch(0.145 0 0)'
    )
    expect(colorAsCssLiteral({ colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.1 })).toBe(
      'oklch(1 0 0 / 0.1)'
    )
  })

  test('a colour hex with its opacity is eight digits when translucent, six when opaque', () => {
    expect(colorAsHexWithAlpha({ colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.1 })).toBe(
      '#ffffff1a'
    )
    expect(colorAsHexWithAlpha({ colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.4 })).toBe(
      '#ffffff66'
    )
    expect(
      colorAsHexWithAlpha({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#000000', alpha: 0.5 })
    ).toBe('#00000080')
    expect(colorAsHexWithAlpha({ colorSpace: 'oklch', components: [1, 0, 0], alpha: 1 })).toBe(
      '#ffffff'
    )
    expect(colorAsHexWithAlpha({ colorSpace: 'srgb', components: [1, 0, 0.5] })).toBe('#ff0080')
  })

  test('a colour hex is the authored one, else derived from sRGB or Oklch', () => {
    expect(colorAsHex({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#ABCDEF' })).toBe(
      '#abcdef'
    )
    expect(colorAsHex({ colorSpace: 'srgb', components: [1, 0, 0.5] })).toBe('#ff0080')
    expect(colorAsHex({ colorSpace: 'oklch', components: [1, 0, 0] })).toBe('#ffffff')
  })

  test('an Oklch colour outside sRGB has no hex', () => {
    expect(colorAsHex({ colorSpace: 'oklch', components: [0.9, 0.4, 145] })).toBeUndefined()
  })

  test('a hex splits into 0–1 sRGB components', () => {
    expect(hexComponents('#ffffff')).toEqual([1, 1, 1])
    expect(hexComponents('#0a0a0a')).toEqual([0.039_216, 0.039_216, 0.039_216])
  })

  test('a font family keeps its first name, unquoted; a stack quotes names with spaces', () => {
    expect(firstFontFamily(['Geist', 'system-ui'])).toBe('Geist')
    expect(firstFontFamily('"Acme Sans", sans-serif')).toBe('Acme Sans')
    expect(fontFamilyStack(['Acme Sans', 'system-ui', 'sans-serif'])).toBe(
      '"Acme Sans", system-ui, sans-serif'
    )
  })

  test('a JSON file is indented and ends with one newline', () => {
    expect(jsonFileContent({ a: 1 })).toBe('{\n  "a": 1\n}\n')
  })
})

describe('fontFamilyStack escaping', () => {
  test('a name holding a quote or a declaration end stays inside its own string', () => {
    expect(fontFamilyStack(['Evil" ; } body { x', 'sans-serif'])).toBe(
      '"Evil\\" \\3b  \\7d  body \\7b  x", sans-serif'
    )
  })

  test('a valid stack is unchanged', () => {
    expect(fontFamilyStack(['Inter Tight', 'system-ui', 'sans-serif'])).toBe(
      '"Inter Tight", system-ui, sans-serif'
    )
  })
})
