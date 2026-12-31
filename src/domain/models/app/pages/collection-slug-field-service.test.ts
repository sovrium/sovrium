/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSlugFieldPerLanguage,
  isTranslatableSlugField,
  recordLanguageAddresses,
  routeSlugLanguage,
  slugFieldFor,
} from './collection-slug-field-service'

const perLanguage = { fr: 'slug_fr', en: 'slug_en' }
const path = { fr: '/cas/:slug_fr', en: '/cases/:slug_en' }

describe('slugFieldFor', () => {
  test('a shared field serves every language', () => {
    expect(slugFieldFor('slug', 'fr')).toBe('slug')
    expect(slugFieldFor('slug', undefined)).toBe('slug')
  })

  test("a per-language map gives the language's own field", () => {
    expect(slugFieldFor(perLanguage, 'fr')).toBe('slug_fr')
    expect(slugFieldFor(perLanguage, 'en')).toBe('slug_en')
  })

  test('a language the map does not name, or no language, has no field', () => {
    expect(slugFieldFor(perLanguage, 'de')).toBeUndefined()
    expect(slugFieldFor(perLanguage, undefined)).toBeUndefined()
  })
})

describe('isSlugFieldPerLanguage', () => {
  test('tells a map from a plain field', () => {
    expect(isSlugFieldPerLanguage(perLanguage)).toBe(true)
    expect(isSlugFieldPerLanguage('slug')).toBe(false)
  })
})

describe('routeSlugLanguage', () => {
  test('names the language whose field the route captured', () => {
    expect(routeSlugLanguage(perLanguage, { slug_fr: 'chai-bordelais' })).toBe('fr')
    expect(routeSlugLanguage(perLanguage, { slug_en: 'bristol' })).toBe('en')
  })

  test('is undefined for a shared field or a route naming none of the fields', () => {
    expect(routeSlugLanguage('slug', { slug: 'x' })).toBeUndefined()
    expect(routeSlugLanguage(perLanguage, { slug: 'x' })).toBeUndefined()
  })
})

/** The addresses of `record` for a page with `slugField` beside `pagePath`. */
const addressesOf = (
  slugField: string | Readonly<Record<string, string>>,
  record: Readonly<Record<string, unknown>>,
  languages: readonly string[],
  options: {
    readonly pagePath?: string | Readonly<Record<string, string>>
    readonly translatable?: boolean
  } = {}
) =>
  recordLanguageAddresses({
    path: options.pagePath ?? path,
    slugField,
    record,
    languages,
    ...(options.translatable === undefined ? {} : { translatable: options.translatable }),
  })

describe('recordLanguageAddresses', () => {
  test("fills each language's path with the record's slug in that language, in language order", () => {
    const record = { slug_fr: 'renovation-ecole-lyon', slug_en: 'lyon-school-retrofit' }
    expect(addressesOf(perLanguage, record, ['en', 'fr'])).toEqual([
      { language: 'en', path: '/en/cases/lyon-school-retrofit' },
      { language: 'fr', path: '/fr/cas/renovation-ecole-lyon' },
    ])
  })

  test('leaves out a language whose slug is empty or missing, with no fallback', () => {
    expect(addressesOf(perLanguage, { slug_fr: 'chai', slug_en: '' }, ['en', 'fr'])).toEqual([
      { language: 'fr', path: '/fr/cas/chai' },
    ])
    expect(addressesOf(perLanguage, { slug_fr: null, slug_en: 'bristol' }, ['en', 'fr'])).toEqual([
      { language: 'en', path: '/en/cases/bristol' },
    ])
  })

  test('encodes the slug as one segment', () => {
    expect(addressesOf(perLanguage, { slug_fr: 'a/b c', slug_en: 'x' }, ['fr'])).toEqual([
      { language: 'fr', path: '/fr/cas/a%2Fb%20c' },
    ])
  })

  test('is undefined unless the path is per language and the slug field per language or translatable', () => {
    expect(addressesOf(perLanguage, {}, ['en'], { pagePath: '/cases/:slug' })).toBeUndefined()
    expect(addressesOf('slug', {}, ['en'])).toBeUndefined()
    expect(
      addressesOf('slug', {}, ['en'], { pagePath: '/cases/:slug', translatable: true })
    ).toBeUndefined()
  })

  const translatablePath = { fr: '/cas/:slug', en: '/cases/:slug' }

  test("fills each language's path with that language's value of one translatable slug", () => {
    const record = { slug: { en: 'lyon-school-retrofit', fr: 'renovation-ecole-lyon' } }
    expect(
      addressesOf('slug', record, ['en', 'fr'], { pagePath: translatablePath, translatable: true })
    ).toEqual([
      { language: 'en', path: '/en/cases/lyon-school-retrofit' },
      { language: 'fr', path: '/fr/cas/renovation-ecole-lyon' },
    ])
  })

  test('reads the stored JSON text of a translatable slug as its map', () => {
    const record = { slug: '{"fr":"chai-bordelais"}' }
    expect(
      addressesOf('slug', record, ['en', 'fr'], { pagePath: translatablePath, translatable: true })
    ).toEqual([{ language: 'fr', path: '/fr/cas/chai-bordelais' }])
  })

  test('leaves out a language a translatable slug holds no value in, with no fallback', () => {
    const options = { pagePath: translatablePath, translatable: true }
    expect(addressesOf('slug', { slug: { en: 'bristol', fr: '' } }, ['en', 'fr'], options)).toEqual(
      [{ language: 'en', path: '/en/cases/bristol' }]
    )
    expect(addressesOf('slug', { slug: null }, ['en', 'fr'], options)).toEqual([])
    expect(addressesOf('slug', { slug: 'plain text' }, ['en', 'fr'], options)).toEqual([])
  })
})

describe('isTranslatableSlugField', () => {
  const tables = [
    {
      name: 'cases',
      fields: [
        { name: 'slug', type: 'single-line-text', translatable: true },
        { name: 'code', type: 'single-line-text' },
      ],
    },
  ]

  test('is true for one slug field naming a translatable field of the table', () => {
    expect(isTranslatableSlugField(tables, 'cases', 'slug')).toBe(true)
  })

  test('is false for a plain field, a per-language map, an unknown field or table', () => {
    expect(isTranslatableSlugField(tables, 'cases', 'code')).toBe(false)
    expect(isTranslatableSlugField(tables, 'cases', { fr: 'slug', en: 'slug' })).toBe(false)
    expect(isTranslatableSlugField(tables, 'cases', 'missing')).toBe(false)
    expect(isTranslatableSlugField(tables, 'posts', 'slug')).toBe(false)
    expect(isTranslatableSlugField(undefined, 'cases', 'slug')).toBe(false)
  })
})
