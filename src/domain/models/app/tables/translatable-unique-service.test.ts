/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isUniqueInEachLanguage,
  languageUniqueBaseField,
  languageUniqueIndexName,
  languageUniqueLabel,
  languageUniqueTargetOf,
  languageUniqueView,
} from './translatable-unique-service'

describe('isUniqueInEachLanguage', () => {
  test('holds for a translatable unique single-line text only', () => {
    const slug = { name: 'slug', type: 'single-line-text', translatable: true, unique: true }
    expect(isUniqueInEachLanguage(slug)).toBe(true)
    expect(isUniqueInEachLanguage({ ...slug, translatable: false })).toBe(false)
    expect(isUniqueInEachLanguage({ ...slug, unique: false })).toBe(false)
    expect(isUniqueInEachLanguage({ ...slug, type: 'long-text' })).toBe(false)
  })
})

describe('languageUniqueIndexName', () => {
  test('names the table, the field and the language, with the _key suffix', () => {
    expect(languageUniqueIndexName('places', 'slug', 'fr')).toBe('places_slug_fr_key')
    expect(languageUniqueIndexName('Open Orders', 'slug', 'en')).toBe('open_orders_slug_en_key')
  })
})

describe('languageUniqueLabel', () => {
  test('names the field with its language', () => {
    expect(languageUniqueLabel('slug', 'fr')).toBe('slug (fr)')
  })
})

describe('languageUniqueBaseField', () => {
  test('reads the field back from a label, and leaves any other name alone', () => {
    expect(languageUniqueBaseField('slug (fr)')).toBe('slug')
    expect(languageUniqueBaseField('slug')).toBe('slug')
  })
})

describe('languageUniqueTargetOf', () => {
  test('reads the field and the language back from the index name', () => {
    expect(languageUniqueTargetOf('articles_slug_fr_key', 'articles', ['title', 'slug'])).toEqual({
      field: 'slug',
      code: 'fr',
    })
  })

  test('accepts the base relation of a view-backed table', () => {
    expect(languageUniqueTargetOf('articles_base_slug_de_key', 'articles', ['slug'])).toEqual({
      field: 'slug',
      code: 'de',
    })
  })

  test('prefers the longest field name', () => {
    expect(languageUniqueTargetOf('t_slug_fr_en_key', 't', ['slug', 'slug_fr'])).toEqual({
      field: 'slug_fr',
      code: 'en',
    })
  })

  test('answers undefined for any other name', () => {
    expect(languageUniqueTargetOf('articles_slug_key', 'articles', ['slug'])).toBeUndefined()
    expect(languageUniqueTargetOf('idx_articles_slug_fr', 'articles', ['slug'])).toBeUndefined()
    expect(languageUniqueTargetOf('orders_slug_fr_key', 'articles', ['slug'])).toBeUndefined()
    expect(languageUniqueTargetOf('articles_slug_FRA_key', 'articles', ['slug'])).toBeUndefined()
    expect(languageUniqueTargetOf('articles_slug_fr_key', 'articles', ['title'])).toBeUndefined()
  })
})

describe('languageUniqueView', () => {
  const view = languageUniqueView([['slug'], ['sku'], ['a', 'b']], ['slug'], ['en', 'fr'])

  test('splits a translatable unique field into one rule per language', () => {
    expect(view.sets).toEqual([['slug (en)'], ['slug (fr)'], ['sku'], ['a', 'b']])
    expect(view.targets.get('slug (fr)')).toEqual({ field: 'slug', code: 'fr' })
  })

  test('splits a written map per language, and a string into every language', () => {
    expect(view.expand({ slug: { fr: 'horaires' }, sku: 'A1' })).toEqual({
      sku: 'A1',
      'slug (fr)': 'horaires',
    })
    expect(view.expand({ slug: 'menu' })).toEqual({ 'slug (en)': 'menu', 'slug (fr)': 'menu' })
  })

  test('leaves a record without the field alone', () => {
    const record = { sku: 'A1' }
    expect(view.expand(record)).toBe(record)
  })
})
