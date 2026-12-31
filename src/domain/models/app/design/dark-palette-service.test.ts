/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isKeptInDark,
  keptForegroundOf,
  resolveDarkPaints,
  resolveDarkPalette,
} from './dark-palette-service'
import { DEFAULT_SHADCN_DARK_VALUES, DEFAULT_SHADCN_LIGHT_VALUES } from './default-design.generated'
import { INHERITED_COLOR_TOKENS } from './inherited-tokens'

const ROLES = Object.keys(INHERITED_COLOR_TOKENS)

describe('isKeptInDark', () => {
  test('keeps a brand role declared for light only', () => {
    expect(isKeptInDark('primary', undefined)).toBe(true)
  })

  test('does not keep a neutral role', () => {
    expect(isKeptInDark('background', undefined)).toBe(false)
  })

  test('does not keep a colour the dark palette declares', () => {
    expect(isKeptInDark('primary', { primary: '#000000' })).toBe(false)
  })

  test('keeps the text of a kept surface, and drops it once the surface has a dark value', () => {
    expect(isKeptInDark('primary-foreground', undefined)).toBe(true)
    expect(isKeptInDark('primary-foreground', { primary: '#000000' })).toBe(false)
  })
})

describe('keptForegroundOf', () => {
  test('answers the ink the light scheme derived for a kept brand surface', () => {
    expect(keptForegroundOf('primary', { primary: '#6b7f5e' }, undefined)).toEqual({
      variable: 'primary-foreground',
      value: '#ffffff',
    })
    expect(keptForegroundOf('accent', { accent: '#f5e6c8' }, undefined)).toEqual({
      variable: 'accent-foreground',
      value: '#09090b',
    })
  })

  test('falls back to the platform light text when nothing is derived for the surface', () => {
    expect(
      keptForegroundOf('sidebar-primary', { 'sidebar-primary': '#6b7f5e' }, undefined)
    ).toEqual({
      variable: 'sidebar-primary-foreground',
      value: DEFAULT_SHADCN_LIGHT_VALUES['sidebar-primary-foreground'] as string,
    })
  })

  test('answers nothing when the app declares that text itself', () => {
    expect(
      keptForegroundOf('primary', { primary: '#6b7f5e', 'primary-foreground': '#fff' }, undefined)
    ).toBeUndefined()
  })

  test('answers nothing for a surface no text is drawn on', () => {
    expect(keptForegroundOf('ring', { ring: '#6b7f5e' }, undefined)).toBeUndefined()
  })
})

describe('resolveDarkPalette', () => {
  test('answers the platform dark default for every role of an app declaring nothing', () => {
    const palette = resolveDarkPalette(ROLES, undefined, undefined)
    expect(Object.keys(palette)).toEqual(ROLES)
    for (const role of ROLES) expect(palette[role]).toBe(DEFAULT_SHADCN_DARK_VALUES[role])
  })

  test('lets a declared dark value win', () => {
    const palette = resolveDarkPalette(ROLES, { primary: '#6b7f5e' }, { primary: '#a3b899' })
    expect(palette['primary']).toBe('#a3b899')
    expect(palette['primary-foreground']).toBe(DEFAULT_SHADCN_DARK_VALUES['primary-foreground'])
  })

  test('keeps a light-only brand colour and its light text, but repaints a light-only neutral', () => {
    const palette = resolveDarkPalette(
      ROLES,
      { primary: '#6b7f5e', background: '#fafafa' },
      undefined
    )
    expect(palette['primary']).toBe('#6b7f5e')
    expect(palette['primary-foreground']).toBe('#ffffff')
    expect(palette['background']).toBe(DEFAULT_SHADCN_DARK_VALUES['background'])
  })

  test('keeps the light value of an extension colour nothing repaints in dark', () => {
    expect(resolveDarkPalette(ROLES, { signature: '#6b7f5e' }, undefined)['signature']).toBe(
      '#6b7f5e'
    )
  })

  test('publishes an author alias under the variable it repaints', () => {
    const palette = resolveDarkPalette(ROLES, undefined, { 'background-raised': '#111111' })
    expect(palette['card']).toBe('#111111')
    expect(palette['background-raised']).toBeUndefined()
  })
})

describe('resolveDarkPaints', () => {
  test('names who chose each dark colour, step by step', () => {
    const paints = resolveDarkPaints(
      ROLES,
      { primary: '#6b7f5e', background: '#fafafa', signature: '#123456' },
      { secondary: '#222222' }
    )
    expect(paints['secondary']).toEqual({ value: '#222222', source: 'declared' })
    expect(paints['primary']).toEqual({ value: '#6b7f5e', source: 'light' })
    expect(paints['primary-foreground']).toEqual({ value: '#ffffff', source: 'platform' })
    expect(paints['background']).toEqual({
      value: DEFAULT_SHADCN_DARK_VALUES['background'] as string,
      source: 'platform',
    })
    expect(paints['signature']).toEqual({ value: '#123456', source: 'light' })
  })

  test('agrees with resolveDarkPalette on every value', () => {
    const colors = { primary: '#6b7f5e', 'background-raised': '#fbf8f3', success: '#1f7a4d' }
    const darkColors = { accent: '#333333' }
    const paints = resolveDarkPaints(ROLES, colors, darkColors)
    const palette = resolveDarkPalette(ROLES, colors, darkColors)
    expect(Object.fromEntries(Object.entries(paints).map(([k, v]) => [k, v.value]))).toEqual(
      palette
    )
  })
})
