/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_MODEL_STRING_LENGTH, validateModelString } from './ai-model-string'

describe('validateModelString', () => {
  test('rejects an empty string with a non-empty message', () => {
    const result = validateModelString('AI_MODEL', '')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/AI_MODEL.*non-empty/i)
  })

  test('rejects a whitespace-only string as invalid format', () => {
    const result = validateModelString('AI_MODEL', '   ')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/AI_MODEL.*whitespace/i)
  })

  test('rejects a string containing internal whitespace', () => {
    const result = validateModelString('AI_MODEL', 'claude sonnet')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/whitespace/i)
  })

  test('rejects a string longer than the maximum length', () => {
    const result = validateModelString('AI_MODEL', 'a'.repeat(MAX_MODEL_STRING_LENGTH + 1))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toMatch(/exceeds.*maximum.*128|exceeds/i)
  })

  test('accepts a well-formed single-token model identifier', () => {
    expect(validateModelString('AI_MODEL', 'claude-sonnet-4-5')).toEqual({ ok: true })
  })

  test('accepts a model identifier exactly at the maximum length', () => {
    expect(validateModelString('AI_MODEL', 'a'.repeat(MAX_MODEL_STRING_LENGTH))).toEqual({
      ok: true,
    })
  })

  test('interpolates the supplied label into the message', () => {
    const result = validateModelString('agent "support-bot" model', '')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain('agent "support-bot" model')
  })
})
