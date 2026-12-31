/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { exportsFacet, guidanceFacet, keysOf, sized } from './design-system-facets-service'

const appOf = (design?: unknown) =>
  Schema.decodeSync(AppSchema)({ name: 'harbour-ops', ...(design ? { design } : {}) })

describe('sized and keysOf', () => {
  test('answer zero and nothing for a value of the wrong shape', () => {
    expect(sized(['a', 'b'])).toBe(2)
    expect(sized('ab')).toBe(0)
    expect(keysOf({ a: 1 })).toEqual(['a'])
    expect(keysOf(['a'])).toEqual([])
  })
})

describe('guidanceFacet', () => {
  test('lists every declared sentence and previews the voice', () => {
    const app = appOf({ principles: ['Calm by default.'], voice: { prefer: ['Plain words'] } })
    const facet = guidanceFacet(app)
    expect(facet.total).toBe(facet.items.length)
    expect(facet.items.length).toBeGreaterThanOrEqual(2)
    expect(facet.voicePreview).toEqual([{ state: 'declared', line: 'Plain words' }])
  })

  test('the kind and label narrowings compose, and an unknown label answers no rows', () => {
    const app = appOf({ principles: ['Calm by default.'], voice: { prefer: ['Plain words'] } })
    expect(
      guidanceFacet(app, 'voice.prefer').items.every((row) => row.kind === 'voice.prefer')
    ).toBe(true)
    expect(guidanceFacet(app, undefined, 'no-such-label').items).toEqual([])
  })
})

describe('exportsFacet', () => {
  test('weighs the JSON and the markdown export of the same document', () => {
    const facet = exportsFacet(appOf())
    expect(facet.items.map((row) => row.format)).toEqual(['json', 'md'])
    expect(facet.items.every((row) => row.bytes > 0 && row.lines > 0)).toBe(true)
    expect(facet.items[0]).not.toHaveProperty('sections')
    expect(facet.items[1]?.excerpt.split('\n').length).toBeLessThanOrEqual(8)
  })
})
