/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { coverageFacet } from './design-system-coverage-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('coverageFacet', () => {
  test('an untouched app reads every platform-supplied layer as inherited, never declared', () => {
    const facet = coverageFacet(appOf())
    expect(facet.declared).toBe(0)
    expect(facet.total).toBe(facet.items.length)
    expect(facet.inherited + facet.notDeclared).toBe(facet.total)
    expect(facet.items.find((row) => row.key === 'color-scheme')?.state).toBe('inherited')
    expect(facet.items.find((row) => row.key === 'principles')?.state).toBe('not-declared')
  })

  test('a declared layer is declared, with its address and its summary', () => {
    const row = coverageFacet(appOf({ colors: { primary: '#6b7f5e' } })).items.find(
      (entry) => entry.key === 'color-scheme'
    )
    expect(row).toMatchObject({
      configPath: 'design.colors',
      declared: true,
      state: 'declared',
      summary: '1 declared, light only',
    })
  })

  test('a dark-only palette still counts as a declared colour scheme', () => {
    const row = coverageFacet(appOf({ darkColors: { primary: '#a3b899' } })).items.find(
      (entry) => entry.key === 'color-scheme'
    )
    expect(row?.declared).toBe(true)
  })

  test('a key narrows the rows and the tallies with them', () => {
    const facet = coverageFacet(appOf({ principles: ['Calm by default.'] }), 'principles')
    expect(facet.items.map((row) => row.key)).toEqual(['principles'])
    expect(facet).toMatchObject({ total: 1, declared: 1, inherited: 0, notDeclared: 0 })
    expect(facet.items[0]?.count).toBe(1)
  })
})
