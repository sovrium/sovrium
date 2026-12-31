/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { derivedPrimaryInteraction } from './primary-interaction-service'

describe('derivedPrimaryInteraction', () => {
  test('reproduces the platform shades from the platform primary', () => {
    expect(derivedPrimaryInteraction({ primary: 'oklch(0.205 0 0)' })).toEqual({
      'primary-hover': 'oklch(0.272 0 0)',
      'primary-active': 'oklch(0.14 0 0)',
    })
  })

  test('keeps the hue of a declared brand primary', () => {
    const derived = derivedPrimaryInteraction({ primary: '#7c4a1e' })
    expect(derived['primary-hover']).toMatch(/^oklch\(0\.5\d+ 0\.\d+ 5\d\.\d+\)$/)
    expect(derived['primary-active']).toMatch(/^oklch\(0\.3\d+ 0\.\d+ 5\d\.\d+\)$/)
  })

  test('darkens a light primary on hover', () => {
    const derived = derivedPrimaryInteraction({ primary: 'oklch(0.9 0.05 100)' })
    expect(derived['primary-hover']).toBe('oklch(0.833 0.05 100)')
    expect(derived['primary-active']).toBe('oklch(0.965 0.05 100)')
  })

  test('never overrides a declared shade', () => {
    expect(
      derivedPrimaryInteraction({ primary: '#7c4a1e', 'primary-hover': '#000000' })
    ).not.toHaveProperty('primary-hover')
  })

  test('derives nothing without a readable primary', () => {
    expect(derivedPrimaryInteraction(undefined)).toEqual({})
    expect(derivedPrimaryInteraction({ accent: '#f5efe6' })).toEqual({})
    expect(derivedPrimaryInteraction({ primary: 'var(--brand)' })).toEqual({})
  })
})
