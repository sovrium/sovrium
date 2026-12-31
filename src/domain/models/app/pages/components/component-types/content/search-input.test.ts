/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SearchInputTypeLiteral, searchInputFields } from './search-input'

describe('SearchInputTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(SearchInputTypeLiteral)

  test('should accept "search-input"', () => {
    expect(decode('search-input')).toBe('search-input')
  })

  test('should reject other values, including the two names it retired', () => {
    expect(() => decode('search')).toThrow()
    expect(() => decode('searchInput')).toThrow()
    expect(() => decode('pageSearch')).toThrow()
  })
})

describe('searchInputFields', () => {})

describe('scope: the key that makes a box search the pages', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(searchInputFields))

  test('accepts the page scope and refuses the removed subscriber scope', () => {
    expect(decode({ scope: 'page' }).scope).toBe('page')
    expect(() => decode({ scope: 'subscribers' })).toThrow()
  })

  test('accepts an omitted scope on a box that publishes on a channel', () => {
    // A box either searches pages (`scope: page`) or publishes its query on a
    // shared-filter channel, which needs no scope. A box declaring NEITHER is
    // refused at load by the pairing rule, not by this struct: a default would
    // still hand the author the other component, silently.
    const decoded = decode({ publishes: { bindTo: 'deals', param: 'q' } })
    expect(decoded.scope).toBeUndefined()
    expect(decoded.publishes).toEqual({ bindTo: 'deals', param: 'q' })
  })

  test('publishes only as a param — a query is not a condition on one field', () => {
    expect(() =>
      decode({ publishes: { bindTo: 'deals', field: 'title', operator: 'contains' } })
    ).toThrow()
  })

  test('accepts the records scope with the tables it searches, in group order', () => {
    const decoded = decode({ scope: 'records', tables: ['guides', 'questions'] })
    expect(decoded.scope).toBe('records')
    expect(decoded.tables).toEqual(['guides', 'questions'])
  })

  test('refuses an empty table list, an empty name and more than ten tables', () => {
    expect(() => decode({ scope: 'records', tables: [] })).toThrow()
    expect(() => decode({ scope: 'records', tables: [''] })).toThrow()
    const eleven = Array.from({ length: 11 }, (_, index) => `table_${index + 1}`)
    expect(() => decode({ scope: 'records', tables: eleven })).toThrow()
    expect(decode({ scope: 'records', tables: eleven.slice(0, 10) }).tables).toHaveLength(10)
  })

  test('refuses any other scope', () => {
    expect(() => decode({ scope: 'site' })).toThrow()
  })

  test('carries the page-scope keys alongside the publisher keys', () => {
    // Both key sets live on one open struct; each is inert under the other
    // role rather than refused, so a decode of the union must succeed.
    const decoded = decode({ scope: 'page', placeholder: 'Search…', maxResults: 10 })
    expect(decoded.maxResults).toBe(10)
    expect(decoded.placeholder).toBe('Search…')
  })
})

describe('searchInputFields: the published query controls', () => {
  // Decode against a struct built from the exported fields so the test
  // exercises exactly the shape the component schema composes.
  const decode = Schema.decodeUnknownSync(Schema.Struct(searchInputFields))

  test('should accept minQueryLength', () => {
    const decoded = decode({ publishes: { bindTo: 'deals', param: 'q' }, minQueryLength: 3 })
    expect(decoded.minQueryLength).toBe(3)
  })

  test('should accept zero (the documented default)', () => {
    const decoded = decode({ publishes: { bindTo: 'deals', param: 'q' }, minQueryLength: 0 })
    expect(decoded.minQueryLength).toBe(0)
  })

  test('should remain valid when it is absent', () => {
    const decoded = decode({ publishes: { bindTo: 'deals', param: 'q' } })
    expect(decoded.minQueryLength).toBeUndefined()
  })

  test("declares no debounceMs: the pause is the engine's", () => {
    expect('debounceMs' in searchInputFields).toBe(false)
  })

  test('should reject a negative minQueryLength', () => {
    expect(() =>
      decode({ publishes: { bindTo: 'deals', param: 'q' }, minQueryLength: -1 })
    ).toThrow()
  })

  test('should reject a non-integer minQueryLength', () => {
    expect(() =>
      decode({ publishes: { bindTo: 'deals', param: 'q' }, minQueryLength: 2.5 })
    ).toThrow()
  })
})

describe('index: which pages a page-scope box searches', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(searchInputFields))

  test('accepts the public and the session index', () => {
    expect(decode({ scope: 'page', index: 'public' }).index).toBe('public')
    expect(decode({ scope: 'page', index: 'session' }).index).toBe('session')
  })

  test('leaves the key absent when omitted, which means the public index', () => {
    expect(decode({ scope: 'page' }).index).toBeUndefined()
  })

  test('refuses an index outside the two corpora', () => {
    expect(() => decode({ scope: 'page', index: 'everyone' })).toThrow()
  })
})
