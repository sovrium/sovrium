/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  LinkActionDestinationSchema,
  LinkActionSlugSchema,
  LinkActionTagsSchema,
  LinkActionUtmPatchSchema,
} from './props'

describe('LinkActionSlugSchema', () => {
  test('accepts a template that no literal slug pattern would accept', () => {
    // The reason this schema exists rather than reusing LinkSlugSchema: the
    // braces alone would be rejected by LINK_SLUG_PATTERN.
    const result = Schema.decodeSync(LinkActionSlugSchema)('product-{{trigger.record.handle}}')
    expect(result).toBe('product-{{trigger.record.handle}}')
  })

  test('accepts a plain literal slug', () => {
    expect(Schema.decodeSync(LinkActionSlugSchema)('spring-promo')).toBe('spring-promo')
  })

  test('rejects an empty slug', () => {
    expect(() => Schema.decodeSync(LinkActionSlugSchema)('')).toThrow()
  })

  test('rejects a template past the authoring bound', () => {
    expect(() => Schema.decodeSync(LinkActionSlugSchema)('a'.repeat(201))).toThrow()
  })
})

describe('LinkActionDestinationSchema', () => {
  test('accepts a fully-templated destination', () => {
    // The archetypal automation case — a URL the record already holds. It
    // matches neither branch of LINK_DESTINATION_PATTERN, which is why the
    // literal schema is not reused here.
    expect(Schema.decodeSync(LinkActionDestinationSchema)('{{trigger.record.website}}')).toBe(
      '{{trigger.record.website}}'
    )
  })

  test('accepts a partly-templated absolute URL', () => {
    expect(
      Schema.decodeSync(LinkActionDestinationSchema)(
        'https://example.com/products/{{trigger.record.handle}}'
      )
    ).toBe('https://example.com/products/{{trigger.record.handle}}')
  })

  test('rejects an empty destination', () => {
    expect(() => Schema.decodeSync(LinkActionDestinationSchema)('')).toThrow()
  })
})

describe('LinkActionTagsSchema', () => {
  test('accepts templated tags', () => {
    expect(
      Schema.decodeSync(LinkActionTagsSchema)(['launch', '{{trigger.record.category}}'])
    ).toEqual(['launch', '{{trigger.record.category}}'])
  })

  test('rejects more than twenty tags', () => {
    const tags = Array.from({ length: 21 }, (_, index) => `tag-${index}`)
    expect(() => Schema.decodeSync(LinkActionTagsSchema)(tags)).toThrow()
  })

  test('rejects an empty tag', () => {
    expect(() => Schema.decodeSync(LinkActionTagsSchema)([''])).toThrow()
  })
})

describe('LinkActionUtmPatchSchema', () => {
  test('accepts a single-parameter patch', () => {
    const result = Schema.decodeSync(LinkActionUtmPatchSchema)({ campaign: 'relaunch' })
    expect(result.campaign).toBe('relaunch')
    expect(result.source).toBeUndefined()
  })

  test('accepts null as an instruction to clear one parameter', () => {
    // The distinction absence/null is the point of this schema: without it a
    // campaign parameter could never be removed once set.
    const result = Schema.decodeSync(LinkActionUtmPatchSchema)({ term: null })
    expect(result.term).toBe(null)
    expect(result.campaign).toBeUndefined()
  })

  test('rejects an empty patch block', () => {
    expect(() => Schema.decodeSync(LinkActionUtmPatchSchema)({})).toThrow()
  })

  test('accepts all five parameters at once', () => {
    const result = Schema.decodeSync(LinkActionUtmPatchSchema)({
      source: 'newsletter',
      medium: 'email',
      campaign: 'relaunch',
      content: 'variant-b',
      term: '{{trigger.record.keyword}}',
    })
    expect(result.source).toBe('newsletter')
    expect(result.term).toBe('{{trigger.record.keyword}}')
  })
})
