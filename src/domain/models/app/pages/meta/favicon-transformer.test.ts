/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isFaviconsConfig,
  normalizeFavicons,
  transformFaviconsConfigToSet,
} from './favicon-transformer'
import type { FaviconSet, FaviconsConfig } from './favicon'

/**
 * The transformer is the bridge between the two shapes `meta.favicons` accepts:
 * the authoring convenience `FaviconsConfig` (an object with `icon`,
 * `appleTouchIcon`, `sizes`) and the `FaviconSet` array the head renderer emits.
 *
 * Two invariants carry the weight here, and neither is visible from the type:
 *
 *  1. `FaviconItemSchema.href` is checked against `/^\.\//` — a favicon path
 *     MUST be relative and start with `./`. The transformer's private
 *     `normalizeFaviconPath` is what makes an author-written `/icon.svg` or
 *     `icon.svg` satisfy that check, so the prefixing is a schema obligation,
 *     not cosmetics. `FaviconsConfigSchema.icon` carries no such check, which
 *     is exactly why the normalisation cannot be skipped.
 *  2. Output ORDER is part of the contract — icon, then apple-touch-icon, then
 *     the sizes in the order they were authored. The head renderer emits the
 *     links in array order, so a reordering is a rendering change.
 */

describe('transformFaviconsConfigToSet', () => {
  test('prefixes an absolute path so the result satisfies the FaviconItem href check', () => {
    // `/icon.svg` is the spelling an author reaches for first, and it is the
    // one `FaviconItemSchema` rejects. The leading `.` is the whole job.
    expect(transformFaviconsConfigToSet({ icon: '/icon.svg' })).toEqual([
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
    ])
  })

  test('leaves an already-relative path untouched rather than double-prefixing', () => {
    expect(transformFaviconsConfigToSet({ icon: './icon.svg' })).toEqual([
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
    ])
  })

  test('prefixes a bare path, which is neither absolute nor relative', () => {
    // `icon.svg` -> `.icon.svg`: the normaliser prepends a single `.` rather
    // than `./`, so a bare filename does NOT become a valid FaviconItem href.
    // Pinned as what it does, not as an endorsement — see the note on the
    // emitted-set test below.
    expect(transformFaviconsConfigToSet({ icon: 'icon.svg' })).toEqual([
      { rel: 'icon', type: 'image/svg+xml', href: '.icon.svg' },
    ])
  })

  test('emits nothing for an empty config', () => {
    expect(transformFaviconsConfigToSet({})).toEqual([])
  })

  test('emits the apple-touch-icon with no type, as the rel implies the format', () => {
    const result = transformFaviconsConfigToSet({ appleTouchIcon: '/apple-touch-icon.png' })
    expect(result).toEqual([{ rel: 'apple-touch-icon', href: './apple-touch-icon.png' }])
    // Asserted explicitly: an added `type` would change the rendered <link>.
    expect(result[0]).not.toHaveProperty('type')
  })

  test('maps each size entry to an image/png icon carrying its dimensions', () => {
    expect(
      transformFaviconsConfigToSet({
        sizes: [
          { size: '32x32', href: '/favicon-32x32.png' },
          { size: '16x16', href: '/favicon-16x16.png' },
        ],
      })
    ).toEqual([
      { rel: 'icon', type: 'image/png', sizes: '32x32', href: './favicon-32x32.png' },
      { rel: 'icon', type: 'image/png', sizes: '16x16', href: './favicon-16x16.png' },
    ])
  })

  test('emits icon, then apple-touch-icon, then sizes in authored order', () => {
    // Order is the contract: the head renderer emits links in array order, so
    // this test fails if the three groups are ever concatenated differently.
    const result = transformFaviconsConfigToSet({
      icon: '/icon.svg',
      appleTouchIcon: '/apple-touch-icon.png',
      sizes: [
        { size: '180x180', href: '/apple-180.png' },
        { size: '16x16', href: '/favicon-16x16.png' },
      ],
    })

    expect(result.map((item) => item.href)).toEqual([
      './icon.svg',
      './apple-touch-icon.png',
      './apple-180.png',
      './favicon-16x16.png',
    ])
  })

  test('treats an empty sizes array as no size entries', () => {
    expect(transformFaviconsConfigToSet({ icon: '/icon.svg', sizes: [] })).toEqual([
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
    ])
  })
})

describe('isFaviconsConfig', () => {
  test('recognises an object carrying any one of the three known keys', () => {
    expect(isFaviconsConfig({ icon: '/icon.svg' })).toBe(true)
    expect(isFaviconsConfig({ appleTouchIcon: '/apple.png' })).toBe(true)
    expect(isFaviconsConfig({ sizes: [] })).toBe(true)
  })

  test('rejects undefined', () => {
    expect(isFaviconsConfig(undefined)).toBe(false)
  })

  test('rejects an array, which is the FaviconSet shape', () => {
    // The discriminator between the two accepted shapes is array-ness first:
    // a FaviconSet must never be mistaken for a config and re-transformed.
    const set: FaviconSet = [{ rel: 'icon', href: './icon.svg' }]
    expect(isFaviconsConfig(set)).toBe(false)
    expect(isFaviconsConfig([])).toBe(false)
  })

  test('rejects an object with none of the three known keys', () => {
    // `{}` decodes fine against FaviconsConfigSchema (every key is optional),
    // yet the guard refuses it. That is deliberate: with nothing to transform,
    // normalizeFavicons falls through and returns the value as a FaviconSet.
    expect(isFaviconsConfig({} as FaviconsConfig)).toBe(false)
  })
})

describe('normalizeFavicons', () => {
  test('returns undefined when no favicons are configured', () => {
    expect(normalizeFavicons(undefined)).toBeUndefined()
  })

  test('transforms the config shape', () => {
    expect(normalizeFavicons({ icon: '/icon.svg' })).toEqual([
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
    ])
  })

  test('passes an already-normalised FaviconSet through unchanged, by identity', () => {
    // Identity matters: a re-normalised set would re-prefix every href.
    const set: FaviconSet = [
      { rel: 'icon', type: 'image/svg+xml', href: './icon.svg' },
      { rel: 'apple-touch-icon', href: './apple-touch-icon.png' },
    ]
    expect(normalizeFavicons(set)).toBe(set)
  })

  test('returns an empty array unchanged rather than undefined', () => {
    // `[]` is falsy-adjacent but not falsy, so it must survive the early
    // return that `undefined` takes.
    const empty: FaviconSet = []
    expect(normalizeFavicons(empty)).toBe(empty)
  })
})
