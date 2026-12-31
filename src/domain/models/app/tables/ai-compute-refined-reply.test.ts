/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { normalizeForCompare, parseRefinedValue } from './ai-compute-refined-reply'

describe('parseRefinedValue', () => {
  test('a structured kind keeps an object reply and refuses prose or a list', () => {
    expect(parseRefinedValue('ai-sentiment', ' {"label":"positive"} ')).toEqual({
      label: 'positive',
    })
    expect(parseRefinedValue('ai-extract', 'The customer is Ada.')).toBeUndefined()
    expect(parseRefinedValue('ai-extract', '["a"]')).toBeUndefined()
  })

  test('a tag reply is a JSON list, or else a comma-separated one', () => {
    expect(parseRefinedValue('ai-tag', '["urgent","billing"]')).toEqual(['urgent', 'billing'])
    expect(parseRefinedValue('ai-tag', 'urgent, billing, ')).toEqual(['urgent', 'billing'])
  })

  test('a text kind keeps the trimmed reply', () => {
    expect(parseRefinedValue('ai-summary', '  Revenue grew.\n')).toBe('Revenue grew.')
  })
})

describe('normalizeForCompare', () => {
  test('a JSON value compares equal as a string and as an object', () => {
    expect(normalizeForCompare('{ "a": 1 }')).toBe(normalizeForCompare({ a: 1 }))
  })

  test('an empty value is empty text, and plain text is left as it is', () => {
    expect(normalizeForCompare(undefined)).toBe('')
    expect(normalizeForCompare(null)).toBe('')
    expect(normalizeForCompare(' a note ')).toBe(' a note ')
    expect(normalizeForCompare('{ not json')).toBe('{ not json')
  })
})
