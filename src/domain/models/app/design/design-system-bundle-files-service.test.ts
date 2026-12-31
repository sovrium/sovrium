/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  cssColorOf,
  cssFontFamilyOf,
  renderLlmsIndex,
  renderResolverDocument,
  RESOLVER_SCHEMA_URL,
  renderTailwindStylesheet,
  renderThemeStylesheet,
} from './design-system-bundle-files-service'
import type { DesignSystemDocument } from '@/domain/models/api/admin/design-system'

const colour = (hex: string | undefined, components: readonly number[] = [1, 0, 0]) => ({
  $type: 'color',
  $value: { colorSpace: hex === undefined ? 'oklch' : 'srgb', components, ...(hex ? { hex } : {}) },
})

const documentOf = (colors: Record<string, unknown>) =>
  ({
    color: colors,
    radius: { lg: { $type: 'dimension', $value: { value: 0.625, unit: 'rem' } } },
  }) as unknown as DesignSystemDocument

describe('cssColorOf', () => {
  test('keeps an authored hex raw', () => {
    expect(cssColorOf({ colorSpace: 'srgb', components: [0, 0, 0], hex: '#6b7f5e' })).toBe(
      '#6b7f5e'
    )
  })
  test('spells an oklch colour as its function, with alpha', () => {
    expect(cssColorOf({ colorSpace: 'oklch', components: [1, 0, 0], alpha: 0.1 })).toBe(
      'oklch(1 0 0 / 0.1)'
    )
  })
  test('falls back to color() for a space CSS names no function for', () => {
    expect(cssColorOf({ colorSpace: 'display-p3', components: [1, 0, 0] })).toBe(
      'color(display-p3 1 0 0)'
    )
  })
})

describe('renderThemeStylesheet', () => {
  const css = renderThemeStylesheet(
    documentOf({ primary: colour('#6b7f5e'), background: colour(undefined) }),
    documentOf({ primary: colour('#a3b899'), background: colour('#0b0b0c') }),
    'acme'
  )
  test('declares the light palette and the radius under :root', () => {
    const root = css.slice(css.indexOf(':root'), css.indexOf('.dark'))
    expect(root).toContain('--radius: 0.625rem;')
    expect(root).toContain('--primary: #6b7f5e;')
    expect(root).toContain('--background: oklch(1 0 0);')
    expect(root).not.toContain('#0b0b0c')
  })
  test('declares the dark palette under .dark', () => {
    const dark = css.slice(css.indexOf('.dark'))
    expect(dark).toContain('--primary: #a3b899;')
    expect(dark).toContain('--background: #0b0b0c;')
  })
})

describe('cssFontFamilyOf', () => {
  test('quotes a family name', () => {
    expect(cssFontFamilyOf('Quayside Sans')).toBe('"Quayside Sans"')
  })
  test('leaves a generic keyword bare, so it stays a keyword', () => {
    expect(cssFontFamilyOf('sans-serif')).toBe('sans-serif')
    expect(cssFontFamilyOf('ui-monospace')).toBe('ui-monospace')
    expect(cssFontFamilyOf('-apple-system')).toBe('-apple-system')
  })
  test('re-quotes a name the author already quoted, and escapes a quote inside', () => {
    expect(cssFontFamilyOf("'Helvetica Neue'")).toBe('"Helvetica Neue"')
    expect(cssFontFamilyOf('Odd "Name"')).toBe('"Odd \\"Name\\""')
  })
})

describe('renderThemeStylesheet fonts', () => {
  const fonts = {
    sans: { $type: 'fontFamily', $value: ['Quayside Sans', 'system-ui', 'sans-serif'] },
    title: { $type: 'fontFamily', $value: ['Quayside Display', 'Georgia', 'serif'] },
  }
  const light = { ...documentOf({ primary: colour('#6b7f5e') }), font: fonts }
  const css = renderThemeStylesheet(
    light as unknown as DesignSystemDocument,
    documentOf({ primary: colour('#a3b899') }),
    'acme'
  )
  test('declares one --font-<face> per font token under :root, in the token order', () => {
    const root = css.slice(css.indexOf(':root'), css.indexOf('.dark'))
    expect(root).toContain('--font-sans: "Quayside Sans", system-ui, sans-serif;')
    expect(root).toContain('--font-title: "Quayside Display", "Georgia", serif;')
  })
  test('declares no font under .dark, and none for a document with no font group', () => {
    expect(css.slice(css.indexOf('.dark'))).not.toContain('--font-')
    const bare = renderThemeStylesheet(
      documentOf({ primary: colour('#6b7f5e') }),
      documentOf({ primary: colour('#a3b899') }),
      'acme'
    )
    expect(bare).not.toContain('--font-')
  })
})

describe('renderTailwindStylesheet', () => {
  test('registers every colour as an @theme utility over the theme variables', () => {
    const css = renderTailwindStylesheet(documentOf({ primary: colour('#6b7f5e') }))
    expect(css).toContain('@theme inline {')
    expect(css).toContain('--color-primary: var(--primary);')
    expect(css).toContain('@import "./theme.css";')
  })
})

describe('renderResolverDocument', () => {
  test('layers the dark document over the base one in a mode modifier', () => {
    const resolver = JSON.parse(renderResolverDocument('acme')) as {
      readonly modifiers: { readonly mode: { readonly contexts: Record<string, unknown> } }
    }
    expect(resolver.modifiers.mode.contexts['dark']).toEqual([
      { $ref: 'base.tokens.json' },
      { $ref: 'dark.tokens.json' },
    ])
  })
})

