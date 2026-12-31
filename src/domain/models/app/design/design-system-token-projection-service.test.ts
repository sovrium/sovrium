/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SOVRIUM_EXTENSION_KEY } from '@/domain/models/api/admin/design-system'
import {
  colourProjection,
  darkPaintOf,
  discardedDeclarations,
  leafOf,
  typographyProjection,
} from './design-system-token-projection-service'

const row = (path: string, value: string) => ({
  path,
  value,
  inherited: true,
  overridden: false,
  locked: false,
})

describe('leafOf', () => {
  test('is the token name without its group', () => {
    expect(leafOf(row('color.primary-foreground', '#fff'))).toBe('primary-foreground')
  })
})

describe('colourProjection', () => {
  test('a non-colour token is unmeasured rather than silent', () => {
    expect(colourProjection(row('spacing.gutter', '2rem'), {})).toEqual({
      darkContrastLevel: 'unmeasured',
    })
  })

  test('black on white is measured against its ground in the light scheme', () => {
    const projection = colourProjection(row('color.foreground', '#000000'), {
      light: { name: 'background', value: '#ffffff' },
    })
    expect(projection).toMatchObject({ hex: '#000000', contrastRatio: 21 })
  })
})

describe('typographyProjection', () => {
  const document = {
    typography: { h1: { $value: { fontSize: { value: 3, unit: 'rem' }, lineHeight: 1.1 } } },
  }

  test('lifts the size and the leading out of the composite', () => {
    expect(typographyProjection(row('typography.h1', ''), document)).toEqual({
      fontSize: '3rem',
      lineHeight: 1.1,
    })
  })

  test('answers nothing for another group or a missing step', () => {
    expect(typographyProjection(row('spacing.gutter', '2rem'), document)).toEqual({})
    expect(typographyProjection(row('typography.caption', ''), document)).toEqual({})
  })
})

describe('discardedDeclarations', () => {
  test('lists the inert entries, then the unmappable ones', () => {
    expect(
      discardedDeclarations({
        $extensions: {
          [SOVRIUM_EXTENSION_KEY]: {
            inert: [{ path: 'design.a', declared: '1', reason: 'unused' }],
            unmappable: { 'design.b': 'clamp(1px, 2vw, 3px)' },
          },
        },
      })
    ).toEqual([
      { kind: 'inert', path: 'design.a', declared: '1', reason: 'unused' },
      { kind: 'unmappable', path: 'design.b', declared: 'clamp(1px, 2vw, 3px)' },
    ])
  })

  test('a document with no extension discards nothing', () => {
    expect(discardedDeclarations({})).toEqual([])
  })
})

describe('darkPaintOf', () => {
  test('reads the dark paint of a colour by its leaf, and nothing for other groups', () => {
    const paints = { primary: { value: '#a3b899', source: 'declared' as const } }
    expect(darkPaintOf(row('color.primary', '#6b7f5e'), paints as never)).toEqual({
      darkValue: '#a3b899',
      darkSource: 'declared',
    })
    expect(darkPaintOf(row('spacing.primary', '1rem'), paints as never)).toBeUndefined()
  })
})
