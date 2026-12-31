/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PageQueryPropSchema, PageQuerySchema } from './query'

const decodeProp = Schema.decodeUnknownSync(PageQueryPropSchema)
const decodeQuery = Schema.decodeUnknownSync(PageQuerySchema)

describe('PageQueryPropSchema', () => {
  test('decodes a property whose default is one of its enum values', () => {
    expect(decodeProp({ default: '7d', enum: ['24h', '7d', '30d'] })).toEqual({
      default: '7d',
      enum: ['24h', '7d', '30d'],
    })
  })

  // A default outside its own enum is rejected by the PAGE-level rule (see
  // `page.test.ts` and `page-binding-validation.test.ts`) rather than
  // here: a `Schema.check` on this struct would wrap it and drop its published
  // `$defs` entry. The property schema itself stays shape-only.
  test('decodes a default outside its enum in isolation (the page-level rule rejects it)', () => {
    expect(decodeProp({ default: '90d', enum: ['24h', '7d'] }).default).toBe('90d')
  })

  test('rejects an empty enum — an allow-list permitting nothing renders nothing', () => {
    expect(() => decodeProp({ default: '7d', enum: [] })).toThrow()
  })

  test('rejects a missing enum', () => {
    expect(() => decodeProp({ default: '7d' })).toThrow()
  })

  test('rejects a missing default — the fallback is what avoids a 400', () => {
    expect(() => decodeProp({ enum: ['7d'] })).toThrow()
  })

  test('rejects an empty-string default', () => {
    expect(() => decodeProp({ default: '', enum: [''] })).toThrow()
  })

  test('decodes without onUnknown — the historical shape is unchanged', () => {
    expect(decodeProp({ default: '7d', enum: ['24h', '7d'] })).not.toHaveProperty('onUnknown')
  })

  test('decodes onUnknown when it names one of its own enum values', () => {
    expect(
      decodeProp({ default: 'all', enum: ['all', 'buttons', 'unknown'], onUnknown: 'unknown' })
        .onUnknown
    ).toBe('unknown')
  })

  // Same division of labour as `default` above, and for the same reason: a
  // `Schema.check` on this struct would wrap it and drop its published `$defs`
  // entry, so membership is the PAGE-level rule's job.
  test('decodes an onUnknown outside its enum in isolation (the page-level rule rejects it)', () => {
    expect(decodeProp({ default: 'all', enum: ['all'], onUnknown: 'nope' }).onUnknown).toBe('nope')
  })

  test('rejects an empty-string onUnknown — an empty resolved value names no state', () => {
    expect(() => decodeProp({ default: 'all', enum: ['all'], onUnknown: '' })).toThrow()
  })
})

describe('PageQuerySchema', () => {
  test('decodes a map of declared properties', () => {
    const decoded = decodeQuery({
      period: { default: '7d', enum: ['24h', '7d'] },
      scope: { default: 'all', enum: ['all', 'mine'] },
    })

    expect(Object.keys(decoded).toSorted()).toEqual(['period', 'scope'])
  })

  test('accepts a lowercase kebab-case property name', () => {
    expect(Object.keys(decodeQuery({ 'date-range': { default: 'a', enum: ['a'] } }))).toEqual([
      'date-range',
    ])
  })

  test.each([
    ['a capital letter', 'Period'],
    ['a leading digit', '7days'],
    ['an underscore', 'date_range'],
  ])('KEEPS a %s key rather than dropping it (the page-level rule reports it)', (_label, name) => {
    // The key schema is deliberately unrefined: Effect 4 Records DROP an entry
    // whose key fails a refined key schema, which would make a typo'd property
    // simply not exist — no error, and a `$query.<typo>` that never resolves.
    // Keeping the key is what lets the page-level rule NAME it.
    expect(Object.keys(decodeQuery({ [name]: { default: 'a', enum: ['a'] } }))).toEqual([name])
  })

  test('rejects a property whose value is not a { default, enum } object', () => {
    expect(() => decodeQuery({ period: '7d' })).toThrow()
  })
})
