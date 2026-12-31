/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DESIGN_MD_SIDECAR, fromDesignMd, isDesignMdSource } from './design-md-import-service'
import type { AdapterResult, CanonicalImport, ImportSource } from './canonical-tokens-service'

const role = (fontSize: string, fontFamily = 'Inter, system-ui, sans-serif') => ({
  fontFamily,
  fontSize,
  fontWeight: 600,
  lineHeight: 1.2,
})

const FRONT_MATTER = {
  name: 'Harbour Ops',
  description: 'A calm console.',
  colors: { primary: '#0F766E', 'primary-foreground': '{colors.primary}', signal: '#d97706' },
  rounded: { card: '14px' },
  spacing: { gutter: '20px' },
  typography: {
    display: role('3rem', "'Fraunces', Georgia, serif"),
    headline: role('2rem'),
    body: role('1rem'),
    label: role('0.75rem'),
    caption: role('0.6875rem'),
    control: role('0.8125rem'),
  },
  components: { card: { rounded: '{rounded.card}' } },
  motion: { fast: '150ms' },
}

const SIDECAR = {
  extensions: {
    colorMeta: {
      primary: { dark: '#5EEAD4' },
      signal: { displayName: 'Signal' },
      fog: { dark: '#1f2937' },
    },
  },
}

const source = (frontMatter: unknown, sidecar?: unknown): ImportSource => ({
  entry: 'DESIGN.md',
  files: [
    { path: 'DESIGN.md', text: '---\n…\n---\n', frontMatter },
    ...(sidecar === undefined ? [] : [{ path: DESIGN_MD_SIDECAR, text: JSON.stringify(sidecar) }]),
  ],
})

const valueOf = (result: AdapterResult): CanonicalImport => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

const byPath = (tokens: CanonicalImport['light'] | undefined) =>
  new Map((tokens ?? []).map((token) => [token.path.join('.'), token]))

describe('isDesignMdSource', () => {
  test('a Markdown file whose front matter carries a token group', () => {
    expect(isDesignMdSource(source(FRONT_MATTER))).toBe(true)
    expect(isDesignMdSource(source({ spacing: {} }))).toBe(true)
  })

  test('not front matter without a token group, nor a file that is not Markdown', () => {
    expect(isDesignMdSource(source({ name: 'Harbour Ops' }))).toBe(false)
    expect(isDesignMdSource(source(undefined))).toBe(false)
    expect(
      isDesignMdSource({
        entry: 'brand.json',
        files: [{ path: 'brand.json', text: '{}', frontMatter: { colors: {} } }],
      })
    ).toBe(false)
  })
})

describe('fromDesignMd', () => {
  test('colours, rounded and spacing become colour, radius and spacing tokens, aliases resolved', () => {
    const light = byPath(valueOf(fromDesignMd(source(FRONT_MATTER))).light)
    expect(light.get('colors.primary')?.value).toBe('#0F766E')
    expect(light.get('colors.primary-foreground')?.value).toBe('#0F766E')
    expect(light.get('radius.card')).toEqual({
      path: ['radius', 'card'],
      type: 'dimension',
      value: '14px',
    })
    expect(light.get('spacing.gutter')?.type).toBe('dimension')
  })

  test('type roles land on their rungs, a role named for a rung winning it', () => {
    const result = valueOf(fromDesignMd(source(FRONT_MATTER)))
    const light = byPath(result.light)
    expect(light.get('typography.display')?.type).toBe('typography')
    expect(light.get('typography.h1')?.value).toEqual(FRONT_MATTER.typography.headline)
    expect(light.get('typography.caption')?.value).toEqual(FRONT_MATTER.typography.caption)
    expect(light.get('typography.control')?.type).toBe('typography')
    expect(result.unmapped).toContainEqual(
      expect.objectContaining({ token: 'typography.label', kind: 'text-style' })
    )
  })

  test('the body and display families are the body and title faces, flagged as role families', () => {
    const light = byPath(valueOf(fromDesignMd(source(FRONT_MATTER))).light)
    expect(light.get('font.body')).toEqual({
      path: ['font', 'body'],
      type: 'fontFamily',
      value: 'Inter, system-ui, sans-serif',
      roleFamily: true,
    })
    expect(light.get('font.title')?.value).toBe("'Fraunces', Georgia, serif")
  })

  test('the title face falls back to the headline role', () => {
    const { display: _display, ...typography } = FRONT_MATTER.typography
    const light = byPath(valueOf(fromDesignMd(source({ typography }))).light)
    expect(light.get('font.title')?.value).toBe('Inter, system-ui, sans-serif')
  })

  test('components, name, description and unknown keys are reported as groups', () => {
    const tokens = valueOf(fromDesignMd(source(FRONT_MATTER)))
      .unmapped.filter((entry) => entry.kind === 'group')
      .map((entry) => entry.token)
    expect(tokens).toEqual(['name', 'description', 'components.card', 'motion'])
  })

  test('no sidecar reads light only', () => {
    expect(valueOf(fromDesignMd(source(FRONT_MATTER))).dark).toBeUndefined()
  })

  test('the sidecar gives dark values to declared colours only, reporting the rest', () => {
    const result = valueOf(fromDesignMd(source(FRONT_MATTER, SIDECAR)))
    const dark = byPath(result.dark)
    expect([...dark.keys()]).toEqual(['colors.primary'])
    expect(dark.get('colors.primary')?.value).toBe('#5EEAD4')
    expect(result.unmapped).toContainEqual(
      expect.objectContaining({ token: 'extensions.colorMeta.fog', kind: 'group' })
    )
  })

  test('refuses a source with no DESIGN.md, and a sidecar that is not a JSON object', () => {
    expect(fromDesignMd({ entry: 'a.css', files: [{ path: 'a.css', text: ':root {}' }] }).ok).toBe(
      false
    )
    expect(
      fromDesignMd({
        entry: 'DESIGN.md',
        files: [
          { path: 'DESIGN.md', text: '', frontMatter: FRONT_MATTER },
          { path: DESIGN_MD_SIDECAR, text: 'not json' },
        ],
      }).ok
    ).toBe(false)
  })
})
