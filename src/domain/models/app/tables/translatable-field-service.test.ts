/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collapseLanguageMap,
  declaresTranslatable,
  languageTextsOf,
  recordLanguageOrder,
  toLanguageMap,
  translatableCollapseRefusal,
  undeclaredLanguageKeys,
} from './translatable-field-service'

const EN_FR = {
  default: 'fr',
  supported: [{ code: 'en' }, { code: 'fr' }, { code: 'de' }],
}

describe('declaresTranslatable', () => {
  test('is true for a translatable single-line or long text', () => {
    expect(
      declaresTranslatable({ name: 'name', type: 'single-line-text', translatable: true })
    ).toBe(true)
    expect(declaresTranslatable({ name: 'body', type: 'long-text', translatable: true })).toBe(true)
  })

  test('is false without the flag, or on a type that does not take it', () => {
    expect(declaresTranslatable({ name: 'name', type: 'single-line-text' })).toBe(false)
    expect(declaresTranslatable({ name: 'mail', type: 'email', translatable: true })).toBe(false)
  })
})

describe('recordLanguageOrder', () => {
  test('puts the default language first, then the others as listed', () => {
    expect(recordLanguageOrder(EN_FR)).toEqual(['fr', 'en', 'de'])
  })

  test('is empty when the app declares no languages', () => {
    expect(recordLanguageOrder(undefined)).toEqual([])
  })
})

describe('toLanguageMap', () => {
  test('files a string under the default language', () => {
    expect(toLanguageMap('Linen shirt', 'en')).toEqual({ en: 'Linen shirt' })
  })

  test('keeps a map, dropping empty and non-text values', () => {
    expect(toLanguageMap({ en: 'Linen shirt', fr: '', de: 3 }, 'en')).toEqual({
      en: 'Linen shirt',
    })
  })

  test('is undefined for an empty string or an empty map', () => {
    expect(toLanguageMap('', 'en')).toBeUndefined()
    expect(toLanguageMap({}, 'en')).toBeUndefined()
  })
})

describe('collapseLanguageMap', () => {
  test('keeps the default language value', () => {
    expect(collapseLanguageMap({ fr: 'Chemise', en: 'Shirt' }, ['en', 'fr'])).toBe('Shirt')
  })

  test('falls back to the next declared language, then to any value held', () => {
    expect(collapseLanguageMap({ en: '', fr: 'Pochette' }, ['en', 'fr'])).toBe('Pochette')
    expect(collapseLanguageMap({ de: 'Leinenhemd' }, ['en', 'fr'])).toBe('Leinenhemd')
  })

  test('is undefined when no language holds text', () => {
    expect(collapseLanguageMap({ en: '' }, ['en'])).toBeUndefined()
  })
})

describe('undeclaredLanguageKeys', () => {
  test('names the keys outside the declared languages', () => {
    expect(undeclaredLanguageKeys({ en: 'a', de: 'b' }, ['en', 'fr'])).toEqual(['de'])
  })

  test('is empty for a string', () => {
    expect(undeclaredLanguageKeys('Linen shirt', ['en'])).toEqual([])
  })
})

describe('translatableCollapseRefusal', () => {
  const previous = { fields: [{ name: 'name', type: 'single-line-text', translatable: true }] }
  const turnedOff = { name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }

  test('refuses turning translatable off without allowDestructive, naming the field', () => {
    expect(translatableCollapseRefusal(turnedOff, previous)).toMatch(/\[name\].*allowDestructive/)
  })

  test('lets it through with allowDestructive, and when nothing was translatable', () => {
    expect(translatableCollapseRefusal({ ...turnedOff, allowDestructive: true }, previous)).toBe(
      undefined
    )
    expect(translatableCollapseRefusal(turnedOff, { fields: [] })).toBeUndefined()
    expect(translatableCollapseRefusal(turnedOff, undefined)).toBeUndefined()
  })
})

describe('languageTextsOf', () => {
  test('names the text of each language a map holds', () => {
    expect(languageTextsOf({ en: 'crm', fr: 'gestion-clients' })).toEqual({
      en: 'crm',
      fr: 'gestion-clients',
    })
  })

  test('a null or empty language names nothing, and a map of them names no language', () => {
    expect(languageTextsOf({ en: 'crm', fr: null, de: '' })).toEqual({ en: 'crm' })
    expect(languageTextsOf({ en: null })).toEqual({})
  })

  test('is undefined for anything that is not a language map', () => {
    expect(languageTextsOf({})).toBeUndefined()
    expect(languageTextsOf({ en: 'crm', label: 'CRM' })).toBeUndefined()
    expect(languageTextsOf({ en: 3 })).toBeUndefined()
    expect(languageTextsOf(['en'])).toBeUndefined()
    expect(languageTextsOf('crm')).toBeUndefined()
    expect(languageTextsOf(null)).toBeUndefined()
  })
})
