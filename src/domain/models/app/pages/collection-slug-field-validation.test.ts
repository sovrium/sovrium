/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  slugFieldUniquenessWarnings,
  validateCollectionSlugFields,
  type AppForSlugFieldValidation,
} from './collection-slug-field-validation'

const studio = (
  overrides: {
    readonly path?: string | Readonly<Record<string, string>>
    readonly slugField?: string | Readonly<Record<string, string>>
    readonly fields?: AppForSlugFieldValidation['tables']
  } = {}
): AppForSlugFieldValidation => ({
  languages: { supported: [{ code: 'en' }, { code: 'fr' }] },
  tables: overrides.fields ?? [
    {
      name: 'cases',
      fields: [
        { name: 'slug_fr', type: 'single-line-text', unique: true },
        { name: 'slug_en', type: 'single-line-text', unique: true },
        { name: 'reference', type: 'integer' },
      ],
    },
  ],
  pages: [
    {
      name: 'case-study',
      path: overrides.path ?? { fr: '/cas/:slug_fr', en: '/cases/:slug_en' },
      collection: {
        table: 'cases',
        slugField: overrides.slugField ?? { fr: 'slug_fr', en: 'slug_en' },
      },
    },
  ],
})

describe('validateCollectionSlugFields', () => {
  test('accepts a slug field per language beside a matching path per language', () => {
    expect(validateCollectionSlugFields(studio())).toBe(true)
  })

  test('accepts a plain slug field whatever the path', () => {
    expect(validateCollectionSlugFields(studio({ slugField: 'slug_fr', path: '/c/:x' }))).toBe(true)
  })

  test('refuses a language the app does not declare, naming the declared ones', () => {
    const result = validateCollectionSlugFields(
      studio({ slugField: { fr: 'slug_fr', en: 'slug_en', de: 'slug_de' } })
    )
    expect(result).toContain('Page "case-study"')
    expect(result).toContain('language "de" (slug_de)')
    expect(result).toContain('languages.supported declares en, fr')
  })

  test('refuses a plain path beside a slug field per language', () => {
    expect(validateCollectionSlugFields(studio({ path: '/cases/:slug_en' }))).toContain(
      'path per language'
    )
  })

  test('refuses a path language that has no slug field, and the reverse', () => {
    expect(validateCollectionSlugFields(studio({ slugField: { fr: 'slug_fr' } }))).toContain(
      'language "en"'
    )
    expect(validateCollectionSlugFields(studio({ path: { fr: '/cas/:slug_fr' } }))).toContain(
      'language "en"'
    )
  })

  test('refuses a field the table does not have, naming the table', () => {
    const result = validateCollectionSlugFields(
      studio({
        path: { fr: '/cas/:slug_fr', en: '/cases/:slug_english' },
        slugField: { fr: 'slug_fr', en: 'slug_english' },
      })
    )
    expect(result).toContain('slug_english')
    expect(result).toContain('"cases"')
  })

  test('refuses a field that is not single-line text', () => {
    const result = validateCollectionSlugFields(
      studio({
        path: { fr: '/cas/:slug_fr', en: '/cases/:reference' },
        slugField: { fr: 'slug_fr', en: 'reference' },
      })
    )
    expect(result).toContain('reference')
    expect(result).toContain('single-line-text')
  })

  test("refuses a language path lacking its field's segment, naming the path and the segment", () => {
    const result = validateCollectionSlugFields(
      studio({ path: { fr: '/cas/:slug', en: '/cases/:slug_en' } })
    )
    expect(result).toContain('language "fr"')
    expect(result).toContain('/cas/:slug')
    expect(result).toContain(':slug_fr')
  })
})

describe('slugFieldUniquenessWarnings', () => {
  test('says nothing when every slug field is unique', () => {
    expect(slugFieldUniquenessWarnings(studio())).toEqual([])
  })

  test('counts a one-field table unique entry as unique, and warns once per other field', () => {
    const warnings = slugFieldUniquenessWarnings(
      studio({
        fields: [
          {
            name: 'cases',
            fields: [
              { name: 'slug_fr', type: 'single-line-text' },
              { name: 'slug_en', type: 'single-line-text' },
            ],
            unique: [{ fields: ['slug_fr'] }],
          },
        ],
      })
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Page "case-study"')
    expect(warnings[0]).toContain('language "en"')
    expect(warnings[0]).toContain('slug_en')
    expect(warnings[0]).toContain('unique')
  })

  test('says nothing about a plain slug field', () => {
    expect(slugFieldUniquenessWarnings(studio({ slugField: 'slug_fr' }))).toEqual([])
  })
})

/** The studio with one translatable slug field, named as `slugField` says. */
const translatableStudio = (
  slugField: string | Readonly<Record<string, string>>,
  unique: boolean
): AppForSlugFieldValidation =>
  studio({
    path: { fr: '/cas/:slug', en: '/cases/:slug' },
    slugField,
    fields: [
      {
        name: 'cases',
        fields: [
          { name: 'slug', type: 'single-line-text', translatable: true, unique },
          { name: 'reference', type: 'integer' },
        ],
      },
    ],
  })

describe('one translatable slug field', () => {
  test('refuses a per-language map naming a translatable field, naming the page, language and field', () => {
    const result = validateCollectionSlugFields(
      translatableStudio({ fr: 'slug', en: 'slug' }, false)
    )
    expect(result).toContain('Page "case-study"')
    expect(result).toMatch(/language "(fr|en)"/)
    expect(result).toContain('slug')
    expect(result).toContain('translatable')
  })

  test('accepts it named once, and says nothing when it is unique in each language', () => {
    const app = translatableStudio('slug', true)
    expect(validateCollectionSlugFields(app)).toBe(true)
    expect(slugFieldUniquenessWarnings(app)).toEqual([])
  })

  test('warns once, naming the page and the field, when it is not unique', () => {
    const warnings = slugFieldUniquenessWarnings(translatableStudio('slug', false))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Page "case-study"')
    expect(warnings[0]).toContain('slug')
    expect(warnings[0]).toContain('unique')
  })
})
