/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { followRampChain, resolveRampValue, withRoleColorTokens } from './role-color-tokens-service'
import type { RoleTokenDesign } from './role-color-tokens-service'

/** A test design: the palette's literals are branded once decoded. */
const design = (value: unknown): RoleTokenDesign => value as RoleTokenDesign

describe('resolveRampValue', () => {
  test('returns a literal as it is', () => {
    expect(resolveRampValue('#123d82', {})).toBe('#123d82')
  })

  test('follows a step, and a step naming another step', () => {
    const ramps = { plum: { '500': '#8a1c7c' }, accent: { '500': 'plum-500' } }
    expect(resolveRampValue('plum-500', ramps)).toBe('#8a1c7c')
    expect(resolveRampValue('accent-500', ramps)).toBe('#8a1c7c')
  })

  test('follows an honest three-step chain to its colour', () => {
    const ramps = { a: { '500': 'b-500' }, b: { '500': 'c-500' }, c: { '500': '#010203' } }
    expect(followRampChain('a-500', ramps)).toEqual({ kind: 'literal', value: '#010203' })
  })

  test('names a loop with its steps in order', () => {
    const ramps = { plum: { '500': 'berry-500' }, berry: { '500': 'plum-500' } }
    expect(followRampChain('plum-500', ramps)).toEqual({
      kind: 'loop',
      steps: ['plum-500', 'berry-500', 'plum-500'],
    })
  })

  test('gives nothing for a missing step or a cycle', () => {
    expect(resolveRampValue('plum-900', { plum: { '500': '#8a1c7c' } })).toBeUndefined()
    expect(resolveRampValue('a-500', { a: { '500': 'b-500' }, b: { '500': 'a-500' } })).toBe(
      undefined
    )
  })
})

describe('withRoleColorTokens', () => {
  test('leaves a design with no value-bearing role untouched', () => {
    const input = design({ colors: { brand: '#0b6b6b' }, colorRoles: { brand: { usage: 'CTA' } } })
    expect(withRoleColorTokens(input)).toBe(input)
  })

  test('fills a role token beneath the palette, in both schemes', () => {
    const result = withRoleColorTokens(
      design({
        colors: { brand: '#0b6b6b' },
        darkColors: { brand: '#5fd4d4' },
        ramps: { plum: { '500': '#8a1c7c' } },
        colorRoles: {
          ink: { value: '#123d82', dark: '#9fb8e8' },
          'accent-ink': { value: 'plum-500' },
        },
      })
    )
    expect(result.colors).toEqual({ ink: '#123d82', 'accent-ink': '#8a1c7c', brand: '#0b6b6b' })
    expect(result.darkColors).toEqual({
      ink: '#9fb8e8',
      'accent-ink': '#8a1c7c',
      brand: '#5fd4d4',
    })
  })

  test('lets the palette win a name declared in both', () => {
    const result = withRoleColorTokens(
      design({
        colors: { ink: '#000000' },
        colorRoles: { ink: { value: '#123d82', dark: '#9fb8e8' }, rule: { value: '#cccccc' } },
      })
    )
    expect(result.colors).toEqual({ rule: '#cccccc', ink: '#000000' })
    expect(result.darkColors).toEqual({ ink: '#9fb8e8', rule: '#cccccc' })
  })

  test('gives a palette colour its dark value from a role, unless darkColors declares one', () => {
    const result = withRoleColorTokens(
      design({
        colors: { brand: '#0b6b6b', accent: '#111111' },
        darkColors: { accent: '#222222' },
        ramps: { teal: { '300': '#5fd4d4' } },
        colorRoles: { brand: { dark: 'teal-300' }, accent: { dark: '#333333' } },
      })
    )
    expect(result.colors).toEqual({ brand: '#0b6b6b', accent: '#111111' })
    expect(result.darkColors).toEqual({ brand: '#5fd4d4', accent: '#222222' })
  })

  test('skips a role whose name is not a colour name', () => {
    const input = design({ colorRoles: { 'Brand Ink': { value: '#123d82' } } })
    expect(withRoleColorTokens(input)).toBe(input)
  })

  test('changes nothing when applied to its own result', () => {
    const input = design({
      colors: { brand: '#0b6b6b' },
      colorRoles: { brand: { dark: '#5fd4d4' }, ink: { value: '#123d82' } },
    })
    const once = withRoleColorTokens(input)
    expect(withRoleColorTokens(once)).toEqual(once)
  })
})
