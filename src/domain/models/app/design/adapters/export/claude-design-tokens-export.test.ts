/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { claudeDesignTokensSchema } from '@/domain/models/api/admin/design-system/adapter-claude-design-tokens'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { claudeDesignTokens } from './claude-design-tokens-export'

const CONTRACT = join(
  import.meta.dir,
  '../../../../../../../scripts/baselines/design-system-adapters/claude-design/0.2.47'
)

/** Every value an adapter has to convert: two palettes, roles, rem lengths, a stack, a ms duration. */
const HARBOUR_APP = Schema.decodeSync(AppSchema)({
  name: 'harbour-ops',
  design: {
    colors: {
      primary: '#1d4ed8',
      'primary-foreground': '#ffffff',
      background: '#ffffff',
      foreground: '#0a0a0a',
      signal: '#d97706',
    },
    darkColors: {
      primary: '#93c5fd',
      'primary-foreground': '#0b1220',
      background: '#0a0a0a',
      foreground: '#fafafa',
    },
    colorRoles: {
      primary: {
        usage: 'Primary call to action fill. One per view.',
        pairsWith: 'primary-foreground',
      },
      signal: { usage: 'Delays and warnings on the departures board.' },
    },
    radius: { md: '0.625rem' },
    spacing: { '4': '1rem' },
    breakpoints: { md: '768px' },
    typeScale: { families: { sans: { family: 'Geist', fallback: 'system-ui, sans-serif' } } },
    motion: { durations: { fast: '150ms' } },
  },
})

const harbourTokens = () =>
  claudeDesignTokens('harbour-ops', {
    light: buildDesignSystem(HARBOUR_APP, 'light'),
    dark: buildDesignSystem(HARBOUR_APP, 'dark'),
  })

