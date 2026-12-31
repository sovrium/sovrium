/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

describe('collectPageBindingViolations — query properties', () => {
  test('accepts a well-formed query declaration', () => {
    expect(
      collectPageBindingViolations({
        name: 'dash',
        path: '/dash',
        query: { period: { default: '7d', enum: ['24h', '7d'] } },
      })
    ).toEqual([])
  })

  test('rejects a default outside its own enum, naming the property', () => {
    const [violation] = collectPageBindingViolations({
      name: 'dash',
      path: '/dash',
      query: { period: { default: '90d', enum: ['24h', '7d'] } },
    })

    expect(violation).toContain('"period"')
    expect(violation).toContain('90d')
  })

  test('accepts an onUnknown that names one of its own enum values', () => {
    expect(
      collectPageBindingViolations({
        name: 'kit',
        path: '/kit',
        query: {
          category: {
            default: 'all',
            enum: ['all', 'interactive', 'unknown'],
            onUnknown: 'unknown',
          },
        },
      })
    ).toEqual([])
  })

  test('rejects an onUnknown outside its own enum, naming the key it came from', () => {
    const [violation] = collectPageBindingViolations({
      name: 'kit',
      path: '/kit',
      query: { category: { default: 'all', enum: ['all', 'interactive'], onUnknown: 'nope' } },
    })

    expect(violation).toContain('"category"')
    expect(violation).toContain('onUnknown')
    expect(violation).toContain('nope')
  })

  // Both fallbacks are reported, not just the first: an author who got one
  // wrong is likelier than most to have got the other wrong the same way, and a
  // rule that stopped at the first would make the second a second boot failure.
  test('reports an unreachable default and an unreachable onUnknown separately', () => {
    const violations = collectPageBindingViolations({
      name: 'kit',
      path: '/kit',
      query: { category: { default: 'gone', enum: ['all'], onUnknown: 'nope' } },
    })

    expect(violations).toHaveLength(2)
    expect(violations.some((entry) => entry.includes('gone'))).toBe(true)
    expect(violations.some((entry) => entry.includes('nope'))).toBe(true)
  })

  test('rejects a property name that is not a legal URL key, naming it', () => {
    const [violation] = collectPageBindingViolations({
      name: 'dash',
      path: '/dash',
      query: { Period: { default: 'a', enum: ['a'] } },
    })

    expect(violation).toContain('Period')
  })

  test('names every offending key at once', () => {
    const [violation] = collectPageBindingViolations({
      name: 'dash',
      path: '/dash',
      query: {
        Period: { default: 'a', enum: ['a'] },
        Scope: { default: 'b', enum: ['b'] },
      },
    })

    expect(violation).toContain('Period')
    expect(violation).toContain('Scope')
  })
})
