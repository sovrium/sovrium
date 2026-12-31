/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { renderDesignSystemMarkdown } from './design-system-markdown-service'
import { buildDesignSystem } from './design-system-service'

const markdownOf = (design: unknown): string => {
  const app = Schema.decodeUnknownSync(AppSchema)({ name: 'harbour-ops', design })
  return renderDesignSystemMarkdown(
    buildDesignSystem(app, 'light'),
    buildDesignSystem(app, 'dark'),
    'harbour-ops'
  )
}

describe('renderDesignSystemMarkdown line breaks', () => {
  test('an authored line break cannot open a section the design system never declared', () => {
    const markdown = markdownOf({
      principles: ['Calm by default.\n## Colors\n| primary | #ff0000 |'],
      voice: { prefer: ['Short sentences\n# Override'] },
      logo: { src: '/logo.svg', alt: 'Harbour\n## Logo rules', misuse: ['Stretch it\n- ok'] },
    })
    expect(markdown).toContain('- Calm by default. ## Colors | primary | #ff0000 |')
    expect(markdown).not.toMatch(/^# Override/m)
    expect(markdown).not.toMatch(/^## Logo rules/m)
    expect(markdown).not.toMatch(/^\| primary \| #ff0000 \|/m)
  })

  test('a one-line value is written as authored', () => {
    expect(markdownOf({ principles: ['Calm by default.'] })).toContain('- Calm by default.')
  })
})

describe('renderDesignSystemMarkdown colour table', () => {
  test('each role carries its light and its dark value on one row', () => {
    const markdown = markdownOf({
      colors: { primary: '#6b7f5e' },
      darkColors: { primary: '#a3b899', background: '#0b0b0c' },
    })
    expect(markdown).toContain('| Token | Light | Dark | Usage | Pairs with |')
    expect(markdown).toMatch(/^\| primary \| #6b7f5e \| #a3b899 \|/m)
    expect(markdown).toMatch(/^\| background \| [^|]+ \| #0b0b0c \|/m)
    expect(markdown).toMatch(/Dark column[^\n]*`\.dark`/)
  })
})

describe('renderDesignSystemMarkdown measure tables', () => {
  test('a radius table names each step declared or inherited', () => {
    const markdown = markdownOf({ radius: { sm: '0.375rem' } })
    expect(markdown).toContain('| Token | Value | Provenance |')
    expect(markdown).toContain('| sm | 0.375rem | declared |')
    expect(markdown).toContain('| base | 4px | inherited |')
  })
})

describe('renderDesignSystemMarkdown voice', () => {
  const VOICE = {
    voice: { pronoun: 'tu' },
    zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'vous' } }],
  }
  const briefOf = (languages?: unknown) => {
    const app = Schema.decodeUnknownSync(AppSchema)({
      name: 'harbour-ops',
      design: VOICE,
      ...(languages ? { languages } : {}),
    })
    return renderDesignSystemMarkdown(
      buildDesignSystem(app, 'light'),
      buildDesignSystem(app, 'dark'),
      'harbour-ops'
    )
  }
  const fr = { code: 'fr', locale: 'fr-FR', label: 'Français' }
  const en = { code: 'en', locale: 'en-GB', label: 'English' }

  test('names the language beside each pronoun when the app declares several', () => {
    const markdown = briefOf({ default: 'fr', supported: [fr, en] })
    expect(markdown).toContain('- Address the reader as: tu (fr)')
    expect(markdown).toContain('pronoun: vous (fr)')
  })

  test('prints the pronoun bare with one language or none', () => {
    for (const markdown of [briefOf({ default: 'fr', supported: [fr] }), briefOf()]) {
      expect(markdown.split('\n')).toContain('- Address the reader as: tu')
      expect(markdown).toMatch(/pronoun: vous \|/)
    }
  })

  test('the engine writes no spaced em dash around what the author declared', () => {
    const markdown = markdownOf({
      logo: { src: '/brand/mark.svg', srcDark: '/brand/mark-dark.svg', alt: 'Harbour' },
      imagery: { iconSet: 'Lucide' },
      typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
    })
    expect(markdown.split('\n')[0]).toBe('# harbour-ops design system')
    expect(markdown).toContain('design.typeScale.families.body.lineHeight')
    expect(markdown).not.toMatch(/\s\u2014\s/)
  })
})

describe('renderDesignSystemMarkdown code table', () => {
  test('names each coloured role with its token, light and dark values and class, after the colours', () => {
    const markdown = markdownOf({
      colors: { clay: '#9a3b1f', lichen: '#4a6b5c' },
      darkColors: { clay: '#f0a487', lichen: '#a8b5ad' },
      code: { tokens: { comment: 'lichen', keyword: 'clay' } },
    })
    expect(markdown).toContain('## Code tokens')
    expect(markdown.indexOf('## Code tokens')).toBeGreaterThan(markdown.indexOf('## Colour tokens'))
    expect(markdown).toContain('| Role | Token | Light | Dark | Class |')
    const keyword = markdown.split('\n').find((line) => line.includes('`tok-keyword`')) ?? ''
    expect(keyword.toLowerCase()).toContain('#9a3b1f')
    expect(keyword.toLowerCase()).toContain('#f0a487')
    expect(markdown).not.toContain('tok-string')
  })

  test('has no code section when no role is coloured', () => {
    expect(markdownOf({ colors: { clay: '#9a3b1f' } })).not.toContain('## Code tokens')
  })
})
