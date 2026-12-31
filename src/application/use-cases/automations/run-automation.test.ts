/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_ERROR_LENGTH, truncateError } from './run-automation'

describe('truncateError (trigger error DoS guard)', () => {
  test('passes through short strings unchanged', () => {
    const input = 'Network timeout after 30s'
    expect(truncateError(input)).toBe(input)
  })

  test('passes through strings exactly at the limit unchanged', () => {
    const input = 'x'.repeat(MAX_ERROR_LENGTH)
    expect(truncateError(input)).toBe(input)
    expect(truncateError(input).length).toBe(MAX_ERROR_LENGTH)
  })

  test('truncates strings exceeding the limit', () => {
    const input = 'x'.repeat(MAX_ERROR_LENGTH + 1000)
    const out = truncateError(input)
    expect(out.length).toBeLessThan(input.length)
    expect(out).toMatch(/^x{500}… \(truncated\)$/)
  })

  test('appends an ellipsis suffix so callers can detect truncation', () => {
    const input = 'A'.repeat(MAX_ERROR_LENGTH * 2)
    const out = truncateError(input)
    expect(out.endsWith('… (truncated)')).toBe(true)
  })

  test('handles a 1MB upstream error body without OOM', () => {
    const input = 'oops '.repeat(200_000) // ~1MB
    const out = truncateError(input)
    expect(out.length).toBe(MAX_ERROR_LENGTH + '… (truncated)'.length)
  })

  test('empty string passes through (no suffix)', () => {
    expect(truncateError('')).toBe('')
  })
})
