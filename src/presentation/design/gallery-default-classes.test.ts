/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts: a gallery card is shadcn/ui's small Card on role
 * utilities, its content the card content, and the aspect-ratio parser keeps its contract.
 */

import { describe, expect, test } from 'bun:test'
import { CARD_PART_CLASSES } from './card-default-classes'
import {
  GALLERY_CARD_BODY_CLASSES,
  GALLERY_CARD_BODY_NO_COVER_CLASSES,
  GALLERY_CARD_SLOT_ATTRIBUTES,
  GALLERY_CLICKABLE_CARD_CLASSES,
  computeGalleryCardClasses,
  computeGalleryGridClasses,
  computeGalleryImageClasses,
  computeGalleryOverlayClasses,
  computeGalleryPagerClasses,
  resolveGalleryAspectRatio,
} from './gallery-default-classes'

const ALL = [
  computeGalleryGridClasses(),
  computeGalleryGridClasses({ layout: 'masonry' }),
  computeGalleryCardClasses(),
  GALLERY_CARD_BODY_CLASSES,
  computeGalleryImageClasses(),
  computeGalleryOverlayClasses(),
  computeGalleryPagerClasses(),
  computeGalleryPagerClasses({ part: 'page' }),
  computeGalleryPagerClasses({ part: 'page', current: true }),
].join(' ')

describe('a gallery card', () => {
  test('is a small Card: the card ground, a ring and no border', () => {
    const out = computeGalleryCardClasses().split(' ')
    expect(out).toContain('bg-card')
    expect(out).toContain('ring-1')
    expect(out).toContain('ring-foreground/10')
    expect(out).toContain('rounded-xl')
    expect(out).not.toContain('border')
    expect(GALLERY_CARD_SLOT_ATTRIBUTES).toEqual({ 'data-slot': 'card', 'data-size': 'sm' })
  })

  test('pads no block axis, so the cover starts at its top edge', () => {
    expect(computeGalleryCardClasses()).not.toMatch(/\bp[ty]?-/)
  })

  test('its content is the card content, padding its foot', () => {
    expect(GALLERY_CARD_BODY_CLASSES.split(' ')).toContain(CARD_PART_CLASSES.content)
    expect(GALLERY_CARD_BODY_CLASSES).toContain('pb-(--card-spacing)')
    expect(GALLERY_CARD_BODY_NO_COVER_CLASSES).toContain('pt-(--card-spacing)')
  })

  test('a clickable card rings in the ring colour under the pointer', () => {
    expect(GALLERY_CLICKABLE_CARD_CLASSES).toContain('hover:ring-ring')
  })

  test('the cover box waits on the muted surface', () => {
    expect(computeGalleryImageClasses()).toContain('bg-muted')
    expect(computeGalleryImageClasses({ part: 'img' })).toContain('object-cover')
  })

  test('reads no legacy token', () => {
    expect(ALL).not.toContain('--sv-')
    expect(ALL).not.toContain('var(')
  })
})

describe('the pager', () => {
  test('the current page is primary, the others outlined in the border colour', () => {
    expect(computeGalleryPagerClasses({ part: 'page', current: true })).toContain('bg-primary')
    expect(computeGalleryPagerClasses({ part: 'page' })).toContain('border-border')
  })
})

describe('resolveGalleryAspectRatio', () => {
  test('parses the documented schema examples', () => {
    expect(resolveGalleryAspectRatio('4:3')).toBe('4 / 3')
    expect(resolveGalleryAspectRatio('16:9')).toBe('16 / 9')
    expect(resolveGalleryAspectRatio('1:1')).toBe('1 / 1')
  })

  test('accepts the CSS slash spelling and surrounding whitespace', () => {
    expect(resolveGalleryAspectRatio('4/3')).toBe('4 / 3')
    expect(resolveGalleryAspectRatio(' 16 : 9 ')).toBe('16 / 9')
  })

  test('accepts a decimal ratio', () => {
    expect(resolveGalleryAspectRatio('1.85:1')).toBe('1.85 / 1')
  })

  test('returns undefined for an absent or empty value', () => {
    expect(resolveGalleryAspectRatio(undefined)).toBeUndefined()
    expect(resolveGalleryAspectRatio('')).toBeUndefined()
    expect(resolveGalleryAspectRatio('   ')).toBeUndefined()
  })

  test('rejects a non-positive side rather than collapsing the box', () => {
    // CSS treats a non-positive `aspect-ratio` as invalid, and a box with an
    // invalid ratio and no height is 0px tall. Falling back to the fixed
    // height is strictly better than honouring the value.
    expect(resolveGalleryAspectRatio('0:3')).toBeUndefined()
    expect(resolveGalleryAspectRatio('4:0')).toBeUndefined()
    expect(resolveGalleryAspectRatio('-4:3')).toBeUndefined()
  })

  test('rejects anything that is not two numbers', () => {
    // The schema is a free `Schema.String`, so these all decode and all reach
    // this parser.
    expect(resolveGalleryAspectRatio('wide')).toBeUndefined()
    expect(resolveGalleryAspectRatio('4:3:2')).toBeUndefined()
    expect(resolveGalleryAspectRatio('4')).toBeUndefined()
    expect(resolveGalleryAspectRatio('4:')).toBeUndefined()
    expect(resolveGalleryAspectRatio('a:b')).toBeUndefined()
  })
})
