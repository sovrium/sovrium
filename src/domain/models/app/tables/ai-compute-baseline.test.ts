/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyBaselineGuard,
  capSummaryLength,
  computeAiCategorizeBaseline,
  computeAiExtractBaseline,
  computeAiGenerateBaseline,
  computeAiSentimentBaseline,
  computeAiSummaryBaseline,
  computeAiTagBaseline,
  computeAiTranslateBaseline,
  DEFAULT_SUMMARY_CAP,
  isSourceEmpty,
  areSourcesEmpty,
} from './ai-compute-baseline'

describe('computeAiSummaryBaseline', () => {
  test('returns a trimmed excerpt capped at maxLength', () => {
    expect(computeAiSummaryBaseline('  hello world  ', { maxLength: 5 })).toBe('hello')
  })

  test('defaults the cap to DEFAULT_SUMMARY_CAP when maxLength is omitted', () => {
    const source = 'x'.repeat(DEFAULT_SUMMARY_CAP + 50)
    expect(computeAiSummaryBaseline(source, {})).toHaveLength(DEFAULT_SUMMARY_CAP)
  })

  test('keeps the whole content when shorter than the cap', () => {
    expect(computeAiSummaryBaseline('short text', { maxLength: 100 })).toBe('short text')
  })
})

describe('computeAiTranslateBaseline', () => {
  test('returns the trimmed source content', () => {
    expect(computeAiTranslateBaseline('  bonjour  ')).toBe('bonjour')
  })
})

describe('computeAiGenerateBaseline', () => {
  test('interpolates {{field}} placeholders against source values', () => {
    expect(
      computeAiGenerateBaseline('Describe {{name}} for {{audience}}', ['name', 'audience'], {
        name: 'Widget',
        audience: 'developers',
      })
    ).toBe('Describe Widget for developers')
  })

  test('treats NULL/undefined source values as empty strings', () => {
    expect(computeAiGenerateBaseline('Hello {{name}}', ['name'], { name: null })).toBe('Hello ')
  })

  test('replaces every occurrence of a placeholder', () => {
    expect(computeAiGenerateBaseline('{{x}} and {{x}}', ['x'], { x: 'a' })).toBe('a and a')
  })
})

describe('computeAiCategorizeBaseline', () => {
  const categories = ['billing', 'technical', 'account', 'general'] as const

  test('returns null on empty source', () => {
    expect(computeAiCategorizeBaseline('   ', { categories })).toBeNull()
  })

  test('matches a category by exact keyword appearance first', () => {
    expect(computeAiCategorizeBaseline('my account is locked', { categories })).toBe('account')
  })

  test('falls back to the billing heuristic', () => {
    expect(computeAiCategorizeBaseline('I want a refund for my charge', { categories })).toBe(
      'billing'
    )
  })

  test('falls back to the technical heuristic', () => {
    expect(computeAiCategorizeBaseline('the server returned a 500 error', { categories })).toBe(
      'technical'
    )
  })

  test('falls back to the first category when nothing matches', () => {
    expect(computeAiCategorizeBaseline('hello there', { categories })).toBe('billing')
  })
})

describe('computeAiTagBaseline', () => {
  const tags = ['technology', 'business', 'science', 'health'] as const

  test('returns [] on empty source', () => {
    expect(computeAiTagBaseline('  ', { tags })).toEqual([])
  })

  test('collects every matching tag', () => {
    expect(computeAiTagBaseline('advances in technology and science', { tags })).toEqual([
      'technology',
      'science',
    ])
  })

  test('falls back to the first tag when none match', () => {
    expect(computeAiTagBaseline('nothing relevant here', { tags })).toEqual(['technology'])
  })

  test('truncates to maxTags', () => {
    expect(
      computeAiTagBaseline('technology business science health', { tags, maxTags: 2 })
    ).toEqual(['technology', 'business'])
  })
})

describe('computeAiSentimentBaseline', () => {
  test('returns null on empty source', () => {
    expect(computeAiSentimentBaseline('')).toBeNull()
  })

  test('positive vocabulary -> positive 0.9', () => {
    expect(computeAiSentimentBaseline('I love this, it is wonderful')).toMatchObject({
      label: 'positive',
      score: 0.9,
    })
  })

  test('negative vocabulary -> negative 0.9', () => {
    expect(computeAiSentimentBaseline('this is terrible and broken')).toMatchObject({
      label: 'negative',
      score: 0.9,
    })
  })

  test('both -> mixed 0.5', () => {
    expect(computeAiSentimentBaseline('great but also terrible')).toMatchObject({
      label: 'mixed',
      score: 0.5,
    })
  })

  test('neither -> neutral 0.5', () => {
    expect(computeAiSentimentBaseline('the meeting is at noon')).toMatchObject({
      label: 'neutral',
      score: 0.5,
    })
  })
})

