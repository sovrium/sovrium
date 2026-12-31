/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import {
  colorGroupOf,
  colorsLines,
  DESIGN_MD_DONTS,
  DESIGN_MD_DOS,
  dosAndDontsLines,
  layoutLines,
  overviewLines,
  typographyLines,
} from './design-md-body-export'

const inputFor = (design: Record<string, unknown> = {}) => {
  const app = Schema.decodeSync(AppSchema)({ name: 'harbour-ops', design })
  return {
    appName: app.name,
    light: buildDesignSystem(app, 'light'),
    dark: buildDesignSystem(app, 'dark'),
  }
}

describe('colorGroupOf', () => {
  test('files shadcn/ui colours by palette group, any other as the app own', () => {
    expect(colorGroupOf('primary')).toBe('Primary')
    expect(colorGroupOf('muted-foreground')).toBe('Neutral')
    expect(colorGroupOf('signal')).toBe('App colours')
  })
})

describe('colorsLines', () => {
  test('gives each colour its light and dark value, and the usage the app records', () => {
    const lines = colorsLines(
      inputFor({
        colors: { signal: '#d97706' },
        darkColors: { signal: '#fbbf24' },
        colorRoles: { signal: { usage: 'Delays on the board.' } },
      })
    )
    expect(lines).toContain('### App colours')
    expect(lines).toContain('- **signal** (`#d97706`, dark `#fbbf24`): Delays on the board.')
  })
})

describe('overviewLines', () => {
  test('opens with what renders the app, and lists the principles the app declares', () => {
    const lines = overviewLines(inputFor({ principles: ['Restraint over ornament'] }))
    expect(lines[0]).toContain('rendered by the Sovrium binary')
    expect(lines).toContain('- Restraint over ornament')
  })
})

describe('typographyLines', () => {
  test('says the app declares no ladder when it has no rung', () => {
    expect(typographyLines(inputFor()).join('\n')).toContain('declares no type ladder')
  })

  test('lists each rung under its role', () => {
    const lines = typographyLines(inputFor({ typeScale: { steps: { h1: { size: '2rem' } } } }))
    expect(lines).toContain('- **Headline** (`h1` rung: 2rem)')
  })
})

describe('layoutLines', () => {
  test('lists every zone once, with all of its patterns', () => {
    const lines = layoutLines(
      inputFor({
        zones: [
          { pattern: '/triage', zone: 'product' },
          { pattern: '/tickets', zone: 'product' },
          { pattern: 'everything else', zone: 'marketing' },
        ],
      })
    )
    expect(lines).toContain('- **product**: `/triage`, `/tickets`')
    expect(lines).toContain('- **marketing**: `everything else`')
  })
})

describe('dosAndDontsLines', () => {
  test('lists every Do and every Don’t as a bullet', () => {
    const lines = dosAndDontsLines()
    for (const line of [...DESIGN_MD_DOS, ...DESIGN_MD_DONTS]) expect(lines).toContain(`- ${line}`)
  })
})
