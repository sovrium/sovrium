/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REQUEST_SMALL_WORDS, wordForm } from './word-forms'

/** Every word of `words` folds to one key. */
const sameForm = (words: readonly string[]): boolean =>
  new Set(words.map((word) => wordForm(word))).size === 1

describe('wordForm', () => {
  test('folds a plural onto its singular', () => {
    expect(sameForm(['invoice', 'invoices'])).toBe(true)
    expect(sameForm(['reminder', 'reminders'])).toBe(true)
    expect(sameForm(['salary', 'salaries'])).toBe(true)
    expect(sameForm(['box', 'boxes'])).toBe(true)
    expect(sameForm(['match', 'matches'])).toBe(true)
  })

  test('folds verb endings, a plural first', () => {
    expect(sameForm(['book', 'booking', 'bookings', 'booked'])).toBe(true)
    expect(sameForm(['plan', 'planned', 'planning', 'plans'])).toBe(true)
    expect(sameForm(['apply', 'applies', 'applied', 'applying'])).toBe(true)
    expect(sameForm(['invoice', 'invoiced'])).toBe(true)
  })

  test('folds an adverb onto its root, but not a verb ending in ly', () => {
    expect(wordForm('monthly')).toBe(wordForm('month'))
    expect(wordForm('weekly')).toBe(wordForm('week'))
    expect(wordForm('reply')).not.toBe(wordForm('rep'))
    expect(wordForm('only')).toBe('only')
  })

  test('reads irregular forms as their base', () => {
    expect(sameForm(['paid', 'pay'])).toBe(true)
    expect(sameForm(['people', 'person'])).toBe(true)
    expect(sameForm(['sent', 'send'])).toBe(true)
  })

  test('reads British spellings as American ones', () => {
    expect(sameForm(['colour', 'colours', 'color'])).toBe(true)
    expect(sameForm(['summarise', 'summarize'])).toBe(true)
    expect(wordForm('hour')).toBe('hour')
  })

  test('leaves short words, words with digits and status-like words alone', () => {
    expect(wordForm('cv')).toBe('cv')
    expect(wordForm('utf8s')).toBe('utf8s')
    expect(wordForm('status')).toBe('status')
    expect(wordForm('business')).toBe('business')
  })

  test('does not join an agent noun with its verb', () => {
    // `order`, `user`, `folder` are not `ord`, `us`, `fold`.
    expect(wordForm('order')).not.toBe(wordForm('ord'))
    expect(wordForm('user')).toBe('user')
  })
})

describe('REQUEST_SMALL_WORDS', () => {
  test('holds the pronouns and connectives of a request, not its subjects', () => {
    for (const word of ['my', 'when', 'each', 'the', 'our']) {
      expect(REQUEST_SMALL_WORDS.has(word)).toBe(true)
    }
    for (const word of ['only', 'invoice', 'email', 'own']) {
      expect(REQUEST_SMALL_WORDS.has(word)).toBe(false)
    }
  })
})