describe('claudeDesignTokens', () => {
  test('the pinned contract 0.2.47 example and reference sample decode with the schema', async () => {
    for (const file of ['import-contract.tokens.json', 'export-sample.tokens.json']) {
      const fixture: unknown = await Bun.file(join(CONTRACT, file)).json()
      expect(() => decodeOrThrow(claudeDesignTokensSchema)(fixture), file).not.toThrow()
    }
  })

  test('the emitted tokens decode with the same schema and carry the app name', () => {
    const tokens = decodeOrThrow(claudeDesignTokensSchema)(
      JSON.parse(JSON.stringify(harbourTokens()))
    )
    expect(tokens.name).toBe('harbour-ops')
    expect(tokens.version).toBe(1)
  })

  test('light and dark are the two themes of the contract example, light first', async () => {
    const contract = decodeOrThrow(claudeDesignTokensSchema)(
      await Bun.file(join(CONTRACT, 'import-contract.tokens.json')).json()
    )
    expect(harbourTokens().color.themes).toEqual(contract.color.themes)
  })

  test('each colour carries one value per theme from the two token documents', () => {
    const colors = harbourTokens().color.tokens
    expect(colors.find((token) => token.name === 'primary')?.value).toEqual({
      light: '#1d4ed8',
      dark: '#93c5fd',
    })
    expect(colors.find((token) => token.name === 'background')?.value).toEqual({
      light: '#ffffff',
      dark: '#0a0a0a',
    })
  })

  test('a declared colour role is the token usage', () => {
    const colors = harbourTokens().color.tokens
    expect(colors.find((token) => token.name === 'primary')?.usage).toBe(
      'Primary call to action fill. One per view.'
    )
    expect(colors.find((token) => token.name === 'signal')?.usage).toBe(
      'Delays and warnings on the departures board.'
    )
  })

  test('every token and text style carries a non-empty usage', () => {
    const tokens = harbourTokens()
    const everyToken = [
      ...tokens.color.tokens,
      ...(tokens.spacing?.tokens ?? []),
      ...(tokens.radius?.tokens ?? []),
      ...(tokens.shadow?.tokens ?? []),
      ...(tokens.type?.groups.flatMap((group) => group.styles) ?? []),
    ]
    expect(everyToken.length).toBeGreaterThan(0)
    for (const token of everyToken) {
      expect(token.usage?.trim().length ?? 0, `usage of ${token.name}`).toBeGreaterThan(0)
    }
  })

  test('lengths are named by family and step and keep the bundle unit', () => {
    const tokens = harbourTokens()
    expect(tokens.spacing?.tokens.find((token) => token.name === 'space-4')?.value).toBe('1rem')
    expect(tokens.radius?.tokens.find((token) => token.name === 'radius-md')?.value).toBe(
      '0.625rem'
    )
    expect(tokens.type?.families['sans']).toBe('Geist, system-ui, sans-serif')
  })

  test('no value holds a CSS reference the artifact would drop', () => {
    const raw = JSON.stringify(harbourTokens())
    expect(raw).not.toContain('var(')
    expect(raw).not.toContain('color-mix(')
    expect(raw).not.toContain('url(')
  })

  test('a declared shadow holding a reference is left out; a literal one is kept', () => {
    const app = Schema.decodeSync(AppSchema)({
      name: 'shadows',
      design: {
        elevation: {
          sm: '0 1px 2px rgb(0 0 0 / 0.08)',
          md: '0 4px 12px var(--shadow-color)',
        },
      },
    })
    const tokens = claudeDesignTokens('shadows', {
      light: buildDesignSystem(app, 'light'),
      dark: buildDesignSystem(app, 'dark'),
    })
    const names = tokens.shadow?.tokens.map((token) => token.name) ?? []
    expect(names).toContain('shadow-sm')
    expect(names).not.toContain('shadow-md')
  })

  test('a typography step becomes a text style of the Text group', () => {
    const light = buildDesignSystem(HARBOUR_APP, 'light')
    const tokens = claudeDesignTokens('harbour-ops', {
      light: {
        ...light,
        typography: {
          body: {
            $type: 'typography',
            $value: { fontSize: { value: 1, unit: 'rem' }, lineHeight: 1.5, fontWeight: 400 },
          },
        },
      },
      dark: buildDesignSystem(HARBOUR_APP, 'dark'),
    })
    expect(tokens.type?.groups).toEqual([
      {
        name: 'Text',
        family: 'sans',
        styles: [
          {
            name: 'body',
            fontSize: '1rem',
            lineHeight: 1.5,
            fontWeight: 400,
            usage: 'The body text style.',
          },
        ],
      },
    ])
  })

  test('lists the font files a family stack names under type.fonts, each by its fonts/ path', () => {
    const tokens = claudeDesignTokens(
      'harbour-ops',
      {
        light: buildDesignSystem(HARBOUR_APP, 'light'),
        dark: buildDesignSystem(HARBOUR_APP, 'dark'),
      },
      [
        { family: 'Geist', file: 'fonts/geist-19f9c925.woff2', weight: '100 900', style: 'normal' },
        { family: 'Unused Face', file: 'fonts/unused.woff2' },
      ]
    )
    expect(tokens.type?.fonts).toEqual([
      { family: 'Geist', file: 'fonts/geist-19f9c925.woff2', weight: '100 900', style: 'normal' },
    ])
    expect(() =>
      decodeOrThrow(claudeDesignTokensSchema)(JSON.parse(JSON.stringify(tokens)))
    ).not.toThrow()
  })
})

describe('claudeDesignTokens escaping', () => {
  test('a shadow that would close its declaration is written escaped, a valid one as is', () => {
    const app = Schema.decodeSync(AppSchema)({
      name: 'harbour-ops',
      design: {
        elevation: {
          sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
          md: '0 1px 2px #000; } body { display: none } :root {',
        },
      },
    })
    const tokens = claudeDesignTokens('harbour-ops', {
      light: buildDesignSystem(app, 'light'),
      dark: buildDesignSystem(app, 'dark'),
    })
    const values = Object.fromEntries(
      (tokens.shadow?.tokens ?? []).map((token) => [token.name, token.value])
    )
    expect(values['shadow-sm']).toBe('0 1px 2px 0 rgb(0 0 0 / 0.05)')
    expect(values['shadow-md']).toBe(
      '0 1px 2px #000\\3b  \\7d  body \\7b  display: none \\7d  :root \\7b '
    )
  })
})
