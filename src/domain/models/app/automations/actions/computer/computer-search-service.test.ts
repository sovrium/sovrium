/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SEARCH_WINDOW,
  searchAnswer,
  searchFileTypes,
  searchNameMatches,
  searchWords,
  type SearchMatch,
} from './computer-search-service'

describe('searchWords', () => {
  test('folds case and accents, and drops empty words', () => {
    expect(searchWords('  Relevé   NOVEMBRE ')).toEqual(['releve', 'novembre'])
    expect(searchWords('')).toEqual([])
  })
})

describe('searchNameMatches', () => {
  const words = searchWords('releve novembre')

  test('matches a name holding every word, whatever its case and accents', () => {
    expect(searchNameMatches('Relevé Novembre 2026.pdf', words, undefined)).toBe(true)
    expect(searchNameMatches('RELEVE-novembre-2025.csv', words, undefined)).toBe(true)
  })

  test('refuses a name missing a word', () => {
    expect(searchNameMatches('Relevé Octobre 2026.pdf', words, undefined)).toBe(false)
    expect(searchNameMatches('novembre-notes.txt', words, undefined)).toBe(false)
  })

  test('keeps only the extensions named, their case ignored', () => {
    const types = searchFileTypes(['pdf', 'CSV'])
    const statement = searchWords('statement')
    expect(searchNameMatches('statement.PDF', statement, types)).toBe(true)
    expect(searchNameMatches('statement.csv', statement, types)).toBe(true)
    expect(searchNameMatches('statement.xlsx', statement, types)).toBe(false)
    expect(searchNameMatches('statement', statement, types)).toBe(false)
  })
})

describe('searchFileTypes', () => {
  test('is every type when none is named', () => {
    expect(searchFileTypes(undefined)).toBeUndefined()
    expect(searchFileTypes([])).toBeUndefined()
  })

  test('drops a leading dot', () => {
    expect([...(searchFileTypes(['.pdf']) ?? [])]).toEqual(['pdf'])
  })
})

/** The `n`th receipt scan, one day newer per `n`. */
const receiptScan = (n: number): SearchMatch => ({
  path: `scans/receipt-${String(n).padStart(3, '0')}.jpg`,
  name: `receipt-${String(n).padStart(3, '0')}.jpg`,
  size: n,
  modifiedAtMs: Date.UTC(2026, 0, 1) + n * 86_400_000,
})

describe('searchAnswer', () => {
  test('answers the newest window with the true total', () => {
    const matches = Array.from({ length: 120 }, (_, n) => receiptScan(n + 1))
    const answer = searchAnswer(matches, undefined)
    expect(answer.results).toHaveLength(SEARCH_WINDOW)
    expect(answer.results[0]?.name).toBe('receipt-120.jpg')
    expect(answer.total).toBe(120)
    expect(answer.more).toBe(true)
    expect(answer.stoppedEarly).toBe(false)
    expect('stoppedBy' in answer).toBe(false)
  })

  test('says which bound stopped the walk', () => {
    const answer = searchAnswer([receiptScan(1)], 'depth')
    expect(answer.stoppedEarly).toBe(true)
    expect(answer.stoppedBy).toBe('depth')
    expect(answer.results[0]?.modifiedAt).toBe(new Date(receiptScan(1).modifiedAtMs).toISOString())
  })

  test('answers an empty list for no match', () => {
    expect(searchAnswer([], undefined)).toEqual({
      results: [],
      total: 0,
      more: false,
      stoppedEarly: false,
    })
  })
})
