/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mergeUtmPatch, utmPatchFromFlat, utmRecordFromFlat } from './utm'

describe('utmRecordFromFlat', () => {
  test('returns null when the body declares no campaign parameter', () => {
    expect(utmRecordFromFlat({ title: 'Spring' })).toBeNull()
  })

  test('maps each flat field onto its stored key', () => {
    expect(
      utmRecordFromFlat({
        utmSource: 'newsletter',
        utmMedium: 'email',
        utmCampaign: 'spring',
        utmContent: 'hero',
        utmTerm: 'promo',
      })
    ).toEqual({
      source: 'newsletter',
      medium: 'email',
      campaign: 'spring',
      content: 'hero',
      term: 'promo',
    })
  })

  test('drops non-string values rather than storing them', () => {
    expect(utmRecordFromFlat({ utmSource: 'newsletter', utmMedium: null })).toEqual({
      source: 'newsletter',
    })
  })
})

describe('utmPatchFromFlat', () => {
  test('returns undefined when the body mentions no campaign field at all', () => {
    expect(utmPatchFromFlat({ title: 'Spring' })).toBeUndefined()
  })

  test('reads a present key with a non-string value as a removal instruction', () => {
    // The absent-vs-null distinction: `{ utmTerm: null }` clears `term`, while a
    // body that never mentions `utmTerm` must leave it alone.
    expect(utmPatchFromFlat({ utmTerm: null })).toEqual({ term: null })
  })

  test('carries a string value through as a set instruction', () => {
    expect(utmPatchFromFlat({ utmSource: 'newsletter' })).toEqual({ source: 'newsletter' })
  })
})

describe('mergeUtmPatch', () => {
  test('leaves the column alone when there is no patch', () => {
    expect(mergeUtmPatch(undefined, { source: 'newsletter' })).toBeUndefined()
  })

  test('leaves the column alone for an empty patch', () => {
    expect(mergeUtmPatch({}, { source: 'newsletter' })).toBeUndefined()
  })

  test('sets a parameter over an existing block', () => {
    expect(mergeUtmPatch({ medium: 'email' }, { source: 'newsletter' })).toEqual({
      source: 'newsletter',
      medium: 'email',
    })
  })

  test('preserves parameters the patch never mentions', () => {
    expect(mergeUtmPatch({ source: 'blog' }, { source: 'newsletter', term: 'promo' })).toEqual({
      source: 'blog',
      term: 'promo',
    })
  })

  test('removes a parameter the patch nulls', () => {
    expect(mergeUtmPatch({ term: null }, { source: 'newsletter', term: 'promo' })).toEqual({
      source: 'newsletter',
    })
  })

  test('collapses to null once the last parameter is cleared', () => {
    // A link stripped of its final parameter stores no campaign block rather
    // than an empty object, so the column reads the same as a link that never
    // had one.
    expect(mergeUtmPatch({ source: null }, { source: 'newsletter' })).toBeNull()
  })

  test('builds a block from nothing when the row had none', () => {
    expect(mergeUtmPatch({ source: 'newsletter' }, null)).toEqual({ source: 'newsletter' })
  })

  test('is null, not an empty object, when a patch clears a row that had none', () => {
    expect(mergeUtmPatch({ source: null }, null)).toBeNull()
  })
})
