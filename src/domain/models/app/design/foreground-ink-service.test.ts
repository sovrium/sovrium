/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedForegrounds, readableInkFor } from './foreground-ink-service'

describe('readableInkFor', () => {
  test('a mid blue keeps white ink', () => {
    expect(readableInkFor('#3b82f6')).toBe('#ffffff')
  })

  test('a cream gets dark ink', () => {
    expect(readableInkFor('#f3ead8')).toBe('#09090b')
  })

  test('an oklch dark brown keeps white ink', () => {
    expect(readableInkFor('oklch(0.42 0.08 50)')).toBe('#ffffff')
  })

  test('a colour it cannot read keeps white', () => {
    expect(readableInkFor('var(--brand)')).toBe('#ffffff')
  })
})

describe('derivedForegrounds', () => {
  test('derives only the companions an app left undeclared', () => {
    expect(
      derivedForegrounds({
        accent: '#f3ead8',
        primary: '#3b82f6',
        'primary-foreground': '#fefefe',
        border: '#e5e5e5',
      })
    ).toEqual({ 'accent-foreground': '#09090b' })
  })

  test('nothing declared, nothing derived', () => {
    expect(derivedForegrounds(undefined)).toEqual({})
  })
})
