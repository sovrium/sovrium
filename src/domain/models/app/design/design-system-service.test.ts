/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SOVRIUM_EXTENSION_KEY } from '@/domain/models/api/admin/design-system'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from './design-system-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

const extensionOf = (document: ReturnType<typeof buildDesignSystem>) =>
  (document.$extensions as Record<string, Record<string, unknown>>)[SOVRIUM_EXTENSION_KEY] ?? {}

const provenance = (token: unknown) =>
  (token as { $extensions?: Record<string, { provenance?: string }> }).$extensions?.[
    SOVRIUM_EXTENSION_KEY
  ]?.provenance

describe('buildDesignSystem', () => {
  test('lists a colour a role defines as a token, with the value it paints in each scheme', () => {
    const app = appOf({
      colors: { brand: '#0b6b6b' },
      colorRoles: {
        ink: { value: '#123d82', dark: '#9fb8e8', usage: 'Body links and rules.' },
        brand: { dark: '#5fd4d4', usage: 'Calls to action.' },
      },
    })
    const light = buildDesignSystem(app).color as Record<string, { $description?: string }>
    const dark = buildDesignSystem(app, 'dark').color as Record<string, unknown>
    expect(JSON.stringify(light['ink'])).toContain('#123d82')
    expect(light['ink']?.$description).toBe('Body links and rules.')
    expect(JSON.stringify(light['brand'])).toContain('#0b6b6b')
    expect(JSON.stringify(dark['ink'])).toContain('#9fb8e8')
    expect(JSON.stringify(dark['brand'])).toContain('#5fd4d4')
  })

  test('an app that declared nothing still gets a complete system', () => {
    const document = buildDesignSystem(appOf())
    expect(document.$description).toBe('The design system of harbour-ops, as it actually ships.')
    expect(Object.keys(document.color).length).toBeGreaterThan(0)
    expect(Object.keys(document.breakpoint).length).toBeGreaterThan(0)
    expect(extensionOf(document)).not.toHaveProperty('unmappable')
    expect(extensionOf(document)).not.toHaveProperty('inert')
  })

  test('every step of a merged ladder says whether the config declared it', () => {
    const document = buildDesignSystem(
      appOf({
        radius: { sm: '0.375rem' },
        spacing: { section: '4rem' },
        breakpoints: { md: '800px' },
        motion: { durations: { fast: '120ms' } },
      })
    )
    expect(provenance(document.radius['sm'])).toBe('declared')
    expect(provenance(document.radius['base'])).toBe('inherited')
    expect(provenance(document.spacing['section'])).toBe('declared')
    expect(provenance(document.breakpoint['md'])).toBe('declared')
    expect(provenance(document.breakpoint['lg'])).toBe('inherited')
    expect(provenance(document.duration['fast'])).toBe('declared')
    expect(Object.values(document.radius).map(provenance)).not.toContain(undefined)
  })

  test('a declared colour overrides only that token', () => {
    const plain = buildDesignSystem(appOf())
    const branded = buildDesignSystem(appOf({ colors: { primary: '#6b7f5e' } }))
    expect(branded.color['primary']).not.toEqual(plain.color['primary'])
    expect(branded.color['background']).toEqual(plain.color['background'])
  })

  test('the dark document differs from the light one in its colours only', () => {
    const app = appOf({ colors: { primary: '#6b7f5e' }, darkColors: { primary: '#a3b899' } })
    const light = buildDesignSystem(app, 'light')
    const dark = buildDesignSystem(app, 'dark')
    expect(dark.color['primary']).not.toEqual(light.color['primary'])
    expect(dark.spacing).toEqual(light.spacing)
    expect(dark.$extensions).toEqual(light.$extensions)
  })

  test('a value with no faithful DTCG form is reported verbatim, never approximated', () => {
    const document = buildDesignSystem(
      appOf({ elevation: { card: '0 1px 2px #0003, 0 0 0 1px #0001' } })
    )
    expect(extensionOf(document)['unmappable']).toMatchObject({
      'design.elevation.card': '0 1px 2px #0003, 0 0 0 1px #0001',
    })
  })
})

describe('buildDesignSystem code group', () => {
  const brand = {
    colors: { clay: '#9a3b1f', lichen: '#4a6b5c' },
    darkColors: { clay: '#f0a487', lichen: '#a8b5ad' },
    code: { tokens: { comment: 'lichen', keyword: 'clay' } },
  }

  test('carries no code group when no role is coloured', () => {
    expect(Object.keys(buildDesignSystem(appOf()))).not.toContain('code')
    expect(Object.keys(buildDesignSystem(appOf({ code: {} }), 'dark'))).not.toContain('code')
  })

  test('aliases each coloured role in both modes, and changes nothing else', () => {
    const plain = buildDesignSystem(appOf({ colors: brand.colors, darkColors: brand.darkColors }))
    for (const mode of ['light', 'dark'] as const) {
      const { code, ...rest } = buildDesignSystem(appOf(brand), mode)
      expect(code).toEqual({
        comment: { $type: 'color', $value: '{color.lichen}' },
        keyword: { $type: 'color', $value: '{color.clay}' },
      })
      if (mode === 'light') expect(rest).toEqual(plain)
    }
  })
})
