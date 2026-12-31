/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from './design-system-service'
import {
  canonicalColorGroup,
  flattenDesignTokens,
  keysOf,
  stringifyTokenValue,
} from './design-system-token-rows-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('flattenDesignTokens and a narrow-screen size', () => {
  test('publishes a step’s `below.sm` as its own row, spelled like the step', () => {
    const app = appOf({
      typeScale: {
        steps: {
          display: {
            size: '56px',
            lineHeight: 1.25,
            below: { sm: { size: '40px', lineHeight: 1.4 } },
          },
          h1: { size: '44px' },
        },
      },
    })
    const rows = flattenDesignTokens(buildDesignSystem(app), app)
    const typography = rows.filter((row) => row.path.startsWith('typography.'))
    expect(typography.map((row) => [row.path, row.value])).toEqual([
      ['typography.display', 'fontSize: 56px; lineHeight: 1.25'],
      ['typography.display.below.sm', 'fontSize: 40px; lineHeight: 1.4'],
      ['typography.h1', 'fontSize: 44px'],
    ])
    expect(typography[1]).toMatchObject({ overridden: true, inherited: false, locked: false })
  })
})

describe('keysOf', () => {
  test('a record answers its keys; a scalar or an array answers none', () => {
    expect([...keysOf({ a: 1, b: 2 })]).toEqual(['a', 'b'])
    expect(keysOf('ease').size).toBe(0)
    expect(keysOf(['a']).size).toBe(0)
    expect(keysOf(null).size).toBe(0)
  })
})

describe('stringifyTokenValue', () => {
  test('spells measures, colours, arrays and composites as CSS would', () => {
    expect(stringifyTokenValue({ value: 4, unit: 'rem' })).toBe('4rem')
    expect(stringifyTokenValue({ colorSpace: 'srgb', components: [1, 0, 0], hex: '#ff0000' })).toBe(
      '#ff0000'
    )
    expect(stringifyTokenValue({ colorSpace: 'srgb', components: [1, 0, 0], alpha: 0.5 })).toBe(
      'rgb(1 0 0 / 0.5)'
    )
    expect(stringifyTokenValue(['Inter', 'sans-serif'])).toBe('Inter, sans-serif')
    expect(stringifyTokenValue({ fontWeight: 700 })).toBe('fontWeight: 700')
    expect(stringifyTokenValue(undefined)).toBe('')
  })
})

describe('flattenDesignTokens', () => {
  test('one row per token, overridden only where the author declared the name', () => {
    const app = appOf({ breakpoints: { md: '800px' } })
    const rows = flattenDesignTokens(buildDesignSystem(app), app)
    const gutter = rows.find((row) => row.path === 'breakpoint.md')
    expect(gutter).toEqual({
      path: 'breakpoint.md',
      value: '800px',
      inherited: false,
      overridden: true,
      locked: false,
    })
    expect(rows.every((row) => !row.path.startsWith('$'))).toBe(true)
    expect(
      rows.filter((row) => row.path.startsWith('breakpoint.') && row.inherited).length
    ).toBeGreaterThan(0)
  })
})

describe('canonicalColorGroup', () => {
  test('lays the declared colours over the inherited palette, describing a role by its usage', () => {
    const app = appOf({
      colors: { primary: '#6b7f5e' },
      colorRoles: { primary: { usage: 'Calls to action' } },
    })
    const group = canonicalColorGroup(app.design, app.design?.colorRoles)
    expect(group.entries['primary']).toBe('#6b7f5e')
    expect(Object.keys(group.entries).length).toBeGreaterThan(1)
    expect(group.describe('primary')).toBe('Calls to action')
    expect(group.describe('background')).toBeUndefined()
  })
})

describe('flattenDesignTokens code rows', () => {
  test('each coloured role is a declared, unlocked row carrying its alias', () => {
    const app = appOf({
      colors: { clay: '#9a3b1f', lichen: '#4a6b5c' },
      darkColors: { clay: '#f0a487', lichen: '#a8b5ad' },
      code: { tokens: { comment: 'lichen', keyword: 'clay' } },
    })
    const row = flattenDesignTokens(buildDesignSystem(app), app).find(
      (candidate) => candidate.path === 'code.keyword'
    )
    expect(row).toEqual({
      path: 'code.keyword',
      value: '{color.clay}',
      inherited: false,
      overridden: true,
      locked: false,
    })
  })
})