describe('computeAiExtractBaseline', () => {
  test('returns null on empty source', () => {
    expect(
      computeAiExtractBaseline('  ', { schema: { properties: { a: { type: 'string' } } } })
    ).toBeNull()
  })

  test('returns {} when no properties can be derived', () => {
    expect(computeAiExtractBaseline('content', { schema: { type: 'object' } })).toEqual({})
  })

  test('numeric properties -> null, others -> source excerpt', () => {
    const result = computeAiExtractBaseline('Invoice 1250 due soon', {
      schema: {
        type: 'object',
        properties: { amount: { type: 'number' }, note: { type: 'string' } },
      },
    })
    expect(result).toEqual({ amount: null, note: 'Invoice 1250 due soon' })
  })

  test('supports the shorthand property map', () => {
    const result = computeAiExtractBaseline('hello', { schema: { name: 'string', age: 'integer' } })
    expect(result).toEqual({ name: 'hello', age: null })
  })
})

describe('isSourceEmpty', () => {
  test.each([
    [null, true],
    [undefined, true],
    ['', true],
    ['   ', true],
    ['x', false],
  ])('isSourceEmpty(%p) === %p', (input, expected) => {
    expect(isSourceEmpty(input as string | null | undefined)).toBe(expected)
  })
})

describe('areSourcesEmpty', () => {
  test('a record whose every source is missing, null or blank has empty sources', () => {
    expect(areSourcesEmpty(['body', 'title'], { body: '  ', title: null })).toBe(true)
    expect(areSourcesEmpty(['body'], {})).toBe(true)
  })

  test('one source holding text is enough', () => {
    expect(areSourcesEmpty(['body', 'title'], { body: '', title: 'Ferry' })).toBe(false)
    expect(areSourcesEmpty(['count'], { count: 0 })).toBe(false)
  })
})

describe('applyBaselineGuard', () => {
  test('INSERT preserves an explicit non-empty string value', () => {
    expect(applyBaselineGuard({ op: 'insert', kind: 'ai-summary', incoming: 'mine' })).toEqual({
      kind: 'preserve',
    })
  })

  test('INSERT computes when the incoming string is empty/absent', () => {
    expect(applyBaselineGuard({ op: 'insert', kind: 'ai-summary', incoming: '' })).toEqual({
      kind: 'compute',
    })
    expect(applyBaselineGuard({ op: 'insert', kind: 'ai-summary', incoming: undefined })).toEqual({
      kind: 'compute',
    })
  })

  test('INSERT preserves a non-empty tag array, computes an empty one', () => {
    expect(applyBaselineGuard({ op: 'insert', kind: 'ai-tag', incoming: ['x'] })).toEqual({
      kind: 'preserve',
    })
    expect(applyBaselineGuard({ op: 'insert', kind: 'ai-tag', incoming: [] })).toEqual({
      kind: 'compute',
    })
  })

  test('UPDATE preserves when no source field changed (source-changed kinds)', () => {
    expect(
      applyBaselineGuard({
        op: 'update',
        kind: 'ai-summary',
        incoming: undefined,
        old: 'old',
        sourceChanged: false,
      })
    ).toEqual({ kind: 'preserve' })
  })

  test('UPDATE recomputes when a source field changed and the column was not user-edited', () => {
    expect(
      applyBaselineGuard({
        op: 'update',
        kind: 'ai-summary',
        incoming: undefined,
        old: 'old',
        sourceChanged: true,
      })
    ).toEqual({ kind: 'compute' })
  })

  test('UPDATE preserves a direct user edit even when the source changed', () => {
    expect(
      applyBaselineGuard({
        op: 'update',
        kind: 'ai-summary',
        incoming: 'user wrote this',
        old: 'baseline',
        sourceChanged: true,
      })
    ).toEqual({ kind: 'preserve' })
  })

  test('categorize UPDATE recomputes by default (no source-changed gate)', () => {
    expect(
      applyBaselineGuard({
        op: 'update',
        kind: 'ai-categorize',
        incoming: undefined,
        old: 'billing',
        sourceChanged: false,
      })
    ).toEqual({ kind: 'compute' })
  })

  test('categorize UPDATE preserves an explicit incoming value', () => {
    expect(
      applyBaselineGuard({
        op: 'update',
        kind: 'ai-categorize',
        incoming: 'manual',
        old: 'billing',
      })
    ).toEqual({ kind: 'preserve' })
  })
})

describe('capSummaryLength', () => {
  test('keeps the first maxLength characters, the cut the baseline takes', () => {
    expect(capSummaryLength('abcdef', 4)).toBe('abcd')
    expect(capSummaryLength('abc', 4)).toBe('abc')
    const text = 'A reply the model wrote about the article.'
    expect(capSummaryLength(text, 12)).toBe(computeAiSummaryBaseline(text, { maxLength: 12 }))
  })

  test('counts characters as PostgreSQL left() does, never cutting an emoji in half', () => {
    // Two characters, four UTF-16 units: PostgreSQL's left(text, 3) keeps both.
    expect(capSummaryLength('😀😀x', 3)).toBe('😀😀x')
    expect(capSummaryLength('ab😀cd', 3)).toBe('ab😀')
    expect(capSummaryLength('😀😀😀', 2)).toBe('😀😀')
    expect(computeAiSummaryBaseline('  😀😀😀  ', { maxLength: 1 })).toBe('😀')
    expect(capSummaryLength('abc', 0)).toBe('')
  })
})
