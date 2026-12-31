/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  foldLanguageColumns,
  inWriteLanguage,
  isLanguageMerge,
  languageMergesIn,
  leavesDefaultLanguageEmpty,
  toLanguageMerge,
  translatableFieldNamesOf,
  translatableWriteProblem,
} from './translatable-write-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' },
        { id: 2, name: 'name', type: 'single-line-text', translatable: true },
      ],
    },
  ],
} as unknown as App

describe('translatableFieldNamesOf', () => {
  test('lists the translatable fields of a table', () => {
    expect(translatableFieldNamesOf(app, 'products')).toEqual(['name'])
    expect(translatableFieldNamesOf(app, 'missing')).toEqual([])
  })
})

describe('translatableWriteProblem', () => {
  test('accepts a string, null and a map of declared languages', () => {
    expect(translatableWriteProblem('Shirt', ['en', 'fr'])).toBeUndefined()
    expect(translatableWriteProblem(null, ['en', 'fr'])).toBeUndefined()
    expect(translatableWriteProblem({ en: 'Shirt', fr: null }, ['en', 'fr'])).toBeUndefined()
  })

  test('names an undeclared language', () => {
    expect(translatableWriteProblem({ it: 'Camicia' }, ['en', 'fr'])).toContain('it')
  })

  test('refuses a value that is not text', () => {
    expect(translatableWriteProblem({ fr: 42 }, ['en', 'fr'])).toContain('fr')
    expect(translatableWriteProblem(42, ['en', 'fr'])).toBeDefined()
    expect(translatableWriteProblem(['Shirt'], ['en', 'fr'])).toBeDefined()
  })
})

describe('toLanguageMerge', () => {
  test('files a string under the language given', () => {
    const merge = toLanguageMerge('Chemise', 'fr')
    expect(merge?.set).toEqual({ fr: 'Chemise' })
    expect(merge?.remove).toEqual([])
    expect(isLanguageMerge(merge)).toBe(true)
  })

  test('removes a language set to an empty string or null', () => {
    expect(toLanguageMerge('', 'fr')?.remove).toEqual(['fr'])
    const merge = toLanguageMerge({ en: 'Shirt', fr: '', de: null }, 'en')
    expect(merge?.set).toEqual({ en: 'Shirt' })
    expect(merge?.remove).toEqual(['fr', 'de'])
  })

  test('is undefined for null, which clears the field', () => {
    expect(toLanguageMerge(null, 'en')).toBeUndefined()
  })
})

describe('leavesDefaultLanguageEmpty', () => {
  test('a create must name the default language', () => {
    expect(leavesDefaultLanguageEmpty(toLanguageMerge({ fr: 'Bob' }, 'en'), 'en', 'create')).toBe(
      true
    )
    expect(leavesDefaultLanguageEmpty(toLanguageMerge('Hat', 'en'), 'en', 'create')).toBe(false)
  })

  test('an update may leave it out but not remove it', () => {
    expect(leavesDefaultLanguageEmpty(toLanguageMerge({ fr: 'Bob' }, 'en'), 'en', 'update')).toBe(
      false
    )
    expect(leavesDefaultLanguageEmpty(toLanguageMerge({ en: null }, 'en'), 'en', 'update')).toBe(
      true
    )
    expect(leavesDefaultLanguageEmpty(undefined, 'en', 'update')).toBe(true)
  })
})

describe('foldLanguageColumns', () => {
  test('folds name and name.fr into one map', () => {
    expect(
      foldLanguageColumns({ sku: 'A', name: 'Cap', 'name.fr': 'Casquette' }, ['name'], 'en')
    ).toEqual({ sku: 'A', name: { en: 'Cap', fr: 'Casquette' } })
  })

  test('leaves a suffix on a field that is not translatable as it is', () => {
    expect(foldLanguageColumns({ 'sku.fr': 'A' }, ['name'], 'en')).toEqual({ 'sku.fr': 'A' })
  })

  test('folds a suffixed column with no plain one', () => {
    expect(foldLanguageColumns({ 'name.de': 'Tasche' }, ['name'], 'en')).toEqual({
      name: { de: 'Tasche' },
    })
  })
})

describe('languageMergesIn', () => {
  test('turns each translatable value into a merge, a string in the default language', () => {
    const fields = languageMergesIn(app, 'products', { sku: 'A', name: 'Shirt' })
    expect(fields['sku']).toBe('A')
    expect(isLanguageMerge(fields['name'])).toBe(true)
    expect((fields['name'] as { set: unknown }).set).toEqual({ en: 'Shirt' })
  })

  test('keeps null, and an app with no languages, as they are', () => {
    expect(languageMergesIn(app, 'products', { name: null })).toEqual({ name: null })
    const plain = { name: 'Shirt' }
    expect(languageMergesIn({ ...app, languages: undefined } as App, 'products', plain)).toBe(plain)
  })
})

describe('inWriteLanguage', () => {
  test('files a plain string under the language the writer answered in', () => {
    expect(inWriteLanguage(app, 'products', { sku: 'A', name: 'Chemise' }, 'fr')).toEqual({
      sku: 'A',
      name: { fr: 'Chemise' },
    })
  })

  test('leaves the fields alone without a language', () => {
    const fields = { name: 'Shirt' }
    expect(inWriteLanguage(app, 'products', fields, undefined)).toBe(fields)
  })
})
