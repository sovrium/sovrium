/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  budgetTypoTerms,
  isTypoSearchValue,
  matchesWithinOneEdit,
  oneEditNeighbours,
  TYPO_NEIGHBOUR_BUDGET,
  typoBudgetsFor,
  typoQueryTerms,
} from './typo-search-service'

describe('typoQueryTerms', () => {
  test('marks bare words of 4 to 20 letters tolerant, others exact', () => {
    expect(typoQueryTerms('Facure dei')).toEqual([
      { kind: 'word', word: 'facure', tolerant: true },
      { kind: 'word', word: 'dei', tolerant: false },
    ])
  })

  test('never corrects a quoted phrase', () => {
    expect(typoQueryTerms('"facure mars"')).toBeUndefined()
    expect(typoQueryTerms('"facure mars" contrat')).toEqual([
      { kind: 'phrase', words: ['facure', 'mars'] },
      { kind: 'word', word: 'contrat', tolerant: true },
    ])
  })

  test('gives no second try to short words, over four words, or no word', () => {
    expect(typoQueryTerms('zq')).toBeUndefined()
    expect(typoQueryTerms('a'.repeat(21))).toBeUndefined()
    expect(typoQueryTerms('facure mars 2026 facure mars')).toBeUndefined()
    expect(typoQueryTerms('%_*()')).toBeUndefined()
  })
})

describe('oneEditNeighbours', () => {
  test('keeps the first two letters and lists the word, removals, replacements, additions, swaps', () => {
    const neighbours = oneEditNeighbours('comtpe')
    expect(neighbours).toContain('comtpe')
    expect(neighbours).toContain('compte')
    expect(neighbours).toContain('comte')
    expect(neighbours).toContain('comtpes')
    expect(neighbours).toContain('com9pe')
    expect(neighbours.every((word) => word.startsWith('co'))).toBe(true)
    expect(new Set(neighbours).size).toBe(neighbours.length)
  })

  test('counts the lookups the ruling names: 323 for six letters, 1,331 for twenty, plus the word', () => {
    expect(oneEditNeighbours('comtpe')).toHaveLength(324)
    expect(oneEditNeighbours('abcdefghijklmnopqrst')).toHaveLength(1332)
  })
})

/** A twenty-letter word beginning `co`, told apart by its third letter. */
const twenty = (letter: string): string => `co${letter}${'x'.repeat(17)}`

describe('budgetTypoTerms and typoBudgetsFor', () => {
  test('corrects three twenty-letter words in one table, the fourth exactly', () => {
    const terms = typoQueryTerms(['a', 'b', 'c', 'd'].map(twenty).join(' '))!
    const { terms: budgeted, spent } = budgetTypoTerms(terms, TYPO_NEIGHBOUR_BUDGET)
    expect(spent).toBeLessThanOrEqual(TYPO_NEIGHBOUR_BUDGET)
    expect(budgeted.map((term) => term.kind === 'word' && term.tolerant)).toEqual([
      true,
      true,
      true,
      false,
    ])
  })

  test('once a word passes the budget, every word after it is matched exactly', () => {
    const terms = typoQueryTerms(`${twenty('a')} compte`)!
    expect(budgetTypoTerms(terms, 1000).terms).toEqual([
      { kind: 'word', word: twenty('a'), tolerant: false },
      { kind: 'word', word: 'compte', tolerant: false },
    ])
  })

  test('shares one budget across the tables of a request, in their order', () => {
    const budgets = typoBudgetsFor('comtpe', 3)
    expect(budgets).toEqual([4000, 3676, 3352])
  })
})

describe('matchesWithinOneEdit', () => {
  test('finds a whole word one edit away, an address read as its words', () => {
    expect(matchesWithinOneEdit('Facture mars 2026', 'facure')).toBe(true)
    expect(matchesWithinOneEdit('Migration depuis Airtable', 'airtabel')).toBe(true)
    expect(matchesWithinOneEdit('Écrire à support@contoso.example', 'contosso')).toBe(true)
  })

  test('refuses a word two edits from the whole word, a wrong first letter, a short word', () => {
    expect(matchesWithinOneEdit('Factures', 'facure')).toBe(false)
    expect(matchesWithinOneEdit('Facture mars 2026', 'gacture')).toBe(false)
    expect(matchesWithinOneEdit('Devis cuisine', 'dei')).toBe(false)
  })

  test('never corrects a quoted phrase', () => {
    expect(matchesWithinOneEdit('Facture mars 2026', '"facure mars"')).toBe(false)
    expect(matchesWithinOneEdit('Facture mars 2026', 'facure mars')).toBe(true)
  })
})

describe('isTypoSearchValue', () => {
  test('recognises a lookup leaf value and refuses anything else', () => {
    const gate = { kind: 'fields', fields: ['body'] }
    expect(isTypoSearchValue({ neighbours: ['abcd'], table: 't', columns: ['body'], gate })).toBe(
      true
    )
    expect(isTypoSearchValue({ words: ['abcd'], table: 't', columns: [], gate })).toBe(false)
    expect(isTypoSearchValue('facure')).toBe(false)
  })
})
