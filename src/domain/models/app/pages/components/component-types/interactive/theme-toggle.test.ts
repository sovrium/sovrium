/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ThemeToggleTypeLiteral, themeToggleFields } from './theme-toggle'

describe('ThemeToggleTypeLiteral', () => {
  test('decodes the literal value "theme-toggle"', () => {
    const result = Schema.decodeSync(ThemeToggleTypeLiteral)('theme-toggle')
    expect(result).toBe('theme-toggle')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(ThemeToggleTypeLiteral)('toggle')).toThrow()
  })
})

describe('themeToggleFields', () => {
  test('accepts an optional label via a struct branch', () => {
    const Branch = Schema.Struct({ type: ThemeToggleTypeLiteral, ...themeToggleFields })
    const withLabel = Schema.decodeSync(Branch)({
      type: 'theme-toggle',
      label: 'Switch theme',
    })
    expect(withLabel.label).toBe('Switch theme')

    const withoutLabel = Schema.decodeSync(Branch)({ type: 'theme-toggle' })
    expect(withoutLabel.label).toBeUndefined()
  })

  test('accepts an optional variant of "text" or "icon"', () => {
    const Branch = Schema.Struct({ type: ThemeToggleTypeLiteral, ...themeToggleFields })

    const iconVariant = Schema.decodeSync(Branch)({
      type: 'theme-toggle',
      variant: 'icon',
    })
    expect(iconVariant.variant).toBe('icon')

    const textVariant = Schema.decodeSync(Branch)({
      type: 'theme-toggle',
      variant: 'text',
    })
    expect(textVariant.variant).toBe('text')

    const withoutVariant = Schema.decodeSync(Branch)({ type: 'theme-toggle' })
    expect(withoutVariant.variant).toBeUndefined()
  })

  test('rejects an unknown variant value', () => {
    const Branch = Schema.Struct({ type: ThemeToggleTypeLiteral, ...themeToggleFields })
    expect(() =>
      Schema.decodeUnknownSync(Branch)({ type: 'theme-toggle', variant: 'fancy' })
    ).toThrow()
  })
})
