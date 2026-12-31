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
  countByGroup,
  summariseColorScheme,
  summariseFonts,
  summariseTypeScale,
  summariseTypesRestyled,
} from './design-system-coverage-summary-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('summariseColorScheme', () => {
  test('is silent while the defaults show, and a split once either scheme is declared', () => {
    expect(summariseColorScheme(appOf())).toBe('')
    expect(summariseColorScheme(appOf({ colors: { primary: '#6b7f5e' } }))).toBe(
      '1 declared, light only'
    )
    expect(summariseColorScheme(appOf({ darkColors: { primary: '#a3b899' } }))).toBe(
      '1 declared, dark only'
    )
    expect(
      summariseColorScheme(
        appOf({ colors: { primary: '#6b7f5e' }, darkColors: { primary: '#a3b899' } })
      )
    ).toBe('1 light · 1 dark')
  })
})

describe('summariseTypesRestyled', () => {
  test('is a ratio against the live catalogue, zero included', () => {
    expect(summariseTypesRestyled(appOf())).toMatch(/^0 of \d+ types restyled$/)
  })
})

describe('summariseTypeScale and summariseFonts', () => {
  test('name the declared steps and the families themselves', () => {
    const app = appOf({
      typeScale: {
        families: { title: { family: 'Bely Display' }, body: { family: 'Inter' } },
        steps: { h1: { size: '3rem', font: 'title' } },
      },
    })
    expect(summariseTypeScale(app)).toBe('h1')
    expect(summariseFonts(app)).toBe('Bely Display · Inter')
  })

  test('an app with no families names none', () => {
    expect(summariseFonts(appOf())).toBe('')
  })
})

describe('countByGroup', () => {
  test('counts the rows under one group prefix only', () => {
    const rows = [
      { path: 'color.primary' },
      { path: 'color.ring' },
      { path: 'colorful.x' },
      { path: 'radius.sm' },
    ]
    expect(countByGroup(rows, 'color')).toBe(2)
    expect(countByGroup(rows, 'radius')).toBe(1)
  })
})