/**
 * The shape the DTCG 2025.10 resolver schema
 * (https://www.designtokens.org/schemas/2025.10/resolver.json) requires,
 * transcribed — nothing is fetched at test time. Root: `version` (const
 * `2025.10`) and a non-empty `resolutionOrder` required, no other keys than the
 * listed ones. A set: `sources` required. A modifier: `contexts` with at least
 * two entries, each a list of sources. A reference: `$ref`; one inside a set or
 * a modifier may not point at `#/modifiers/` or `#/resolutionOrder/`.
 */
const ROOT_KEYS = new Set([
  '$schema',
  'name',
  'version',
  'description',
  'sets',
  'modifiers',
  'resolutionOrder',
  '$defs',
])

/** A source reference a set or a modifier may hold. */
const isSourceRef = (source: unknown): boolean =>
  typeof (source as { $ref?: unknown }).$ref === 'string' &&
  !/^#\/(?:modifiers|resolutionOrder)\//.test((source as { $ref: string }).$ref)

const resolverShapeProblems = (document: Record<string, unknown>): readonly string[] => {
  const sets = (document['sets'] ?? {}) as Record<string, Record<string, unknown>>
  const modifiers = (document['modifiers'] ?? {}) as Record<string, Record<string, unknown>>
  const order = document['resolutionOrder']
  return [
    ...Object.keys(document)
      .filter((key) => !ROOT_KEYS.has(key))
      .map((key) => `unknown root key ${key}`),
    ...(document['version'] === '2025.10' ? [] : ['version is not 2025.10']),
    ...(Array.isArray(order) && order.length > 0 ? [] : ['resolutionOrder is empty']),
    ...(Array.isArray(order)
      ? order.filter((item) => typeof (item as { $ref?: unknown }).$ref !== 'string')
      : []
    ).map(() => 'a resolutionOrder item is not a reference'),
    ...Object.entries(sets).flatMap(([name, set]) =>
      Array.isArray(set['sources']) && set['sources'].every(isSourceRef)
        ? []
        : [`set ${name} has no valid sources`]
    ),
    ...Object.entries(modifiers).flatMap(([name, modifier]) => {
      const contexts = (modifier['contexts'] ?? {}) as Record<string, unknown>
      const valid =
        Object.keys(contexts).length >= 2 &&
        Object.values(contexts).every(
          (sources) => Array.isArray(sources) && sources.every(isSourceRef)
        ) &&
        (modifier['default'] === undefined || String(modifier['default']) in contexts)
      return valid ? [] : [`modifier ${name} is malformed`]
    }),
  ]
}

describe('renderResolverDocument against the published 2025.10 schema', () => {
  const resolver = JSON.parse(renderResolverDocument('acme')) as Record<string, unknown>

  test('names the published schema and the 2025.10 version', () => {
    expect(resolver['$schema']).toBe(RESOLVER_SCHEMA_URL)
    expect(RESOLVER_SCHEMA_URL).toBe('https://www.designtokens.org/schemas/2025.10/resolver.json')
    expect(resolver['version']).toBe('2025.10')
  })

  test('has the shape the schema requires', () => {
    expect(resolverShapeProblems(resolver)).toEqual([])
  })

  test('the shape check refuses what the schema refuses', () => {
    expect(resolverShapeProblems({ version: '2025.11', resolutionOrder: [] })).toEqual([
      'version is not 2025.10',
      'resolutionOrder is empty',
    ])
    expect(
      resolverShapeProblems({
        version: '2025.10',
        resolutionOrder: [{ $ref: '#/sets/base' }],
        modifiers: { mode: { contexts: { light: [{ $ref: 'base.tokens.json' }] } } },
        extra: true,
      })
    ).toEqual(['unknown root key extra', 'modifier mode is malformed'])
  })
})

describe('renderLlmsIndex', () => {
  test('opens with the app title and links the brief first', () => {
    const index = renderLlmsIndex('acme')
    expect(index.startsWith('# acme design system')).toBe(true)
    expect(index.indexOf('DESIGN.md')).toBeLessThan(index.indexOf('tokens/base.tokens.json'))
  })
})

describe('code roles in the stylesheets', () => {
  const coded = {
    ...documentOf({ clay: colour('#9a3b1f') }),
    code: { keyword: { $type: 'color', $value: '{color.clay}' } },
  } as unknown as DesignSystemDocument

  test('theme.css maps each role in both modes and paints its class', () => {
    const css = renderThemeStylesheet(coded, coded, 'harbour-ops')
    const [root, dark] = css.split('.dark {')
    expect(root).toContain('  --code-keyword: var(--clay);')
    expect(dark).toContain('  --code-keyword: var(--clay);')
    expect(css).toContain('.tok-keyword { color: var(--code-keyword); }')
  })

  test('tailwind.css registers each role as a colour utility', () => {
    expect(renderTailwindStylesheet(coded)).toContain(
      '  --color-code-keyword: var(--code-keyword);'
    )
  })

  test('a document with no code group writes no code line', () => {
    const plain = documentOf({ clay: colour('#9a3b1f') })
    expect(renderThemeStylesheet(plain, plain, 'harbour-ops')).not.toMatch(/--code-|\.tok-/)
    expect(renderTailwindStylesheet(plain)).not.toContain('--color-code-')
  })
})
