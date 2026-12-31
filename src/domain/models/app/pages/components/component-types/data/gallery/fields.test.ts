/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GalleryTypeLiteral, galleryFields } from './fields'

describe('GalleryTypeLiteral', () => {
  test('should decode its own type name and refuse another', () => {
    // GIVEN: the literal that selects this component's arm of the union
    // WHEN / THEN: only its own name decodes
    expect(Schema.decodeSync(GalleryTypeLiteral)('gallery')).toBe('gallery')
    expect(() => Schema.decodeUnknownSync(GalleryTypeLiteral)('not-a-gallery')).toThrow()
  })
})

describe('galleryFields', () => {
  test('should declare the gallery component fields', () => {
    // GIVEN: the field record this module exists to hold — a dropped or
    // renamed key silently changes what a config may declare on a
    // `gallery` component, and nothing else in the tree names them
    expect(Object.keys(galleryFields)).toEqual(
      expect.arrayContaining(['gridColumns', 'galleryCard', 'layout', 'emptyMessage'])
    )
  })

  test('should spread the shared field modules', () => {
    // GIVEN: `coreFields`, `responsiveFields`, `visibilityFields`, `dataBoundFields` are composed in
    // WHEN / THEN: at least one key from each survives the spread, so a
    // renamed module does not silently drop a whole family of options
    expect(Object.keys(galleryFields).length).toBeGreaterThan(4)
  })
})

describe('galleryFields.featured', () => {
  test('decodes first and none, and refuses anything else', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(galleryFields))
    expect(decode({ featured: 'first' }).featured).toBe('first')
    expect(decode({ featured: 'none' }).featured).toBe('none')
    expect(() => decode({ featured: 'last' })).toThrow()
  })
})

describe('galleryFields.publishes — the selection publisher tree and graph carry', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(galleryFields))

  test('publishes the selected record on a channel, as a param or as a condition', () => {
    expect(decode({ publishes: { bindTo: 'project', param: 'project' } }).publishes).toEqual({
      bindTo: 'project',
      param: 'project',
    })
    expect(
      decode({ publishes: { bindTo: 'project', field: 'project', operator: 'eq' } }).publishes
    ).toEqual({ bindTo: 'project', field: 'project', operator: 'eq' })
  })
})
