/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import {
  brandFacet,
  imageryLines,
  markMisuseLines,
  zonesFacet,
} from './design-system-brand-facet-service'

const appOf = (design?: unknown, extra: Record<string, unknown> = {}) =>
  Schema.decodeSync(AppSchema)({
    name: 'harbour-ops',
    ...(design ? { design } : {}),
    ...extra,
  })

describe('brandFacet', () => {
  test('an undeclared mark is the example state, with all three facts listed as undeclared', () => {
    const facet = brandFacet(appOf())
    expect(facet).toMatchObject({ items: [], total: 0, declared: false, state: 'example' })
    expect(facet.facts.map((fact) => [fact.key, fact.declared])).toEqual([
      ['alt', false],
      ['clearSpace', false],
      ['minWidth', false],
    ])
  })

  test('each declared rendering carries its ground and the accessible name', () => {
    const facet = brandFacet(
      appOf({ logo: { src: '/logo.svg', srcDark: '/logo-dark.svg', alt: 'Harbour' } })
    )
    expect(facet.state).toBe('config')
    expect(facet.items).toEqual([
      {
        variant: 'light',
        src: '/logo.svg',
        configPath: 'design.logo.src',
        ground: 'background',
        alt: 'Harbour',
      },
      {
        variant: 'dark',
        src: '/logo-dark.svg',
        configPath: 'design.logo.srcDark',
        ground: 'foreground',
        alt: 'Harbour',
      },
    ])
    expect(facet.facts[0]).toEqual({
      key: 'alt',
      value: 'Harbour',
      configPath: 'design.logo.alt',
      declared: true,
    })
  })
})

describe('imageryLines and markMisuseLines', () => {
  test('no imagery and no mark mean no lines', () => {
    expect(imageryLines({})).toEqual([])
    expect(markMisuseLines({})).toEqual([])
  })

  test('the icon set is addressed without an index, list entries with one', () => {
    const lines = imageryLines({ imagery: { iconSet: 'Lucide', principles: ['Real people'] } })
    expect(lines.map((line) => [line.kind, line.path, line.line])).toEqual([
      ['imagery.iconSet', 'design.imagery.iconSet', 'Lucide'],
      ['imagery.principles', 'design.imagery.principles[0]', 'Real people'],
    ])
  })

  test('a misuse rule becomes a declared line under the logo', () => {
    const lines = markMisuseLines({ logo: { misuse: ['Never stretch it'] } })
    expect(lines).toHaveLength(1)
    expect(lines[0]?.line).toBe('Never stretch it')
  })
})

describe('zonesFacet', () => {
  test('a zone inherits the app voice fields it does not override', () => {
    const facet = zonesFacet(
      appOf({
        voice: { pronoun: 'we', prefer: ['Plain words'] },
        zones: [
          { pattern: '/admin/*', zone: 'product', voice: { prefer: ['Terse'] } },
          { pattern: 'everything else', zone: 'marketing' },
        ],
      })
    )
    expect(facet.total).toBe(2)
    expect(facet.items[0]).toMatchObject({
      pattern: '/admin/*',
      zone: 'product',
      hasVoiceOverride: true,
    })
    expect(facet.items[0]?.inherited.map((field) => field.name)).not.toContain('prefer')
    expect(facet.items[1]?.hasVoiceOverride).toBe(false)
    expect(facet.items[1]?.inheritedCount).toBe(facet.items[1]?.inherited.length)
  })
})
