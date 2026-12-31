/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FILTER_OPERATOR_VOCABULARY,
  ROLLUP_AGGREGATION_VOCABULARY,
  isVocabularyTerm,
  unknownTermRefusal,
} from './closed-vocabulary'

describe('isVocabularyTerm', () => {
  test('accepts every term of a case-insensitive vocabulary in any casing', () => {
    for (const term of ROLLUP_AGGREGATION_VOCABULARY.terms) {
      expect(isVocabularyTerm(ROLLUP_AGGREGATION_VOCABULARY, term)).toBe(true)
      expect(isVocabularyTerm(ROLLUP_AGGREGATION_VOCABULARY, term.toLowerCase())).toBe(true)
      expect(isVocabularyTerm(ROLLUP_AGGREGATION_VOCABULARY, term.toUpperCase())).toBe(true)
    }
  })

  test('accepts a case-sensitive term only in its declared casing', () => {
    expect(isVocabularyTerm(FILTER_OPERATOR_VOCABULARY, 'greaterThan')).toBe(true)
    // Nothing on the filter-operator path folds case, so accepting this spelling
    // would be a NEW behaviour rather than a refusal of a broken one.
    expect(isVocabularyTerm(FILTER_OPERATOR_VOCABULARY, 'GREATERTHAN')).toBe(false)
  })

  test('rejects a typo, a synonym and the empty string', () => {
    // The empty string is the shape a near-miss heuristic would let through, and it
    // is exactly as silently wrong as a typo: read loosely, it would mean SUM /
    // `=`.
    for (const value of ['AVGG', 'average', 'MEDIAN', '']) {
      expect(isVocabularyTerm(ROLLUP_AGGREGATION_VOCABULARY, value)).toBe(false)
    }
    for (const value of ['gt', 'greaterThann', 'isBefore', '']) {
      expect(isVocabularyTerm(FILTER_OPERATOR_VOCABULARY, value)).toBe(false)
    }
  })
})

describe('unknownTermRefusal', () => {
  test('quotes the value, names where it sits, and lists the FULL vocabulary', () => {
    const message = unknownTermRefusal({
      kind: 'rollup aggregation',
      value: 'AVGG',
      subject: 'field "order_total"',
      vocabulary: ROLLUP_AGGREGATION_VOCABULARY,
    })

    expect(message).toContain('AVGG')
    expect(message).toContain('order_total')
    // The full set, not a sample — a message naming three of eight teaches the
    // author that the other five do not exist.
    for (const term of ROLLUP_AGGREGATION_VOCABULARY.terms) {
      expect(message).toContain(term)
    }
    expect(message).toContain('case-insensitive')
  })

  test('states case-sensitivity as the consuming code actually matches', () => {
    const message = unknownTermRefusal({
      kind: 'filter operator',
      value: 'gt',
      subject: 'field "amount"',
      vocabulary: FILTER_OPERATOR_VOCABULARY,
    })

    expect(message).toContain('"gt"')
    expect(message).toContain('amount')
    expect(message).toContain('case-sensitive')
    expect(message).not.toContain('case-insensitive')
  })
})

describe('vocabulary contents', () => {
  test('the rollup vocabulary matches the mapper, not the compatibility validator', () => {
    // `checkAggregationCompatibility` VERIFIES none of these three — two are
    // listed as explicit no-ops, one is absent and falls through to the same
    // no-op — so a refusal built from the terms it actually constrains would
    // reject functions the engine ships and specs prove. All three are
    // compatible with every field type on both engines, which is why they go
    // unchecked rather than unnoticed.
    expect(ROLLUP_AGGREGATION_VOCABULARY.terms).toContain('COUNTA')
    expect(ROLLUP_AGGREGATION_VOCABULARY.terms).toContain('COUNTALL')
    expect(ROLLUP_AGGREGATION_VOCABULARY.terms).toContain('ARRAYUNIQUE')
    expect(ROLLUP_AGGREGATION_VOCABULARY.terms).toHaveLength(8)
  })

  test('the filter vocabulary is the eighteen operators generateSqlCondition implements', () => {
    expect(FILTER_OPERATOR_VOCABULARY.terms).toHaveLength(18)
    // It deliberately shares NOT ONE spelling with the page/data-source
    // vocabulary (`eq`, `gt`, `gte`, ...), so an author moving a filter between
    // surfaces must be refused rather than silently given equality.
    for (const dataSourceSpelling of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte']) {
      expect(FILTER_OPERATOR_VOCABULARY.terms).not.toContain(dataSourceSpelling)
    }
  })
})
