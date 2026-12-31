/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeGalleryCardClasses } from './gallery-default-classes'
import { declaredGalleryPartClasses } from './gallery-part-class-resolution'

describe('declaredGalleryPartClasses', () => {
  test('a gallery naming no gallery part sends nothing', () => {
    expect(declaredGalleryPartClasses(undefined)).toEqual({})
    expect(declaredGalleryPartClasses({ title: 'text-lg' })).toEqual({})
  })

  test('the author’s part is merged after the recipe, later wins', () => {
    const { galleryClasses } = declaredGalleryPartClasses({ card: 'ring-0', body: 'p-0' })
    expect(galleryClasses?.card).toContain('ring-0')
    expect(galleryClasses?.card.split(' ')).not.toContain('ring-1')
    expect(galleryClasses?.body).toContain('p-0')
    expect(galleryClasses?.body).not.toContain('px-(--card-spacing)')
  })

  test('an unnamed piece keeps its recipe', () => {
    const { galleryClasses } = declaredGalleryPartClasses({ grid: 'gap-y-12' })
    expect(galleryClasses?.card).toBe(computeGalleryCardClasses())
    expect(galleryClasses?.grid).toContain('gap-y-12')
    expect(galleryClasses?.masonry).toContain('gap-y-12')
  })
})
