/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sameLinks, splitSeedLinks } from './links'

describe('splitSeedLinks', () => {
  test('moves the many-to-many fields out of the upserted columns', () => {
    const [row] = splitSeedLinks({ manyToManyFields: ['tags'] }, [
      { name: 'Acme renewal', company: 3, tags: [1, 2] },
    ])
    expect(row?.base).toEqual({ name: 'Acme renewal', company: 3 })
    expect(row?.links).toEqual({ tags: [1, 2] })
  })

  test('reads a single id or an empty value as a list', () => {
    const [one, none] = splitSeedLinks({ manyToManyFields: ['tags'] }, [
      { tags: 4 },
      { tags: null },
    ])
    expect(one?.links).toEqual({ tags: [4] })
    expect(none?.links).toEqual({ tags: [] })
  })

  test('leaves a row that writes no link field with no links', () => {
    const [row] = splitSeedLinks({ manyToManyFields: ['tags'] }, [{ name: 'x' }])
    expect(row?.links).toEqual({})
  })
})

describe('sameLinks', () => {
  test('ignores order, duplicates and the id spelling', () => {
    expect(sameLinks(['2', '1'], [1, 2])).toBe(true)
    expect(sameLinks([1, 1, 2], [2, 1])).toBe(true)
  })

  test('tells a dropped or an added link apart', () => {
    expect(sameLinks([1, 2], [2])).toBe(false)
    expect(sameLinks([], [2])).toBe(false)
  })
})
