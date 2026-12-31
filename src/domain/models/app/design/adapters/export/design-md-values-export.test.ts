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
  designMdColors,
  designMdComponents,
  designMdTokenGroups,
  designMdTypeRoles,
  fontFamilyList,
  runningTextFace,
} from './design-md-values-export'

const documentOf = (design: Record<string, unknown> = {}) =>
  buildDesignSystem(Schema.decodeSync(AppSchema)({ name: 'harbour-ops', design }), 'light')

const LADDER = {
  typeScale: {
    families: { title: { family: 'Fraunces' } },
    steps: {
      display: { size: '3.5rem', weight: 700, font: 'title' },
      h1: { size: '2.25rem' },
      h2: { size: '1.5rem' },
      lead: { size: '1.25rem' },
      caption: { size: '0.8125rem', lineHeight: 1.4 },
    },
  },
}

describe('designMdTypeRoles', () => {
  test('names each declared rung by the format role, others by their own name', () => {
    expect(designMdTypeRoles(documentOf(LADDER)).map(({ role, rung }) => [role, rung])).toEqual([
      ['display', 'display'],
      ['headline', 'h1'],
      ['title', 'h2'],
      ['lead', 'lead'],
      ['label', 'caption'],
    ])
  })

  test('names a face only where the rung declares one', () => {
    const roles = designMdTypeRoles(documentOf(LADDER))
    expect(roles.find((role) => role.role === 'display')?.value).toEqual({
      fontFamily: 'Fraunces',
      fontSize: '3.5rem',
      fontWeight: 700,
    })
    expect(roles.find((role) => role.role === 'headline')?.value.fontFamily).toBeUndefined()
  })

  test('is empty when the app declares no rung', () => {
    expect(designMdTypeRoles(documentOf())).toEqual([])
  })
})

describe('fontFamilyList and runningTextFace', () => {
  test('a family stack is a plain CSS list, unquoted', () => {
    expect(fontFamilyList(['"Geist Variable"', 'sans-serif'])).toBe('Geist Variable, sans-serif')
    expect(fontFamilyList('Inter, system-ui')).toBe('Inter, system-ui')
  })

  test('running text is set in the sans face when no body face is declared', () => {
    expect(runningTextFace(documentOf())).toContain('Geist')
  })
})

describe('designMdColors', () => {
  test('carries every colour of the document, a declared hex as written', () => {
    const document = documentOf({ colors: { primary: '#1D4ED8', signal: '#d97706' } })
    const colors = designMdColors(document)
    expect(Object.keys(colors)).toEqual(Object.keys(document.color))
    expect(colors['signal']).toBe('#d97706')
  })
})

describe('designMdComponents', () => {
  test('keeps only references that resolve to a declared token', () => {
    const groups = designMdTokenGroups({
      appName: 'harbour-ops',
      light: documentOf(),
      dark: documentOf(),
    })
    const components = Object.fromEntries(
      designMdComponents({ ...groups, rounded: {} }).map(([name, value]) => [name, value])
    )
    expect(components['button-primary']).toEqual({
      backgroundColor: '{colors.primary}',
      textColor: '{colors.primary-foreground}',
      padding: '0 0.625rem',
      height: '2rem',
    })
  })
})
