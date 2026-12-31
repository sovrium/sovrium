/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CarouselTypeLiteral, carouselFields } from './carousel'
import { galleryFields } from './gallery'

describe('carousel', () => {
  test('CarouselTypeLiteral decodes "carousel" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(CarouselTypeLiteral)
    expect(decode('carousel')).toBe('carousel')
    expect(() => decode('gallery')).toThrow()
  })

  test('carries the gallery keys minus the three that only mean something on a grid', () => {
    // `publishes` is left out too: a track moves through one card at a time,
    // and which card counts as "selected" is a question the carousel has not
    // been asked to answer.
    const gridOnly = new Set(['layout', 'gridColumns', 'featured', 'publishes'])
    expect(Object.keys(carouselFields)).toEqual(
      Object.keys(galleryFields).filter((key) => !gridOnly.has(key))
    )
    for (const key of gridOnly) expect(key in carouselFields).toBe(false)
  })

  test('reuses the gallery card template rather than redeclaring it', () => {
    expect(carouselFields.galleryCard).toBe(galleryFields.galleryCard)
    expect(carouselFields.dataSource).toBe(galleryFields.dataSource)
  })

  test('decodes a bound track with its empty message', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(carouselFields))
    const result = decode({
      dataSource: { table: 'products' },
      galleryCard: { children: [{ type: 'text', content: '$record.name' }] },
      emptyMessage: 'No products found',
    })
    expect(result.emptyMessage).toBe('No products found')
  })
})
