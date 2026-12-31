/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sha256Hex } from './translation-rules-service'
import {
  checkTranslations,
  findingCount,
  lockTranslations,
  parseTranslationsLock,
  type TranslationsInput,
} from './translations-check-service'

const input = (fr: Readonly<Record<string, string>>): TranslationsInput => ({
  source: 'en',
  targets: ['fr'],
  dictionaries: {
    en: {
      'hero.title': 'Your workspace, your rules',
      'hero.cta': 'Try Lumen free',
      'pricing.title': 'Simple pricing',
    },
    fr,
  },
  settings: {
    glossary: [{ term: 'workspace', translations: { fr: 'espace de travail' } }],
    exclude: ['Lumen'],
  },
})

const reviewed = input({
  'hero.title': 'Ton espace de travail, tes règles',
  'hero.cta': 'Essaie Lumen gratuitement',
})

describe('checkTranslations', () => {
  test('lists a key with no value in the target language', () => {
    expect(checkTranslations(reviewed, undefined)).toEqual({
      source: 'en',
      languages: { fr: { missing: ['pricing.title'], stale: [], glossary: [], excluded: [] } },
    })
  })

  test('reports a value that drops a glossary term and one that changes an excluded term', () => {
    const broken = input({
      'hero.title': 'Ton espace, tes règles',
      'hero.cta': 'Essaie Lumière gratuitement',
    })
    const report = checkTranslations(broken, undefined)
    expect(report.languages['fr']?.glossary).toEqual([
      { key: 'hero.title', term: 'workspace', expected: 'espace de travail' },
    ])
    expect(report.languages['fr']?.excluded).toEqual([{ key: 'hero.cta', term: 'Lumen' }])
    expect(findingCount(report)).toBe(3)
  })

  test('reports a key stale once its source text changed since the lock', () => {
    const lock = lockTranslations(reviewed, undefined)
    expect(checkTranslations(reviewed, lock).languages['fr']?.stale).toEqual([])
    const changed: TranslationsInput = {
      ...reviewed,
      dictionaries: {
        ...reviewed.dictionaries,
        en: { ...reviewed.dictionaries?.['en'], 'hero.cta': 'Start with Lumen' },
      },
    }
    expect(checkTranslations(changed, lock).languages['fr']?.stale).toEqual(['hero.cta'])
  })

  test('ignores a lock written from another source language', () => {
    const lock = { source: 'de', languages: { fr: { 'hero.cta': 'other' } } }
    expect(checkTranslations(reviewed, lock).languages['fr']?.stale).toEqual([])
  })
})

describe('lockTranslations', () => {
  test('records the source digest of each key translated in both languages', () => {
    expect(lockTranslations(reviewed, undefined)).toEqual({
      source: 'en',
      languages: {
        fr: {
          'hero.title': sha256Hex('Your workspace, your rules'),
          'hero.cta': sha256Hex('Try Lumen free'),
        },
      },
    })
  })

  test('keeps the languages it did not lock again', () => {
    const previous = { source: 'en', languages: { de: { 'hero.cta': 'digest' } } }
    expect(lockTranslations(reviewed, previous).languages['de']).toEqual({ 'hero.cta': 'digest' })
  })
})

describe('parseTranslationsLock', () => {
  test('reads a lock and refuses anything else', () => {
    expect(parseTranslationsLock({ source: 'en', languages: { fr: { a: 'b' } } })).toEqual({
      source: 'en',
      languages: { fr: { a: 'b' } },
    })
    expect(parseTranslationsLock({ source: 'en', languages: { fr: { a: 1 } } })).toBeUndefined()
    expect(parseTranslationsLock([])).toBeUndefined()
    expect(parseTranslationsLock(undefined)).toBeUndefined()
  })
})
