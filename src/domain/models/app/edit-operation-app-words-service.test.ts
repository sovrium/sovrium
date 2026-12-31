/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  appLanguagesOf,
  appWordReaderOf,
  humanize,
  shownWordsReaderOf,
  wordReaderIn,
} from './edit-operation-app-words-service'

const LANGUAGES = {
  default: 'en',
  supported: [],
  translations: {
    en: { 'clients.many': 'Clients', same: 'same', blank: '' },
    fr: { 'clients.many': 'Entreprises', 'only.french': 'Devis' },
  },
}

describe('appWordReaderOf', () => {
  const read = appWordReaderOf({ languages: LANGUAGES })

  test('reads a plain text as itself', () => {
    expect(read('Clients')).toBe('Clients')
  })

  test('reads a key as its word in the default language', () => {
    expect(read('$t:clients.many')).toBe('Clients')
    expect(appWordReaderOf({ languages: { ...LANGUAGES, default: 'fr' } })('$t:clients.many')).toBe(
      'Entreprises'
    )
  })

  test('reads a key only another language has as that word', () => {
    expect(read('$t:only.french')).toBe('Devis')
  })

  test('reads a word spelled like its own key', () => {
    expect(read('$t:same')).toBe('same')
  })

  test('shows nothing for a key without a word, never the key', () => {
    expect(read('$t:nobody.wrote.it')).toBeUndefined()
    expect(read('$t:blank')).toBeUndefined()
    expect(read('$t:')).toBeUndefined()
    expect(appWordReaderOf({})('$t:clients.many')).toBeUndefined()
  })

  test('skips what is not a word', () => {
    expect(read(undefined)).toBeUndefined()
    expect(read(12)).toBeUndefined()
    const odd = { languages: { default: 3, translations: { en: { a: 1, b: 'Bee' }, fr: 'no' } } }
    expect(appWordReaderOf(odd)('$t:a')).toBeUndefined()
    expect(appWordReaderOf(odd)('$t:b')).toBe('Bee')
  })
})

describe('shownWordsReaderOf', () => {
  test('reads every word of a key, the default language first', () => {
    expect(
      shownWordsReaderOf({ languages: { ...LANGUAGES, default: 'fr' } })('$t:clients.many')
    ).toEqual(['Entreprises', 'Clients'])
    expect(shownWordsReaderOf({ languages: LANGUAGES })('$t:only.french')).toEqual(['Devis'])
  })

  test('reads a plain text as its one word, and nothing as none', () => {
    const read = shownWordsReaderOf({})
    expect(read('Clients')).toEqual(['Clients'])
    expect(read(undefined)).toEqual([])
    expect(read('$t:clients.many')).toEqual([])
  })
})

describe('humanize', () => {
  test('says a stored name in words', () => {
    expect(humanize('due_date')).toBe('Due date')
    expect(humanize('thank-the-client')).toBe('Thank the client')
  })
})

describe('appLanguagesOf and wordReaderIn', () => {
  const parsed = {
    languages: { ...LANGUAGES, default: 'fr', supported: [{ code: 'fr', label: 'Français' }] },
  }

  test('name each language that has words, the default one first', () => {
    expect(appLanguagesOf(parsed)).toEqual([
      { code: 'fr', label: 'Français', isDefault: true },
      { code: 'en', label: 'en', isDefault: false },
    ])
    expect(appLanguagesOf({})).toEqual([])
  })

  test('read a key in one language alone, and a plain text in the default one', () => {
    const [french, english] = appLanguagesOf(parsed)
    expect(wordReaderIn(parsed, english)('$t:clients.many')).toBe('Clients')
    expect(wordReaderIn(parsed, english)('$t:only.french')).toBeUndefined()
    expect(wordReaderIn(parsed, french)('Devis')).toBe('Devis')
    expect(wordReaderIn(parsed, english)('Devis')).toBeUndefined()
    expect(wordReaderIn({}, undefined)('Quotes')).toBe('Quotes')
  })
})
