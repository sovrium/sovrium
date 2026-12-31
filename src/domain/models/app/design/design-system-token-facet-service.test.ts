/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { designTokenFacet, typeLadderFacet } from './design-system-token-facet-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('typeLadderFacet', () => {
  test('publishes the platform ladder with each step named off its utility', () => {
    const ladder = typeLadderFacet()
    expect(ladder.total).toBe(ladder.items.length)
    expect(ladder.items.length).toBeGreaterThan(0)
    expect(ladder.items.every((item) => !item.step.startsWith('text-'))).toBe(true)
  })
})

describe('designTokenFacet', () => {
  test('the summary tallies the rows, and a declared colour is the one overridden', () => {
    const facet = designTokenFacet(appOf({ colors: { primary: '#6b7f5e' } }))
    expect(facet.summary.total).toBe(facet.items.length)
    expect(facet.summary.inherited + facet.summary.overridden).toBe(facet.items.length)
    expect(facet.items.find((row) => row.path === 'color.primary')).toMatchObject({
      leaf: 'primary',
      overridden: true,
    })
    expect(facet.summary.darkDeclared).toBe(false)
  })

  test('a group narrows the rows but never the discarded declarations', () => {
    const app = appOf({ elevation: { card: '0 1px 2px #0003, 0 0 0 1px #0001' } })
    const all = designTokenFacet(app)
    const colours = designTokenFacet(app, 'color')
    expect(colours.items.every((row) => row.path.startsWith('color.'))).toBe(true)
    expect(colours.discarded).toEqual(all.discarded)
    expect(all.discarded.some((entry) => entry.path === 'design.elevation.card')).toBe(true)
  })
})

describe('designTokenFacet code rows', () => {
  test('a code row keeps its alias, names its colour token and is graded on the code block', () => {
    const app = appOf({
      colors: { clay: '#9a3b1f', lichen: '#4a6b5c' },
      darkColors: { clay: '#f0a487', lichen: '#a8b5ad' },
      code: { tokens: { comment: 'lichen', keyword: 'clay' } },
    })
    const facet = designTokenFacet(app)
    const keyword = facet.items.find((row) => row.path === 'code.keyword')
    expect(keyword?.value).toBe('{color.clay}')
    const clayRow = facet.items.find((row) => row.path === 'color.clay')
    expect(keyword).toMatchObject({
      token: 'color.clay',
      hex: clayRow?.hex,
      darkHex: clayRow?.darkHex,
      contrastAgainst: 'muted',
      darkContrastAgainst: 'code-block',
    })
    expect(keyword?.darkContrastLevel).toMatch(/^AAA?$/)
    expect(designTokenFacet(app, 'code').items.map((row) => row.leaf)).toEqual([
      'comment',
      'keyword',
    ])
    const clay = facet.items.find((row) => row.path === 'color.clay')
    expect(clay?.value).toBe('#9a3b1f')
  })
})
