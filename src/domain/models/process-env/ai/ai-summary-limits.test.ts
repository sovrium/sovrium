/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_AI_SUMMARY_MAX_CHARS,
  DEFAULT_AI_SUMMARY_MAX_ROWS,
  parseSovriumAiSummaryMaxChars,
  parseSovriumAiSummaryMaxRows,
} from './ai-summary-limits'

describe('parseSovriumAiSummaryMaxRows', () => {
  test('unset, empty or blank is the default', () => {
    expect(parseSovriumAiSummaryMaxRows({})).toBe(DEFAULT_AI_SUMMARY_MAX_ROWS)
    expect(parseSovriumAiSummaryMaxRows({ SOVRIUM_AI_SUMMARY_MAX_ROWS: '  ' })).toBe(500)
  })

  test('accepts a whole number from 1 to 5000', () => {
    expect(parseSovriumAiSummaryMaxRows({ SOVRIUM_AI_SUMMARY_MAX_ROWS: '1' })).toBe(1)
    expect(parseSovriumAiSummaryMaxRows({ SOVRIUM_AI_SUMMARY_MAX_ROWS: '5000' })).toBe(5000)
  })

  test.each(['0', '5001', '2.5', '-3', 'ten'])('refuses %p, naming the variable', (value) => {
    expect(() => parseSovriumAiSummaryMaxRows({ SOVRIUM_AI_SUMMARY_MAX_ROWS: value })).toThrow(
      'SOVRIUM_AI_SUMMARY_MAX_ROWS must be a whole number from 1 to 5000.'
    )
  })
})

describe('parseSovriumAiSummaryMaxChars', () => {
  test('unset, empty or blank is 200,000', () => {
    expect(parseSovriumAiSummaryMaxChars({})).toBe(DEFAULT_AI_SUMMARY_MAX_CHARS)
    expect(parseSovriumAiSummaryMaxChars({ SOVRIUM_AI_SUMMARY_MAX_CHARS: ' ' })).toBe(200_000)
  })

  test('accepts a whole number from 1000 to 2000000', () => {
    expect(parseSovriumAiSummaryMaxChars({ SOVRIUM_AI_SUMMARY_MAX_CHARS: '1000' })).toBe(1000)
    expect(parseSovriumAiSummaryMaxChars({ SOVRIUM_AI_SUMMARY_MAX_CHARS: '2000000' })).toBe(
      2_000_000
    )
  })

  test.each(['999', '2000001', '1500.5', '-1000', 'many'])(
    'refuses %p, naming the variable',
    (value) => {
      expect(() => parseSovriumAiSummaryMaxChars({ SOVRIUM_AI_SUMMARY_MAX_CHARS: value })).toThrow(
        'SOVRIUM_AI_SUMMARY_MAX_CHARS must be a whole number from 1000 to 2000000.'
      )
    }
  )
})
