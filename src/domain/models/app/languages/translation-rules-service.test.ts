/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  containsTerm,
  excludedTermsIn,
  formalityFor,
  glossaryEntriesIn,
  ruleBreakReason,
  sha256Hex,
  translationRuleBreaks,
} from './translation-rules-service'

const settings = {
  formality: { fr: 'informal' as const },
  glossary: [
    { term: 'linen', translations: { fr: 'lin' }, note: 'The fabric.' },
    { term: 'workspace', translations: { fr: 'espace de travail' } },
  ],
  exclude: ['Atelier Lumen'],
}

describe('containsTerm', () => {
  test('matches whole words, case ignored', () => {
    expect(containsTerm('Linen shirt', 'linen')).toBe(true)
    expect(containsTerm('washed linen, cut', 'linen')).toBe(true)
    expect(containsTerm('linens', 'linen')).toBe(false)
    expect(containsTerm('crinoline', 'lin')).toBe(false)
  })

  test('treats accented letters as part of a word', () => {
    expect(containsTerm('en lin lavé', 'lin')).toBe(true)
    expect(containsTerm('linéaire', 'lin')).toBe(false)
  })

  test('escapes the characters a regular expression would read', () => {
    expect(containsTerm('a (b) c', '(b)')).toBe(true)
  })
})

describe('glossaryEntriesIn and excludedTermsIn', () => {
  test('keep only what the text uses', () => {
    expect(glossaryEntriesIn('A linen apron', settings.glossary).map((e) => e.term)).toEqual([
      'linen',
    ])
    expect(excludedTermsIn('by Atelier Lumen', settings.exclude)).toEqual(['Atelier Lumen'])
    expect(excludedTermsIn('by atelier lumen', settings.exclude)).toEqual([])
    expect(glossaryEntriesIn('anything', undefined)).toEqual([])
  })
})

describe('formalityFor', () => {
  test('reads one formality for every language, or one per language', () => {
    expect(formalityFor({ formality: 'formal' }, 'de')).toBe('formal')
    expect(formalityFor(settings, 'fr')).toBe('informal')
    expect(formalityFor(settings, 'de')).toBeUndefined()
    expect(formalityFor(undefined, 'fr')).toBeUndefined()
  })
})

describe('translationRuleBreaks', () => {
  test('a translation keeping every rule breaks none', () => {
    expect(
      translationRuleBreaks({
        source: 'Linen shirt by Atelier Lumen',
        value: 'Chemise en lin par Atelier Lumen',
        language: 'fr',
        settings,
      })
    ).toEqual([])
  })

  test('reports an excluded term changed and a glossary term not used', () => {
    const breaks = translationRuleBreaks({
      source: 'Linen apron by Atelier Lumen',
      value: 'Tablier en toile, Atelier Lumière',
      language: 'fr',
      settings,
    })
    expect(breaks).toEqual([
      { kind: 'excluded', term: 'Atelier Lumen' },
      { kind: 'glossary', term: 'linen', expected: 'lin' },
    ])
    expect(breaks.map(ruleBreakReason)).toEqual([
      'excluded term changed: "Atelier Lumen"',
      'glossary term not used: "linen" must be "lin"',
    ])
  })

  test('a glossary entry with no translation for the language asks nothing', () => {
    expect(
      translationRuleBreaks({ source: 'linen', value: 'Leinen', language: 'de', settings })
    ).toEqual([])
  })
})

describe('sha256Hex', () => {
  test('is the hexadecimal sha256 of the UTF-8 text', () => {
    expect(sha256Hex('Try Lumen free')).toBe(
      createHash('sha256').update('Try Lumen free', 'utf8').digest('hex')
    )
  })
})
