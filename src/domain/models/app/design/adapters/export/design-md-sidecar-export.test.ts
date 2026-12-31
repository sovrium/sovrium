/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { designMdSidecarSchema } from '@/domain/models/api/admin/design-system/adapter-design-md-sidecar'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { renderDesignMd } from './design-md-export'
import { designMdAppFacts, designMdInputOf, renderDesignSidecar } from './design-md-sidecar-export'

const appOf = (config: Record<string, unknown>) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...config })

const sidecarOf = (config: Record<string, unknown>) => {
  const app = appOf(config)
  const text = renderDesignSidecar({
    appName: app.name,
    light: buildDesignSystem(app, 'light'),
    dark: buildDesignSystem(app, 'dark'),
    ...designMdAppFacts(app),
  })
  return { text, sidecar: Schema.decodeUnknownSync(designMdSidecarSchema)(JSON.parse(text)) }
}

const HARBOUR = {
  design: {
    colors: { primary: '#1d4ed8' },
    darkColors: { primary: '#93c5fd' },
    typeScale: {
      families: { title: { family: 'Fraunces' } },
      steps: { h2: { size: '1.5rem' } },
    },
  },
}

describe('renderDesignSidecar', () => {
  test('decodes, names the epoch and the title, and ends with a newline', () => {
    const { text, sidecar } = sidecarOf(HARBOUR)
    expect(sidecar.schemaVersion).toBe(2)
    expect(sidecar.generatedAt).toBe('1970-01-01T00:00:00Z')
    expect(sidecar.title).toBe('Design System: harbour-ops')
    expect(text.endsWith('}\n')).toBe(true)
  })

  test('gives each colour its dark value and who chose it', () => {
    const { colorMeta } = sidecarOf(HARBOUR).sidecar.extensions
    expect(colorMeta['primary']).toEqual({
      role: 'primary',
      dark: '#93c5fd',
      provenance: 'declared',
      source: 'design.colors.primary',
    })
    expect(colorMeta['border']?.provenance).toBe('inherited')
    expect(colorMeta['border']?.source).toBeUndefined()
  })

  test('says which rung each role came from, and keys a face a role already names as its utility', () => {
    const { typographyMeta } = sidecarOf(HARBOUR).sidecar.extensions
    expect(typographyMeta['title']).toEqual({ rung: 'h2' })
    expect(typographyMeta['font-title']?.fontFamily).toBe('Fraunces')
    expect(typographyMeta['sans']?.fontFamily).toContain('Geist')
    expect(typographyMeta['mono']?.fontFamily).toContain('Geist Mono')
  })

  test('draws each component with ds- classes and theme variables carrying a literal fallback', () => {
    const { components } = sidecarOf(HARBOUR).sidecar
    const primary = components.find((component) => component.refersTo === 'button-primary')
    expect(primary?.html).toContain('class="ds-button-primary"')
    expect(primary?.css).toContain('var(--primary, #1d4ed8)')
    expect(primary?.css).toContain(':hover')
    expect(primary?.css).toContain(':focus-visible')
  })

  test('is the same bytes for the same config', () => {
    expect(sidecarOf(HARBOUR).text).toBe(sidecarOf(HARBOUR).text)
  })
})

describe('designMdAppFacts', () => {
  test('reads the description and the declared colour keys', () => {
    expect(
      designMdAppFacts(
        appOf({ description: 'Ops board.', design: { colors: { signal: '#d97706' } } })
      )
    ).toEqual({ description: 'Ops board.', declaredColors: ['signal'] })
  })
})

describe('designMdInputOf', () => {
  /** A stand-in for the app's default-language translator: two keys, else the text as written. */
  const DICTIONARY: Readonly<Record<string, string>> = {
    '$t:probe.usage': 'Wrap every page with it.',
    '$t:probe.dont': 'Nest it.',
  }
  const translate = (text: string): string => DICTIONARY[text] ?? text

  const guided = appOf({
    description: 'Harbour operations.',
    components: [
      {
        name: 'probe-card',
        type: 'container',
        guidance: { usage: '$t:probe.usage', when: 'On every page.', dont: '$t:probe.dont' },
      },
    ],
  })

  test('passes the component guidance through the translator', () => {
    const designMd = renderDesignMd(designMdInputOf(guided, translate))
    expect(designMd).toContain(
      "- **probe-card**: Wrap every page with it. When: On every page. Don't: Nest it."
    )
    expect(designMd).not.toContain('$t:probe')
  })

  test('leaves the rest of the input as the untranslated input has it', () => {
    const plain = {
      appName: guided.name,
      light: buildDesignSystem(guided, 'light'),
      dark: buildDesignSystem(guided, 'dark'),
      ...designMdAppFacts(guided),
    }
    expect(designMdInputOf(guided, (text) => text)).toEqual(plain)
    expect(designMdInputOf(guided, translate).description).toBe('Harbour operations.')
  })
})
